import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
import {fixture, reset} from "../support/local_project_stub.mjs";

const stub = new URL("../support/local_project_stub.mjs", import.meta.url).href;
registerHooks({
    resolve(specifier, context, next) {
        if (specifier === "@atech/fs") return {url: stub, shortCircuit: true};
        return next(specifier, context);
    }
});
const {createExecutionPlan, softwareRoot} = await import("../../vcardas_bootloader_adapter/scripts/vcardas/project.js");

const driver = "01_DriverOrSBL";
const app = "03_TestVersion_APP";
const root = "workspace://fixture";

// 故意让文件名与 ECU 无关，多目标共用同名的不同文件。
function media(prefix = "") {
    return [driver + "/FlashFile/boot.hex", driver + "/RSA/d.rsa",
        app + "/FlashFile/FR_not_a_target.cbf", app + "/RSA/a.rsa"].map(path => prefix + path);
}

function plan(names, files, extra = {}) {
    const entries = new Map([["project/Example.das", "project"]]);
    for (const name of names) {
        const folder = "project/Flash/" + name + "/";
        for (const path of ["APP/old.hex", "Flashdriver/old.hex", "put_pkg.cmd", "profile.ini",
            `capl/${name}.can`, `DLL/lib_${name}.dll`]) entries.set(folder + path, "fixture");
    }
    for (const path of files) entries.set("media/" + path, "firmware");
    for (const [path, content] of Object.entries(extra)) entries.set(path, content);
    reset(root, entries);
    return createExecutionPlan(root + "/project", root + "/media");
}

test("单目标允许省略 ECU 层，只取 01 和 03，不读取 CAL 和根目录测试件", () => {
    const {targets} = plan(["FL"], [...media(), "05_TestVersion_CAL/FlashFile/cal.hex", "TamperSW.s19"]);
    assert.deepEqual(targets.map(t => t.name), ["FL"]);
    assert.equal(targets[0].driver.image.name, "boot.hex");
    assert.equal(targets[0].app.signature.name, "a.rsa");
    assert.ok(!fixture.listed.some(([uri]) => uri.includes("05_TestVersion_CAL")));
});

test("按 ECU 目录精确匹配、排序，重名文件不串用，目标名允许互为前缀", () => {
    const {targets} = plan(["FR", "F", "FL"], [...media("FR/"), ...media("FL/")]);
    assert.deepEqual(targets.map(t => t.name), ["FL", "FR"]);
    for (const t of targets) {
        const base = `${root}/media/${t.name}/`;
        assert.equal(t.app.image.uri, base + app + "/FlashFile/FR_not_a_target.cbf");
        assert.equal(t.driver.signature.uri, base + driver + "/RSA/d.rsa");
    }
});

test("多目标工程可单刷，裸目录、未知目标和混合层级均拒绝", () => {
    const names = ["FL", "FR"];
    assert.deepEqual(plan(names, media("FL/")).targets.map(t => t.name), ["FL"]);
    assert.throws(() => plan(names, media()), /多个.*ECU/);
    assert.throws(() => plan(names, [...media("FL/"), ...media("FLZCU/")]), /FLZCU/);
    assert.throws(() => plan(["FL"], [...media(), ...media("FL/")]), /混合/);
    assert.throws(() => plan(names, [...media("FL/"), ...media("FL/FR/")]), /混合/);
    assert.throws(() => plan(names, []), /软件包/);
});

test("任一 ECU 缺失、重复或包含错误格式时整份计划失败", () => {
    const both = files => plan(["FL", "FR"], [...media("FL/"), ...files.map(path => "FR/" + path)]);
    assert.throws(() => both(media().slice(2)), /FR.*01_DriverOrSBL/);
    assert.throws(() => both(media().slice(0, 3)), /FR.*RSA/);
    assert.throws(() => both([...media(), app + "/FlashFile/new.hex"]), /FR.*FlashFile.*唯一/);
    assert.throws(() => both([...media(), driver + "/RSA/x.rsa"]), /FR.*RSA.*唯一/);
    assert.throws(() => both(media().map(s => s.replace("boot.hex", "boot.cbf"))), /FR.*hex/);
    assert.throws(() => both(media().map(s => s.replace("boot.hex", "boot.s19"))), /FR.*hex/);
    assert.throws(() => both(media().map(s => s.replace("boot.hex", "bad&name.hex"))), /CMD/);
    assert.throws(() => plan(["FL"], media(), {[`media/${app}/RSA/a.rsa`]: ""}), /为空/);
});

test("仍校验工程唯一性、配套脚本和打包依赖", () => {
    assert.throws(() => plan(["FL"], media(), {"project/b.das": "extra"}), /das.*唯一/);
    assert.throws(() => plan(["FL"], media(), {"project/Flash/FL/capl/FL_2.can": "extra"}), /CAPL.*唯一/);
    assert.throws(() => plan(["FL"], media(), {"project/Flash/FL/put_pkg.cmd": "../tools/missing.py"}), /打包依赖/);
});

test("离线目录直接读取，平台文件解到不同于工程的目录，不剥离单个 ECU 目录", () => {
    const uri = "input://SOFTWARE_PACKAGE";
    for (const zip of [false, true]) {
        reset(uri, new Map(media("FL/").map(path => [path, "fixture"])), zip);
        const folder = softwareRoot(uri);
        assert.equal(folder, zip ? "workspace://software" : uri);
        assert.deepEqual(fixture.extractions, zip ? [folder] : []);
    }
});
