import {applyPreset, projectTree, readLibrary, saveLibrary, selectModel} from "../../flash_parameter_config/ui/model.mjs";
import {editModel, addParameter, removeParameter, parameterRows, parameterLibrary} from "../../flash_parameter_config/ui/presets.mjs";
import {buildArchive, createConfig, loadConfig} from "../../flash_parameter_config/ui/model.mjs";
import {readWorkbook, writeWorkbook} from "../../flash_parameter_config/ui/workbook.mjs";
import {strFromU8, strToU8, unzipSync, zipSync} from "../../flash_parameter_config/ui/vendor/portable-xlsx.mjs";

function check(condition, message) {
    if (!condition) throw new Error(message);
}

// 最小脱敏表：DID 保留前导零，基础参数区分预设与导入，附加部件模拟宏表。
const parts = {
    "[Content_Types].xml": '<Types><Override ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>',
    "xl/vbaProject.bin": "仅测试宏部件过滤",
    "xl/workbook.xml": "",
    "xl/_rels/workbook.xml.rels": "",
};
for (const [sheet, key, row, text] of [["General", "CfgPowerPort", 13, "65"], ["DIDData", "CfgF189", 7, "0007"], ["FlashPath", "CfgDriverFile", 4, "driver"]]) {
    parts["xl/workbook.xml"] += `<sheet name="${sheet}" r:id="${sheet}"/>`;
    parts["xl/_rels/workbook.xml.rels"] += `<Relationship Id="${sheet}" Target="worksheets/${sheet}.xml"/>`;
    parts[`xl/worksheets/${sheet}.xml`] = `<row r="${row}"><c r="B${row}"><v>${key}</v></c><c r="C${row}"><v>${text}</v></c></row>`;
}
const template = zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
for (const brand of ["吉利", "奇瑞"]) {
    const {platform} = createConfig(brand);
    const library = readLibrary();
    const tree = projectTree(library);
    for (const model of tree[brand][platform]) {
        const config = createConfig(brand, platform, model);
        check(Object.values(config.values).every(v => v === ""), "新建不应预填参数");
        check(library[brand].models[model].CfgPowerPort, "仍应保留手动预设");
        const values = readWorkbook(template, brand, platform, model);
        check(values.CfgF189 === "0007", "DID 必须保留前导零");
        check(values.CfgPowerPort === "65", "两种平台均应导入基础参数");
        Object.assign(config.values, values, {CfgPowerPort: "", CfgPlatform: "0"});
        const zip = unzipSync(new Uint8Array(buildArchive(config, template)));
        const selection = Object.entries(zip).map(([path, bytes]) => ({path, bytes: bytes.slice().buffer}));
        const saved = loadConfig({selection});
        check(JSON.stringify(saved.config) === JSON.stringify(config), "配置重开不一致");
        check(saved.template.length === template.length && template.every((b, i) => b === saved.template[i]), "模板未原样保存");
        const edited = {...saved.config.values, CfgDriverFile: "driver", CfgF189: "0099"};
        const bytes = writeWorkbook(saved.template, brand, platform, model, edited);
        check(readWorkbook(bytes, brand, platform, model).CfgF189 === "0099", "手工编辑未写入");
        check(readWorkbook(bytes, brand, platform, model).CfgPowerPort === "65", "空值不得覆盖模板或回退到预设");
        const book = unzipSync(bytes);
        check(!book["xl/vbaProject.bin"] && !strFromU8(book["[Content_Types].xml"]).includes("macroEnabled"), "输出不得包含宏部件");
    }
}

function rejects(operation, message) {
    try { operation(); } catch { return; }
    throw new Error(message);
}

const entries = new Map();
const storage = {getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value)};
const library = readLibrary(storage);
const brand = "吉利";
const name = editModel(library, brand, "SX11-A7", "copy", "新车型");
const models = library[brand].models;
models[name].CfgPowerPort = "23";
check(models["SX11-A7"].CfgPowerPort === "5", "复制车型不能共享字段值");
const definitions = data => Object.fromEntries(Object.entries(data).map(([oem, entry]) => [oem, parameterRows(entry)]));
const fields = definitions(library);
const rows = fields[brand];
const prepare = () => parameterLibrary(library, fields);
addParameter(rows, models);
const row = rows.at(-1);
const fresh = editModel(library, brand, name, "add", "空白车型");
check(Object.keys(models[fresh]).length === rows.length && Object.values(models[fresh]).every(value => value === ""), "空白车型保留新增定义但不复制默认值");
editModel(library, brand, fresh, "delete");
rejects(prepare, "新增空行必须填写参数名");
for (const key of ["CfgPowerPort", "CfgF189", "CfgDriverFile", "__proto__"]) {
    row.key = key;
    rejects(prepare, "禁止重复名称和保留字段");
}
Object.assign(row, {key: "unit", label: "单元"});
models[name][row.id] = "007";
check(prepare()[brand].models[name].unit === "007", "新增行的值必须保留");
Object.assign(row, {key: "serial", label: "编号"});
const prepared = prepare();
check(prepared[brand].models[name].serial === "007" && prepared[brand].models.E22H.serial === "", "改名应保留各车型原值");
check(!entries.size, "编辑草稿不能提前写入设置");
const submitted = JSON.stringify(prepared);
models[name].CfgPowerPort = "错误";
let invalid;
try { saveLibrary(storage, JSON.stringify(prepare())); } catch (error) { invalid = error; }
check(invalid?.brand === brand && invalid.model === name, "保存错误须能定位到未选中的车型");
check(!entries.size, "校验失败不应写入");
saveLibrary(storage, submitted);
const readonly = {getItem: storage.getItem};
const task = loadConfig({storage: readonly});
const {config} = task;
config.values.CfgF189 = "0009";
selectModel(config, brand, config.platform, name, task.library);
check(config.values.CfgPowerPort === "" && config.values.CfgF189 === "0009", "切换车型只保留 DID");
applyPreset(config, task.library);
check(config.values.CfgPowerPort === "23" && config.values.CfgF189 === "0009", "手动载入使用已提交快照");
config.values.CfgPowerPort = "";
const zip = unzipSync(new Uint8Array(buildArchive(config, template)));
const saved = JSON.parse(strFromU8(zip["config.json"]));
check(Object.keys(saved).sort().join() === "labels,model,oem,platform,values", "任务不可归档预设库");
const selection = Object.entries(zip).map(([path, bytes]) => ({path, bytes: bytes.slice().buffer}));
const revised = readLibrary(storage);
editModel(revised, brand, name, "rename", "改名");
const updated = definitions(revised);
removeParameter(updated[brand], revised[brand].models, updated[brand].find(item => item.key === "serial"));
saveLibrary(storage, JSON.stringify(parameterLibrary(revised, updated)));
for (const source of [readonly, undefined, {getItem: () => "损坏"}]) {
    const reopened = loadConfig({selection, storage: source}).config;
    check(JSON.stringify(reopened) === JSON.stringify(saved), "全局更新不可影响既存任务");
    check(reopened.values.serial === "007" && reopened.values.CfgPowerPort === "", "必须保留自定义字段和空值");
}
editModel(revised, "奇瑞", "CAN", "delete");
rejects(() => editModel(revised, "奇瑞", "ETH", "delete"), "禁止删除末个车型");
