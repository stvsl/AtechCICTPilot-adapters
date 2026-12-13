/*
 * canoe_test_adapter 工程解析的 Node 回归夹具（2026-12-10 从 hello_world_adapter 移植）。
 *
 * 运行：node --test tests/canoe_test_project_cases.test.mjs
 * 锁定：跨配置不去重（每个 cfg 一个分组）、按相对路径缓存（同一模块只读一次）、
 * 逐配置/逐模块的进度上报、“配置数与用例条数不再设上限”，以及按最近的测试节点类型
 * 过滤模块（VXmlTestNode 只取 .vxt/.xml，子树里的编译产物不计用例也不计缺失）。
 *
 * 脚本依赖 @atech/fs 与 @atech/task 两个基座模块；测试用 support/atech_hooks.mjs
 * 把解析请求重定向到 Node 测试替身，再用 temp://root 指向临时工程目录。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
// 命名空间导入：Node 18 没有 registerHooks，静态命名导入会在链接期直接报错。
import * as nodeModule from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Node 22.15+ 用同步的 registerHooks；更早的版本退回异步 register（README 要求 Node 18+）。
if (typeof nodeModule.registerHooks === "function") {
    const hooks = await import("./support/atech_hooks.mjs");
    nodeModule.registerHooks({ resolve: hooks.resolveSync });
} else {
    nodeModule.register("./support/atech_hooks.mjs", import.meta.url);
}

const { setFixtureRoot, readCount } = await import("./support/atech_fs_stub.mjs");
const { loadProjectPlan } = await import(
    "../canoe_test_adapter/scripts/sdk/canoe/project_plan.js");
const { projectCaseTree, readProjectCases } = await import(
    "../canoe_test_adapter/scripts/sdk/canoe/project_cases.js");
const { planSelectedCases } = await import(
    "../canoe_test_adapter/scripts/canoe_test/case_selection.js");
const modules = await import(
    "../canoe_test_adapter/scripts/sdk/canoe/canoe_test_modules.js");

/* 测试替身用 temp://root/<包内相对路径> 表示工程包；固定根名便于断言。 */
const FIXTURE_ROOT_URI = "temp://root";

/* .cfg 是 CANoe 对象转储：测试节点子树里的 <VFileName> 才是用例来源。 */
const CFG_REFERENCING_SETUP = [
    "VModule 1 Begin_Of_Object",
    "  VCaplTestNode 7 Begin_Of_Object",
    "    <VFileName V9 QL> 1 \"shared.vxt\"",
    "  End_Of_Object VCaplTestNode 7",
    "End_Of_Object VModule 1"
].join("\n");

const SHARED_ENVIRONMENT = [
    "<testmodule ident=\"TM\" title=\"通信测试\">",
    "  <testgroup ident=\"TG1\" title=\"组1\">",
    "    <capltestcase name=\"C1\"/>",
    "    <capltestcase name=\"C2\"/>",
    "  </testgroup>",
    "</testmodule>"
].join("\n");

/* 把 {相对路径: 文本} 落成临时工程目录，并让测试替身指向它。 */
function leaves(node) {
    return node.type === "case" ? [node] : node.children.flatMap(leaves);
}
function casePaths(nodes, parent = []) {
    return nodes.flatMap(node => {
        const path = [...parent, node.name];
        return node.type === "case" ? [path] : casePaths(node.children, path);
    });
}
function selectionTree(paths) {
    const nodes = [];
    for (const path of paths) {
        let children = nodes;
        for (const [index, name] of path.entries()) {
            if (index === path.length - 1) {
                children.push({type: "case", name});
            } else {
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
function fixture(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "canoe-cases-"));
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

test("每个 cfg 各出一个分组，跨分组同名用例都保留且模块只读一次", (t) => {
    const root = fixture({
        "a.cfg": CFG_REFERENCING_SETUP,
        "b.cfg": CFG_REFERENCING_SETUP,
        "shared.vxt": SHARED_ENVIRONMENT
    });
    cleanup(t, root);
    const project = loadProjectPlan(FIXTURE_ROOT_URI, "");
    const progress = [];
    const parsed = readProjectCases(project, {
        onProgress: (update) => progress.push(update)
    });
    const tree = projectCaseTree(parsed);
    // 回归：旧实现按全局 caseName 去重，第二个 cfg 的叶子会被整条丢掉。
    assert.equal(tree.nodes.length, 2, JSON.stringify(tree.nodes));
    assert.deepEqual(tree.nodes.map((group) => group.name), ["a.cfg", "b.cfg"]);
    for (const group of tree.nodes) {
        const unit = group.children[0].children[0];
        assert.equal(unit.name, "组1");
        assert.deepEqual(unit.children.map((leaf) => leaf.name), ["C1", "C2"]);
    }
    // 解析缓存：两个配置共享同一份 .vxt，读取次数必须是 1 次。
    assert.equal(readCount("shared.vxt"), 1, "共享测试环境应只读一次");
    assert.equal(readCount("a.cfg"), 1);
    assert.equal(readCount("b.cfg"), 1);
    // 进度：逐个配置上报 1/2、2/2；模块级标记沿用当前配置相对路径。
    const configurations = progress.filter((item) => item.detail === "");
    assert.deepEqual(
        configurations.map((item) => [item.current, item.total, item.title]),
        [[1, 2, "a.cfg"], [2, 2, "b.cfg"]]
    );
    const modulesReported = progress.filter((item) => item.detail !== "");
    assert.deepEqual(modulesReported.map((item) => item.detail), ["shared.vxt", "shared.vxt"]);
    assert.deepEqual(
        modulesReported.map((item) => item.title), ["a.cfg", "b.cfg"]);
});

test("配置数与用例条数不再设上限", (t) => {
    const files = {};
    const CONFIGURATIONS = 70;
    const CASES_PER_CONFIGURATION = 200;
    for (let index = 1; index <= CONFIGURATIONS; ++index) {
        const cases = [];
        for (let item = 1; item <= CASES_PER_CONFIGURATION; ++item) {
            cases.push("CG" + index + "_" + String(item).padStart(4, "0"));
        }
        files["cfg" + String(index).padStart(3, "0") + ".cfg"] =
            JSON.stringify({ TestCases: cases });
    }
    const root = fixture(files);
    cleanup(t, root);
    const project = loadProjectPlan(FIXTURE_ROOT_URI, "");
    assert.equal(project.configurations.length, CONFIGURATIONS);
    // 不带选项调用：执行阶段不传 onProgress，必须与提供器路径同源。
    const parsed = readProjectCases(project);
    const leaves = parsed.reduce((total, entry) => total + entry.cases.length, 0);
    assert.equal(parsed.length, CONFIGURATIONS);
    assert.equal(leaves, CONFIGURATIONS * CASES_PER_CONFIGURATION);
    assert.equal(projectCaseTree(parsed).nodes.length, CONFIGURATIONS);
    // 旧上限：配置 64、出现次数 10000、唯一用例 4096——本夹具三者都会触发。
    assert.ok(CONFIGURATIONS * CASES_PER_CONFIGURATION > 10000);
});

test("字节批量转换跨分块边界且逐字节保真", () => {
    // CHUNK_BYTES = 8192：长度跨越分块边界，符号恰好落在边界两侧，
    // 填充字节取 0x80–0xFF（不属于符号字符集），确认每个字节映射到同码点字符。
    const size = 8192 + 1024;
    const bytes = new Uint8Array(size);
    for (let index = 0; index < size; ++index) {
        bytes[index] = 0x80 + (index % 0x80);
    }
    const boundary = 8192;
    const signature = "A()\u0000\u0000A\u0000";
    for (let index = 0; index < signature.length; ++index) {
        bytes[boundary - signature.length + index] = signature.charCodeAt(index);
    }
    const shifted = "B()\u0000\u0000B\u0000";
    for (let index = 0; index < shifted.length; ++index) {
        bytes[boundary + index] = shifted.charCodeAt(index);
    }
    assert.deepEqual(modules.compiledModuleCases(bytes).sort(), ["A", "B"]);
    assert.deepEqual(modules.compiledModuleCases(null), []);
});

/*
 * 解码回归：移植时把字节→字符串改成批量视图 + 原生正则快路径，
 * 口径必须仍是 BOM → 合法 UTF-8 → latin-1 兜底（.cfg/.tse 是本地代码页对象转储）。
 */
test("UTF-16 BOM、非法 UTF-8 兜底与 UTF-8 中文名都保持原口径", (t) => {
    const dump = (moduleName) => [
        "VModule 1 Begin_Of_Object",
        "  VCaplTestNode 7 Begin_Of_Object",
        "    <VFileName V9 QL> 1 \"" + moduleName + "\"",
        "  End_Of_Object VCaplTestNode 7",
        "End_Of_Object VModule 1"
    ].join("\r\n");
    const environmentWithChinese = [
        "<testmodule ident=\"TM\">",
        "  <testgroup ident=\"TG\" title=\"诊断组\">",
        "    <capltestcase name=\"用例甲\"/>",
    "  </testgroup>",
    "</testmodule>"
    ].join("\n");
    // utf16.cfg 带 UTF-16LE BOM；latin1.cfg 含非法 UTF-8 字节 0xE9（latin-1 兜底）。
    const latin1Dump = Buffer.concat([
        Buffer.from("VCaplTestNode 7 Begin_Of_Object\n  ", "latin1"),
        Buffer.from([0xE9]),
        Buffer.from(" comment\n  <VFileName V9 QL> 1 \"shared.vxt\"\n", "latin1"),
        Buffer.from("End_Of_Object VCaplTestNode 7\n", "latin1")
    ]);
    const root = fixture({
        "utf16.cfg": Buffer.concat([
            Buffer.from([0xFF, 0xFE]),
            Buffer.from(dump("shared.vxt"), "utf16le")
        ]),
        "latin1.cfg": latin1Dump,
        "shared.vxt": Buffer.from(environmentWithChinese, "utf8")
    });
    cleanup(t, root);
    const project = loadProjectPlan(FIXTURE_ROOT_URI, "");
    const tree = projectCaseTree(readProjectCases(project));
    const names = tree.nodes.map((group) => group.name);
    assert.ok(names.includes("utf16.cfg"), JSON.stringify(names));
    assert.ok(names.includes("latin1.cfg"), JSON.stringify(names));
    for (const group of tree.nodes) {
        assert.equal(group.children[0].children[0].name, "诊断组");
        assert.deepEqual(leaves(group).map((leaf) => leaf.name),
            ["用例甲"]);
    }
});

test("非解析模块不进进度上报，解析模块按后缀上报", (t) => {
    const root = fixture({
        "a.cfg": [
            "VCaplTestNode 7 Begin_Of_Object",
            "  <VFileName V9 QL> 1 \"shared.vxt\"",
            "  <VFileName V9 QL> 1 \"helper.dll\"",
            "End_Of_Object VCaplTestNode 7"
        ].join("\n"),
        "helper.dll": "not a parsed module",
        "shared.vxt": SHARED_ENVIRONMENT
    });
    cleanup(t, root);
    const project = loadProjectPlan(FIXTURE_ROOT_URI, "");
    const progress = [];
    readProjectCases(project, { onProgress: (update) => progress.push(update) });
    const reported = progress.filter((item) => item.detail !== "")
        .map((item) => item.detail);
    assert.deepEqual(reported, ["shared.vxt"]);
});

/*
 * 回归：用例来源按“最近的测试节点类型”区分（与 hello_world/平台解析器同口径）。
 * 同一份 cfg 里 VXmlTestNode 只取 .vxt/.xml；其子树里的 .cbf 是 XML 测试模块的
 * 编译产物，既不出用例，也不登记缺失。VCaplTestNode 才取 .cbf 的编译符号。
 */
test("VXmlTestNode 只枚举 .vxt/.xml，子树里的编译产物不计用例也不计缺失", (t) => {
    const root = fixture({
        "nodes.cfg": [
            "VModule 1 Begin_Of_Object",
            "  VXmlTestNode 2 Begin_Of_Object",
            "    <VFileName V9 QL> 1 \"env.vxt\"",
            "    <VFileName V9 QL> 1 \"xml.cbf\"",
            "  End_Of_Object VXmlTestNode 2",
            "  VCaplTestNode 3 Begin_Of_Object",
            "    <VFileName V9 QL> 1 \"capl.cbf\"",
            "  End_Of_Object VCaplTestNode 3",
            "End_Of_Object VModule 1"
        ].join("\n"),
        "env.vxt": SHARED_ENVIRONMENT,
        "capl.cbf": Buffer.from("CAPL_KEPT()\u0000\u0000CAPL_KEPT\u0000", "latin1")
    });
    cleanup(t, root);
    const project = loadProjectPlan(FIXTURE_ROOT_URI, "");
    const parsed = readProjectCases(project);
    assert.equal(parsed.length, 1);
    const [configuration] = parsed;
    // capl.cbf 的符号保留；xml.cbf 在包内并不存在，但引用位于 VXmlTestNode 子树，
    // 既不算用例也不计缺失——missing 为空、complete 保持 true。
    assert.deepEqual(configuration.cases.map(({name, unit}) => ({name, unit})), [
        { name: "C1", unit: "组1" },
        { name: "C2", unit: "组1" },
        { name: "CAPL_KEPT", unit: "-" }
    ]);
    assert.deepEqual(configuration.missing, []);
    assert.equal(configuration.complete, true);
    const tree = projectCaseTree(parsed);
    assert.equal(tree.nodes.length, 1);
    assert.deepEqual(leaves(tree.nodes[0]).map(leaf => leaf.name), ["C1", "C2", "CAPL_KEPT"]);
});

/* 两个 cfg 共享同一份测试环境：同名用例必须按 variant 归属，而不是展开到所有工程。 */
function sharedEnvironmentProject(t) {
    const root = fixture({
        "a.cfg": CFG_REFERENCING_SETUP,
        "b.cfg": CFG_REFERENCING_SETUP,
        "shared.vxt": SHARED_ENVIRONMENT
    });
    cleanup(t, root);
    const project = loadProjectPlan(FIXTURE_ROOT_URI, "");
    return readProjectCases(project);
}

test("V2 名称路径按同名配置分发到唯一 CFG", (t) => {
    const configurations = sharedEnvironmentProject(t);
    const tree = projectCaseTree(configurations);
    assert.equal(tree.version, 2);
    const paths = tree.nodes.map(root => casePaths([root])[0]);
    const { plans } = planSelectedCases(configurations, selectionTree([paths[1]]));
    assert.deepEqual(plans.map(item => item.configuration), ["b.cfg"]);
    assert.deepEqual(plans[0].testCaseNames, ["C1"]);
    assert.equal(leaves({children: plans[0].nodes})[0].name, "C1");
    assert.equal(leaves({children: plans[0].nodes})[0].status, "none");
    assert.throws(() => planSelectedCases(configurations, selectionTree([["a.cfg"]])));
    assert.throws(() => planSelectedCases(configurations, selectionTree([["gone", "C1"]])));
});

test("未指定选择时按配置全量执行，重复完整路径保留为树叶", t => {
    const configurations = sharedEnvironmentProject(t);
    const {plans} = planSelectedCases(configurations, null);
    assert.deepEqual(plans.map(plan => plan.configuration), ["a.cfg", "b.cfg"]);
    const path = casePaths(projectCaseTree(configurations).nodes)[0];
    const selected = planSelectedCases(configurations, selectionTree([path, path])).plans;
    assert.equal(selected.length, 1);
    assert.equal(selected[0].targets.length, 1);
});

test("XML Variant 独立分组，重复名称路径选择全部匹配用例", t => {
    const root = fixture({"a.cfg": CFG_REFERENCING_SETUP,
        "shared.vxt": '<testmodule title="M"><variants><variant name="A">甲</variant>'
            + '<variant name="B">乙</variant></variants><testgroup ident="outer">'
            + '<testcase ident="same"/><testgroup title="nested" variants="A">'
            + '<capltestcase name="C" ident="1"/><capltestcase name="C" ident="2"/>'
            + '<testcase ident="excluded" variants="B"/></testgroup></testgroup></testmodule>'});
    cleanup(t,root);
    const configurations = readProjectCases(loadProjectPlan(FIXTURE_ROOT_URI, ""));
    const tree = projectCaseTree(configurations);
    const variants = tree.nodes[0].children[0].children;
    assert.deepEqual(variants.map(v => v.name), ["A","B"]);
    assert.deepEqual(leaves(variants[0]).map(v => v.name), ["same","C","C"]);
    assert.deepEqual(leaves(variants[1]).map(v => v.name), ["same"]);
    const paths = casePaths(tree.nodes);
    assert.equal(new Set(paths.map(path => JSON.stringify(path))).size,3);
    const {plans} = planSelectedCases(configurations, selectionTree([paths[0],paths[3]]));
    assert.deepEqual(plans.map(plan => plan.targets[0].variant), ["A","B"]);
    const duplicatePath = paths[1];
    const duplicatePlan = planSelectedCases(configurations, selectionTree([duplicatePath])).plans
        .find(plan => plan.targets[0].variant === "A");
    assert.equal(duplicatePlan.targets.length, 2);
    assert.equal(leaves({children: duplicatePlan.nodes}).length, 2);
});

test("没有选择时执行每个配置现有的启用用例", (t) => {
    const configurations = sharedEnvironmentProject(t);
    const { plans } = planSelectedCases(configurations, null);
    assert.deepEqual(plans.map((plan) => plan.configuration), ["a.cfg", "b.cfg"]);
    assert.ok(plans.every((plan) => plan.testCaseNames.length === 0));
});

test("vTESTstudio 导出清单保留 TestConfiguration、Profile 和 TestUnit", t => {
    const root = fixture({"a.cfg":";CANoe Version",
        "a.cfg.cases.json": JSON.stringify({TestConfigurations:[{Name:"Seat",VariantProfiles:
            ["Basis","Comfort"].map(Name=>({Name,TestUnits:[{Name:"U",TestCases:[
                {Name:"C",TCID:"tcid-"+Name}]}]}))}]})});
    cleanup(t,root);
    const configs = readProjectCases(loadProjectPlan(FIXTURE_ROOT_URI, ""));
    const cfg = projectCaseTree(configs).nodes[0];
    assert.equal(cfg.children[0].name,"Seat");
    assert.deepEqual(cfg.children[0].children.map(node=>node.name),["Basis","Comfort"]);
    assert.equal(cfg.children[0].children[1].children[0].name,"U");
    const {plans} = planSelectedCases(configs, selectionTree(casePaths([cfg])));
    assert.deepEqual(plans.map(batch=>batch.targets[0].profile),["Basis","Comfort"]);
});

test("编译 CAPL 用例路径包含测试环境、模块和分组名", t => {
    const root = fixture({
        "canoe.json": '[{"CanoeVersion":"18","Configuration":["project/a.cfg"]}]',
        "project/a.cfg": [
            "VCaplTestNode 1 Begin_Of_Object",
            " VTestNode 2 Begin_Of_Object",
            "  VProgrammedNode 3 Begin_Of_Object",
            '   <VFileName V9 QL> 1 "..\\capl\\cases.cbf"',
            "  End_Of_Object VProgrammedNode 3",
            " End_Of_Object VTestNode 2",
            "End_Of_Object VCaplTestNode 1",
            ' <VFileName V9 QL> 1 "..\\test_Environment\\Test Environment.tse"'
        ].join("\r\n"),
        "test_Environment/Test Environment.tse": [
            "VXmlTestNode 1 Begin_Of_Object",
            " VTestNode 2 Begin_Of_Object",
            '  <VFileName V9 QL> 1 "Communication_Test.vxt"',
            " End_Of_Object VTestNode 2",
            "End_Of_Object VXmlTestNode 1"
        ].join("\r\n"),
        "test_Environment/Communication_Test.vxt": '<testmodule title="fixture"></testmodule>',
        "capl/cases.cbf": Buffer.concat([
            Buffer.alloc(32), Buffer.from("C02()\0\0C02\0"), Buffer.from([0x11]),
            Buffer.from("TG1_TC09()\0\0TG1_TC09\0")
        ])
    });
    cleanup(t, root);
    const configurations = readProjectCases(loadProjectPlan(FIXTURE_ROOT_URI, ""));
    assert.deepEqual(casePaths(projectCaseTree(configurations).nodes), [
        ["project/a.cfg", "cases", "-", "C02"],
        ["project/a.cfg", "cases", "TG1", "TG1_TC09"]
    ]);
});

test("独立包共用 V2 名称树，昆易计划按相对路径选择", async () => {
    const {planIndex}=await import("../vcarea_test_adapter/scripts/vcarea/selection.js");
    const paths=["a/x.plan","b/sub/x.plan"];
    const index=planIndex(paths);
    const second=index.tree.nodes[1].children[0].children[0];
    assert.equal(second.name,"x.plan");
    assert.deepEqual(index.resolve(null).map(item=>item.path),paths);
    assert.deepEqual(index.resolve(selectionTree([["b","sub","x.plan"]])).map(item=>item.path),["b/sub/x.plan"]);
    assert.equal(planIndex(["b\\sub\\x.plan"]).tree.nodes[0].children[0].children[0].name,
        "x.plan");
    assert.throws(()=>planIndex(["../outside.plan"]),/越出工程目录/);
    assert.throws(()=>index.resolve(selectionTree([["x.plan"]])));
});

test("总线功能块中的模块副本和调试引用不进入扫描、备用解析或执行索引", t => {
    const bus = [
        "VDAOGBFunctionBlock 5 Begin_Of_Object",
        " VCaplTestNode 6 Begin_Of_Object",
        '  <VFileName V9 QL> 1 "Platform.cbf"',
        " End_Of_Object VCaplTestNode 6",
        " VXmlTestNode 6 Begin_Of_Object",
        '  <VFileName V9 QL> 1 "shared.vxt"',
        " End_Of_Object VXmlTestNode 6",
        ' <VFileName V9 QL> 1 "env.tse"',
        "End_Of_Object VDAOGBFunctionBlock 5"
    ].join("\n");
    const root = fixture({
        "bus.cfg": bus,
        "bench.cfg": bus + '\n<VFileName V9 QL> 1 "env.tse"',
        "env.tse": [
            "VXmlTestNode 1 Begin_Of_Object",
            ' <VFileName V9 QL> 1 "shared.vxt"',
            "End_Of_Object VXmlTestNode 1",
            "VCaplTestNode 2 Begin_Of_Object",
            ' <VFileName V9 QL> 1 "real.can"',
            " NDebugger::VDebuggerHost 3 Begin_Of_Object",
            '  <VFileName V9 QL> 1 "Platform.cbf"',
            " End_Of_Object NDebugger::VDebuggerHost 3",
            "End_Of_Object VCaplTestNode 2"
        ].join("\n"),
        "Platform.cbf": Buffer.from("Ghost()\0\0Ghost\0"),
        "real.can": "testcase Ungrouped() {}",
        "shared.vxt": '<testmodule title="Suite"><testcase name="Direct"/></testmodule>'
    });
    cleanup(t, root);
    const project = loadProjectPlan(FIXTURE_ROOT_URI, "");
    const configs = readProjectCases(project);
    assert.equal(readCount("Platform.cbf"), 0);
    assert.deepEqual(configs.find(c => c.path === "bus.cfg").cases, []);
    const cases = configs.find(c => c.path === "bench.cfg").cases;
    assert.deepEqual(cases.map(c => c.name), ["Direct", "Ungrouped"]);
    const paths = casePaths(projectCaseTree(configs).nodes);
    const {plans} = planSelectedCases(configs, selectionTree(paths));
    assert.deepEqual(plans.map(p => p.targets[0].environmentPath), ["env.tse", "env.tse"]);
    const stale = projectCaseTree([{path:"bench.cfg", cases:[{
        module:"Platform", modulePath:"Platform.cbf", unit:"-", name:"Ghost"
    }]}]);
    const ghost = casePaths(stale.nodes)[0];
    assert.throws(() => planSelectedCases(configs, selectionTree([paths[0], ghost])), /当前工程包内/);
});

test("无测试节点时沿配置引用链上报完整的模块进度", t => {
    const root = fixture({
        "bench.cfg": '<VFileName V9 QL> 1 "env.tse"',
        "env.tse": '<VFileName V9 QL> 1 "shared.vxt"',
        "shared.vxt": SHARED_ENVIRONMENT
    });
    cleanup(t, root);
    const events = [];
    readProjectCases(loadProjectPlan(FIXTURE_ROOT_URI, ""), {
        onProgress: update => events.push(update)
    });
    assert.deepEqual(events, [
        {current: 1, total: 1, title: "bench.cfg", detail: ""},
        {current: 1, total: 1, title: "bench.cfg", detail: "shared.vxt"}
    ]);
});
