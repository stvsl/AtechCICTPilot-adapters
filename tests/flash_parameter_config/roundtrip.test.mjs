import {isBuiltinParameter, platforms, projectTree, readLibrary, saveLibrary, selectModel} from "../../flash_parameter_config/ui/model.mjs";
import {editModel, addParameter, removeParameter, parameterRows, parameterLibrary} from "../../flash_parameter_config/ui/presets.mjs";
import {buildArchive, createConfig, loadConfig, workbookValues} from "../../flash_parameter_config/ui/model.mjs";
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
const pack = source => zipSync(Object.fromEntries(Object.entries(source).map(([k, v]) => [k, strToU8(v)])));
const didPath = "xl/worksheets/DIDData.xml";
parts[didPath] += '<row r="8"><c r="B8"><v>CfgF187</v></c><c r="C8"/></row>';
const template = pack(parts);
const noDid = pack({...parts, [didPath]: ""});
const repeatedDid = pack({...parts, [didPath]: [
    '<row r="1"><c r="A1"><v>ECU软件版本号-F189</v></c><c r="C1"><v>标签</v></c></row>',
    '<row r="2"><c r="B2"><v>CfgF189</v></c><c r="C2"><v>旧值</v></c></row>',
    '<row r="3"><c r="B3"><v>CfgF189</v></c><c r="C3"><v> 0090 </v></c></row>',
    '<row r="4"><c r="A4"><v>零件BOM号-F187</v></c><c r="C4"><v>0001</v></c></row>',
].join("")});
const blank = loadConfig({config: {}}).config;
check(!blank.oem && !blank.platform && !blank.model && !Object.keys(blank.values).length, "新建时三级项目和参数均应为空");
rejects(() => buildArchive(blank, template), "未选择项目不能保存");
for (const brand of ["吉利", "奇瑞"]) {
    const platform = platforms[brand];
    const library = readLibrary();
    const tree = projectTree(library);
    const did = readWorkbook(repeatedDid, brand, platform, {didOnly: true});
    check(did.CfgF189 === (brand === "吉利" ? "0090" : "标签"), "吉利优先按变量末行，奇瑞按名称或变量首行");
    check(did.CfgF187 === "0001", "两平台均支持按中文名称回填 DID");
    const partial = createConfig(brand);
    check(!partial.platform && !partial.model, "选厂商不能自动选平台和车型");
    selectModel(partial, brand, platform, "", library);
    check(!partial.model && !Object.keys(partial.values).length, "选平台不能自动选车型或加载参数");
    rejects(() => buildArchive(partial, template), "缺少车型不能保存");
    for (const model of tree[brand][platform]) {
        const config = createConfig(brand, platform, model, library);
        const preset = library[brand].models[model];
        check(Object.entries(preset).every(([key, value]) => config.values[key] === value), "选定车型后自动加载预设");
        check(config.values.CfgF189 === "", "车型预设不能填入 DID");
        Object.assign(config.values, {CfgPowerPort: "31", CfgF187: "保留空白行", CfgF195: "保留缺失行"});
        const {values, count} = workbookValues(config, template);
        check(count === 1 && values.CfgF189 === "0007" && !config.values.CfgF189, "只预览非空 DID 并保留前导零");
        check(JSON.stringify(values) === JSON.stringify({...config.values, CfgF189: "0007"}), "自动回填不能修改基础参数或清空其他 DID");
        check(JSON.stringify(workbookValues(config, noDid).values) === JSON.stringify(config.values), "无匹配 DID 时保留全部参数");
        check(workbookValues(config, template, {restore:true}).values.CfgPowerPort === "65", "主动恢复原表仍可读取基础参数");
        check(preset.CfgPowerPort !== "31", "编辑不能改写车型预设");
        Object.assign(config.values, values, {CfgPowerPort: "", CfgPlatform: "0"});
        const zip = unzipSync(new Uint8Array(buildArchive(config, template)));
        const selection = Object.entries(zip).map(([path, bytes]) => ({path, bytes: bytes.slice().buffer}));
        const saved = loadConfig({selection});
        check(JSON.stringify(saved.config) === JSON.stringify(config), "配置重开不一致");
        check(saved.template.length === template.length && template.every((b, i) => b === saved.template[i]), "模板未原样保存");
        const edited = {...saved.config.values, CfgDriverFile: "driver", CfgF189: "0099"};
        const bytes = writeWorkbook(saved.template, brand, platform, model, edited);
        check(readWorkbook(bytes, brand, platform).CfgF189 === "0099", "手工编辑未写入");
        check(readWorkbook(bytes, brand, platform).CfgPowerPort === "65", "空值不得覆盖模板或回退到预设");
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
for (const oem of ["吉利", "奇瑞"]) {
    const data = readLibrary();
    const rows = parameterRows(data[oem]);
    const {models} = data[oem];
    const before = JSON.stringify({rows, models});
    for (const item of [...rows]) {
        check(isBuiltinParameter(oem, item.id), `${oem} 未识别内置参数 ${item.id}`);
        rejects(() => removeParameter(oem, rows, models, item), `不允许删除 ${item.id}`);
    }
    check(JSON.stringify({rows, models}) === before, "拒绝删除不得改变任一车型或参数定义");
    // 即使绕过列表直接提交结构完整但缺项的设置，也不能丢失内置映射。
    delete data[oem].labels.CfgMaxLength;
    for (const values of Object.values(models)) delete values.CfgMaxLength;
    rejects(() => saveLibrary(storage, JSON.stringify(data)), "禁止保存删除内置项后的设置");
    check(!entries.size, "拒绝保存不得写入设置");
    let existing = JSON.stringify(data);
    const partial = {getItem: () => existing, setItem: (_, value) => { existing = value; }};
    data[oem].labels.CfgPlatform = "平台注释";
    saveLibrary(partial, JSON.stringify(data));
    const savedLabels = readLibrary(partial)[oem].labels;
    check(savedLabels.CfgPlatform === "平台注释" && !("CfgMaxLength" in savedLabels),
        "已有缺项不阻断注释编辑，也不能自动覆盖设置");
}
check(!isBuiltinParameter("吉利", "CfgWakeupType") && isBuiltinParameter("奇瑞", "CfgWakeupType"), "内置项按平台识别");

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
check(!config.oem && !config.model, "存在全局预设时也不能默认选中项目");
selectModel(config, brand, platforms[brand], "E22H", task.library);
config.values.CfgF189 = "0009";
selectModel(config, brand, config.platform, name, task.library);
check(config.values.CfgPowerPort === "23" && config.values.CfgF189 === "0009", "切换车型自动载入已保存预设，并保留同平台 DID");
check(config.values.serial === "007" && workbookValues(config, template).values.serial === "007", "自动加载的自定义参数不受导入影响");
config.values.CfgPowerPort = "";
const zip = unzipSync(new Uint8Array(buildArchive(config, template)));
const saved = JSON.parse(strFromU8(zip["config.json"]));
check(Object.keys(saved).sort().join() === "labels,model,oem,platform,values", "任务不可归档预设库");
const selection = Object.entries(zip).map(([path, bytes]) => ({path, bytes: bytes.slice().buffer}));
const revised = readLibrary(storage);
editModel(revised, brand, name, "rename", "改名");
const updated = definitions(revised);
removeParameter(brand, updated[brand], revised[brand].models, updated[brand].find(item => item.key === "serial"));
saveLibrary(storage, JSON.stringify(parameterLibrary(revised, updated)));
const remaining = readLibrary(storage)[brand];
check(!("serial" in remaining.labels) && Object.values(remaining.models).every(values => !("serial" in values)),
    "删除自定义参数应移除所有车型的对应值");
check(remaining.models["改名"].CfgPowerPort === "23", "删除自定义参数不得影响内置参数值");
for (const source of [readonly, undefined, {getItem: () => "损坏"}]) {
    const reopened = loadConfig({selection, storage: source}).config;
    check(JSON.stringify(reopened) === JSON.stringify(saved), "全局更新不可影响既存任务");
    check(reopened.values.serial === "007" && reopened.values.CfgPowerPort === "", "必须保留自定义字段和空值");
}
editModel(revised, "奇瑞", "CAN", "delete");
rejects(() => editModel(revised, "奇瑞", "ETH", "delete"), "禁止删除末个车型");
