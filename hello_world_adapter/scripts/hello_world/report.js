import * as fs from "@atech/fs";
import * as task from "@atech/task";

import {
    artifactReportUri,
    message,
    workspaceReportUri
} from "./constants.js";
import { executionState } from "./state.js";
import { requirePreparedWorkspace } from "./workspace.js";

/*
 * 报告模块将已完成的执行状态固化为 JSON，并把最终文件发布到 artifact://。
 * 工作区中的报告只是中间结果；只有 publishReport 发布的产物才会被宿主收集。
 */

export async function verifyResult() {
    requirePreparedWorkspace();
    const {
        completedAt,
        executionCases,
        helloWorldCompleted,
        projectSummary,
        startedAt,
        testCaseDurationMs,
        testCaseSummary,
        waitDurationSeconds
    } = executionState();
    if (!helloWorldCompleted || completedAt < startedAt
            || waitDurationSeconds === null || testCaseDurationMs === null
            || !Array.isArray(executionCases) || executionCases.length === 0
            || projectSummary === null
            || testCaseSummary.total !== executionCases.length
            || testCaseSummary.passed + testCaseSummary.failed
                !== testCaseSummary.total) {
        throw new Error("Hello World workload did not complete successfully");
    }

    const report = {
        taskId: task.id(),
        status: "succeeded",
        message,
        waitDurationSeconds,
        testCaseDurationMs,
        executionCaseCount: executionCases.length,
        projectSummary,
        testCaseSummary,
        durationMs: completedAt - startedAt
    };
    fs.writeText(workspaceReportUri, JSON.stringify(report, null, 2));
    const persistedReport = JSON.parse(fs.readText(workspaceReportUri));
    if (persistedReport.status !== "succeeded"
            || persistedReport.message !== message
            || persistedReport.executionCaseCount !== executionCases.length
            || !persistedReport.projectSummary
            || !persistedReport.testCaseSummary
            || persistedReport.testCaseSummary.total !== executionCases.length
            || persistedReport.testCaseSummary.passed
                + persistedReport.testCaseSummary.failed
                    !== executionCases.length) {
        throw new Error("Hello World test report verification failed");
    }

    task.info("Hello World result verified");
    task.progress(90);
    await task.delay(100);
}

export async function publishReport() {
    if (!fs.exists(workspaceReportUri)) {
        throw new Error("Hello World test report is missing");
    }

    fs.copy(workspaceReportUri, artifactReportUri, true);
    task.publish("REPORT_URI",
                 artifactReportUri,
                 "Hello World test report",
                 "application/json",
                 "");
    task.info("Hello World test report published");
    task.progress(100);
    await task.delay(100);
}
