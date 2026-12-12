/* 运行真实脚本的两条配置路径，仅用内存对象模拟 CANoe 父级勾选的传播。 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { resolveSync } from "./support/atech_hooks.mjs";

const entryUrl = new URL("../canoe_test_adapter/scripts/canoe_test.js", import.meta.url).href;
const taskStub = "data:text/javascript," + encodeURIComponent(`
    export function device() { return "19"; }
    export function setPauseHandlers() {}
    export function info() {}
    export function isCancelled() { return false; }
    export function checkCancelled() {}
    export function checkpoint() { return 0; }
    export function delay() {}
    export function publish() {}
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
                canoe.configuration = configuration;
                requestedTestCaseNames = names.slice();
                activeProject = { Index: 1, TestCaseNames: names.slice() };
                configurationPlans = [{ configId: "fixture", testCaseNames: names.slice(), targets: locations || names.map((name,i) => ({name,caseId:"id"+i})) }];
                await configureProjectTests();
                return selectedTestCases.map((item) => item.name);
            }
        ` };
    }
});

const { configureFixture } = await import(entryUrl);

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
            /Unable to disable unselected CANoe test case: sibling/);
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
            /Unable to disable unselected CANoe test case: other-case/);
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

test("TestVariant 切换后重新枚举，仅勾选 ident 对应的同名用例", async () => {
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
    const target = {caseId:"c2",module:"module",modulePath:"module.vxt",variant:"Sport",
        name:"common",ident:"T2"};
    assert.deepEqual(await configureFixture(state.configuration, ["common"],[target]), ["common"]);
    assert.equal(first.get("Enabled"),false);
    assert.equal(second.get("Enabled"),true);
    assert.equal(module.get("TestVariant"),"Sport");
    await assert.rejects(configureFixture(state.configuration,["common"],[{...target,ident:""}]),/唯一定位/);
});

test("TestVariant 回读未生效时中止配置", async () => {
    const state = fixture("communication");
    state.module.set = () => {};
    state.module.properties.TestVariant = "A";
    await assert.rejects(configureFixture(state.configuration,["chosen"],[
        {caseId:"c",module:"module",modulePath:"module.vxt",variant:"B",name:"chosen"}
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
    const target = {caseId:"c",testConfiguration:"tests",profile:"Comfort",unit:"module",name:"chosen"};
    assert.deepEqual(await configureFixture(state.configuration,["chosen"],[target]),["chosen"]);
    assert.ok(reads >= 3);
});
