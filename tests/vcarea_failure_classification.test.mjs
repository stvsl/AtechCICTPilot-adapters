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
    export function checkCancelled() {
        if (state.cancelled) throw new Error("Cancelled");
    }
    export function checkpoint() {}
    export function resetTimeout() {}
    export function reportResult(summary) { state.reports.push(summary); }
    export function publish(...args) { state.published.push(args); }
    export function monotonicMs() { return 0; }
    export function sleep() { state.cancelled = true; }
`);
const caseStub = "data:text/javascript," + encodeURIComponent(`
    export function start() {}
    export function finish() {}
`);
const fsStub = "data:text/javascript," + encodeURIComponent(`
    export const files = {summary: null, rendering: false};
    export function writeText(uri, text) { files.summary = JSON.parse(text); }
    export function exists(uri) { return uri === "workspace://vcarea-test/project/.hlt/App/42"; }
    export function readText(uri) { return files.packs.find(pack => pack.uri === uri).content; }
    export function list(uri) {
        if (uri.endsWith("/.hlt/App/42")) return files.packs;
        if (files.rendering) return [];
        return ["report.html", "report.pdf", "report.xlsx"].map(name => ({
            type: "file", name, uri: uri + "/" + name, size: 1, modifiedAt: 1, createdAt: 1,
        }));
    }
    export function nativePath() { return "C:/bench/prj"; }
    export function uriWithin(root) { return root + "/Reports/A_2026-12-21_1200000000"; }
`);
const protocolStub = "data:text/javascript," + encodeURIComponent(`
    export const state = {reportEvents: [], plan: "", interrupted: false, stops: 0};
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
    export function watchPlanExecutor() { return () => {}; }
    export function waitForPlanStop() {
        if (state.executorExited) throw Object.assign(new Error("执行管理器已退出"), {name: "ExecutorExitedError"});
        if (state.interrupted) throw new Error("Cancelled");
    }
    export function requestCleanup(topic, responseTopic, data) {
        if (topic === TOPICS.planExecuteRequest && data.OperationType === 1) state.stops++;
        return request(topic);
    }
`);
const connectorStub = "data:text/javascript," + encodeURIComponent(`
    export function cleanupConnector() {}
    export function ensureVcareaProcessRunning() {}
    export function executorManagerRunning() { return null; }
    export function launchVcarea() {}
    export function readConnectorMqttConfiguration() { return {}; }
`);
const reportStub = "data:text/javascript," + encodeURIComponent(`
    export const state = {failDownload: false, calls: 0};
    export function downloadReport(reportPath) {
        state.calls++;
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
                projectFileUri = projectRootUri + "/Example.hlt";
                launchedPid = 42;
                reportBaseline = state.reportBaseline === undefined ? null : state.reportBaseline;
                collectionErrors = state.collectionErrors || [];
                activeExecutionResult = state.activeExecutionResult || null;
                activeEventStart = 0;
                activePlanExecuting = false;
                activePlanMayBeOpen = false;
                activePlanPath = "";
                caseResults = new CaseResults();
                reportDownloads = [];
                resultsPublished = false;
            }
            export function __vcareaState() {
                return {executionResults, collectionErrors, caseResults, reportDownloads};
            }
        `};
    },
});
const {state: taskState} = await import(taskStub);
const {files} = await import(fsStub);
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
    taskState.cancelled = false;
    protocolState.interrupted = false;
    protocolState.executorExited = false;
    protocolState.stops = 0;
    files.rendering = false;
    files.packs = [];
    files.summary = null;
    reportState.failDownload = false;
    reportState.calls = 0;
}
const failedRun = [{Topic: "KY/VCar/EA/TestReport/Plan/Stop",
    Data: {PlanFailCount: 1, CaseFailCount: 21, StepFailCount: 22}}];
const passedRun = [{Topic: "KY/VCar/EA/TestReport/Plan/Stop",
    Data: {PlanFailCount: 0, CaseFailCount: 0, StepFailCount: 0}}];

test("已完成的 Plan 判定失败仍正常返回，事件、统计和报告保留失败判定", () => {
    planState(failedRun);
    vcarea.execute();
    vcarea.collectArtifacts();
    assert.equal(taskState.reports.at(-1).failed, 1);
    assert.equal(taskState.reports.at(-1).cases[0].result, "failed");
    assert.equal(files.summary.Status, "failed");
    assert.equal(files.summary.Plans[0].Status, "failed");
    assert.equal(files.summary.Plans[0].Error, "");
    assert.equal(vcarea.__vcareaState().collectionErrors.length, 0);
    assert.equal(vcarea.__vcareaState().reportDownloads.length, 1);
    vcarea.cleanup();
    assert.equal(taskState.reports.length, 1);
});

test("Plan 通过但报告下载失败时只报告收集错误", () => {
    planState(passedRun);
    vcarea.execute();
    reportState.failDownload = true;
    assert.throws(() => vcarea.collectArtifacts(), /下载 Plan .* 报告失败：报告下载失败/);
    assert.equal(taskState.reports.at(-1).passed, 1);
    assert.equal(vcarea.__vcareaState().collectionErrors.length, 1);
});

test("只有 Case/Stop 时取消执行，收尾请求停止并保存中断状态，不等待报告渲染", () => {
    planState([{Topic: "KY/VCar/EA/TestReport/Case/Stop", Data: {CaseFailCount: 0}}]);
    protocolState.interrupted = true;
    files.rendering = true;
    assert.throws(() => vcarea.execute(), /Cancelled/);
    vcarea.cleanup();
    assert.equal(protocolState.stops, 1);
    assert.equal(files.summary.Status, "interrupted");
    assert.equal(files.summary.Plans[0].ReportEvents.length, 1);
    assert.equal(reportState.calls, 0);
    assert.equal(taskState.cancelled, false);
});

test("执行管理器退出缺失终止事件时保留中断原因和事件，不能把单个 Case 判为整个计划通过", () => {
    planState([{Topic: "KY/VCar/EA/TestReport/Case/Stop", Data: {CaseFailCount: 0}}]);
    protocolState.executorExited = true;
    assert.throws(() => vcarea.execute(), /执行管理器已退出/);
    assert.equal(vcarea.__vcareaState().caseResults.running.size, 0);
    vcarea.cleanup();
    assert.equal(files.summary.Status, "interrupted");
    assert.equal(files.summary.Plans[0].ReportEvents.length, 1);
    assert.match(files.summary.Plans[0].Error, /执行管理器已退出/);
    assert.equal(taskState.reports.length, 0);
    assert.equal(reportState.calls, 0);
});

const dataPack = (number, modifiedAt, name) => ({
    type: "file", name: "TestDataPack.tdp", modifiedAt,
    uri: `workspace://vcarea-test/project/.hlt/App/42/${number}/TestDataPack.tdp`,
    content: `<TestDataPack><InvalidCaseItems>
        <InvalidCaseItem><ID>case</ID><Name>${name}</Name><RefPath>../ignored</RefPath></InvalidCaseItem>
        <InvalidCaseItem><ID>other</ID><Name>other plan</Name></InvalidCaseItem>
        </InvalidCaseItems></TestDataPack>`,
});

test("执行中断时只报告本次清单中与 Plan 条目 ID 一致的无效用例", () => {
    planState([]);
    protocolState.executorExited = true;
    files.packs = [dataPack(10, 1000, "旧用例"), dataPack(11, Date.now() + 5000, "转向灯&amp;灯光")];
    assert.throws(() => vcarea.execute(), /判定 1 个用例无效：转向灯&灯光/);
    vcarea.cleanup();
    assert.deepEqual(files.summary.Plans[0].InvalidCases, [{CaseID: "case", Name: "转向灯&灯光"}]);
});

test("本轮清单归属有歧义时不猜测用例，不掩盖原有中断错误", () => {
    planState([]);
    protocolState.executorExited = true;
    files.packs = [dataPack(10, Date.now() + 5000, "甲"), dataPack(11, Date.now() + 5000, "乙")];
    assert.throws(() => vcarea.execute(), {message: "执行管理器已退出"});
    vcarea.cleanup();
    assert.equal(files.summary.Plans[0].InvalidCases, undefined);
});

test("报告渲染中取消后立即退出，清理保留已有判定且不重新下载", () => {
    planState(failedRun);
    vcarea.execute();
    files.rendering = true;
    assert.throws(() => vcarea.collectArtifacts(), /Cancelled/);
    taskState.cancelled = false;
    vcarea.cleanup();
    assert.equal(taskState.cancelled, false);
    assert.equal(reportState.calls, 0);
    assert.equal(files.summary.Status, "failed");
    assert.deepEqual(files.summary.CollectionErrors, []);
    assert.equal(taskState.reports.at(-1).failed, 1);
});
