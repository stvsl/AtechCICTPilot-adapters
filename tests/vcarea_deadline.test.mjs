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
    export function checkCancelled() {
        if (clock.now >= clock.cancelAt) throw new Error("Cancelled");
    }
    export function resetTimeout() {}
    export function connect() { return {handle: 1}; }
    export function isConnected() { return true; }
    export function subscribe() {}
    export function unsubscribe(handle, topic) { clock.unsubscribed.push(topic); }
    export function writeBytes(uri, data) { clock.output = Array.from(data); }
    export function publish(handle, data, timeout) {
        if (handle === "VCAREA_REPORT") return;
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
        if (reply.payload) return reply;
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
        return ["@atech/task", "@atech/mqtt", "@atech/fs"].includes(specifier)
            ? {url: stub, shortCircuit: true} : next(specifier, context);
    }
});
const {clock} = await import(stub);
const {
    TOPICS, REPORT_TOPICS, initializeProtocol, connectEaApi, request,
    waitForPlanStop, watchPlanExecutor, waitForProjectConfigurations, waitForProjectPlans,
    configureProjectConfiguration, requestReportDownload, requestCleanup,
} = await import("../vcarea_test_adapter/scripts/vcarea/protocol.js");
const {downloadReport} = await import("../vcarea_test_adapter/scripts/vcarea/report.js");
initializeProtocol();
clock.replies.push({topic: TOPICS.accessResponse, cost: 0});
connectEaApi();
const busy = {topic: TOPICS.projectResponse, cost: 10,
    body: {Code: 1, Msg: "其他接口正在工作"}};
const openProject = () => request(TOPICS.projectRequest, TOPICS.projectResponse, {});
const HOST_TIMEOUT = 2147483647;

test.beforeEach(() => {
    initializeProtocol();
    Object.assign(clock, {now: 0, cost: 20, sent: [], replies: [], cancelAt: 90000,
        unsubscribed: [], output: null});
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

const download = topic => ({topic: TOPICS.reportDownloadResponse, cost: 1, body: {Data: {
    ReportPushTopic: topic, PushVoucher: "v-" + topic,
    ReportBytesSize: 2, PushPackCount: 2, FileFormatType: 0,
}}});
const ack = {topic: TOPICS.reportPushResponse, cost: 1};
const packet = (topic, index, byte) => ({topic, cost: 1,
    payload: Uint8Array.of(index, 0, 0, 0, 1, 0, 0, 0, byte)});

test("报告下载无应答时只重发同一下载请求", () => {
    clock.replies.push(...Array(60).fill(null), download("first"));
    requestReportDownload("Reports/A");
    assert.equal(clock.sent.length, 2);
    assert.equal(clock.sent[0].ID, clock.sent[1].ID);
    assert.ok(clock.sent.every(message => message.topic === TOPICS.reportDownloadRequest));
});

test("推送缺包或缺确认时退订并重新申请下载，不拼接上轮分包", () => {
    clock.replies.push(download("partial"), ack, packet("partial", 0, 8), ...Array(60).fill(null),
        download("no-ack"), packet("no-ack", 0, 7), packet("no-ack", 1, 9), ...Array(60).fill(null),
        download("final"), packet("partial", 0, 8), packet("final", 1, 2), ack, packet("final", 0, 1));
    assert.equal(downloadReport("Reports/A", 1).Bytes, 2);
    assert.deepEqual(clock.output, [1, 2]);
    assert.deepEqual(clock.unsubscribed, ["partial", "no-ack", "final"]);
    assert.deepEqual(clock.sent.filter(item => item.topic === TOPICS.reportPushRequest)
        .map(item => item.Data.PushVoucher), ["v-partial", "v-no-ack", "v-final"]);
});

test("报告推送仍有进展时不按总时长重试，取消时释放订阅", () => {
    clock.replies.push(download("slow"), ack, ...Array(40).fill(null),
        packet("slow", 0, 1), ...Array(40).fill(null), packet("slow", 1, 2));
    downloadReport("Reports/A", 1);
    assert.equal(clock.sent.length, 2);
    clock.replies.push(download("cancel"), ack);
    clock.cancelAt = clock.now + 500;
    assert.throws(() => downloadReport("Reports/B", 2), /Cancelled/);
    assert.deepEqual(clock.unsubscribed, ["slow", "cancel"]);
});

test("清理停止命令无应答时及时返回未知结果，不重复停止", () => {
    assert.throws(() => requestCleanup(TOPICS.planExecuteRequest,
        TOPICS.planExecuteResponse, {OperationType: 1}), /操作结果未知/);
    assert.equal(clock.now, 5000);
    assert.equal(clock.sent.length, 1);
    assert.equal(clock.sent[0].timeout, 5000);
});

test("MQTT 已连接但 EA 尚未订阅时，持续重发同一登记请求直到应答", () => {
    clock.cost = 0;
    clock.replies.push(...Array(32).fill(null), {topic: TOPICS.accessResponse, cost: 5});
    connectEaApi();
    assert.deepEqual(clock.sent.map(item => item.at), [0, 4000, 8000]);
    assert.ok(clock.sent.every(item => item.topic === TOPICS.accessRequest && item.ID === clock.sent[0].ID));
});

test("打开工程和执行 Plan 等待应答期间不因空轮询重发", () => {
    for (const [send, reply] of [
        [TOPICS.projectRequest, TOPICS.projectResponse],
        [TOPICS.planExecuteRequest, TOPICS.planExecuteResponse],
    ]) {
        clock.replies.push(...Array(32).fill(null), {topic: reply, cost: 5, body: {Data: {}}});
        assert.equal(request(send, reply, {}).Code, 0);
    }
    assert.deepEqual(clock.sent.map(item => item.topic), [TOPICS.projectRequest, TOPICS.planExecuteRequest]);
    assert.ok(clock.sent.every(item => item.timeout === HOST_TIMEOUT));
    assert.ok(clock.now >= 16000);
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

const reportEvent = topic => ({topic, cost: 0, payload: new TextEncoder().encode("{}")});
const executor = () => clock.now >= 1000 && clock.now < 3000;

test("执行应答前观察到本轮管理器，收到一条子用例后退出，结束事件缺失时中断", () => {
    const check = watchPlanExecutor(executor, 0);
    clock.replies.push(...Array(8).fill(null), reportEvent(REPORT_TOPICS.caseStop),
        ...Array(8).fill(null), {topic: TOPICS.planExecuteResponse, cost: 1});
    request(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse, {OperationType: 0}, null, null, check);
    assert.throws(() => waitForPlanStop(0, check), error =>
        error.name === "ExecutorExitedError" && error.message.includes("1 条 Case/Stop"));
    assert.ok(clock.now >= 18000 && clock.now < 19000);
    assert.equal(clock.sent.length, 1);
});

test("执行应答和结束事件都缺失时也检测到退出，不重复启动", () => {
    const check = watchPlanExecutor(executor, 0);
    assert.throws(() => request(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse,
        {OperationType: 0}, null, null, check), {name: "ExecutorExitedError"});
    assert.equal(clock.sent.length, 1);
});

test("退出观察期间收到 Run/Stop，等待应答和收尾期间不误报", () => {
    const check = watchPlanExecutor(executor, 0);
    clock.replies.push(...Array(68).fill(null), reportEvent(REPORT_TOPICS.runStop),
        ...Array(12).fill(null), {topic: TOPICS.planExecuteResponse, cost: 1});
    request(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse, {OperationType: 0}, null, null, check);
    waitForPlanStop(0, check);
    assert.ok(clock.now >= 20500);
});

test("未见新管理器、上一轮残留或附加模式不能根据等待时长推断中断", () => {
    for (const probe of [() => false, () => clock.now < 3000, () => null, () => clock.now >= 1000]) {
        clock.now = 0;
        clock.cancelAt = 60000;
        const check = watchPlanExecutor(probe, 0);
        assert.throws(() => waitForPlanStop(0, check), /Cancelled/);
        assert.equal(clock.now, 60000);
    }
});

test("管理器重新出现或查询失败，连续退出观察从头计算", () => {
    const check = watchPlanExecutor(() => {
        if (clock.now === 28000) throw new Error("PROCESS_QUERY_FAILED");
        return executor() || clock.now === 16000;
    }, 0);
    clock.replies.push(...Array(160).fill(null), reportEvent(REPORT_TOPICS.planStop));
    waitForPlanStop(0, check);
    assert.equal(clock.now, 40500);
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
