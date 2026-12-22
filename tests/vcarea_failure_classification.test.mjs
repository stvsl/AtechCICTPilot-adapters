import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 只替换宿主接口与协议层，保留 vcarea_test.js 的真实阶段和失败分类逻辑。
const taskStub = "data:text/javascript," + encodeURIComponent(`
    export const state = {reports: [], published: [], infos: [], warnings: []};
    export function setPauseHandlers() {}
    export function option(key, fallback) { return fallback; }
    export function device() { return ""; }
    export function id() { return "test-task"; }
    export function info(message) { state.infos.push(message); }
    export function warning(message) { state.warnings.push(message); }
    export function progress() {}
    export function checkCancelled() {}
    export function checkpoint() {}
    export function resetTimeout() {}
    export function reportResult(summary) { state.reports.push(summary); }
    export function publish(...args) { state.published.push(args); }
    export function monotonicMs() { return 0; }
    export function sleep() {}
`);
const caseStub = "data:text/javascript," + encodeURIComponent(`
    export function start() {}
    export function finish() {}
`);
const fsStub = "data:text/javascript," + encodeURIComponent(`
    export function writeText() {}
    export function list(uri) {
        return ["report.html", "report.pdf", "report.xlsx"].map(name => ({
            type: "file", name, uri: uri + "/" + name, size: 1, modifiedAt: 1, createdAt: 1,
        }));
    }
    export function nativePath() { return "C:/bench/prj"; }
    export function uriWithin(root) { return root + "/Reports/A_2026-12-21_1200000000"; }
`);
const protocolStub = "data:text/javascript," + encodeURIComponent(`
    export const state = {reportEvents: [], plan: "", failDownload: false};
    export const TOPICS = {
        planOperationRequest: "plan-operation-request",
        planOperationResponse: "plan-operation-response",
        planExecuteRequest: "plan-execute-request",
        planExecuteResponse: "plan-execute-response",
    };
    export function initializeProtocol() {}
    export function resetProtocol() {}
    export function connectEaApi() {}
    export function configureProjectConfiguration() {}
    export function configureBroker() {}
    export function disconnect() {}
    export function isConnected() { return true; }
    export function isEnvironmentNotRunningError() { return false; }
    export function reportEventCount() { return 0; }
    export function reportEventsSince() {
        return {Events: state.reportEvents, DroppedEventCount: 0};
    }
    export function request(topic) {
        if (topic === TOPICS.planExecuteRequest) {
            return {Code: 0, Data: {ReportPath: state.plan}};
        }
        if (topic === TOPICS.planOperationRequest) {
            return {Code: 0, Data: [{CaseID: "case"}]};
        }
        return {Code: 0, Data: {}};
    }
    export function waitForProjectConfigurations() { return {Configurations: []}; }
    export function waitForProjectPlans() { return {Plans: []}; }
    export function waitForPlanStop() {}
`);
const connectorStub = "data:text/javascript," + encodeURIComponent(`
    export function cleanupConnector() {}
    export function ensureVcareaProcessRunning() {}
    export function launchVcarea() {}
    export function readConnectorMqttConfiguration() { return {}; }
`);
const reportStub = "data:text/javascript," + encodeURIComponent(`
    export const state = {failDownload: false};
    export function downloadReport(reportPath) {
        if (state.failDownload) throw new Error("报告下载失败");
        return {Plan: "test.plan", ReportPath: reportPath, Bytes: 1, Format: "zip"};
    }
`);
const selectionStub = "data:text/javascript," + encodeURIComponent(`
    export function openProjectRoot() {}
    export function planIndex() { return {}; }
`);
const vcareaUrl = new URL(
    "../vcarea_test_adapter/scripts/vcarea_test.js", import.meta.url).href;
const hooks = [
    ["@atech/task", taskStub],
    ["@atech/task/case", caseStub],
    ["@atech/fs", fsStub],
    ["./vcarea/protocol.js", protocolStub],
    ["./vcarea/connector.js", connectorStub],
    ["./vcarea/report.js", reportStub],
    ["./vcarea/selection.js", selectionStub],
];
registerHooks({
    resolve(specifier, context, next) {
        if (specifier.startsWith("@atech/utils/")) {
            return {url: new URL("../../runtime/language/javascript/src/client_utils/"
                + specifier.slice("@atech/utils/".length), import.meta.url).href,
                shortCircuit: true};
        }
        const mapped = hooks.find(([name]) => name === specifier);
        if (mapped) {
            return {url: mapped[1], shortCircuit: true};
        }
        return next(specifier, context);
    },
    load(url, context, next) {
        const module = next(url, context);
        if (url !== vcareaUrl) return module;
        // 只暴露状态设置和读取入口，阶段与失败分类使用真实实现。
        return {...module, source: module.source + `
            export function __setVcareaState(state) {
                selectedPlans = state.selectedPlans || [];
                environmentStarted = state.environmentStarted === true;
                executionResults = state.executionResults || [];
                reportTypes = state.reportTypes || [];
                projectRootUri = state.projectRootUri || "";
                reportBaseline = state.reportBaseline === undefined ? null : state.reportBaseline;
                collectionErrors = state.collectionErrors || [];
                activeExecutionResult = state.activeExecutionResult || null;
                activeEventStart = 0;
                activePlanExecuting = false;
                activePlanMayBeOpen = false;
                activePlanPath = "";
                caseResults = new CaseResults();
                reportDownloads = [];
            }
            export function __vcareaState() {
                return {executionResults, collectionErrors, caseResults, reportDownloads};
            }
        `};
    },
});
const {state: taskState} = await import(taskStub);
const {state: protocolState} = await import(protocolStub);
const {state: reportState} = await import(reportStub);
const vcarea = await import(vcareaUrl);

function planState(statusEvents) {
    protocolState.plan = "C:/bench/prj/Reports/A_2026-12-21_1200000000";
    protocolState.reportEvents = statusEvents;
    vcarea.__setVcareaState({
        selectedPlans: [{nodeId: "case_1", Path: "Plans/test.plan",
            NativePath: "C:/bench/prj/Plans/test.plan", casePath: ["Plans", "test.plan"]}],
        environmentStarted: true,
        reportTypes: ["zip"],
        projectRootUri: "workspace://vcarea-test/project",
        reportBaseline: new Map(),
    });
    taskState.reports.length = 0;
    reportState.failDownload = false;
}
const failedRun = [{Topic: "KY/VCar/EA/TestReport/Plan/Stop",
    Data: {PlanFailCount: 1, CaseFailCount: 21, StepFailCount: 22}}];
const passedRun = [{Topic: "KY/VCar/EA/TestReport/Plan/Stop",
    Data: {PlanFailCount: 0, CaseFailCount: 0, StepFailCount: 0}}];

test("Plan 失败在 execute 主阶段报告，收尾阶段继续收集报告且不重复报错", () => {
    planState(failedRun);
    assert.throws(() => vcarea.execute(), /VCarEA 测试失败：Plans[\\/]test[.]plan/);
    vcarea.collectArtifacts();
    assert.equal(taskState.reports.at(-1).failed, 1);
    assert.equal(vcarea.__vcareaState().collectionErrors.length, 0);
    assert.equal(vcarea.__vcareaState().reportDownloads.length, 1);
});

test("Plan 通过但报告下载失败时仅在收尾阶段报告收集错误", () => {
    planState(passedRun);
    vcarea.execute();
    reportState.failDownload = true;
    assert.throws(() => vcarea.collectArtifacts(), /下载 Plan .* 报告失败：报告下载失败/);
    assert.equal(taskState.reports.at(-1).passed, 1);
    assert.equal(vcarea.__vcareaState().collectionErrors.length, 1);
});
