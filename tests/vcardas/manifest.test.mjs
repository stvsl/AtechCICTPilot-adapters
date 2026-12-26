import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

const url = new URL("../../vcardas_bootloader_adapter/PackageInfo.json", import.meta.url);
const manifest = JSON.parse(await readFile(url, "utf8"));
const inputs = Object.fromEntries(manifest.RequirementProperty.map(field => [field.id, field]));

test("启动声明授权仅属于本机可选布尔属性，不由工作流传入或默认开启", () => {
    const key = "VCARDAS_ACCEPT_DISCLAIMER";
    const option = manifest.OnDeviceProperty.find(item => item.id === key);
    assert.equal(option.type, "boolean");
    assert.equal(option.required, false);
    assert.equal(option.defaultValue, undefined);
    assert.equal(inputs[key], undefined);
});

test("平台按 VCarDAS 刷写工程类型筛选 CONFIG_PACKAGE，离线仍只接受 ZIP", () => {
    const id = "VCAR_DAS_FLASH_PACKAGE";
    assert.equal(manifest.NodeType, "Flash");
    const entry = manifest.PlatformEngineeringInfo.find(item => item.EngineeringPackageId === id);
    assert.equal(entry.EngineeringPackageNameCN, "VCarDAS 刷写工程");
    assert.deepEqual(inputs.CONFIG_PACKAGE.platform, {type: "EngineeringPackage", tags: [id]});
    assert.equal(inputs.CONFIG_PACKAGE.type, "file");
    assert.equal(inputs.CONFIG_PACKAGE.fileExtension, ".zip");
    assert.equal(inputs.CONFIG_PACKAGE.required, true);
    assert.equal(manifest.LocalScanDirProperty, undefined);
});

test("软件包通过单一目录上传，平台保留层级，不再提供分散固件输入", () => {
    assert.deepEqual(Object.keys(inputs).sort(), ["CONFIG_PACKAGE", "SOFTWARE_PACKAGE"]);
    assert.equal(inputs.SOFTWARE_PACKAGE.type, "directory");
    assert.equal(inputs.SOFTWARE_PACKAGE.required, true);
    assert.deepEqual(inputs.SOFTWARE_PACKAGE.platform, {type: "Original", transfer: "zip"});
});

test("固定阶段只启动动态调度，发布整批结果和每 ECU 证据", async () => {
    const dsl = await readFile(new URL("StepConfig.groovy", url), "utf8");
    const exports = [...dsl.matchAll(/runjs[(]"scripts[/]entry[.]js", "([a-zA-Z]+)"[)]/g)].map(m => m[1]);
    assert.deepEqual(exports, ["prepare", "openTool", "beginExecution", "collectResults", "cleanup"]);
    assert.equal(manifest.DefaultFailAction, "stop");
    const slots = new Map(manifest.Outputs.Publications.map(p => [p.id, p]));
    for (const name of ["vcardas-summary", "vcardas-execution-plan", "vcardas-results"]) {
        assert.equal(slots.get(name).cardinality, "one");
        assert.equal(slots.get(name).required, true);
    }
    for (const name of ["vcardas-files", "vcardas-compile", "report"]) {
        assert.equal(slots.get(name).cardinality, "many");
    }
    assert.ok(!slots.has("packing") && !slots.has("vcardas-loaded"));
});
