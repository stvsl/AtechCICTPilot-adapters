import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { resolveSync } from "./support/atech_hooks.mjs";
import { fixture, reset } from "./support/local_project_stub.mjs";

const stub = new URL("./support/local_project_stub.mjs", import.meta.url).href;
const canoeUrl = new URL("../canoe_test_adapter/scripts/canoe_test.js", import.meta.url).href;
registerHooks({
    resolve(specifier, context, next) {
        if (specifier.startsWith("@atech/") && !specifier.startsWith("@atech/utils/")) {
            return {url: stub, shortCircuit: true};
        }
        return resolveSync(specifier, context, next);
    },
    load(url, context, next) {
        const module = next(url, context);
        if (url !== canoeUrl) return module;
        // 只在测试导出内部入口，保留原脚本的真实解析、报告比对和发布逻辑。
        return {...module, source: module.source + `
            export function baseline() {
                batch.currentReportPrefix = "test";
                batch.reportFileTracker = new ReportFileTracker(reportFileSnapshot(null, true));
            }
            export function collect() {
                for (let i = 0; i < CANOE_REPORT_STABLE_OBSERVATIONS; i++) {
                    registerNativeReports(stableNativeReportUris());
                }
                publishSelectedReports();
            }
        `};
    }
});

const canoe = await import(canoeUrl);
const hello = await import("../hello_world_adapter/scripts/hello_world.js");
const vcarea = await import("../vcarea_test_adapter/scripts/vcarea_test.js");
const canoeScan = await import("../canoe_test_adapter/scripts/offline_cases.js");
const helloScan = await import("../hello_world_adapter/scripts/offline_cases.js");
const vcareaScan = await import("../vcarea_test_adapter/scripts/offline_cases.js");

const canoeFiles = () => new Map([
    ["test.cfg", [";CANoe Version |1|19|0|",
        "VCaplTestNode 7 Begin_Of_Object",
        '  <VFileName V9 QL> 1 "linked.vxt"',
        "End_Of_Object VCaplTestNode 7"].join("\n")],
    ["linked.vxt", '<testmodule ident="TM"><testcase ident="CASE_1"/></testmodule>'],
    ["reports/old.xml", "old"]
]);
const vcareaFiles = () => new Map([
    ["example.hlt", ""], ["nested/A.plan", ""], ["Reports/A/old.pdf", "old"]
]);

for (const [field, provider, files, name] of [
    ["CANOE_PROJECT", canoeScan, canoeFiles, "CANoe"],
    ["CANOE_PROJECT", helloScan, canoeFiles, "Hello World"],
    ["VCAR_EA_PROJECT", vcareaScan, vcareaFiles, "VCarEA"]
]) {
    test(name + " 扫描原工程和 ZIP 返回相同的非空 V2 树，全程不获取原生路径", () => {
        const scan = archive => {
            const root = "input://" + field + (archive ? "/project.zip" : "");
            reset(root, files(), archive);
            const tree = provider.provideCases({files: {[field]: root}, devices: {CANOE_VERSION: "19"}});
            assert.equal(tree.version, 2);
            assert.match(JSON.stringify(tree.nodes), name === "VCarEA" ? /A[.]plan/ : /CASE_1/);
            assert.equal(fixture.extractions.length, archive ? 1 : 0);
            assert.deepEqual(fixture.native, []);
            return tree;
        };
        assert.deepEqual(scan(false), scan(true));
    });
}

for (const archive of [false, true]) {
    const source = archive ? "ZIP" : "本机目录";
    test("Hello World 从准备到清理都不改变原工程，输入为" + source, async () => {
        reset("input://CANOE_PROJECT" + (archive ? "/project.zip" : ""), canoeFiles(), archive);
        fixture.scanning = false;
        await hello.prepareWorkspace();
        await hello.validateInput("input://TEST_CASE_DURATION_MS");
        await hello.helloWorld();
        await hello.verifyResult();
        await hello.publishReport();
        await hello.cleanup();
        assert.equal(fixture.summary.cases[0].name, "CASE_1");
        assert.equal(fixture.extractions.length, archive ? 1 : 0);
        assert.equal([...fixture.outputs.keys()].filter(uri => uri.startsWith("artifact://")).length, 3);
        assert.ok(JSON.parse(fixture.outputs.get("workspace://hello-world/cleanup.json")).executionRecorded);
        assert.deepEqual(fixture.entries, canoeFiles());
    });

    test("CANoe 发布稳定的新报告并跳过旧报告，输入为" + source, async () => {
        const root = "input://CANOE_PROJECT" + (archive ? "/project.zip" : "");
        reset(root, canoeFiles(), archive);
        fixture.scanning = false;
        await canoe.prepare(root);
        assert.equal(fixture.extractions.length, archive ? 1 : 0);
        canoe.baseline();
        canoe.collect();
        assert.equal(fixture.outputs.size, 0);
        fixture.entries.set("reports/new.xml", "new");
        canoe.collect();
        assert.deepEqual([...fixture.outputs.values()], [fixture.base + "/reports/new.xml"]);
    });

    test("VCarEA 执行从授权根解析 .hlt，清理不操作工程文件，输入为" + source, () => {
        const root = "input://VCAR_EA_PROJECT" + (archive ? "/project.zip" : "");
        reset(root, vcareaFiles(), archive);
        fixture.scanning = false;
        vcarea.prepare(root);
        assert.equal(fixture.extractions.length, archive ? 1 : 0);
        assert.ok(fixture.native.includes(fixture.base + "/example.hlt"));
        if (!archive) {
            assert.equal(vcarea.waitForReportRendered("C:/elsewhere"), false);
            assert.equal(vcarea.waitForReportRendered("C:/bench/prj/Reports/A"), false);
            fixture.entries.set("Reports/A/new.pdf", "new");
            assert.equal(vcarea.waitForReportRendered("C:/bench/prj/Reports/A"), false);
            fixture.entries.set("Reports/A/old.pdf", "updated");
            assert.equal(vcarea.waitForReportRendered("C:/bench/prj/Reports/A"), true);
        }
        vcarea.cleanup();
        assert.equal(fixture.outputs.size, 0);
    });
}

test("CANoe 原地运行拒绝缺失的报告基线", async () => {
    reset("input://CANOE_PROJECT", canoeFiles());
    fixture.scanning = false;
    await canoe.prepare(fixture.root);
    fixture.failList = true;
    assert.throws(() => canoe.baseline(), /基线读取失败/);
});
