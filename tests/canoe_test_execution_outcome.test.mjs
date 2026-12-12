/* 用内存中的 CANoe 判定驱动真实工程执行、轮询、汇总和收尾。 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const entryUrl = new URL("../canoe_test_adapter/scripts/canoe_test.js", import.meta.url).href;
const runtimeStub = "data:text/javascript," + encodeURIComponent(`
    export const events = {};
    export function device() { return "19"; }
    export function id() { return "fixture"; }
    export function setPauseHandlers() {}
    export function info() {}
    export function addStage() {}
    export function publish() {}
    export function exists() { return false; }
    export function error(message) { events.errors.push(message); }
    export function warning(message) { events.errors.push(message); }
    export function checkpoint() { return 0; }
    export function isCancelled() { return false; }
    export function checkCancelled() {}
    export function resetTimeout() {}
    export function delay() {
        if (++events.polls > 5) throw new Error("Timed out waiting for verdict");
    }
    export function start() {}
    export function finish(nodeId, data) { events.rows.push({nodeId, ...data}); }
    export function progress(value) { events.progress.push(value); }
    export function reportResult(result) { events.report = result; }
    export function writeText(uri, text) { events.summary = JSON.parse(text); }
`);

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier.startsWith("@atech/")) {
            return { url: runtimeStub, shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        const loaded = nextLoad(url, context);
        if (url !== entryUrl) {
            return loaded;
        }
        // 仅在测试装载时替换工程打开、配置和测量启动，跳过真实设备操作。
        return { ...loaded, source: loaded.source + `
            export function prepareFixture(plans) {
                configurationPlans = plans.map((plan, index) => ({
                    configuration: index + ".cfg", configId: "cfg" + index, testCaseNames: []
                }));
                projectOutcomes = [];
                summaryPublished = false;
                structuredResultsReported = false;
                canoe.validateProjectVersion = () => {};
                startMeasurement = async () => {};
                configure = async () => {
                    const plan = plans[activeProject.Index - 1];
                    testMode = plan.mode || "vtest";
                    const target = {
                        get: (key) => key === "Name" ? "unit" : false,
                        set() {},
                        call(method) {
                            if (method === "Start" && plan.startError) throw new Error(plan.startError);
                        }
                    };
                    if (testMode === "communication") {
                        activeCommunicationModules = [target];
                    } else {
                        testConfiguration = target;
                    }
                    selectedTestCases = plan.verdicts.map((verdict, index) => ({
                        id: "c" + index, nodeId: "case" + index, name: "case" + index,
                        testUnit: "unit", object: {get: () => verdict}
                    }));
                    expectedResultCount = selectedTestCases.length;
                    if (plan.missingReport) addGeneratedReport("HTML", "workspace://missing.html");
                };
            }
        ` };
    }
});

const { events } = await import(runtimeStub);
const adapter = await import(entryUrl);

test.beforeEach(() => {
    Object.assign(events, { errors: [], rows: [], progress: [], polls: 0, report: null, summary: null });
});

async function runProjects(...plans) {
    adapter.prepareFixture(plans);
    adapter.beginExecution();
    for (const index of plans.keys()) {
        await adapter.executeProject(index);
    }
}

test("两个工程含 error 和 fail 时正常汇总到 100%，保留原始判定和失败统计", async () => {
    await runProjects({ verdicts: ["error", 1] }, { mode: "communication", verdicts: ["fail", 3] });
    adapter.summarizeExecution();
    assert.equal(events.progress.at(-1), 100);
    await adapter.collectArtifacts();
    assert.equal(events.progress.at(-1), 100);
    assert.deepEqual(events.errors, []);
    assert.equal(events.summary.Completed, true);
    assert.equal(events.summary.Passed, false);
    assert.deepEqual(events.summary.Projects.map((project) => project.Status), ["passed", "passed"]);
    assert.deepEqual(events.summary.ExecutionErrors, []);
    assert.deepEqual(events.summary.Results.map((row) => row.verdict), ["error", "1", "fail", "3"]);
    assert.deepEqual(events.rows.map((row) => row.result), ["failed", "passed", "failed", "failed"]);
    const { cases, ...counts } = events.report;
    assert.deepEqual(counts, { total: 4, passed: 1, failed: 3 });
    assert.deepEqual(cases.map((row) => row.message), ["error", "1", "fail", "3"]);
    assert.deepEqual(cases.map((row) => row.result), events.rows.map((row) => row.result));
});

test("前一个工程唯一用例未通过时，最后一个工程通过也不能覆盖测试判定", async () => {
    await runProjects({ verdicts: [2] }, { verdicts: [1] });
    adapter.summarizeExecution();
    assert.equal(events.summary.Completed, true);
    assert.equal(events.summary.Passed, false);
    assert.equal(events.progress.at(-1), 100);
});

test("所有用例通过时摘要仍为通过", async () => {
    await runProjects({ verdicts: [1, "pass"] });
    adapter.summarizeExecution();
    assert.equal(events.summary.Passed, true);
    assert.equal(events.progress.at(-1), 100);
});

test("唯一用例为 error 时正常完成，失败计数为一", async () => {
    await runProjects({ verdicts: ["error"] });
    adapter.summarizeExecution();
    await adapter.collectArtifacts();
    assert.equal(events.progress.at(-1), 100);
    assert.deepEqual(events.errors, []);
    assert.equal(events.summary.Passed, false);
    assert.equal(events.report.passed, 0);
    assert.equal(events.report.failed, 1);
});

test("计划中的工程未执行时不允许汇总为成功", async () => {
    adapter.prepareFixture([{ verdicts: [1] }, { verdicts: [1] }]);
    adapter.beginExecution();
    await adapter.executeProject(0);
    assert.throws(adapter.summarizeExecution, /尚有工程未执行/);
    assert.equal(events.summary.Completed, false);
    assert.equal(events.summary.Passed, false);
});

test("用例已完成但 HTML 报告缺失时，汇总只报告产物错误", async () => {
    await runProjects({ verdicts: ["error"], missingReport: true });
    assert.throws(adapter.summarizeExecution, /Requested CANoe HTML report is missing/);
    assert.equal(events.summary.Completed, true);
    assert.equal(events.summary.Passed, false);
    assert.deepEqual(events.summary.ExecutionErrors, []);
    assert.equal(events.summary.Projects[0].Status, "failed");
});

test("测试启动异常仍使任务失败", async () => {
    await runProjects({ verdicts: [1], startError: "Start failed" });
    assert.throws(adapter.summarizeExecution, /Start failed/);
    assert.equal(events.summary.Completed, false);
    assert.deepEqual(events.summary.ExecutionErrors, ["Start failed"]);
});

test("部分用例尚无判定且轮询超时时保留已完成用例并报告中断", async () => {
    await runProjects({ verdicts: ["error", 0] });
    assert.throws(adapter.summarizeExecution, /Timed out waiting for verdict/);
    await adapter.collectArtifacts();
    assert.equal(events.summary.Completed, false);
    assert.equal(events.summary.Passed, false);
    assert.match(events.summary.ExecutionErrors[0], /interrupted/);
    assert.equal(events.report.total, 1);
    assert.equal(events.report.failed, 1);
});
