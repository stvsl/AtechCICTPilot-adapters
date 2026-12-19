import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 只替换宿主接口。真实协议脚本负责登记、重发、解析和处理报告。
const stub = "data:text/javascript," + encodeURIComponent(`
    export const clock = {now: 0, cost: 0, sent: [], replies: [], logs: []};
    export const monotonicMs = () => clock.now;
    export const activeTimeMs = monotonicMs;
    export const sleep = ms => { clock.now += ms; };
    export const option = (key, value) => key === "BusyRetryIntervalMs" ? 100 : value;
    export function info(message) { clock.logs.push(message); }
    export function warning(message) { clock.logs.push(message); }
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
        if (reply.cost > timeout) throw new Error("应答超出测试设定的接收时限");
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
const {clock, monotonicMs} = await import(stub);
const {deadline} = await import("@atech/utils/time.js");
const {
    TOPICS, REPORT_TOPICS, initializeProtocol, connectEaApi, request,
    requestWithin, waitForPlanStop, waitForProjectConfigurations, waitForProjectPlans,
    configureProjectConfiguration, reportEventCount, watchPlanExecutor,
} = await import("../vcarea_test_adapter/scripts/vcarea/protocol.js");
initializeProtocol();
clock.replies.push({topic: TOPICS.accessResponse, cost: 0});
connectEaApi();
const busy = {topic: TOPICS.projectResponse, cost: 10,
    body: {Code: 1, Msg: "其他接口正在工作"}};
const openProject = ms => request(TOPICS.projectRequest, TOPICS.projectResponse, {}, ms);

test.beforeEach(() => {
    Object.assign(clock, {now: 0, cost: 20, sent: [], replies: [], logs: []});
});

test("首次发送和接收共用预算，零预算不发送", () => {
    assert.throws(() => openProject(0), {name: "ProtocolResponseTimeoutError"});
    assert.equal(clock.sent.length, 0);
    assert.throws(() => openProject(70), {name: "ProtocolResponseTimeoutError"});
    assert.equal(clock.now, 70);
});

test("遇忙后先等待，窗口耗尽不重发，保留拒绝原因", () => {
    clock.replies.push(busy);
    assert.throws(() => openProject(80), {name: "VcareaBusyError"});
    assert.equal(clock.sent.length, 1);
    assert.equal(clock.now, 80);
});

test("忙重试复用请求 ID，发布时限按剩余量裁剪", () => {
    clock.replies.push(busy, {topic: TOPICS.projectResponse, cost: 5});
    assert.equal(openProject(180).Code, 0);
    assert.deepEqual(clock.sent.map(x => x.timeout), [180, 50]);
    assert.equal(clock.sent[0].ID, clock.sent[1].ID);
    assert.equal(clock.now, 155);
});

test("等待应答时的 Case/Stop 只续期一次，不能当作 Plan 结束", () => {
    const budget = deadline(100, monotonicMs);
    clock.replies.push({topic: REPORT_TOPICS.caseStop, cost: 50},
        {topic: TOPICS.planExecuteResponse, cost: 60});
    requestWithin(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse,
        {OperationType: 0}, budget);
    assert.throws(() => waitForPlanStop(0, budget), /未收到 Plan/);
    assert.equal(clock.now, 170);
});

test("收尾的停止请求不会被子用例事件无限续期", () => {
    clock.replies.push({topic: REPORT_TOPICS.caseStop, cost: 50});
    assert.throws(() => request(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse,
        {OperationType: 1}, 100), {name: "ProtocolResponseTimeoutError"});
    assert.equal(clock.now, 100);
});

const brieflyRunning = () => clock.now >= 1000 && clock.now < 2000;

test("执行应答后只有一条 Case/Stop，管理器连续退出 15 秒时报中断", () => {
    const start = reportEventCount();
    const budget = deadline(60000, monotonicMs);
    const check = watchPlanExecutor(brieflyRunning);
    clock.replies.push({topic: REPORT_TOPICS.caseStop, cost: 100},
        {topic: TOPICS.planExecuteResponse, cost: 130});
    requestWithin(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse,
        {OperationType: 0}, budget, null, null, check);
    assert.throws(() => waitForPlanStop(start, budget, check), {
        name: "ExecutorExitedError", message: /仅收到 1 条 Case\/Stop/,
    });
    assert.equal(clock.now, 17000);
    assert.equal(clock.sent.length, 1);
});

test("等待执行应答时管理器也可能已经退出，不能等满整个计划超时", () => {
    const check = watchPlanExecutor(brieflyRunning);
    assert.throws(() => requestWithin(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse,
        {OperationType: 0}, deadline(60000, monotonicMs), null, null, check),
        {name: "ExecutorExitedError"});
    assert.equal(clock.now, 17020);
});

test("退出宽限期内收到 Plan/Stop 或 Run/Stop 时正常收尾", () => {
    for (const topic of [REPORT_TOPICS.planStop, REPORT_TOPICS.runStop]) {
        clock.now = 0;
        const check = watchPlanExecutor(brieflyRunning);
        const budget = deadline(60000, monotonicMs);
        clock.replies.push({topic: TOPICS.planExecuteResponse, cost: 10});
        requestWithin(TOPICS.planExecuteRequest, TOPICS.planExecuteResponse,
            {OperationType: 0}, budget, null, null, check);
        clock.now = 1000;
        check(0);
        clock.now = 2000;
        check(0);
        clock.now = 16750;
        clock.replies.push({topic, cost: 200});
        waitForPlanStop(reportEventCount(), budget, check);
        assert.equal(clock.now, 17450);
    }
});

test("既有管理器退出或无法观察时保留协议截止时间，每 30 秒报告进度", () => {
    for (const probe of [() => clock.now < 1000, () => null, () => false]) {
        clock.now = 0;
        clock.logs = [];
        assert.throws(() => waitForPlanStop(reportEventCount(), deadline(61000, monotonicMs),
            watchPlanExecutor(probe)), /未收到 Plan/);
        assert.equal(clock.now, 61000);
        assert.equal(clock.logs.filter(message => message.includes("正在等待 Plan/Stop")).length, 2);
    }
});

test("管理器恢复运行或进程查询失败都打断连续退出计时", () => {
    const check = watchPlanExecutor(() => {
        if (clock.now === 15000) throw new Error("查询失败");
        return brieflyRunning() || clock.now === 30000;
    });
    assert.throws(() => waitForPlanStop(reportEventCount(), deadline(60000, monotonicMs), check),
        {name: "ExecutorExitedError"});
    assert.equal(clock.now, 46000);
    assert.equal(clock.logs.filter(message => message.includes("查询失败")).length, 1);
});

const configurations = (name = "Test") => ({
    topic: TOPICS.configurationsResponse, cost: 9,
    body: {Data: [{Path: "Configurations/" + name + ".tcf"}, {Path: "Configurations/Bench.tbf"}]},
});

test("打开工程后 9 ms 即能读到配置，必须跨过后台恢复窗口再设置 TCF 和 TBF", () => {
    clock.cost = 0;
    clock.replies.push(...Array.from({length: 11}, () => configurations()),
        {topic: TOPICS.settingResponse, cost: 10}, {topic: TOPICS.settingResponse, cost: 20},
        {topic: TOPICS.plansResponse, cost: 5, body: {Data: [{Path: "Plans/A.plan"}]}});
    const ready = waitForProjectConfigurations(120000, 500);
    assert.ok(ready.WaitedMs >= 5009);
    for (const [index, entry] of ready.Configurations.entries()) {
        configureProjectConfiguration(index, entry.Path, true, 1000);
    }
    assert.equal(waitForProjectPlans(1000, 500).Plans[0].Path, "Plans/A.plan");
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
    const ready = waitForProjectConfigurations(2000, 100, 200);
    assert.equal(ready.Configurations[0].Path, "Configurations/Test.tcf");
    assert.equal(clock.replies.length, 0);
    assert.equal(clock.sent.length, 9);
});

test("配置未稳定时按原截止时间退出，清理探测无需再等稳定窗口", () => {
    clock.cost = 0;
    clock.replies.push(configurations(), configurations(), configurations());
    assert.throws(() => waitForProjectConfigurations(200, 100), /稳定/);
    assert.equal(clock.now, 200);
    assert.equal(clock.sent.length, 2);
    assert.equal(waitForProjectConfigurations(100, 100, 0).WaitedMs, 9);
});

test("设置配置的 UI 线程异常保留错误并终止，不重发可能已生效的请求", () => {
    clock.replies.push({topic: TOPICS.settingResponse, cost: 1, body: {
        Code: 4, Msg: "An error occurred while dispatching a call to the UI Thread-- at SettingConfigurationApiCommand.Run"
    }});
    assert.throws(() => configureProjectConfiguration(0, "Test.tcf", true, 10000), error =>
        error.responseCode === 4 && error.message.includes("TCF") && error.message.includes("UI Thread"));
    assert.equal(clock.sent.length, 1);
});
