import { CaseResults } from "@utils/results.js";
import { progressInRange } from "@utils/progress.js";
import { optionalRequirementText, optionalRequirement } from "@utils/input.js";
import * as fs from "@atech/fs";
import * as task from "@atech/task";
import * as taskCase from "@atech/task/case";

import { parseCaseSelectionText } from "@utils/cases.js";
import {
    buildExecutionCases,
    loadProjectCases,
    publishExecutionTrees
} from "./project_cases.js";
import {
    maximumTestCaseDurationMs,
    message,
    projectExtractionUriPrefix,
    reportedTestCaseDetailLimit,
    simulatedTestCaseProgressReportLimit
} from "./constants.js";
import {
    completeWorkload,
    executionState,
    setTestParameters,
    startWorkload
} from "./state.js";
import { requirePreparedWorkspace } from "./workspace.js";

/*
 * 工作负载模块读取 CANoe 风格工程包，按工程配置/测试单元/用例模拟执行。
 * 它只依赖虚拟文件系统和 task API，不直接接触宿主本机路径。
 */

function readIntegerParameter(parameterUri, parameterId, minimum, maximum) {
    const value = fs.readText(parameterUri).trim();
    const isInteger = /^(0|[1-9][0-9]*)$/.test(value);
    const parsed = Number(value);
    if (!isInteger || parsed < minimum || parsed > maximum) {
        throw new Error(parameterId + " 必须为整数，范围为 "
                        + minimum + " 到 " + maximum);
    }
    return parsed;
}

/*
 * 单条用例的模拟结论：随机通过与失败。
 * 失败只代表模拟结果，完整批次仍会继续执行并生成汇总报告。
 */
export function testCasePassed() {
    return Math.random() < 0.5;
}

async function simulateTestCases(executionCases, testCaseDurationMs) {
    const results = new CaseResults(reportedTestCaseDetailLimit);
    const total = executionCases.length;
    const progressStep = Math.max(
        1, Math.ceil(total / simulatedTestCaseProgressReportLimit));

    for (let index = 0; index < total; ++index) {
        task.checkCancelled();
        const item = executionCases[index];
        results.start(item.configId, item.caseId, item.name);
        task.info("正在执行 " + item.configName + " / "
                  + (item.unit === "" ? item.name : item.unit + " / " + item.name));
        const caseStartedAt = Date.now();
        await task.delay(testCaseDurationMs);
        task.resetTimeout();
        const caseDurationMs = Math.max(0, Date.now() - caseStartedAt);

        const casePassed = testCasePassed();
        task.info(item.name + (casePassed ? " 执行完成 -通过" : " 执行完成 -失败"));
        results.finish(item.configId, item.caseId, item.name,
            casePassed ? "passed" : "failed", casePassed ? "" : "模拟测试用例执行失败", caseDurationMs);

        const executed = index + 1;
        if (executed % progressStep === 0 || executed === total) {
            task.progress(progressInRange(45, 75, executed, total));
        }
    }

    return results.summary;
}

/*
 * 工作流第二阶段：校验单条执行时长，解析 CANOE_PROJECT 工程包，校验可选的
 * 平台用例选择，并发布待执行用例树。
 */
export async function validateInput(testCaseDurationUri) {
    requirePreparedWorkspace();
    const testCaseDurationMs = readIntegerParameter(
        testCaseDurationUri,
        "TEST_CASE_DURATION_MS",
        0,
        maximumTestCaseDurationMs);

    const projectUri = optionalRequirement("CANOE_PROJECT");
    if (projectUri === "") {
        throw new Error("必须提供 CANOE_PROJECT");
    }
    // 本插件不声明设备属性，也不查询设备绑定：canoe.json 版本组取最高组。
    const project = loadProjectCases(projectUri, {
        extractionRoot: projectExtractionUriPrefix + "-" + Date.now()
    });
    const selection = parseCaseSelectionText(optionalRequirementText("TEST_CASE_IDS"));
    const execution = buildExecutionCases(project, selection);
    if (project.configurations.length === 0 || project.caseNames.length === 0) {
        throw new Error("工程包没有可枚举的测试用例：请提供配置引用的测试环境 "
                        + "（.tse/.vxt）或 JSON .cfg（TestUnits/TestCases）");
    }

    if (execution.cases.length === 0) {
        throw new Error("工程包与 TEST_CASE_IDS 没有可执行用例");
    }
    for (const warning of execution.warnings) {
        task.warning(warning);
    }
    const projectSummary = {
        version: project.version,
        source: project.source,
        enumerationComplete: project.complete !== false,
        configurationCount: project.configurations.length,
        configurations: project.configurations.map((configuration) => configuration.path),
        projectCaseCount: project.caseNames.length,
        selectedCaseCount: execution.cases.length,
        unenumeratedCaseCount: execution.unenumerated.length
    };

    setTestParameters({
        testCaseDurationMs,
        executionCases: execution.cases,
        projectSummary
    });
    publishExecutionTrees(taskCase, execution);
    task.info("已解析工程包：配置 " + projectSummary.configurationCount
              + " 个，用例 " + projectSummary.projectCaseCount
              + " 条；本次执行 " + projectSummary.selectedCaseCount + " 条"
              + (projectSummary.unenumeratedCaseCount > 0
                 ? "（其中 " + projectSummary.unenumeratedCaseCount
                   + " 条仅存在于平台用例树）" : ""));
    task.progress(10);
    await task.delay(100);
}

/*
 * 工作流第三阶段按工程用例位置逐条模拟执行。
 * 同一用例名出现在多个配置/单元时会执行多个位置。
 */
export async function helloWorld() {
    requirePreparedWorkspace();
    const {
        executionCases,
        projectSummary,
        testCaseDurationMs
    } = executionState();
    if (testCaseDurationMs === null
            || !Array.isArray(executionCases) || executionCases.length === 0
            || projectSummary === null) {
        throw new Error("尚未校验 Hello World 测试参数");
    }

    startWorkload();
    task.info("正在模拟执行 " + executionCases.length
              + " 条工程用例，每条 " + testCaseDurationMs + " 毫秒");
    task.progress(45);
    const testCaseSummary = await simulateTestCases(
        executionCases, testCaseDurationMs);
    completeWorkload(testCaseSummary);
    task.reportResult(testCaseSummary);
    task.info("示例输出 · " + message);
    task.progress(75);
    return {
        message,
        testCaseSummary: {
            total: testCaseSummary.total,
            passed: testCaseSummary.passed,
            failed: testCaseSummary.failed
        },
        projectSummary,
        testCaseDurationMs
    };
}
