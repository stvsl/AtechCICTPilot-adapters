/*
 * canoe_test_adapter 与 hello_world_adapter 的工程解析一致性夹具。
 *
 * 运行：node --test tests/canoe_test_hello_world_parity.test.mjs
 * 用户要求 canoe_test 的工程解析与 hello_world 完全一致：同一工程包必须得到逐字段
 * 相同的用例树、逐配置的用例列表与完整性标记。本夹具用同一份合成工程包分别驱动
 * 两个适配器的解析入口，逐条比对，防止两边的引用解析/兜底/完整性规则再次分叉。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as nodeModule from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

if (typeof nodeModule.registerHooks === "function") {
    const hooks = await import("./support/atech_hooks.mjs");
    nodeModule.registerHooks({ resolve: hooks.resolveSync });
} else {
    nodeModule.register("./support/atech_hooks.mjs", import.meta.url);
}

const { setFixtureRoot } = await import("./support/atech_fs_stub.mjs");
const hello = await import(
    "../hello_world_adapter/scripts/hello_world/project_cases.js");
const canoePlan = await import(
    "../canoe_test_adapter/scripts/sdk/canoe/project_plan.js");
const canoe = await import(
    "../canoe_test_adapter/scripts/sdk/canoe/project_cases.js");

function selectionTree(paths) {
    const nodes = [];
    for (const path of paths) {
        let children = nodes;
        for (const [index, name] of path.entries()) {
            if (index === path.length - 1) children.push({type: "case", name});
            else {
                let directory = children.find(node => node.type === "directory" && node.name === name);
                if (!directory) {
                    directory = {type: "directory", name, children: []};
                    children.push(directory);
                }
                children = directory.children;
            }
        }
    }
    return {version: 2, nodes};
}

/*
 * 合成工程包：同时覆盖 JSON .cfg、配置 → 测试设置 → 测试环境链路、测试节点引用的
 * CAPL 源码/编译产物/加密源码，以及一个未被任何配置引用的 .vxt（只有兜底规则才会
 * 看到它）。两边跑这份包必须得到同一个树。
 */
const FIXTURE = {
    "proj/json.cfg": JSON.stringify({
        TestUnits: [
            { Name: "UnitA", TestCases: ["JSON_1", { Name: "JSON_2" }] },
            { TestCases: ["JSON_3"] }
        ]
    }),
    "proj/chain.cfg": [
        "VModule 1 Begin_Of_Object",
        "  <VFileName V9 QL> 1 \"env.tse\"",
        "End_Of_Object VModule 1"
    ].join("\n"),
    "proj/env.tse": [
        "VModule 2 Begin_Of_Object",
        "  <VFileName V9 QL> 1 \"linked.vxt\"",
        "End_Of_Object VModule 2"
    ].join("\n"),
    "proj/linked.vxt": [
        "<testmodule ident=\"TM\">",
        "  <testgroup ident=\"TG1\" title=\"链式组\">",
        "    <capltestcase name=\"CHAIN_1\"/>",
    "  </testgroup>",
    "</testmodule>"
    ].join("\n"),
    "proj/nodes.cfg": [
        "VCaplTestNode 7 Begin_Of_Object",
        "  <VFileName V9 QL> 1 \"cap.cin\"",
        "  <VFileName V9 QL> 1 \"symbols.cbf\"",
        "  <VFileName V9 QL> 1 \"locked.can\"",
        "  <VFileName V9 QL> 1 \"outside.vxt\"",
        "End_Of_Object VCaplTestNode 7"
    ].join("\n"),
    "proj/cap.cin": "testcase CAP_1() {}\ntestCase CAP_2() {}",
    "proj/symbols.cbf": (() => {
        const text = "SYM_A()\u0000\u0000SYM_A\u0000xSYM_B()\u0000\u0000NOPE\u0000";
        const bytes = Buffer.from(text, "latin1");
        return bytes;
    })(),
    "proj/locked.canencr": "encrypted",
    "proj/locked.cbf": (() => {
        const text = "ENC_1()\u0000\u0000ENC_1\u0000";
        return Buffer.from(text, "latin1");
    })(),
    "proj/outside.vxt": [
        "<testmodule ident=\"TM2\">",
        "  <testgroup ident=\"TG2\" title=\"节点组\">",
        "    <capltestcase name=\"NODE_1\"/>",
    "  </testgroup>",
    "</testmodule>"
    ].join("\n"),
    // VXmlTestNode 只取 .vxt/.xml：xml.cbf 是该 XML 测试模块的编译产物，
    // 即使包内存在也不得产生用例（旧实现会把它当独立 .cbf 模块枚举）。
    "proj/xml.cfg": [
        "VXmlTestNode 11 Begin_Of_Object",
        "  <VFileName V9 QL> 1 \"xml.vxt\"",
        "  <VFileName V9 QL> 1 \"xml.cbf\"",
        "End_Of_Object VXmlTestNode 11"
    ].join("\n"),
    "proj/xml.vxt": [
        "<testmodule ident=\"TM4\">",
        "  <testgroup ident=\"TG4\" title=\"XML 测试组\">",
        "    <capltestcase name=\"XML_1\"/>",
    "  </testgroup>",
    "</testmodule>"
    ].join("\n"),
    "proj/xml.cbf": Buffer.from(
        "XML_CBF_ONLY()\u0000\u0000XML_CBF_ONLY\u0000", "latin1"),
    // 没有任何测试节点的配置：严格按 cfg 独立就是 0 条用例，绝不能借用其它配置的 .vxt。
    "proj/plain.cfg": [
        "VModule 9 Begin_Of_Object",
        "End_Of_Object VModule 9"
    ].join("\n"),
    "proj/orphan.vxt": [
        "<testmodule ident=\"TM3\">",
        "  <testgroup ident=\"TG3\" title=\"孤立组\">",
        "    <capltestcase name=\"ORPHAN_1\"/>",
    "  </testgroup>",
    "</testmodule>"
    ].join("\n")
};

function writeFixture(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "canoe-parity-"));
    for (const [relative, content] of Object.entries(files)) {
        const target = path.join(root, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
    }
    setFixtureRoot(root);
    return root;
}

function cleanup(t, root) {
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
}

/* hello_world 入口：自己解压（夹具里直接登记目标根）后解析。 */
function parseWithHelloWorld() {
    const project = hello.loadProjectCases("temp://root", {
        extractionRoot: "temp://hello-parity"
    });
    return { project, tree: hello.projectCaseTree(project) };
}

/* canoe 入口：先按工程计划选配置，再解析用例。 */
function parseWithCanoe() {
    const plan = canoePlan.loadProjectPlan("temp://root", "");
    const configurations = canoe.readProjectCases(plan);
    return { plan, configurations, tree: canoe.projectCaseTree(configurations) };
}

test("同一工程包在两个适配器上解析出完全相同的用例树", (t) => {
    const root = writeFixture(FIXTURE);
    cleanup(t, root);
    const helloResult = parseWithHelloWorld();
    const canoeResult = parseWithCanoe();
    // 顶层树必须逐字段一致：分组名、单元名、叶子名与顺序。
    assert.deepEqual(canoeResult.tree, helloResult.tree);
    // VXmlTestNode 只取 .vxt/.xml：其 .vxt 用例必须保留，
    // .cbf 编译产物（XML_CBF_ONLY 符号）不得在任何适配器上产生用例。
    const treeJson = JSON.stringify(canoeResult.tree);
    assert.ok(
        treeJson.includes("XML_1"),
        "VXmlTestNode 引用的 .vxt 用例必须保留：" + treeJson
    );
    assert.ok(
        !treeJson.includes("XML_CBF_ONLY"),
        "VXmlTestNode 的 .cbf 编译产物不得产生用例：" + treeJson
    );
    // 逐配置的用例列表与完整性标记也要一致。
    assert.deepEqual(
        canoeResult.configurations.map((entry) => ({
            path: entry.path,
            cases: entry.cases,
            complete: entry.complete
        })),
        helloResult.project.configurations.map((entry) => ({
            path: entry.path,
            cases: entry.cases,
            complete: entry.complete
        }))
    );
    assert.equal(
        canoeResult.configurations.every((entry) => entry.complete),
        helloResult.project.complete
    );
});

test("未被引用的 .vxt 不进入任何配置（严格按 cfg 独立，无兜底）", (t) => {
    const single = writeFixture({
        "only.cfg": [
            "VCaplTestNode 7 Begin_Of_Object",
            "End_Of_Object VCaplTestNode 7"
        ].join("\n"),
        "orphan.vxt": FIXTURE["proj/orphan.vxt"]
    });
    cleanup(t, single);
    const helloResult = parseWithHelloWorld();
    const canoeResult = parseWithCanoe();
    assert.deepEqual(canoeResult.tree, helloResult.tree);
    // 配置必须出现（哪怕 0 条），但不得借用包内未被引用的 .vxt。
    assert.equal(canoeResult.tree.nodes.length, 1);
    assert.equal(canoeResult.tree.nodes[0].name, "only.cfg");
    assert.deepEqual(canoeResult.tree.nodes[0].children, []);
    assert.ok(
        !JSON.stringify(canoeResult.tree).includes("ORPHAN_1"),
        "未被引用的 .vxt 不得进入任何配置：" + JSON.stringify(canoeResult.tree)
    );
});

test("hello_world 按名称路径只执行所属配置的用例", (t) => {
    const root = writeFixture({
        "pkg/one.cfg": [
            "VCaplTestNode 7 Begin_Of_Object",
            "  <VFileName V9 QL> 1 \"shared.vxt\"",
            "End_Of_Object VCaplTestNode 7"
        ].join("\n"),
        "pkg/two.cfg": [
            "VCaplTestNode 7 Begin_Of_Object",
            "  <VFileName V9 QL> 1 \"shared.vxt\"",
            "End_Of_Object VCaplTestNode 7"
        ].join("\n"),
        "pkg/shared.vxt": [
            "<testmodule ident=\"TM\">",
            "  <testgroup ident=\"TG\" title=\"组\">",
            "    <capltestcase name=\"C1\"/>",
            "  </testgroup>",
            "</testmodule>"
        ].join("\n")
    });
    cleanup(t, root);
    const project = hello.loadProjectCases("temp://root", {
        extractionRoot: "temp://hello-plan"
    });
    const allCases = hello.buildExecutionCases(project, null).cases;
    const selected = hello.buildExecutionCases(project, selectionTree([allCases[1].casePath]));
    assert.deepEqual(selected.cases.map((item) => item.configName), ["pkg/two.cfg"]);
    assert.throws(() => hello.buildExecutionCases(project, [{caseName:"C1"}]));
    // 未选择时仍执行全部配置。
    const all = hello.buildExecutionCases(project, null);
    assert.deepEqual(all.cases.map((item) => item.configName),
        ["pkg/one.cfg", "pkg/two.cfg"]);
    assert.throws(() => hello.buildExecutionCases(project,
        selectionTree([["pkg", "gone.cfg", "C1"]])), /名称路径/);
});

test("嵌套清单保留完整配置路径，允许引用归档内的上级目录模块", t => {
    const root = writeFixture({
        "pkg/canoe.json": '[{"CanoeVersion":"19","Configuration":["one.cfg"]}]',
        "pkg/one.cfg": 'VCaplTestNode 7 Begin_Of_Object\n  <VFileName V9 QL> 1 "../shared.vxt"\nEnd_Of_Object VCaplTestNode 7',
        "shared.vxt": '<testmodule ident="M"><testcase ident="ONE"/></testmodule>'
    });
    cleanup(t, root);
    const helloResult = parseWithHelloWorld();
    const canoeResult = parseWithCanoe();
    assert.deepEqual(helloResult.tree, canoeResult.tree);
    assert.equal(canoeResult.plan.configurations[0].configuration, "one.cfg");
    assert.equal(canoeResult.tree.nodes[0].name, "pkg/one.cfg");
    assert.equal(canoeResult.configurations[0].cases[0].name, "ONE");
});

test("hello 与 canoe 按同一 CANOE_VERSION 选择兼容配置组", (t) => {
    const cfg = (module) => `VCaplTestNode 7 Begin_Of_Object
  <VFileName V9 QL> 1 "${module}"
End_Of_Object VCaplTestNode 7`;
    const root = writeFixture({
        "pkg/canoe.json": JSON.stringify([
            {CanoeVersion: "18", Configuration: ["a.cfg"]},
            {CanoeVersion: "19", Configuration: ["b.cfg"]}
        ]),
        "pkg/a.cfg": cfg("a.vxt"),
        "pkg/b.cfg": cfg("b.vxt"),
        "pkg/a.vxt": '<testmodule ident="A"><testcase ident="A_1"/></testmodule>',
        "pkg/b.vxt": '<testmodule ident="B"><testcase ident="B_1"/></testmodule>'
    });
    cleanup(t, root);
    for (const version of ["18", "19"]) {
        const helloProject = hello.loadProjectCases("temp://root", {
            extractionRoot: "temp://hello-version-" + version,
            versionHint: version
        });
        const plan = canoePlan.loadProjectPlan("temp://root", version);
        const canoeConfigurations = canoe.readProjectCases(plan);
        assert.deepEqual(
            canoe.projectCaseTree(canoeConfigurations),
            hello.projectCaseTree(helloProject),
            "版本 " + version + " 的树必须一致"
        );
        assert.deepEqual(
            canoeConfigurations.map((entry) => ({
                path: entry.path, cases: entry.cases, complete: entry.complete
            })),
            helloProject.configurations.map((entry) => ({
                path: entry.path, cases: entry.cases, complete: entry.complete
            }))
        );
    }
});
