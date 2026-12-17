/* 运行真实脚本的两条配置路径，仅用内存对象模拟 CANoe 父级勾选的传播。 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { resolveSync } from "./support/atech_hooks.mjs";

const entryUrl = new URL("../canoe_test_adapter/scripts/canoe_test.js", import.meta.url).href;
const taskStub = "data:text/javascript," + encodeURIComponent(`
    export function device() { return "19"; }
    export function setPauseHandlers() {}
    export const messages = [];
    export function info(text) { messages.push(text); }
    export function isCancelled() { return false; }
    export function checkCancelled() {}
    export function checkpoint() { return 0; }
    export function activeTimeMs() { return 0; }
    export const monotonicMs = activeTimeMs;
    export function sleep() {}
    export function publish() {}
    export function start() {}
    export function finish() {}
    export function progress() {}
    export function resetTimeout() {}
`);

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (["@atech/task", "@atech/task/case"].includes(specifier)) {
            return { url: taskStub, shortCircuit: true };
        }
        if (["@atech/com", "@atech/cli"].includes(specifier)) {
            return { url: "data:text/javascript,export {}", shortCircuit: true };
        }
        return resolveSync(specifier, context, nextResolve);
    },
    load(url, context, nextLoad) {
        const loaded = nextLoad(url, context);
        if (url !== entryUrl) {
            return loaded;
        }
        // 只在测试装载时暴露内部配置入口，生产脚本保持原有导出契约。
        return { ...loaded, source: loaded.source + `
            export async function configureFixture(configuration, names, locations) {
                run = createRunState();
                batch = createBatchState();
                canoe.configuration = configuration;
                batch.activeProject = { Index: 1, TestCaseNames: names.slice() };
                run.configurationPlans = [{ configId: "fixture", testCaseNames: names.slice(), targets: locations || names.map((name,i) => ({name,casePath:["fixture",name],executionNodeId:"case_"+(i+1)})) }];
                await configureProjectTests();
                return batch.selectedTestCases.map((item) => item.name);
            }
            export async function startFixture() {
                canoe.ensureMeasurementStarted = () => { task.info("测量启动"); return false; };
                await startMeasurement();
                await execute();
            }
        ` };
    }
});

const { messages } = await import(taskStub);
const { configureFixture, startFixture } = await import(entryUrl);

class Collection {
    constructor(items) {
        this.items = items;
    }

    get(name) {
        assert.equal(name, "Count");
        return this.items.length;
    }

    item(index) {
        assert.ok(index >= 1 && index <= this.items.length);
        return this.items[index - 1];
    }
}

class Element {
    constructor(name, children = [], properties = {}) {
        this.children = children;
        this.properties = {
            Name: name,
            Id: name,
            Type: children.length > 0 ? "testgroup" : "testcase",
            Enabled: false,
            ...properties
        };
        this.writes = [];
        this.refuseDisable = false;
    }

    get(name) {
        if (name === "Elements") {
            return new Collection(this.children);
        }
        if (name === "Verdict" && this.children.length === 0) {
            return 0;
        }
        if (!(name in this.properties)) {
            throw new Error("Unknown member " + name);
        }
        return this.properties[name];
    }

    set(name, value) {
        this.writes.push([name, value]);
        if (name === "Enabled" && !value && this.refuseDisable) {
            throw new Error("Enabled is read-only");
        }
        this.properties[name] = value;
        if (name === "Enabled") {
            // CANoe 父级勾选会覆盖整棵子树，重复写 true 也会传播。
            for (const child of this.children) {
                child.set(name, value);
            }
        }
    }
}

function fixture(mode) {
    const chosen = new Element("chosen");
    const sibling = new Element("sibling");
    const nested = new Element("nested", [chosen, sibling]);
    const cousin = new Element("cousin");
    const group = new Element("group", [nested, cousin]);
    const module = new Element("module", [group]);
    const other = new Element("other", [new Element("other-case")]);
    let configuration;
    let root;
    if (mode === "communication") {
        const environment = new Element("environment", [module, other], {
            TestModules: new Collection([module, other]),
            Items: new Collection([])
        });
        root = environment;
        configuration = new Element("configuration", [], {
            TestSetup: new Element("setup", [], {
                TestEnvironments: new Collection([environment])
            })
        });
    } else {
        const testConfiguration = new Element("tests", [module, other], {
            TestUnits: new Collection([module, other])
        });
        root = testConfiguration;
        configuration = new Element("configuration", [], {
            TestConfigurations: new Collection([testConfiguration])
        });
    }
    return { configuration, root, module, other, chosen, sibling, cousin, group, nested };
}

function xmlTarget(name, title) {
    return { name, title, module: "module", groups: [{name: "group"}, {name: "nested"}],
        casePath: ["cfg", "module", "group", "nested", name], executionNodeId: "id_" + name };
}

test("XML 同组标题与另一用例同名时，单选、反选和全选都按 Name 绑定", async () => {
    const state = fixture("communication");
    const a = xmlTarget("case_02", "case_05");
    const b = xmlTarget("case_05", "case_05");
    Object.assign(state.chosen.properties, {Name: a.name, Title: a.title});
    Object.assign(state.sibling.properties, {Name: b.name, Title: b.title});
    for (const targets of [[a], [b], [a, b], [b, a]]) {
        const names = targets.map(item => item.name);
        assert.deepEqual(await configureFixture(state.configuration, names, targets),
            [a, b].filter(item => targets.includes(item)).map(item => item.name));
        assert.equal(state.chosen.get("Enabled"), targets.includes(a));
        assert.equal(state.sibling.get("Enabled"), targets.includes(b));
    }
});

test("XML 缺少目标 Name 时，错误标题不能把另一个具名用例勾上", async () => {
    const state = fixture("communication");
    state.root.set("Enabled", true);
    state.sibling.properties.Title = "sibling";
    const target = xmlTarget("missing", "sibling");
    await assert.rejects(configureFixture(state.configuration, [target.name], [target]),
        /唯一定位.*group.*nested.*missing.*预期 1.*匹配 0/);
    assert.match(messages.at(-1), /选择未完成.*missing/);
    assert.deepEqual(await configureFixture(state.configuration, ["chosen"]), ["chosen"]);
});

test("XML 没有可读 Name 时只允许唯一的标题匹配，歧义时停止当前批次", async () => {
    const state = fixture("communication");
    const target = xmlTarget("case", "标题");
    Object.assign(state.chosen.properties, {Name: "", Title: target.title});
    assert.deepEqual(await configureFixture(state.configuration, [target.name], [target]), ["标题"]);
    Object.assign(state.sibling.properties, {Name: "", Title: target.title});
    await assert.rejects(configureFixture(state.configuration, [target.name], [target]),
        /唯一定位.*case.*预期 1.*匹配 2/);
});

for (const mode of ["communication", "vtest"]) {
    test(`${mode} 单选在启用模块及多级父组后保持只有一个用例勾选`, async () => {
        const state = fixture(mode);
        assert.deepEqual(await configureFixture(state.configuration, ["chosen"]), ["chosen"]);
        assert.equal(state.chosen.get("Enabled"), true);
        assert.equal(state.sibling.get("Enabled"), false);
        assert.equal(state.cousin.get("Enabled"), false);
        assert.equal(state.other.get("Enabled"), false);
    });

    test(`${mode} 无法取消未选用例时在配置阶段失败`, async () => {
        const state = fixture(mode);
        state.sibling.refuseDisable = true;
        await assert.rejects(configureFixture(state.configuration, ["chosen"]),
            /无法取消勾选未选中的 CANoe 用例 sibling/);
    });

    test(`${mode} 重新选择其它用例不会累积上一次的勾选`, async () => {
        const state = fixture(mode);
        await configureFixture(state.configuration, ["chosen"]);
        assert.deepEqual(await configureFixture(state.configuration, ["cousin"]), ["cousin"]);
        assert.equal(state.chosen.get("Enabled"), false);
        assert.equal(state.sibling.get("Enabled"), false);
        assert.equal(state.cousin.get("Enabled"), true);
    });

    test(`${mode} 跨模块多选只启用指定用例`, async () => {
        const state = fixture(mode);
        assert.deepEqual(await configureFixture(state.configuration, ["chosen", "other-case"]),
            ["chosen", "other-case"]);
        assert.equal(state.chosen.get("Enabled"), true);
        assert.equal(state.sibling.get("Enabled"), false);
        assert.equal(state.cousin.get("Enabled"), false);
        assert.equal(state.other.children[0].get("Enabled"), true);
    });

    test(`${mode} 其它模块无法取消勾选时在配置阶段失败`, async () => {
        const state = fixture(mode);
        state.other.refuseDisable = true;
        state.other.children[0].refuseDisable = true;
        await assert.rejects(configureFixture(state.configuration, ["chosen"]),
            /无法取消勾选未选中的 CANoe 用例 other-case/);
    });

    test(`${mode} 未指定用例时保留工程已有启用项`, async () => {
        const state = fixture(mode);
        state.root.set("Enabled", true);
        state.other.set("Enabled", false);
        state.sibling.set("Enabled", false);
        state.cousin.set("Enabled", false);
        for (const element of [state.module, state.chosen, state.sibling, state.cousin]) {
            element.writes.length = 0;
        }
        assert.deepEqual(await configureFixture(state.configuration, []), ["chosen"]);
        for (const element of [state.module, state.chosen, state.sibling, state.cousin]) {
            assert.deepEqual(element.writes, []);
        }
    });
}

test("TestVariant 切换后重新枚举，同路径的同名用例全部勾选", async () => {
    const state = fixture("communication");
    const module = state.module;
    const first = new Element("common", [], {Ident:"T1"});
    const second = new Element("common", [], {Ident:"T2"});
    const set = module.set.bind(module);
    module.set = (name,value) => {
        if (name === "TestVariant") {
            module.children = [first, second];
        }
        set(name,value);
    };
    const target = {casePath:["module","Sport","common"],executionNodeId:"case_1",
        module:"module",modulePath:"module.vxt",variant:"Sport",name:"common"};
    const duplicate = {...target,executionNodeId:"case_2"};
    assert.deepEqual(await configureFixture(state.configuration, ["common"],[target,duplicate]), ["common","common"]);
    assert.equal(first.get("Enabled"),true);
    assert.equal(second.get("Enabled"),true);
    assert.equal(module.get("TestVariant"),"Sport");
});

test("重复用例不依赖 Automation Ident 并全部选择", async () => {
    const state = fixture("communication");
    const first = new Element("DuplicateTitleProbe", [], {Ident: "tcid-first"});
    const second = new Element("DuplicateTitleProbe", [], {Ident: "tcid-second"});
    state.module.children = [first, second];
    const target = {casePath:["cfg","module","DuplicateTitleProbe"],
        executionNodeId:"case_1",module:"module",modulePath:"module.vxt",
        name:"DuplicateTitleProbe"};
    const duplicate = {...target,executionNodeId:"case_2"};
    assert.deepEqual(await configureFixture(state.configuration,
        ["DuplicateTitleProbe","DuplicateTitleProbe"], [target,duplicate]),
        ["DuplicateTitleProbe","DuplicateTitleProbe"]);
    assert.equal(first.get("Enabled"), true);
    assert.equal(second.get("Enabled"), true);
});

test("编译 TestUnit 用例按名称选择", async () => {
    const state = fixture("vtest");
    const target = {casePath:["cfg","chosen"],executionNodeId:"case_1",name:"chosen"};
    assert.deepEqual(await configureFixture(state.configuration, ["chosen"], [target]), ["chosen"]);
    assert.equal(state.chosen.get("Enabled"), true);
    assert.equal(state.sibling.get("Enabled"), false);
});

test("TestVariant 回读未生效时中止配置", async () => {
    const state = fixture("communication");
    state.module.set = () => {};
    state.module.properties.TestVariant = "A";
    await assert.rejects(configureFixture(state.configuration,["chosen"],[
        {casePath:["cfg","module","B","chosen"],executionNodeId:"case_1",
            module:"module",modulePath:"module.vxt",variant:"B",name:"chosen"}
    ]), /切换未生效/);
});

test("按名称选择第二个 TestConfiguration，等待 Profile 生效再读取 TestUnits", async () => {
    const state = fixture("vtest");
    const config = state.root;
    state.configuration.properties.TestConfigurations.items.unshift(new Element("first"));
    let reads = 0;
    config.call = (method,name) => {
        if (method === "SetVariantProfileAsync") {
            assert.equal(name, "Comfort");
        } else {
            assert.equal(method,"GetCurrentVariantProfile");
            return ++reads < 2 ? "Basis" : "Comfort";
        }
    };
    const target = {casePath:["cfg","tests","Comfort","module","chosen"],
        executionNodeId:"case_1",testConfiguration:"tests",profile:"Comfort",unit:"module",name:"chosen"};
    assert.deepEqual(await configureFixture(state.configuration,["chosen"],[target]),["chosen"]);
    assert.ok(reads >= 3);
});

// 模拟 CANoe 19 数字枚举。统计脚本发起的请求，内部联动不算 COM 写入。
function xmlFixture(sizes) {
    const state = fixture("communication");
    const reads = [], writes = [], illegal = [];
    function element(name, children) {
        return {
            name, children, enabled: true, refuse: false,
            get(key) {
                reads.push([name, key]);
                if (key === "Type") return children ? 2 : 1;
                if (key === "Enabled") return this.enabled;
                if (key === "Name") return children ? "" : name;
                if (children && key === "Title") return this.name;
                if (children && key === "SequenceEx") return new Collection(children);
                if (!children && key === "Ident") return "";
                illegal.push([name, key]);
                throw new Error("无效属性 " + key);
            },
            set(key, value) {
                writes.push([name, key, value]);
                if (this.refuse) throw new Error("只读");
                this.enabled = value;
                for (const child of children || []) child.enabled = value;
            }
        };
    }
    const groups = sizes.map((size, i) => element("组" + i, Array.from({ length: size },
        (_, j) => element("用例" + j))));
    const { root, module, configuration } = state;
    root.properties.Enabled = module.properties.Enabled = true;
    module.properties.SequenceEx = new Collection(groups);
    const target = {module:"module",name:"用例0",casePath:["cfg","module","组0","用例0"],
        executionNodeId:"case_1",groups:[{name:"组0"}]};
    const run = () => configureFixture(configuration, [target.name], [target]);
    return { ...state, groups, reads, writes, illegal, target, run };
}

test("CANoe 19 大型 XML 工程单选只访问目标组，重复勾选零写入", async () => {
    const sizes = [39,39,36,84,54,112,72,104,20,257,518,126,37,18,83,18,9,2,2,1,7,20,179,16,1];
    assert.equal(sizes.reduce((a,b) => a + b), 1854);
    const { run, root, module, groups, reads, writes, illegal } = xmlFixture(sizes);
    messages.length = 0;
    assert.deepEqual(await run(), ["用例0"]);
    assert.match(messages[0], /正在选择用例.*计划 1 条/);
    assert.match(messages.at(-1), /用例选择结束.*已确认 1 条.*耗时/);
    assert.deepEqual(root.writes, []);
    assert.deepEqual(module.writes, []);
    assert.deepEqual(illegal, []);
    assert.equal(writes.length, 24 + 38);
    assert.deepEqual(reads.filter(([, key]) => key === "SequenceEx"),
        [["组0", "SequenceEx"], ["组0", "SequenceEx"]]);
    assert.equal(groups.flatMap(group => group.children).filter(item => item.enabled).length, 1);
    writes.length = 0;
    assert.deepEqual(await run(), ["用例0"]);
    assert.equal(writes.length, 0);
});

test("无法整组禁用时逐项取消，叶子仍拒绝时不放行", async () => {
    const { run, groups, illegal } = xmlFixture([2, 3]);
    groups[1].refuse = true;
    assert.deepEqual(await run(), ["用例0"]);
    assert.ok(groups[1].children.every(child => !child.enabled));
    groups[1].children[1].enabled = groups[1].children[1].refuse = true;
    await assert.rejects(run(), /无法取消勾选.*用例1/);
    assert.match(messages.at(-1), /用例选择结束.*选择未完成.*用例1/);
    assert.deepEqual(illegal, []);
});

test("同名组匹配不唯一、集合中途读取失败、未知枚举均中止", async () => {
    const state = xmlFixture([2, 3]);
    state.groups[1].name = "组0";
    await assert.rejects(state.run(), /唯一定位/);
    const collection = state.module.properties.SequenceEx;
    collection.item = i => {
        if (i === 2) throw new Error("无法读取第二项");
        return state.groups[0];
    };
    await assert.rejects(state.run(), /无法读取第二项/);
    state.groups[0].get = () => 0;
    state.module.properties.SequenceEx = new Collection([state.groups[0]]);
    await assert.rejects(state.run(), /无法识别/);
    assert.deepEqual(state.writes, []);
});

test("vTESTstudio 数字类型按 Caption 和 Elements 枚举，不探测 XML 属性", async () => {
    const state = fixture("vtest");
    const illegal = [];
    for (const item of [state.group, state.nested, state.chosen, state.sibling, state.cousin]) {
        item.properties.Type = item.children.length ? 3 : 5;
        item.properties.Caption = item.properties.Name;
        const get = item.get.bind(item);
        item.get = key => {
            if (!["Caption", "Type", "Enabled", "Id", "Elements"].includes(key)
                    || (key === "Elements" && !item.children.length)) illegal.push(key);
            return get(key);
        };
    }
    assert.deepEqual(await configureFixture(state.configuration, ["chosen"]), ["chosen"]);
    assert.deepEqual(illegal, []);
});

test("勾选复核成功后按序启动测量和模块，只读取所选用例的判定", async () => {
    const state = xmlFixture([4, 2]);
    const selected = state.groups[0].children[0];
    const get = selected.get.bind(selected);
    let started = false;
    selected.get = key => {
        if (key !== "Verdict") return get(key);
        assert.equal(started, true);
        return 1;
    };
    state.module.call = method => {
        assert.equal(method, "Start");
        started = true;
        messages.push("模块启动");
    };
    messages.length = 0;
    await state.run();
    await startFixture();
    const steps = messages.filter(text => !text.startsWith("[CANoe 调试]"));
    assert.equal(steps.length, 5);
    assert.match(steps[0], /^正在选择用例/);
    assert.match(steps[1], /^用例选择结束/);
    assert.deepEqual(steps.slice(2, 4), ["测量启动", "模块启动"]);
    assert.match(steps[4], /^\[CANoe 用例结果\].*用例0.*通过/);
    assert.deepEqual(state.illegal, []);
});

test("勾选中途 COM 断开保留错误码并停止写入", async () => {
    const state = xmlFixture([3, 2]);
    const failure = Object.assign(new Error("断开"), {details: {hresult: "0x80010108"}});
    state.groups[0].children[1].set = () => { throw failure; };
    await assert.rejects(state.run(), error => error === failure && error.canoeFatal);
    assert.deepEqual(state.writes, []);
    assert.match(messages.at(-1), /用例选择结束.*0x80010108/);
});
