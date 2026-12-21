import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

const url = new URL("../../vcardas_bootloader_adapter/PackageInfo.json", import.meta.url);
const manifest = JSON.parse(await readFile(url, "utf8"));
const inputs = Object.fromEntries(manifest.RequirementProperty.map(field => [field.id, field]));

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
