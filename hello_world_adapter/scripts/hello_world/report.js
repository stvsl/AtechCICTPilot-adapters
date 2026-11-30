import * as fs from "@atech/fs";
import * as task from "@atech/task";

import {
    message,
    packagedReportDirectoryUri,
    packagedReports,
    workspaceSummaryUri
} from "./constants.js";
import { executionState } from "./state.js";
import { requirePreparedWorkspace } from "./workspace.js";

/*
 * 报告模块：把执行状态固化为工作区里的 JSON 摘要，并把随包的 CANoe 报告文件
 * 发布成产物。工作区摘要只是中间诊断数据；只有 publishReport 发布的报告才会
 * 被宿主收集。
 */

function reportUri(report) {
    return packagedReportDirectoryUri + "/" + report.file;
}

function artifactUri(report) {
    // 产物区保持与包内一致的文件名，便于与原始报告逐字节对照。
    return "artifact://" + report.file;
}

function requirePackagedReports() {
    for (const report of packagedReports) {
        const uri = reportUri(report);
        if (!fs.exists(uri) || fs.stat(uri).size <= 0) {
            throw new Error("随包测试报告缺失或为空: " + report.file);
        }
    }
}

export async function verifyResult() {
    requirePreparedWorkspace();
    const {
        completedAt,
        executionCases,
        helloWorldCompleted,
        projectSummary,
        startedAt,
        testCaseDurationMs,
        testCaseSummary
    } = executionState();
    if (!helloWorldCompleted || completedAt < startedAt
            || testCaseDurationMs === null
            || !Array.isArray(executionCases) || executionCases.length === 0
            || projectSummary === null
            || testCaseSummary.total !== executionCases.length
            || testCaseSummary.passed + testCaseSummary.failed
                !== testCaseSummary.total) {
        throw new Error("Hello World workload did not complete successfully");
    }
    // 模拟报告来自插件包：执行阶段先确认它们可读，发布阶段再原样输出。
    requirePackagedReports();

    const summary = {
        taskId: task.id(),
        status: "succeeded",
        message,
        testCaseDurationMs,
        executionCaseCount: executionCases.length,
        projectSummary,
        testCaseSummary,
        reports: packagedReports.map((report) => report.file),
        durationMs: completedAt - startedAt
    };
    fs.writeText(workspaceSummaryUri, JSON.stringify(summary, null, 2));
    const persisted = JSON.parse(fs.readText(workspaceSummaryUri));
    if (persisted.status !== "succeeded"
            || persisted.message !== message
            || persisted.executionCaseCount !== executionCases.length
            || !persisted.projectSummary
            || !persisted.testCaseSummary
            || persisted.testCaseSummary.total !== executionCases.length) {
        throw new Error("Hello World execution summary verification failed");
    }

    task.info("Hello World result verified");
    task.progress(90);
    await task.delay(100);
}

export async function publishReport() {
    requirePackagedReports();

    for (const report of packagedReports) {
        const destination = artifactUri(report);
        fs.copy(reportUri(report), destination, true);
        task.publish(report.slot,
                     destination,
                     report.file,
                     report.mediaType,
                     "");
        task.info("Hello World test report published: " + report.file);
    }
    task.progress(100);
    await task.delay(100);
}
