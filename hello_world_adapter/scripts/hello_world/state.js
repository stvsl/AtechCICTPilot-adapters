/*
 * 同一插件节点内共享的阶段状态：prepareWorkspace -> validateInput -> helloWorld
 * -> verifyResult -> publishReport -> cleanup。prepareWorkspace 每次都会重置，
 * 避免复用上一次执行结果。
 */
let waitDurationSeconds = null;
let testCaseDurationMs = null;
// 本次实际执行的工程用例位置（配置/单元/用例），来自工程包与平台选择。
let executionCases = [];
// 工程包解析摘要，只用于日志、报告和诊断，不参与用例身份。
let projectSummary = null;
let startedAt = 0;
let completedAt = 0;
let helloWorldCompleted = false;
let testCaseSummary = {
    total: 0,
    passed: 0,
    failed: 0
};

export function resetExecutionState() {
    waitDurationSeconds = null;
    testCaseDurationMs = null;
    executionCases = [];
    projectSummary = null;
    startedAt = 0;
    completedAt = 0;
    helloWorldCompleted = false;
    testCaseSummary = {
        total: 0,
        passed: 0,
        failed: 0
    };
}

// 参数校验阶段确认输入后保存全部执行参数，执行阶段再从这里读取。
export function setTestParameters(parameters) {
    waitDurationSeconds = parameters.waitDurationSeconds;
    testCaseDurationMs = parameters.testCaseDurationMs;
    executionCases = parameters.executionCases.map((item) => ({ ...item }));
    projectSummary = { ...parameters.projectSummary };
}

// 返回当前状态快照，调用方只读取状态，修改必须通过专用函数完成。
export function executionState() {
    return {
        completedAt,
        executionCases: executionCases.map((item) => ({ ...item })),
        helloWorldCompleted,
        projectSummary: projectSummary === null ? null : { ...projectSummary },
        startedAt,
        testCaseDurationMs,
        testCaseSummary: {
            total: testCaseSummary.total,
            passed: testCaseSummary.passed,
            failed: testCaseSummary.failed
        },
        waitDurationSeconds
    };
}

export function startWorkload() {
    startedAt = Date.now();
    completedAt = 0;
    helloWorldCompleted = false;
}

export function completeWorkload(summary) {
    completedAt = Date.now();
    helloWorldCompleted = true;
    testCaseSummary = {
        total: summary.total,
        passed: summary.passed,
        failed: summary.failed
    };
}
