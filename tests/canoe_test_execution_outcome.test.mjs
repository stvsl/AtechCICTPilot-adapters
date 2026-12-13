import { resolveSync } from "./support/atech_hooks.mjs";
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
    export function activeTimeMs() { return events.polls * 250; }
    export const monotonicMs = activeTimeMs;
    export function sleep() {
        if (++events.polls > 5) throw new Error("Timed out waiting for verdict");
    }
    export function start(nodeId) {
        events.starts.push(nodeId);
        events.sequence.push("start " + nodeId);
    }
    export function finish(nodeId, data) {
        events.rows.push({nodeId, ...data});
        events.sequence.push(data.result + " " + nodeId);
    }
    export function progress(value) { events.progress.push(value); }
    export function reportResult(result) { events.report = result; }
    export function writeText(uri, text) { events.summary = JSON.parse(text); }
`);

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier.startsWith("@atech/utils/")) {
            return resolveSync(specifier, context, nextResolve);
        }
        if (specifier.startsWith("@atech/")) {
            return { url: runtimeStub, shortCircuit: true };
        }
        return resolveSync(specifier, context, nextResolve);
    },
    load(url, context, nextLoad) {
        const loaded = nextLoad(url, context);
        if (url !== entryUrl) {
            return loaded;
        }
        // 仅在测试装载时替换工程打开、配置和测量启动，跳过真实设备操作。
        return { ...loaded, source: loaded.source + `
            export function prepareFixture(plans) {
                run = createRunState();
                run.configurationPlans = plans.map((plan, index) => ({
                    configuration: index + ".cfg", configId: "cfg" + index, testCaseNames: []
                }));
                run.projectOutcomes = [];
                run.summaryPublished = false;
                run.structuredResultsReported = false;
                canoe.validateProjectVersion = () => {};
                startMeasurement = async () => {};
                configure = async () => {
                    const plan = plans[batch.activeProject.Index - 1];
                    batch.testMode = plan.mode || "vtest";
                    const target = {
                        get: (key) => key === "Name" ? "unit" : false,
                        set() {},
                        call(method) {
                            if (method === "Start" && plan.startError) throw new Error(plan.startError);
                            if (method === "Stop" && plan.stopError) throw new Error(plan.stopError);
                        }
                    };
                    if (batch.testMode === "communication") {
                        batch.activeCommunicationModules = [target];
                    } else {
                        batch.testConfiguration = target;
                    }
                    batch.selectedTestCases = plan.verdicts.map((verdict, index) => ({
                        id: "c" + index, nodeId: "case" + index, name: "case" + index,
                        testUnit: "unit", owner: target, object: {get: () => typeof verdict === "function" ? verdict() : verdict}
                    }));
                    if (plan.twoModules) {
                        const second = { ...target, call(method) {
                            if (method === "Start") throw new Error("second failed");
                        }};
                        batch.activeCommunicationModules.push(second);
                        batch.selectedTestCases[1].owner = second;
                    }
                    batch.expectedResultCount = batch.selectedTestCases.length;
                    if (plan.missingReport) addGeneratedReport("HTML", "workspace://missing.html");
                };
            }
        ` };
    }
});

const { events } = await import(runtimeStub);
const adapter = await import(entryUrl);

test.beforeEach(() => {
    Object.assign(events, { errors: [], starts: [], sequence: [], rows: [], progress: [], polls: 0, report: null, summary: null });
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
    assert.throws(adapter.summarizeExecution, /缺少请求的 CANoe HTML 报告/);
    assert.equal(events.summary.Completed, true);
    assert.equal(events.summary.Passed, false);
    assert.deepEqual(events.summary.ExecutionErrors, []);
    assert.equal(events.summary.Projects[0].Status, "failed");
});

test("测试启动异常仍使任务失败", async () => {
    await runProjects({ verdicts: [1], startError: "Start failed" });
    assert.throws(adapter.summarizeExecution, /Start failed/);
    assert.deepEqual(events.starts, []);
    assert.deepEqual(events.rows, []);
    assert.equal(events.summary.Completed, false);
    assert.deepEqual(events.summary.ExecutionErrors, ["Start failed"]);
});

test("部分用例尚无判定且轮询超时时保留已完成用例并报告中断", async () => {
    await runProjects({ verdicts: ["error", 0] });
    assert.throws(adapter.summarizeExecution, /Timed out waiting for verdict/);
    await adapter.collectArtifacts();
    assert.equal(events.summary.Completed, false);
    assert.equal(events.summary.Passed, false);
    assert.match(events.summary.ExecutionErrors[0], /执行已中断/);
    assert.equal(events.report.total, 1);
    assert.equal(events.report.failed, 1);
});

test("同名模块逐个启动，第二个启动失败时不读取旧判定", async () => {
    await runProjects({mode: "communication", twoModules: true, verdicts: [1, "error"]});
    assert.throws(adapter.summarizeExecution, /second failed/);
    assert.deepEqual(events.starts, ["case0"]);
    assert.deepEqual(events.rows.map(row => row.nodeId), ["case0"]);
});

test("各批次按比例推进，收尾后才达到百分之百", async () => {
    await runProjects({verdicts: [1, "fail"]}, {mode: "communication", verdicts: ["error"]});
    assert.equal(events.progress.at(-1), 95);
    assert.ok(events.progress.includes(52));
    adapter.summarizeExecution();
    assert.equal(events.progress.at(-1), 100);
    assert.deepEqual(events.progress, events.progress.slice().sort((a,b) => a-b));
});

for (const mode of ["communication", "vtest"]) {
    test(mode + " 同一批用例串行上报，取得前一条判定才开始下一条", async () => {
        let first = 0;
        let second = 0;
        await runProjects({mode, verdicts: [
            () => {
                assert.deepEqual(events.sequence, ["start case0"]);
                return ++first === 3 ? "error" : 0;
            },
            () => {
                assert.deepEqual(events.sequence, ["start case0", "failed case0", "start case1"]);
                return ++second === 2 ? 1 : 0;
            }
        ]});
        adapter.summarizeExecution();
        assert.equal(first, 3);
        assert.equal(second, 2);
        assert.deepEqual(events.sequence, ["start case0", "failed case0", "start case1", "passed case1"]);
        assert.equal(events.progress.at(-1), 100);
    });
}

test("中断后清除未判定的执行中标记，不启动后续待执行用例", async () => {
    await runProjects({ mode: "communication", verdicts: [0, 0] }, { verdicts: [1] });
    assert.throws(adapter.summarizeExecution, /执行已中断/);
    assert.deepEqual(events.sequence, ["start case0", "none case0", "start case0", "passed case0"]);
    assert.equal(events.summary.Results.length, 1);
});

test("Stop 失败也不能把上一批的执行标记带到下一批", async () => {
    await runProjects({verdicts: [0, 0], stopError: "Stop failed"}, {verdicts: [1]});
    assert.throws(adapter.summarizeExecution, /Stop failed/);
    assert.deepEqual(events.sequence, ["start case0", "none case0", "start case0", "passed case0"]);
    assert.equal(events.summary.Results.length, 1);
});
