import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
import {resolveSync} from "./support/atech_hooks.mjs";

const host = "data:text/javascript," + encodeURIComponent(`
    export const values = new Map();
    export const events = [];
    export function optionalRequirement(key) { return values.get(key); }
    export function readText(uri) { throw new Error("读取失败 " + uri); }
    export function start(caseId, data) { events.push({caseId, ...data}); }
    export function finish(caseId, data) { events.push({caseId, ...data}); }
    export function checkCancelled() {}
    export function isCancelled() { return false; }
    export function checkpoint() {}
    export function delay() {}
`);
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier.startsWith("@atech/")) return {url: host, shortCircuit: true};
        return resolveSync(specifier, context, nextResolve);
    }
});
const {values, events} = await import(host);
const {optionalRequirementText, requiredChoices} = await import("@utils/input.js");
const {CaseResults} = await import("@utils/results.js");
const {Poller} = await import("@utils/wait.js");

test("可选绑定只对缺省返回空值，损坏的 URI 保留原错误", () => {
    assert.equal(optionalRequirementText("missing"), "");
    values.set("bad", "input://missing");
    assert.throws(() => optionalRequirementText("bad"), /读取失败/);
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

test("调试检查点未返回时长也会超时，致命错误不重试", async () => {
    let calls = 0;
    const poller = new Poller({isFatal: error => error.fatal});
    await assert.rejects(poller.until(() => ++calls === 3, {timeoutMs: 0}), {code:"WAIT_TIMEOUT"});
    await assert.rejects(poller.until(() => {
        ++calls;
        throw Object.assign(new Error("fatal"), {fatal:true});
    }, {timeoutMs: 1000, retryOnError: () => true}), /fatal/);
    assert.equal(calls, 2);
});
