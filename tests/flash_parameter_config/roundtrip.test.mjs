import {sheets, platforms, projectTree, readLibrary, saveLibrary, selectModel} from "../../flash_parameter_config/ui/model.mjs";
import {editModel, addParameter, removeParameter, parameterRows, parameterLibrary} from "../../flash_parameter_config/ui/presets.mjs";
import {buildArchive, createConfig, loadConfig, workbookValues} from "../../flash_parameter_config/ui/model.mjs";
import {readWorkbook, writeWorkbook} from "../../flash_parameter_config/ui/workbook.mjs";
import {strFromU8, strToU8, unzipSync, zipSync} from "../../flash_parameter_config/ui/vendor/portable-xlsx.mjs";

function check(condition, message) {
    if (!condition) throw new Error(message);
}

// 最小脱敏表：DID 保留前导零，通用和专项区分预设与导入，附加部件模拟宏表。
const parts = {
    "[Content_Types].xml": '<Types><Override ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>',
    "xl/vbaProject.bin": "仅测试宏部件过滤",
    "xl/workbook.xml": "",
    "xl/_rels/workbook.xml.rels": "",
};
for (const [sheet, key, row, text] of [["General", "CfgPowerPort", 13, "65"], ["Special", "CfgMaxLength", 14, "0x123"], ["DIDData", "CfgF189", 7, "0007"], ["FlashPath", "CfgDriverFile", 4, "driver"]]) {
    parts["xl/workbook.xml"] += `<sheet name="${sheet}" r:id="${sheet}"/>`;
    parts["xl/_rels/workbook.xml.rels"] += `<Relationship Id="${sheet}" Target="worksheets/${sheet}.xml"/>`;
    parts[`xl/worksheets/${sheet}.xml`] = `<row r="${row}"><c r="B${row}"><v>${key}</v></c><c r="C${row}"><v>${text}</v></c></row>`;
}
const pack = source => zipSync(Object.fromEntries(Object.entries(source).map(([k, v]) => [k, strToU8(v)])));
const didPath = "xl/worksheets/DIDData.xml";
parts[didPath] += '<row r="8"><c r="B8"><v>CfgF187</v></c><c r="C8"/></row>';
for (const sheet of sheets) {
    parts[`xl/worksheets/${sheet}.xml`] += `<row r="50"><c r="B50"><v>CfgSame</v></c><c r="C50"><v>${sheet}-原值</v></c></row>`;
}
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
    const did = readWorkbook(repeatedDid, brand, platform, {didOnly: true}).DIDData;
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
        const {DIDData, ...defaults} = config.values;
        check(JSON.stringify(preset) === JSON.stringify(defaults), "选定车型只加载常规和专项默认值");
        check(DIDData.CfgF189 === "" && Object.values(DIDData).every(value => value === ""), "新建工程的 DID 为空");
        config.values.General.CfgPowerPort = "31";
        Object.assign(config.values.DIDData, {CfgF187: "保留空白行", CfgF195: "保留缺失行"});
        const {values, count} = workbookValues(config, template);
        check(count === 1 && values.DIDData.CfgF189 === "0007" && !config.values.DIDData.CfgF189, "只预览非空 DID 并保留前导零");
        check(JSON.stringify(values) === JSON.stringify({...config.values, DIDData: {...config.values.DIDData, CfgF189: "0007"}}), "自动回填不能修改通用或专项参数或清空其他 DID");
        check(JSON.stringify(workbookValues(config, noDid).values) === JSON.stringify(config.values), "无匹配 DID 时保留全部参数");
        const restored = workbookValues(config, template, {restore:true}).values;
        check(restored.General.CfgPowerPort === "65" && restored.Special.CfgMaxLength === "0x123", "主动恢复读取通用和专项参数");
        check(restored.DIDData.CfgF187 === "" && restored.DIDData.CfgF195 === "", "恢复清空空白和缺失行");
        check(preset.General.CfgPowerPort !== "31", "编辑不能改写车型预设");
        config.values = values;
        Object.assign(config.values.General, {CfgPowerPort: "", CfgPlatform: "0"});
        const zip = unzipSync(new Uint8Array(buildArchive(config, template)));
        const selection = Object.entries(zip).map(([path, bytes]) => ({path, bytes: bytes.slice().buffer}));
        const saved = loadConfig({selection});
        check(JSON.stringify(saved.config) === JSON.stringify(config), "配置重开不一致");
        check(saved.template.length === template.length && template.every((b, i) => b === saved.template[i]), "模板未原样保存");
        saved.config.values.DIDData.CfgF189 = "0099";
        const bytes = writeWorkbook(saved.template, brand, platform, saved.config.values, {CfgDriverFile: "driver"});
        check(readWorkbook(bytes, brand, platform).DIDData.CfgF189 === "0099", "手工编辑未写入");
        check(readWorkbook(bytes, brand, platform).General.CfgPowerPort === "65", "空值不得覆盖模板或回退到预设");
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
const definitions = data => Object.fromEntries(Object.entries(data).map(([oem, entry]) => [oem, parameterRows(entry)]));
const brand = "吉利";
for (const [oem, platform] of Object.entries(platforms)) {
    const library = readLibrary();
    const other = oem === brand ? "奇瑞" : brand;
    const before = JSON.stringify(library[other]);
    const {models} = library[oem];
    const [first, second] = Object.keys(models);
    const groups = definitions(library);
    const prepare = () => parameterLibrary(library, groups);
    for (const sheet of sheets) {
        const rows = groups[oem][sheet];
        const row = rows[0];
        const old = row.key;
        const original = models[first][sheet]?.[old];
        row.key = "改名后";
        row.label = "修改注释";
        const renamed = prepare()[oem];
        check(renamed.labels[sheet][row.key] === row.label, "三组定义均可修改名称和注释");
        if (sheet !== "DIDData") check(renamed.models[first][sheet][row.key] === original, "内置项改名需保留默认值");
        removeParameter(groups[oem], models, sheet, row);
        check(Object.values(models).every(values => !(old in (values[sheet] ?? {}))), "删除须清理本组全部车型");
        addParameter(groups[oem], models, sheet);
        const added = rows.at(-1);
        rejects(prepare, "新增空行必须填写参数名");
        for (const key of [rows[0].key, "CfgDriverFile", "__proto__", "前后空格 "]) {
            added.key = key;
            rejects(prepare, "禁止本组重名、无效名称和保留字段");
        }
        Object.assign(added, {key: "CfgSame", label: "同名"});
        if (sheet === "DIDData") {
            check(Object.values(models).every(values => !("DIDData" in values)), "增删改 DID 定义不能带入车型值");
            continue;
        }
        models[first][sheet][added.id] = `值-${sheet}`;
        check(prepare()[oem].models[second][sheet].CfgSame === "", "新增不应复制到其他车型");
    }
    const fresh = editModel(library, oem, first, "add", "空白车型");
    const copy = editModel(library, oem, first, "copy", "复制车型");
    check(!("DIDData" in models[fresh]) && !("DIDData" in models[copy]), "新增或复制车型均无 DID 分组");
    for (const sheet of ["General", "Special"]) {
        const rows = groups[oem][sheet];
        const values = models[fresh][sheet];
        check(Object.keys(values).length === rows.length && Object.values(values).every(value => value === ""), "空白车型只继承定义");
        models[copy][sheet][rows.at(-1).id] = "独立值";
        check(models[first][sheet][rows.at(-1).id] === `值-${sheet}`, "复制车型不能共享默认值");
    }
    editModel(library, oem, fresh, "delete");
    const submitted = prepare();
    check(JSON.stringify(submitted[other]) === before, "编辑不能改变另一平台");
    check(!entries.size, "草稿不能提前写入");
    models[second].General.CfgPowerPort = "错误";
    let invalid;
    try { saveLibrary(storage, prepare()); } catch (error) { invalid = error; }
    check(invalid?.brand === oem && invalid.model === second && invalid.sheet === "General" && invalid.key === "CfgPowerPort", "校验应定位到车型、组和参数");
    check(!entries.size, "校验失败不应写入");
    saveLibrary(storage, submitted);
    const task = loadConfig({storage: {getItem: storage.getItem}});
    const {config} = task;
    check(!config.oem && !config.model, "有预设时也不能默认选中项目");
    selectModel(config, oem, platform, first, task.library);
    check(config.values.DIDData.CfgSame === "", "自定义 DID 不读取其他分组同名预设");
    const restored = workbookValues(config, template, {restore:true}).values;
    const imported = workbookValues(config, template).values;
    config.values.DIDData.CfgSame = "值-DIDData";
    const edited = writeWorkbook(template, oem, platform, config.values, {CfgDriverFile:"driver"});
    const written = readWorkbook(edited, oem, platform, {fields:config.labels});
    for (const sheet of sheets) {
        check(restored[sheet].CfgSame === `${sheet}-原值`, "按工作表恢复同名变量");
        check(imported[sheet].CfgSame === (sheet === "DIDData" ? "DIDData-原值" : `值-${sheet}`), "导入只回填 DID 分组");
        check(written[sheet].CfgSame === `值-${sheet}`, "写入必须隔离工作表同名键");
    }
    check(readWorkbook(edited, oem, platform).Special.CfgMaxLength === (oem === brand ? "0x123" : config.values.Special.CfgMaxLength), "删除的参数不得改写模板");
    config.values.General.CfgPowerPort = "";
    const zip = unzipSync(new Uint8Array(buildArchive(config, template)));
    const saved = JSON.parse(strFromU8(zip["config.json"]));
    check(Object.keys(saved).sort().join() === "labels,model,oem,platform,values", "任务不可归档预设库");
    const selection = Object.entries(zip).map(([path, bytes]) => ({path, bytes: bytes.slice().buffer}));
    selectModel(config, oem, platform, second, task.library);
    check(config.values.General.CfgSame === "" && config.values.DIDData.CfgSame === "值-DIDData", "同平台切换车型保留已填 DID");
    selectModel(config, other, platforms[other], Object.keys(task.library[other].models)[0], task.library);
    check(Object.values(config.values.DIDData).every(value => value === ""), "跨平台不能带入原工程的 DID");
    const revised = readLibrary(storage);
    editModel(revised, oem, first, "rename", "改名");
    const updated = definitions(revised);
    const rows = updated[oem].DIDData;
    for (const item of [...rows]) removeParameter(updated[oem], revised[oem].models, "DIDData", item);
    saveLibrary(storage, parameterLibrary(revised, updated));
    const remaining = readLibrary(storage)[oem];
    check(!Object.keys(remaining.labels.DIDData).length && remaining.models["改名"].General.CfgSame === "值-General", "清空整组不应影响其他组或复活已删除的项");
    for (const source of [storage, undefined, {getItem: () => "损坏"}]) {
        const reopened = loadConfig({selection, storage: source}).config;
        check(JSON.stringify(reopened) === JSON.stringify(saved), "全局更新不可改变既存任务");
        check(reopened.values.DIDData.CfgSame === "值-DIDData" && reopened.values.General.CfgPowerPort === "", "必须保留自定义字段和空值");
    }
    entries.clear();
}

const original = readLibrary();
const old = readLibrary();
old[brand].models.E22H.General.CfgPowerPort = "77";
old[brand].labels.DIDData.Extra = "附加 DID";
old[brand].models.E22H.DIDData = {CfgF189: "旧默认值", Extra: "不应带入"};
const cleaned = readLibrary({getItem: () => JSON.stringify(old)});
const freshTask = createConfig(brand, platforms[brand], "E22H", cleaned);
check(freshTask.values.General.CfgPowerPort === "77" && freshTask.values.DIDData.CfgF189 === ""
    && freshTask.values.DIDData.Extra === "", "忽略旧 DID 默认值并保留自定义定义和其他预设");
saveLibrary(storage, cleaned);
const persisted = JSON.parse(entries.values().next().value);
check(!("DIDData" in persisted[brand].models.E22H) && persisted[brand].labels.DIDData.Extra === "附加 DID", "不得持久化车型 DID");
rejects(() => saveLibrary(storage, old), "不接受含 DID 数据的车型默认参数");
const flat = Object.fromEntries(Object.entries(original).map(([oem, {labels, models}]) => [oem, {
    labels: {...labels.General, ...labels.Special, Extra: "附加参数"},
    models: Object.fromEntries(Object.entries(models).map(([name, group]) => [name, {...group.General, ...group.Special, Extra:"007"}])),
}]));
const grouped = readLibrary({getItem: () => JSON.stringify(flat)});
check(grouped[brand].models.E22H.General.Extra === "007" && grouped[brand].models.E22H.Special.CfgMaxLength === "0xFFA", "平铺预设按工作表迁移");
const flatTask = {oem:brand, platform:platforms[brand], model:"E22H", labels:flat[brand].labels,
    values:{...flat[brand].models.E22H, ...createConfig(brand, platforms[brand], "E22H").values.DIDData, CfgF189:"0009"}};
check(loadConfig({config:flatTask}).config.values.DIDData.CfgF189 === "0009", "归组时保留已有任务的 DID");
editModel(grouped, "奇瑞", "CAN", "delete");
rejects(() => editModel(grouped, "奇瑞", "ETH", "delete"), "禁止删除末个车型");
