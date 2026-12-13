import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
import {resolveSync} from "./support/atech_hooks.mjs";

const host = "data:text/javascript," + encodeURIComponent(`
    export const values = new Map();
    export const events = [];
    export function input(key) {
        const value = values.get(key);
        if (value instanceof Error) throw value;
        return value;
    }
    export function start(caseId, data) { events.push({caseId, ...data}); }
    export function finish(caseId, data) { events.push({caseId, ...data}); }
    export function checkCancelled() {}
    export function isCancelled() { return false; }
    export function checkpoint() {}
    export const clock = { active: 0, real: 0 };
    export function activeTimeMs() { return clock.active; }
    export function sleep(ms) {
        clock.active += ms;
        clock.real += ms + 1000;
    }
`);
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier.startsWith("@atech/utils/")) {
            return {url: new URL("../../runtime/language/javascript/src/client_utils/"
                + specifier.slice("@atech/utils/".length), import.meta.url).href,
                shortCircuit: true};
        }
        if (specifier.startsWith("@atech/")) return {url: host, shortCircuit: true};
        return resolveSync(specifier, context, nextResolve);
    }
});
const {values, events, clock} = await import(host);
const {requiredChoices} = await import("@atech/utils/input.js");
const {CaseResults} = await import("@atech/utils/results.js");
const {Poller} = await import("@atech/utils/wait.js");

test("报告选项保留宿主读取错误，按插件规则校验并去重", () => {
    const failure = new Error("读取失败 input://missing");
    values.set("bad", failure);
    assert.throws(() => requiredChoices("bad", ["PDF"]), error => error === failure);
    values.set("types", "");
    assert.throws(() => requiredChoices("types", ["PDF"]), /必须选择/);
    values.set("types", " PDF, HTML, PDF ");
    assert.deepEqual(requiredChoices("types", ["HTML", "PDF"]), ["PDF", "HTML"]);
    assert.throws(() => requiredChoices("types", ["HTML"]), /PDF/);
});

test("相同用例 ID 按配置隔离，未判定不计通过，限制明细不影响统计", () => {
    const results = new CaseResults(1);
    assert.throws(() => results.finish("a", "1", "x", "passed"), /尚未启动/);
    for (const status of ["failed", "none", "passed"]) {
        results.start(status, "1");
        assert.equal(results.finish(status, "1", "x", status), true);
        assert.equal(results.finish(status, "1", "x", status), false);
    }
    const {cases, ...summary} = results.summary;
    assert.deepEqual(summary, {total: 2, passed: 1, failed: 1});
    assert.equal(cases.length, 1);
    assert.equal(events.length, 6);
});

test("用例工具只上报开始和结果，由客户端计算耗时", () => {
    const results = new CaseResults();
    results.start("a", "1");
    results.finish("a", "1", "A", "passed");
    assert.equal("durationMs" in events.at(-1), false);
    assert.equal("durationMs" in results.summary.cases[0], false);
});

test("零预算只探测一次，致命错误不重试", async () => {
    let calls = 0;
    const poller = new Poller({isFatal: error => error.fatal});
    await assert.rejects(poller.until(() => ++calls === 3, {timeoutMs: 0}), {code:"WAIT_TIMEOUT"});
    await assert.rejects(poller.until(() => {
        ++calls;
        throw Object.assign(new Error("fatal"), {fatal:true});
    }, {timeoutMs: 1000, retryOnError: () => true}), /fatal/);
    assert.equal(calls, 2);
});

test("等待期间的暂停不消耗探测预算", async () => {
    clock.active = clock.real = 0;
    let attempts = 0;
    const poller = new Poller();
    const result = await poller.until(() => ++attempts === 3, {timeoutMs: 1000});
    assert.equal(result, true);
    assert.equal(clock.active, 500);
    assert.equal(clock.real, 2500);
});

test("宿主取消和硬超时不能被探测重试吞掉", async () => {
    const poller = new Poller();
    for (const code of ["CANCELLED", "TIMEOUT"]) {
        let attempts = 0;
        await assert.rejects(poller.until(() => {
            attempts++;
            throw Object.assign(new Error(code), {code});
        }, {timeoutMs: 1000, retryOnError: () => true}), {code});
        assert.equal(attempts, 1);
    }
});

test("VCarDAS RPC 在发送和接收之间共享同一个连续预算", async () => {
    const {RpcConnection} = await import("../vcardas_bootloader_adapter/scripts/vcardas/rpc.js");
    let now = 100;
    let received;
    let closed = 0;
    let sendDuration = 35;
    const connection = new RpcConnection({
        taskApi: {monotonicMs: () => now},
        websocketApi: {
            connect: () => ({handle: 1}),
            close: () => { closed++; },
            sendText: () => { now += sendDuration; },
            receive: (_, remaining) => {
                received = remaining;
                return {type: "text", text: '{"Success":true,"Result":"ok"}'};
            }
        }
    });
    connection.open();
    assert.equal(connection.call("ApplicationStatus", [], 50), "ok");
    assert.equal(received, 15);
    sendDuration = 50;
    received = undefined;
    assert.throws(() => connection.call("ApplicationStatus", [], 50), /RPC 超时/);
    assert.equal(received, undefined);
    assert.equal(closed, 1);
});
