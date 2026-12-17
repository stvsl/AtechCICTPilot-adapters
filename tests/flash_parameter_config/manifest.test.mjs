import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

test("刷写工程复用 CANoe 两种测试工程，只有参数配置启用插件界面", async () => {
    const url = new URL("../../flash_parameter_config/PackageInfo.json", import.meta.url);
    const {PlatformEngineeringInfo, RequirementProperty} = JSON.parse(await readFile(url, "utf8"));
    const projects = ["CANOE_TEST_PACKAGE_TEST_MODEL", "CANOE_TEST_PACKAGE_TEST_UNIT"];
    const config = "FLASH_PARAMETER_CONFIG";
    const ids = items => items.map(item => item.EngineeringPackageId).sort();
    assert.deepEqual(ids(PlatformEngineeringInfo), [...projects, config]);
    assert.deepEqual(ids(PlatformEngineeringInfo.filter(item => item.EnablePluginUI)), [config]);
    const platform = id => RequirementProperty.find(item => item.id === id).platform;
    assert.deepEqual(platform("project"), {type: "EngineeringPackage", tags: projects});
    assert.deepEqual(platform("config"), {type: "EngineeringPackage", tags: [config]});
});

test("保留原工程及记录槽位，新增必选工作簿与两项按平台发布的软件", async () => {
    const url = new URL("../../flash_parameter_config/PackageInfo.json", import.meta.url);
    const {Outputs} = JSON.parse(await readFile(url, "utf8"));
    const slots = Object.fromEntries(Outputs.Publications.map(s => [s.id, s]));
    for (const id of ["ENGINEERING", "REPORT", "WORKBOOK", "TAMPER_HW", "TAMPER_SW"]) {
        assert.equal(slots[id].cardinality, "one");
        assert.equal(slots[id].required, !id.startsWith("TAMPER_"));
    }
    assert.deepEqual(slots.WORKBOOK.mediaTypes, ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
    assert.deepEqual(slots.TAMPER_HW.mediaTypes, ["application/octet-stream"]);
    assert.deepEqual(slots.TAMPER_SW.mediaTypes, slots.TAMPER_HW.mediaTypes);
});
