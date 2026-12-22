import assert from "node:assert/strict";
import fs from "node:fs";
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
            fixture.entries.set("Reports/A/new.pdf", "new");
            fixture.entries.set("Reports/A/old.pdf", "updated");
            assert.equal(vcarea.waitForReportRendered("C:/bench/prj/Reports/A"), true);
        }
        vcarea.cleanup();
        const summary = "artifact://vcarea-test/execution-result.json";
        assert.deepEqual([...fixture.outputs.keys()], [summary]);
        assert.equal(JSON.parse(fixture.outputs.get(summary)).Status, "not_started");
    });
}

test("CANoe 原地运行拒绝缺失的报告基线", async () => {
    reset("input://CANOE_PROJECT", canoeFiles());
    fixture.scanning = false;
    await canoe.prepare(fixture.root);
    fixture.failList = true;
    assert.throws(() => canoe.baseline(), /基线读取失败/);
});

function manifest(adapter) {
    return JSON.parse(fs.readFileSync(new URL(`../${adapter}/PackageInfo.json`, import.meta.url), "utf8"));
}

const localRoot = "input://CANOE_PROJECT";
const localInput = {files: {CANOE_PROJECT: localRoot}, devices: {CANOE_VERSION: "19"}};
const canoeManifest = manifest("canoe_test_adapter");
const helloManifest = manifest("hello_world_adapter");
const vcareaManifest = manifest("vcarea_test_adapter");

test("VCarEA 自检只声明一个启动程序，默认路径与安装布局一致", async () => {
    const {resolveInstallation} = await import("../vcarea_test_adapter/scripts/vcarea/vcarea_utils.js");
    assert.deepEqual(vcareaManifest.Permissions.CLI.Executables, [{
        Id: "VCarEA",
        DeviceProperty: "VCAR_EA_SOFTWARE_PATH",
        DefaultPath: resolveInstallation("").ExecutablePath,
    }]);
    const custom = "D:/Tools/EA/VCarEA.exe";
    assert.equal(resolveInstallation(custom).ExecutablePath, custom);
});

test("三款插件保留旧工程入口，CANoe 和 Hello 共用同一发现规则", () => {
    const rules = canoeManifest.LocalProjectDiscovery;
    assert.deepEqual(helloManifest.LocalProjectDiscovery, rules);
    for (const marker of ["canoe.json", "*.cfg", "01_ProjectCfg/*.cfg", "project/*.cfg",
        "cfg/*.cfg", "proj/*.cfg", "pkg/*.cfg", "pkg/canoe.json"]) {
        assert.ok(rules.markers.includes(marker), marker);
    }
    assert.deepEqual(rules.ignoreDirectories, ["07_Report"]);
    assert.deepEqual(vcareaManifest.LocalProjectDiscovery.markers, ["*.hlt", "*.plan", "plans/*.plan"]);
});

for (const [name, provider, info] of [
    ["CANoe", canoeScan, canoeManifest],
    ["Hello World", helloScan, helloManifest]
]) {
    async function prepareLocal() {
        fixture.scanning = false;
        if (provider === canoeScan) return canoe.prepare(localRoot);
        await hello.prepareWorkspace();
        return hello.validateInput("input://TEST_CASE_DURATION_MS");
    }

    test(name + " 识别嵌套配置和同级模块，扫描与执行仅跳过根报告目录", async () => {
        const files = canoeFiles();
        const config = files.get("test.cfg");
        files.delete("test.cfg");
        files.delete("reports/old.xml");
        files.set("01_ProjectCfg/a.CFG", config.replace("linked.vxt", "../linked.vxt"));
        files.set("08_TestLog/07_Report/b.cfg", config.replace("linked.vxt", "../../linked.vxt"));
        files.set("07_rEPOrt/canoe.json", "无效的历史清单");
        files.set("07_rEPOrt/obsolete.cfg", "过期配置");
        reset(localRoot, files, false, info);
        const tree = provider.provideCases(localInput);
        assert.deepEqual(tree.nodes.map(node => node.name), ["01_ProjectCfg/a.CFG", "08_TestLog/07_Report/b.cfg"]);
        assert.match(JSON.stringify(tree.nodes[0]), /CASE_1/);
        assert.deepEqual(fixture.native, []);
        const visits = [[localRoot, false], [localRoot + "/08_TestLog", true], [localRoot + "/01_ProjectCfg", true]];
        assert.deepEqual(fixture.listed, visits);
        fixture.listed.length = 0;
        await prepareLocal();
        assert.deepEqual(fixture.listed, visits);
        if (provider === canoeScan) {
            canoe.baseline();
            fixture.entries.set("07_rEPOrt/new.xml", "新报告");
            canoe.collect();
            assert.deepEqual([...fixture.outputs.values()], [localRoot + "/07_rEPOrt/new.xml"]);
        }
    });

    test(name + " 宿主拒绝子目录链接时扫描和执行均失败，不解压、不取本机路径", async () => {
        reset(localRoot, canoeFiles(), false, info);
        fixture.failList = localRoot + "/reports";
        assert.throws(() => provider.provideCases(localInput), /链接或特殊文件/);
        await assert.rejects(prepareLocal(), /链接或特殊文件/);
        assert.deepEqual(fixture.native, []);
        assert.deepEqual(fixture.extractions, []);
    });

    test(name + " 本机工程忽略规则不改变 ZIP 内的既有输入", () => {
        const root = localRoot + "/project.zip";
        const files = new Map([["07_Report/saved.cfg", '{"TestCases":["FROM_ZIP"]}']]);
        reset(root, files, true, info);
        const tree = provider.provideCases({files: {CANOE_PROJECT: root}});
        assert.match(JSON.stringify(tree), /FROM_ZIP/);
    });
}

test("按子目录枚举仍受整个工程的条目数和深度上限约束", () => {
    const large = new Map();
    for (let i = 0; i < 10000; ++i) large.set((i % 2 ? "a/" : "b/") + i, "");
    reset(localRoot, large, false, canoeManifest);
    assert.throws(() => canoeScan.provideCases(localInput), /条目超限/);
    reset(localRoot, new Map([["a/".repeat(33) + "b.cfg", ""]]), false, canoeManifest);
    assert.throws(() => canoeScan.provideCases(localInput), /深度超限/);
});

test("VCarEA 仅含计划的本机目录仍可预览，执行需要唯一工程文件", () => {
    const root = "input://VCAR_EA_PROJECT";
    reset(root, new Map([["plans/sub/A.PLAN", ""]]), false, vcareaManifest);
    const tree = vcareaScan.provideCases({files: {VCAR_EA_PROJECT: root}});
    assert.equal(tree.nodes[0].children[0].children[0].name, "A.PLAN");
    assert.deepEqual(fixture.native, []);
    fixture.scanning = false;
    assert.throws(() => vcarea.prepare(root), /未找到 .hlt/);
    fixture.entries.set("first.hlt", "");
    fixture.entries.set("second.hlt", "");
    assert.throws(() => vcarea.prepare(root), /存在 2 个 .hlt/);
});

test("VCarEA 宿主拒绝链接时扫描和执行均失败，不获取原生路径", () => {
    const root = "input://VCAR_EA_PROJECT";
    reset(root, vcareaFiles(), false, vcareaManifest);
    fixture.failList = root;
    assert.throws(() => vcareaScan.provideCases({files: {VCAR_EA_PROJECT: root}}), /链接或特殊文件/);
    fixture.scanning = false;
    assert.throws(() => vcarea.prepare(root), /链接或特殊文件/);
    assert.deepEqual(fixture.native, []);
});

test("VCarEA 仅按本次运行 ID 匹配报告器生成的不同时间戳目录", () => {
    const root = "input://VCAR_EA_PROJECT";
    const id = "8463dba0-4ba0-436b-90ef-a4f08990db5c";
    const original = "C:/bench/prj/Reports/A_2026-12-20_1234561111";
    const actual = "A_2026-12-20_1234572222";
    const files = vcareaFiles();
    const add = (name, runId) => {
        files.set(`Reports/${name}/${name}.html`, 'var ReportData=[{"id":"' + runId + '"}]');
        files.set(`Reports/${name}/${name}.pdf`, "new");
    };
    add("A_2026-12-20_1234550000", id);
    reset(root, files);
    fixture.scanning = false;
    vcarea.prepare(root);
    const result = {ReportPath: original, ReportEvents: [{Topic: "EA/Run/Stop", Data: {ID: id}}]};
    add("B_2026-12-20_1234561111", id);
    add(actual, "other");
    add(actual, id);
    assert.equal(vcarea.waitForReportRendered(original, result), true);
    assert.equal(result.OriginalReportPath, original);
    assert.equal(result.ReportPath, "C:/bench/prj/Reports/" + actual);
    vcarea.cleanup();
});

test("VCarEA 报告未生成时持续等待，渲染后仍按运行 ID 核对目录", () => {
    const root = "input://VCAR_EA_PROJECT";
    const id = "8463dba0-4ba0-436b-90ef-a4f08990db5c";
    const original = "C:/bench/prj/Reports/A_2026-12-20_1234561111";
    const actual = "A_2026-12-20_1234562222";
    const files = vcareaFiles();
    reset(root, files);
    fixture.scanning = false;
    vcarea.prepare(root);
    const result = {ReportPath: original, ReportEvents: [{Topic: "EA/Run/Stop", Data: {ID: id}}]};
    let materialized = false;
    Object.defineProperty(fixture, "clock", {configurable: true,
        get() { return materialized ? 1000 : 0; },
        set() {
            materialized = true;
            files.set(`Reports/${actual}/${actual}.html`, 'var ReportData=[{"id":"' + id + '"}]');
            files.set(`Reports/${actual}/${actual}.pdf`, "new");
        }});
    try {
        assert.equal(vcarea.waitForReportRendered(original, result), true);
        assert.equal(materialized, true);
        assert.equal(result.ReportPath, "C:/bench/prj/Reports/" + actual);
    } finally {
        Object.defineProperty(fixture, "clock", {configurable: true, writable: true, value: 0});
        vcarea.cleanup();
    }
});
