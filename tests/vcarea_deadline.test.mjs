import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 只替换宿主接口。真实协议脚本负责登记、重发、解析和处理报告。
const stub = "data:text/javascript," + encodeURIComponent(`
    export const clock = {now: 0, cost: 0, sent: [], replies: []};
    export const monotonicMs = () => clock.now;
    export const activeTimeMs = monotonicMs;
    export const sleep = ms => { clock.now += ms; };
    export const option = (key, value) => value;
    export function info() {}
    export function warning() {}
    export function checkCancelled() {}
    export function resetTimeout() {}
    export function connect() { return {handle: 1}; }
    export function isConnected() { return true; }
    export function subscribe() {}
    export function publish(handle, data, timeout) {
        const {ID, Data} = JSON.parse(new TextDecoder().decode(data.payload));
        clock.sent.push({ID, timeout, topic: data.topic, Data, at: clock.now});
        clock.now += clock.cost;
    }
    export function receive(handle, timeout) {
        if (timeout <= 0) throw new Error("接收时限必须为正");
        const reply = clock.replies.shift();
        if (!reply) {
            clock.now += timeout;
            return null;
        }
        if (reply.cost > timeout) throw new Error("应答超出测试设定的轮询窗口");
        clock.now += reply.cost;
        const data = {ID: clock.sent.at(-1).ID, Code: 0, ...reply.body};
        return {topic: reply.topic, payload: new TextEncoder().encode(JSON.stringify(data))};
    }
`);
registerHooks({
    resolve(specifier, context, next) {
        if (specifier.startsWith("@atech/utils/")) {
            return {url: new URL("../../runtime/language/javascript/src/client_utils/"
                + specifier.slice("@atech/utils/".length), import.meta.url).href,
                shortCircuit: true};
        }
        return ["@atech/task", "@atech/mqtt"].includes(specifier)
            ? {url: stub, shortCircuit: true} : next(specifier, context);
    }
});
const {clock} = await import(stub);
const {
    TOPICS, REPORT_TOPICS, initializeProtocol, connectEaApi, request,
    waitForPlanStop, waitForProjectConfigurations, waitForProjectPlans,
    configureProjectConfiguration, requestReportDownload,
} = await import("../vcarea_test_adapter/scripts/vcarea/protocol.js");
initializeProtocol();
clock.replies.push({topic: TOPICS.accessResponse, cost: 0});
connectEaApi();
const busy = {topic: TOPICS.projectResponse, cost: 10,
    body: {Code: 1, Msg: "其他接口正在工作"}};
const openProject = () => request(TOPICS.projectRequest, TOPICS.projectResponse, {});
const HOST_TIMEOUT = 2147483647;

test.beforeEach(() => {
    Object.assign(clock, {now: 0, cost: 20, sent: [], replies: []});
});

const lockedReport = {topic: TOPICS.reportDownloadResponse, cost: 5,
    body: {Code: 4, Msg: "The process cannot access the file 'data\\vcar_ea_data_report.db' because it is being used by another process."}};

test("报告数据库释放后只重试下载，重试请求参数一致", () => {
    clock.replies.push(lockedReport, {topic: TOPICS.reportDownloadResponse, cost: 5});
    assert.equal(requestReportDownload("Reports/A").Code, 0);
    assert.equal(clock.sent.length, 2);
    assert.ok(clock.sent.every(x => x.timeout === HOST_TIMEOUT && x.topic === TOPICS.reportDownloadRequest
        && x.Data.ReportPath === "Reports/A"));
    assert.notEqual(clock.sent[0].ID, clock.sent[1].ID);
});

test("报告数据库持续被占用时持续重试，释放后成功", () => {
    clock.replies.push(...Array(7).fill(lockedReport), {topic: TOPICS.reportDownloadResponse, cost: 5});
    assert.equal(requestReportDownload("Reports/A").Code, 0);
    assert.equal(clock.sent.length, 8);
});

test("报告下载不重试其他系统错误", () => {
    clock.replies.push({...lockedReport, body: {Code: 4, Msg: "Access denied"}});
    assert.throws(() => requestReportDownload("Reports/A"), /Access denied/);
    assert.equal(clock.sent.length, 1);
});

test("请求不设总超时，空轮询后仍继续等待到应答", () => {
    clock.replies.push(null, {topic: TOPICS.projectResponse, cost: 5, body: {Data: {}}});
    assert.equal(openProject().Code, 0);
    assert.equal(clock.sent.length, 1);
    assert.equal(clock.sent[0].timeout, HOST_TIMEOUT);
    assert.ok(clock.now >= 250);
});

test("忙重试复用请求 ID 并持续重发到收到应答", () => {
    clock.replies.push(busy, {topic: TOPICS.projectResponse, cost: 5});
    assert.equal(openProject().Code, 0);
    assert.deepEqual(clock.sent.map(x => x.timeout), [HOST_TIMEOUT, HOST_TIMEOUT]);
    assert.equal(clock.sent[0].ID, clock.sent[1].ID);
});

test("等待 Plan 期间 Case/Stop 不结束 Plan，Plan/Stop 后收尾窗口结束", () => {
    const message = topic => ({topic, cost: 0,
        payload: new TextEncoder().encode("{}")});
    clock.sent.push({ID: "seed"});
    clock.replies.push(message(REPORT_TOPICS.caseStop), message(REPORT_TOPICS.planStop));
    const before = clock.now;
    waitForPlanStop(0);
    assert.ok(clock.now - before >= 500);
});

const configurations = (name = "Test") => ({
    topic: TOPICS.configurationsResponse, cost: 9,
    body: {Data: [{Path: "Configurations/" + name + ".tcf"}, {Path: "Configurations/Bench.tbf"}]},
});

test("打开工程后 9 ms 即能读到配置，仍须跨过稳定窗口再设置 TCF 和 TBF", () => {
    clock.cost = 0;
    clock.replies.push(...Array.from({length: 12}, () => configurations()),
        {topic: TOPICS.settingResponse, cost: 10}, {topic: TOPICS.settingResponse, cost: 20},
        {topic: TOPICS.plansResponse, cost: 5, body: {Data: [{Path: "Plans/A.plan"}]}});
    const ready = waitForProjectConfigurations(500);
    assert.ok(ready.WaitedMs >= 5009);
    configureProjectConfiguration(0, ready.Configurations[0].Path, true);
    configureProjectConfiguration(1, ready.Configurations[1].Path, true);
    assert.equal(waitForProjectPlans(500).Plans[0].Path, "Plans/A.plan");
    const settings = clock.sent.filter(item => item.topic === TOPICS.settingRequest);
    assert.deepEqual(settings.map(item => item.Data.OperationType), [0, 1]);
    assert.ok(settings[0].at >= 5009);
});

test("配置路径变动、宿主忙和列表缺失分别重置稳定时间", () => {
    clock.cost = 0;
    clock.replies.push(configurations("old"), configurations(), configurations(),
        {...busy, topic: TOPICS.configurationsResponse}, configurations(),
        {topic: TOPICS.configurationsResponse, cost: 9, body: {Data: []}},
        configurations(), configurations(), configurations());
    const ready = waitForProjectConfigurations(100, 200);
    assert.equal(ready.Configurations[0].Path, "Configurations/Test.tcf");
    assert.equal(clock.replies.length, 0);
    assert.equal(clock.sent.length, 9);
});

test("稳定窗口为 0 时清理探测无需等待", () => {
    clock.cost = 0;
    clock.replies.push(configurations());
    assert.equal(waitForProjectConfigurations(100, 0).WaitedMs, 9);
});

test("设置配置的 UI 线程异常保留错误并终止，不重发可能已生效的请求", () => {
    clock.replies.push({topic: TOPICS.settingResponse, cost: 1, body: {
        Code: 4, Msg: "An error occurred while dispatching a call to the UI Thread-- at SettingConfigurationApiCommand.Run"
    }});
    assert.throws(() => configureProjectConfiguration(0, "Test.tcf", true), error =>
        error.responseCode === 4 && error.message.includes("TCF") && error.message.includes("UI Thread"));
    assert.equal(clock.sent.length, 1);
});