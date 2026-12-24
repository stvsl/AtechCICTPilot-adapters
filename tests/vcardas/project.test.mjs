import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
import {fixture, reset} from "../support/local_project_stub.mjs";

const stub = new URL("./project_fs.mjs", import.meta.url).href;
registerHooks({
    resolve(specifier, context, next) {
        if (specifier === "@atech/fs") return {url: stub, shortCircuit: true};
        return next(specifier, context);
    }
});
const {createExecutionPlan, prepareTestSetupLayout, prepareUserFiles, softwareRoot} =
    await import("../../vcardas_bootloader_adapter/scripts/vcardas/project.js");

const root = "workspace://fixture";
const project = "project/打包外层/工程 A";
const das = `${project}/Example.das`;
const flash = `${project}/Flash`;
const script = ecu => `${flash}/${ecu}/CAPL/通用 脚本.CAN`;
const dll = ecu => `${flash}/${ecu}/DLL/通用库.dll`;
const driver = "01_DriverOrSBL";
const app = "03_TestVersion_APP";
const parts = [
    ["cfgDriverHex", "Driver.hex", `${driver}/FlashFile/通用 & 引导.HEX`],
    ["cfgDriverRsa", "Driver.rsa", `${driver}/RSA/签名(一).rsa`],
    ["cfgAppHex", "App.hex", `${app}/FlashFile/other target.hex`],
    ["cfgAppRsa", "App.rsa", `${app}/RSA/签名(一).RSA`]
];

function media(prefix = "FL/") {
    return parts.map(([, , path]) => prefix + path);
}

// 四个声明刻意乱序；在注释和字面量内放同名假声明与分隔符。
function capl(prefix = "before", bom = "", newline = "\n") {
    return bom + [
        "/*@!Encoding:65001*/",
        '/* 配置区：\nchar cfgAppHex[256] = "不要改"; } */',
        "variables", "{",
        '  // char cfgDriverHex[256] = "注释";',
        `  char cfgAppHex[256]    = "${prefix}_App.hex"; /*保留*/`,
        `  char cfgAppRsa[256]    = "${prefix}_App.rsa";`,
        `  char cfgDriverHex[256] = "${prefix}_Driver.hex";`,
        `  char /*注释*/ cfgDriverRsa [ 256 ] = /*}*/ "${prefix}_Driver.rsa" ; // 保留`,
        '  char note[128] = "/* } char cfgAppHex[3] = \\"x\\"; //";',
        "  long gCfgReqId = 0x735; int cfgDrvVerify = 2;",
        "}", "testcase TC01() {",
        `  if (cfgAppHex[0] == '}') write("%s", cfgAppHex);`,
        "}"
    ].join(newline);
}

function plan(names = ["FL"], files = media(), change = () => {}) {
    const entries = new Map([[das, "工程"]]);
    for (const ecu of names) {
        entries.set(script(ecu), capl());
        entries.set(dll(ecu), "库");
    }
    for (const path of files) entries.set("media/" + path, "内容：" + path);
    change(entries);
    reset(root, entries);
    return createExecutionPlan(root + "/project", root + "/media");
}

function target(name, prefix = name) {
    return {name, moduleName: `Flash_${name}`, scriptUri: `${root}/${script(name)}`,
        dllUri: `${root}/${dll(name)}`,
        files: parts.map(([key, suffix, path]) => ({key, name: `${prefix}_${suffix}`,
            uri: `workspace://stage/${prefix}_${suffix}`, sourceUri: `${root}/media/${name}/${path}`}))};
}

test("由唯一 .das 所在目录定位 Flash，精确选择并排序，文件原名与 ECU 无关", () => {
    const result = plan(["FR", "F", "FL"], [...media("FR/"), ...media("FL/"),
        "FR/05_TestVersion_CAL/FlashFile/cal.hex", "FL/测试件.s19", "readme.txt"], entries => {
        entries.set(`${flash}/FR/CAPL/include.cin`, "额外资源");
        entries.set("project/Flash/Other/CAPL/wrong.can", "工程外的同名目录");
    });
    assert.deepEqual(result, {projectUri: `${root}/${das}`, targets: [target("FL"), target("FR")]});
    assert.ok(!fixture.listed.some(([uri]) => uri.includes("05_TestVersion_CAL")));
    assert.equal(fixture.outputs.size, 0);
    assert.deepEqual(plan(["F", "FL", "FR"]).targets, [target("FL")]);
});

test("离线目录直接读取，平台 ZIP 单独解压且保留唯一的 ECU 层", () => {
    const uri = "input://SOFTWARE_PACKAGE";
    for (const archive of [false, true]) {
        reset(uri, new Map(media().map(path => [path, "内容"])), archive);
        const folder = softwareRoot(uri);
        assert.equal(folder, archive ? "workspace://software" : uri);
        assert.deepEqual(fixture.extractions, archive ? [folder] : []);
    }
});

test("单目标也不能省略 ECU 层；未知名称、大小写不符、混合层级和空软件包均拒绝", () => {
    assert.throws(() => plan(["FL"], media("")), /ECU/);
    assert.throws(() => plan(["FL", "FR"], media("")), /ECU/);
    assert.throws(() => plan(["FL"], media("fl/")), /ECU.*fl/);
    assert.throws(() => plan(["FL"], [...media(), ...media("FLZCU/")]), /FLZCU/);
    assert.throws(() => plan(["FL"], [...media(), ...media("")]), /ECU/);
    assert.throws(() => plan(["FL"], [...media(), ...media("FL/FR/")]), /混入/);
    assert.throws(() => plan(["FL"], []), /软件包/);
});

test("各 ECU 四项都须唯一非空，应用和驱动都不接受 CBF 或其他格式", () => {
    const both = paths => plan(["FL", "FR"], [...media(), ...paths]);
    const files = media("FR/");
    for (const path of files) {
        assert.throws(() => both(files.filter(other => other !== path)), /缺少目录.*FR/);
        assert.throws(() => both([...files, path.replace(/[^/]+$/, "other" + path.slice(-4))]), /FR.*唯一/);
        assert.throws(() => both(files.map(other => other === path ? path.slice(0, -4) + ".cbf" : other)),
            /FR.*只接受.*\.cbf/);
        assert.throws(() => plan(["FR"], files, entries => entries.set("media/" + path, "")), /FR.*为空/);
    }
    assert.throws(() => both(files.slice(2)), /FR.*01_DriverOrSBL/);
    assert.throws(() => both(files.slice(0, 2)), /FR.*03_TestVersion_APP/);
    assert.throws(() => both([...files, `FR/${app}/FlashFile/legacy.cbf`]), /FR.*唯一/);
});

test("工程须唯一且同级，拒绝旧布局、缺少脚本或 DLL、空文件和重复候选", () => {
    const change = edit => plan(["FL"], media(), edit);
    assert.throws(() => change(entries => entries.delete(das)), /das.*唯一/);
    assert.throws(() => change(entries => entries.set("project/other.DAS", "另一个")), /das.*唯一/);
    assert.throws(() => change(entries => {
        entries.delete(das);
        entries.set("project/wrong.das", "不在同级");
    }), /缺少目录.*Flash/);
    assert.throws(() => change(entries => {
        entries.delete(script("FL"));
        for (const old of ["capl/FL.can", "APP/old.hex", "Flashdriver/old.hex", "put_pkg.cmd", "profile.ini"]) {
            entries.set(`${flash}/FL/${old}`, "旧版");
        }
    }), /缺少目录.*CAPL/);
    for (const path of [script("FL"), dll("FL")]) {
        assert.throws(() => change(entries => entries.delete(path)), /缺少目录/);
        assert.throws(() => change(entries => entries.set(path, "")), /为空/);
        assert.throws(() => change(entries => entries.set(path.replace(/[^/]+$/, "b" + path.slice(-4)), "多余")),
            /唯一/);
    }
});

test("ECU 保留安全字符和长度边界，拒绝 Windows 设备名和忽略大小写的冲突", () => {
    for (const invalid of ["控制器", "-X", "ECU 1", "ECU.", "A".repeat(129), "CON", "com1", "Nul", "LPT9"]) {
        assert.throws(() => plan([invalid]), /ECU 名称/);
    }
    assert.throws(() => plan(["FL", "fl"]), /重名/);
    assert.throws(() => plan(["FL"], [...media(), ...media("fl/")]), /重名/);
    assert.deepEqual(plan(["_1-X"], media("_1-X/")).targets, [target("_1-X")]);
});

test("长 ECU 仅压缩用户文件别名，按名称顺序跳过已有前缀，所有别名短于 60 字节", () => {
    const a = "A".repeat(48);
    const names = [a.repeat(2), "ecu1", "Z".repeat(128), a];
    const {targets} = plan(names, names.flatMap(name => media(name + "/")));
    assert.deepEqual(targets, [target(a), target(names[0], "ECU2"), target(names[2], "ECU3"), target("ecu1")]);
    const all = targets.flatMap(t => t.files.map(f => f.name.toLowerCase()));
    assert.equal(new Set(all).size, 16);
    assert.ok(all.every(name => name.length < 60));
});

test("按 ECU 独立暂存，仅替换四个值；保留 BOM、换行、注释、转义引号与地址等配置", () => {
    const result = plan(["F", "FL", "FR"], [...media(), ...media("FR/")], entries => {
        entries.set(script("FL"), capl("before", "\ufeff", "\r\n"));
        entries.set(script("F"), "未选中，不改写");
    });
    const inputs = new Map(fixture.entries);
    prepareUserFiles(result);
    assert.deepEqual(fixture.entries, inputs);
    const expected = new Map([
        [target("FL").scriptUri, capl("FL", "\ufeff", "\r\n")],
        [target("FR").scriptUri, capl("FR")]
    ]);
    for (const ecu of ["FL", "FR"]) {
        for (const [, suffix, path] of parts) {
            expected.set(`workspace://stage/${ecu}_${suffix}`, `内容：${ecu}/${path}`);
        }
    }
    assert.deepEqual(fixture.outputs, expected);
});

test("第二个 ECU 脚本有歧义时拒绝整组，绝不改写注释或前序脚本", () => {
    const declaration = 'char cfgDriverHex[256] = "before_Driver.hex";';
    const bad = [
        ["// " + declaration, /缺少声明.*cfgDriverHex/],
        ["/* " + declaration + " */", /缺少声明.*cfgDriverHex/],
        [declaration + declaration, /cfgDriverHex 重复/],
        [declaration + "char cfgDriverHex[256];", /cfgDriverHex.*初始化/],
        [declaration.replace("256", "13"), /容量/],
        [declaration.replace("256", "SIZE"), /初始化/],
        [declaration.replace('"before_Driver.hex"', "getFile()"), /初始化/],
        [declaration.replace('";', '" + "x";'), /初始化/],
        [declaration + '"', /未闭合/],
        ["#if 0\n" + declaration + "\n#endif", /条件编译/],
        ["// 续行\\\n" + declaration, /续行/],
        [declaration + "\u0000", /UTF-8/]
    ];
    for (const [text, expected] of bad) {
        const result = plan(["FL", "FR"], [...media(), ...media("FR/")], entries => {
            entries.set(script("FR"), capl().replace(declaration, text));
        });
        assert.throws(() => prepareUserFiles(result), expected);
        assert.equal(fixture.outputs.size, 0);
    }
});

test("拒绝非 UTF-8 编码声明、局部遮蔽、额外赋值和越界脚本", () => {
    const text = capl();
    for (const [source, expected] of [
        [text.replace("65001", "936"), /UTF-8/],
        [text + "/*", /未闭合/],
        [text.replace("variables", "testcase Fake()"), /variables/],
        [text + 'void f() { char cfgAppHex[32] = "local"; }', /variables/],
        [text + 'void f() { cfgAppHex = "path"; }', /variables/],
        [text + "void f() { cfgAppHex[0] += 1; }", /variables/],
        [text + 'char cfgDriverRsa[99] = "local"', /未结束/],
        [text + "{", /大括号/]
    ]) {
        const result = plan(["FL"], media(), entries => entries.set(script("FL"), source));
        assert.throws(() => prepareUserFiles(result), expected);
        assert.equal(fixture.outputs.size, 0);
    }
    const result = plan();
    result.targets[0].scriptUri = "input://CONFIG_PACKAGE/Flash.can";
    assert.throws(() => prepareUserFiles(result), /任务工作区/);
    assert.throws(() => prepareTestSetupLayout("input://CONFIG_PACKAGE/Test.das"), /任务工作区/);
    assert.equal(fixture.outputs.size, 0);
});

test("执行计划中的暂存路径或别名被替换时必须拒绝写入", () => {
    for (const change of [{uri: "input://SOFTWARE_PACKAGE/file.hex"}, {name: 'x"; //'}]) {
        const result = plan();
        Object.assign(result.targets[0].files[0], change);
        assert.throws(() => prepareUserFiles(result), /安全短别名/);
        assert.equal(fixture.outputs.size, 0);
    }
});

test("暂存冲突不覆盖、不写回脚本，布局仅写任务工作区工程同级", () => {
    const result = plan();
    fixture.outputs.set("workspace://stage/FL_Driver.hex", "已存在");
    assert.throws(() => prepareUserFiles(result), /已存在/);
    assert.deepEqual([...fixture.outputs], [["workspace://stage/FL_Driver.hex", "已存在"]]);
    prepareTestSetupLayout(result.projectUri);
    const layout = JSON.parse(fixture.outputs.get(`${root}/${project}/Layout.json`));
    assert.equal(layout.Documents[0].Name, "测试配置");
});
