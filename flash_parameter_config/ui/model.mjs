import {geely, chery, readWorkbook} from "./workbook.mjs";
import {zipSync, strToU8, strFromU8} from "./vendor/portable-xlsx.mjs";

const projects = {
    "E22H": "1",
    "P658": "1",
    "SS11-A1": "1",
    "SS11-R1FL": "1",
    "SX11-A3": "1",
    "VX11-A5": "1",
    "E211": "2",
    "E21H": "2",
    "SX11-A7": "3",
    "SXA5-SXA6": "4",
};

const labels = {
    "CfgPlatform": "平台标志位",
    "CfgProject": "项目标志位",
    "CfgReportTitle": "报告打印名称",
    "CfgMaxLength": "36 传输最大长度",
    "CfgByteAlignment": "字节对齐长度",
    "CfgPowerPort": "程控电源 COM 口",
    "CfgTestCanChannel": "车速报文发送通道",
    "CfgPressureTestTimes": "刷写压测次数（实际为 5 倍）",
};

function preset(name) {
    const project = projects[name];
    const aligned = project === "2" || project === "4";
    return {
        CfgPlatform: "1", CfgProject: project, CfgReportTitle: `${name}刷写测试报告`,
        CfgMaxLength: aligned ? "0xFE2" : "0xFFA", CfgByteAlignment: aligned ? "0x20" : "0x08",
        CfgPowerPort: "5", CfgTestCanChannel: "1", CfgPressureTestTimes: "10",
    };
}

const catalog = {
    "奇瑞": {
        "EEA5.0": [],
        "EEA4.0": []
    },
    "吉利": {
        "1.0平台": [],
        "3.0平台": [
            "SS21",
            "P162"
        ]
    },
    "上汽": {
        "SHB-FLSM": [],
        "SHB-IADM": [],
        "SHA-FLSM": []
    },
    "小米": {
        "尾翼": [],
        "拖车钩": []
    },
    "捷途": {},
    "长安": {},
    "北汽": {}
};
const domains = {
    "CAN": {
        "CfgWakeupType": "0",
        "CfgPowerSupplyType": "1",
        "CfgPowerPort": "7",
        "CfgTestCanChannel": "1",
        "CfgControlCanChannel": "2",
        "CfgDiagCanChannel": "1",
        "CfgECUInit": "1000",
        "CfgPlatform": "0",
        "CfgProject": "0",
        "CfgReportTitle": "EEA5.0刷写测试报告",
        "CfgDiagSendMode": "2",
        "CfgPowerOnRequestProgramming": "0",
        "CfgPartSupportFlag": "1",
        "CfgECUAppMsg": "0x258",
        "CfgMaxLength": "0xFFA",
        "CfgByteAlignment": "0x8",
        "CfgPressureTestTimes": "200",
        "Cfg1002_NRC78": "1",
        "CfgMin78": "1500",
        "CfgMax78": "5000"
    },
    "ETH": {
        "CfgWakeupType": "0",
        "CfgPowerSupplyType": "1",
        "CfgPowerPort": "7",
        "CfgTestCanChannel": "1",
        "CfgControlCanChannel": "2",
        "CfgDiagCanChannel": "1",
        "CfgECUInit": "3000",
        "CfgPlatform": "0",
        "CfgProject": "0",
        "CfgReportTitle": "EEA5.0刷写测试报告",
        "CfgDiagSendMode": "1",
        "CfgPowerOnRequestProgramming": "1",
        "CfgPartSupportFlag": "1",
        "CfgECUAppMsg": "0x23B",
        "CfgMaxLength": "0x8002",
        "CfgByteAlignment": "0x200",
        "CfgPressureTestTimes": "200",
        "Cfg1002_NRC78": "1",
        "CfgMin78": "1500",
        "CfgMax78": "5000"
    }
};

export function schema({oem, platform}) {
    if (oem === "吉利" && platform === "1.0平台") return geely;
    if (oem === "奇瑞" && platform === "EEA5.0") return chery;
    return null;
}

export const sheetNames = {General: "常规参数", Special: "专项参数", DIDData: "DID 数据"};
export const sheets = Object.keys(sheetNames);
export const presetSheets = ["General", "Special"];

export function bySheet(make, groups = sheets) {
    return Object.fromEntries(groups.map(sheet => [sheet, make(sheet)]));
}

// 将原有平铺预设和任务按模板归组。没有工作表信息的自定义项归入常规参数。
function splitFields(layout, fields) {
    const result = bySheet(() => ({}));
    for (const [key, value] of Object.entries(fields)) {
        checkName(key);
        const sheet = sheets.find(name => Object.hasOwn(layout[name], key)) ?? "General";
        result[sheet][key] = value;
    }
    return result;
}

function groupPresets(oem, entry) {
    const grouped = typeof entry.labels.General === "object";
    const layout = schema({oem, platform: platforms[oem]});
    const fields = grouped ? entry.labels : splitFields(layout, entry.labels);
    if (!grouped) fields.DIDData = {...layout.DIDData};
    const models = {};
    for (const [name, values] of Object.entries(entry.models)) {
        checkName(name);
        const model = grouped ? values : splitFields(layout, values);
        // 忽略旧车型预设中的 DID，平台定义和已保存的工程值独立保留。
        delete model.DIDData;
        models[name] = model;
    }
    return {labels: fields, models};
}

function defaults() {
    return {
        吉利: groupPresets("吉利", {labels, models: Object.fromEntries(Object.keys(projects).map(name => [name, preset(name)]))}),
        奇瑞: groupPresets("奇瑞", {labels: {...chery.General, ...chery.Special}, models: domains}),
    };
}

export const platforms = {吉利: "1.0平台", 奇瑞: "EEA5.0"};
const storageKey = "flash.presets.v1";

export function projectTree(library) {
    const tree = JSON.parse(JSON.stringify(catalog));
    for (const [brand, version] of Object.entries(platforms)) {
        tree[brand][version] = Object.keys(library[brand].models);
    }
    return tree;
}

export function createConfig(oem = "", platform = "", model = "", library) {
    const config = {};
    selectModel(config, oem, platform, model, library);
    return config;
}

export function selectModel(config, oem, platform, model, library) {
    const previous = config.oem === oem && config.platform === platform ? config.values.DIDData : null;
    Object.assign(config, {oem, platform, model, values: {}, labels: {}});
    if (!schema(config) || !model) return;
    const {labels, models} = (library ?? defaults())[oem];
    if (!Object.hasOwn(models, model)) throw new Error("未找到车型预设");
    config.labels = bySheet(sheet => ({...labels[sheet]}));
    config.values = bySheet(sheet => ({...models[model][sheet]}), presetSheets);
    // DID 只属于当前工程，同平台切换车型时保留同名项。
    config.values.DIDData = Object.fromEntries(Object.keys(labels.DIDData).map(key => [key, previous?.[key] ?? ""]));
}

// 导入只合并非空 DID，显式恢复按当前任务的三张表重建全部值。
export function workbookValues(config, bytes, {restore = false} = {}) {
    const {oem, platform, labels} = config;
    const data = readWorkbook(bytes, oem, platform, {fields: labels, didOnly: !restore});
    const count = Object.values(data).reduce((sum, group) => sum + Object.keys(group).length, 0);
    const values = bySheet(sheet => restore
        ? Object.fromEntries(Object.keys(labels[sheet]).map(key => [key, data[sheet][key] ?? ""]))
        : {...config.values[sheet], ...data[sheet]});
    return {values, count};
}

export function checkName(name) {
    if (typeof name !== "string" || !name.trim() || name !== name.trim() || name.length > 120
        || /[\x00-\x1f]/.test(name) || Object.prototype.hasOwnProperty.call(Object.prototype, name)) {
        throw new Error("名称无效：请使用 1 至 120 个字符，避免保留名和首尾空格。");
    }
}

function strings(record, keys) {
    if (!record || typeof record !== "object" || Array.isArray(record) || Object.keys(record).length !== keys.length)
        throw new Error("参数数量与预设不一致");
    for (const key of keys) {
        checkName(key);
        const text = record[key];
        if (typeof text !== "string" || /[\x00-\x1f]/.test(text) || [...text].length > 256)
            throw Object.assign(new Error(`${key} 须为不含控制字符的字符串，最多 256 个字符。`), {key});
    }
}

function checkGroups(groups, expected = sheets) {
    if (!groups || Object.keys(groups).length !== expected.length || expected.some(sheet => !Object.hasOwn(groups, sheet)))
        throw new Error(`参数分组应为${expected.map(sheet => sheetNames[sheet]).join("、")}。`);
}

function checkFields(layout, labels) {
    checkGroups(labels);
    for (const sheet of sheets) {
        const keys = Object.keys(labels[sheet] ?? {});
        strings(labels[sheet], keys);
        if (keys.some(key => Object.hasOwn(layout.FlashPath, key))) throw new Error("参数与刷写路径保留字段重名");
    }
}

function checkValues(layout, labels, values, groups = sheets) {
    checkGroups(values, groups);
    for (const sheet of groups) {
        const fields = labels[sheet];
        try {
            strings(values[sheet], Object.keys(fields));
            for (const [key, label] of Object.entries(fields)) {
                const text = values[sheet][key];
                if (!text.trim() || sheet === "DIDData" || !Object.hasOwn(layout[sheet], key)) continue;
                if (key === "CfgReportTitle") {
                    if ([...text].length > 120) throw Object.assign(new Error("报告打印名称最多 120 个字符。"), {key});
                    continue;
                }
                const hex = ["CfgMaxLength", "CfgByteAlignment", "CfgECUAppMsg"].includes(key);
                const zero = layout === chery || key === "CfgPlatform" || key === "CfgProject";
                if ((!/^\d+$/.test(text) && !(hex && /^0x[0-9a-f]+$/i.test(text))) || (!zero && /^(?:0x)?0+$/i.test(text)))
                    throw Object.assign(new Error(`${label || key} 须为${zero ? "非负" : "正"}整数${hex ? "（支持 0x 十六进制）" : ""}。`), {key});
            }
        } catch (error) {
            throw Object.assign(error, {sheet});
        }
    }
}

function validateLibrary(library) {
    if (Object.keys(library ?? {}).length !== Object.keys(platforms).length) throw new Error("预设平台不完整。");
    for (const [oem, platform] of Object.entries(platforms)) {
        const layout = schema({oem, platform});
        const {labels, models} = library[oem] ?? {};
        checkFields(layout, labels);
        if (!models || typeof models !== "object" || Array.isArray(models) || !Object.keys(models).length)
            throw new Error(`${oem} 请至少保留一个车型。`);
        for (const [name, values] of Object.entries(models)) {
            try {
                checkName(name);
                checkValues(layout, labels, values, presetSheets);
            } catch (error) {
                error.message = `${oem} / ${name} / ${sheetNames[error.sheet] ?? "车型"}：${error.message}`;
                throw Object.assign(error, {brand: oem, model: name});
            }
        }
    }
    return library;
}

export function readLibrary(storage) {
    const raw = storage?.getItem(storageKey);
    if (raw == null) return defaults();
    const library = JSON.parse(raw);
    for (const oem of Object.keys(platforms)) library[oem] = groupPresets(oem, library[oem]);
    return validateLibrary(library);
}

export function saveLibrary(storage, submitted) {
    if (!storage) throw new Error("宿主未提供插件设置存储，无法保存。");
    storage.setItem(storageKey, JSON.stringify(validateLibrary(submitted)));
}

export function validate(config) {
    const layout = schema(config);
    if (!layout) throw new Error("该平台尚未提供刷写参数工具，请选择吉利 1.0平台或奇瑞 EEA5.0。");
    const {oem, platform, model} = config;
    checkName(model);
    let {labels, values} = config;
    if (typeof values?.General !== "object") {
        labels = labels ? splitFields(layout, labels) : defaults()[oem].labels;
        labels.DIDData = {...layout.DIDData};
        values = splitFields(layout, values);
    }
    checkFields(layout, labels);
    checkValues(layout, labels, values);
    return {oem, platform, model, values, labels};
}

export function buildArchive(config, template) {
    if (!config.oem || !config.platform || !config.model) throw new Error("请先选齐厂商、平台和车型。");
    if (!schema(config)) throw new Error("请选择支持刷写配置的平台。");
    if (!(template instanceof Uint8Array) || !template.length) throw new Error("请先导入 Excel 参数表。");
    const json = strToU8(JSON.stringify(validate(config)));
    if (Math.max(json.length, template.length) > 2 * 1024 * 1024) throw new Error("配置或模板超过宿主单文件上限 2 MiB。");
    return zipSync({"config.json": json, "template.xlsx": template}, {level: 0}).buffer;
}

export function loadConfig({selection, config, storage}) {
    let template = null, warning = "", library;
    try { library = readLibrary(storage); }
    catch (error) {
        warning = `全局预设读取失败，暂用内置预设：${error.message}`;
        library = defaults();
    }
    if (selection != null) {
        const get = name => selection.find(entry => entry.path === name)?.bytes;
        if (!Array.isArray(selection) || selection.length !== 2 || !(get("config.json") instanceof ArrayBuffer)
            || !(get("template.xlsx") instanceof ArrayBuffer) || !get("template.xlsx").byteLength)
            throw new Error("配置包须包含 config.json 和 template.xlsx。");
        config = JSON.parse(strFromU8(new Uint8Array(get("config.json"))));
        template = new Uint8Array(get("template.xlsx"));
    } else if (config == null || (typeof config === "object" && !Array.isArray(config) && !Object.keys(config).length)) {
        return {config: createConfig(), template, library, warning};
    }
    return {config: validate(config), template, library, warning};
}
