import * as fs from "@atech/fs";
import * as task from "@atech/task";
import * as taskCase from "@atech/task/case";

import { parseCaseSelectionText } from "./case_selection.js";
import {
    buildExecutionCases,
    loadProjectCases,
    publishExecutionTrees
} from "./project_cases.js";
import {
    maximumTestCaseDurationMs,
    maximumWaitDurationSeconds,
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
        throw new Error(parameterId + " must be an integer between "
                        + minimum + " and " + maximum);
    }
    return parsed;
}

function requirementValue(key) {
    try {
        const value = task.requirement(key);
        return value === undefined || value === null ? "" : String(value).trim();
    } catch (error) {
        return "";
    }
}

function deviceValue(key) {
    try {
        const value = task.device(key);
        return value === undefined || value === null ? "" : String(value).trim();
    } catch (error) {
        return "";
    }
}

/*
 * 读取可选输入文本。正式任务中 task.requirement 返回 input:// 文件 URI；
 * 插件调试时允许直接传入同一份平台用例列表 JSON 文本。两条路径最终都走
 * case_selection.js 的严格结构校验。
 */
function optionalRequirementText(key) {
    const value = requirementValue(key);
    if (value === "") {
        return "";
    }
    try {
        if (fs.exists(value)) {
            return fs.readText(value);
        }
    } catch (error) {
        // 调试时直接传入字面量，正式任务输入仍由清单快照为文件。
    }
    return value;
}

/*
 * 单条用例的模拟结论：随机通过与失败。
 * 失败只代表模拟结果，完整批次仍会继续执行并生成汇总报告。
 */
export function testCasePassed() {
    return Math.random() < 0.5;
}

async function simulateTestCases(executionCases, testCaseDurationMs) {
    let passed = 0;
    let failed = 0;
    const caseResults = [];
    const total = executionCases.length;
    const progressStep = Math.max(
        1, Math.ceil(total / simulatedTestCaseProgressReportLimit));

    for (let index = 0; index < total; ++index) {
        task.checkCancelled();
        const item = executionCases[index];
        taskCase.start(item.caseId, {
            configId: item.configId,
            name: item.name
        });
        task.info("正在执行 " + item.configName + " / "
                  + (item.unit === "" ? item.name : item.unit + " / " + item.name));
        const caseStartedAt = Date.now();
        await task.delay(testCaseDurationMs);
        task.resetTimeout();
        const caseDurationMs = Math.max(0, Date.now() - caseStartedAt);

        const casePassed = testCasePassed();
        if (casePassed) {
            ++passed;
            task.info(item.name + " 执行完成 -通过");
        } else {
            ++failed;
            task.info(item.name + " 执行完成 -失败");
        }
        taskCase.finish(item.caseId, {
            configId: item.configId,
            result: casePassed ? "passed" : "failed",
            durationMs: caseDurationMs,
            message: casePassed ? "" : "模拟测试用例执行失败"
        });
        if (caseResults.length < reportedTestCaseDetailLimit) {
            caseResults.push({
                caseId: item.caseId,
                name: item.name,
                result: casePassed ? "passed" : "failed",
                durationMs: caseDurationMs,
                message: casePassed ? "" : "模拟测试用例执行失败"
            });
        }

        const executed = index + 1;
        if (executed % progressStep === 0 || executed === total) {
            task.progress(45 + Math.floor(executed * 30 / total));
        }
    }

    return {
        total,
        passed,
        failed,
        cases: caseResults
    };
}

/*
 * 工作流第二阶段：校验等待时长与单条执行时长，解析 CANOE_PROJECT 工程包，
 * 校验可选的平台用例选择，并发布待执行用例树。
 */
export async function validateInput(waitDurationUri, testCaseDurationUri) {
    requirePreparedWorkspace();
    const waitDurationSeconds = readIntegerParameter(
        waitDurationUri,
        "WAIT_DURATION_SECONDS",
        0,
        maximumWaitDurationSeconds);
    const testCaseDurationMs = readIntegerParameter(
        testCaseDurationUri,
        "TEST_CASE_DURATION_MS",
        0,
        maximumTestCaseDurationMs);

    const projectUri = requirementValue("CANOE_PROJECT");
    if (projectUri === "") {
        throw new Error("CANOE_PROJECT is required");
    }
    const project = loadProjectCases(projectUri, {
        deviceVersion: deviceValue("CANOE_VERSION"),
        extractionRoot: projectExtractionUriPrefix + "-" + Date.now()
    });
    if (project.configurations.length === 0 || project.caseNames.length === 0) {
        throw new Error("工程包没有可枚举的测试用例：请提供 CANoe 风格 "
                        + "TEST_CASES.json/.txt 或 JSON .cfg（TestUnits/TestCases）");
    }

    const selection = parseCaseSelectionText(optionalRequirementText("TEST_CASE_IDS"));
    const selectedNames = selection.map((item) => item.caseName);
    const execution = buildExecutionCases(project, selectedNames);
    if (execution.cases.length === 0) {
        throw new Error("工程包与 TEST_CASE_IDS 没有可执行用例");
    }
    const projectSummary = {
        version: project.version,
        source: project.source,
        configurationCount: project.configurations.length,
        configurations: project.configurations.map((configuration) => configuration.path),
        projectCaseCount: project.caseNames.length,
        selectedCaseCount: execution.cases.length
    };

    setTestParameters({
        waitDurationSeconds,
        testCaseDurationMs,
        executionCases: execution.cases,
        projectSummary
    });
    publishExecutionTrees(taskCase, execution);
    task.info("已解析工程包：配置 " + projectSummary.configurationCount
              + " 个，用例 " + projectSummary.projectCaseCount
              + " 条；本次执行 " + projectSummary.selectedCaseCount + " 条");
    task.progress(10);
    await task.delay(100);
}

/*
 * 工作流第三阶段先模拟等待，再按工程用例位置逐条执行。
 * 0 秒等待是合法输入；同一用例名出现在多个配置/单元时会执行多个位置。
 */
export async function helloWorld() {
    requirePreparedWorkspace();
    const {
        executionCases,
        projectSummary,
        testCaseDurationMs,
        waitDurationSeconds
    } = executionState();
    if (waitDurationSeconds === null || testCaseDurationMs === null
            || !Array.isArray(executionCases) || executionCases.length === 0
            || projectSummary === null) {
        throw new Error("Hello World test parameters have not been validated");
    }

    startWorkload();
    task.info("Simulating a " + waitDurationSeconds + "-second workload and "
              + executionCases.length + " project test case(s) of "
              + testCaseDurationMs + " ms");
    task.progress(20);

    for (let elapsedSeconds = 0; elapsedSeconds < waitDurationSeconds;
         ++elapsedSeconds) {
        await task.delay(1000);
        task.progress(20 + Math.floor(
            (elapsedSeconds + 1) * 25 / waitDurationSeconds));
    }

    task.progress(45);
    const testCaseSummary = await simulateTestCases(
        executionCases, testCaseDurationMs);
    completeWorkload(testCaseSummary);
    task.reportResult({
        total: testCaseSummary.total,
        passed: testCaseSummary.passed,
        failed: testCaseSummary.failed,
        cases: testCaseSummary.cases
    });
    task.info(message);
    task.progress(75);
    return {
        message,
        testCaseSummary: {
            total: testCaseSummary.total,
            passed: testCaseSummary.passed,
            failed: testCaseSummary.failed
        },
        projectSummary,
        waitDurationSeconds,
        testCaseDurationMs
    };
}
