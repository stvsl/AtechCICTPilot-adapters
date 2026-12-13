import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 只替换宿主接口。真实协议脚本负责登记、重发、解析和处理报告。
const stub = "data:text/javascript," + encodeURIComponent(`
    export const clock = {now: 0, cost: 0, sent: [], replies: []};
    export const monotonicMs = () => clock.now;
    export const sleep = ms => { clock.now += ms; };
    export const option = (key, value) => key === "BusyRetryIntervalMs" ? 100 : value;
    export function info() {}
    export function warning() {}
    export function checkCancelled() {}
    export function resetTimeout() {}
    export function connect() { return {handle: 1}; }
    export function isConnected() { return true; }
    export function subscribe() {}
    export function publish(handle, data, timeout) {
        const {ID} = JSON.parse(new TextDecoder().decode(data.payload));
        clock.sent.push({ID, timeout});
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
    requestWithin, waitForPlanStop,
} = await import("../vcarea_test_adapter/scripts/vcarea/protocol.js");
initializeProtocol();
clock.replies.push({topic: TOPICS.accessResponse, cost: 0});
connectEaApi();
const busy = {topic: TOPICS.projectResponse, cost: 10,
    body: {Code: 1, Msg: "其他接口正在工作"}};
const openProject = ms => request(TOPICS.projectRequest, TOPICS.projectResponse, {}, ms);

test.beforeEach(() => {
    Object.assign(clock, {now: 0, cost: 20, sent: [], replies: []});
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
