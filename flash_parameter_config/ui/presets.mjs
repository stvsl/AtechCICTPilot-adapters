import {bySheet, checkName, platforms, presetSheets, schema, sheetNames} from "./model.mjs";

export function editModel(library, oem, model, mode, name) {
    const {models} = library[oem];
    if (mode === "delete") {
        if (Object.keys(models).length === 1) throw new Error("请至少保留一个车型。");
        delete models[model];
        return Object.keys(models)[0];
    }
    checkName(name);
    if (name in models) throw new Error("车型名称已存在，请填写新名称。");
    models[name] = bySheet(sheet => mode === "add"
        ? Object.fromEntries(Object.keys(models[model][sheet]).map(id => [id, ""]))
        : {...models[model][sheet]}, presetSheets);
    if (mode === "rename") delete models[model];
    return name;
}

// 行标识在当前工作表内稳定，改名和互换名称时仍能找到每个车型的原值。
export function parameterRows({labels}) {
    return bySheet(sheet => Object.entries(labels[sheet]).map(([id, label]) => ({id, key: id, label})));
}

export function addParameter(groups, models, sheet) {
    const rows = groups[sheet];
    let id = `new-${rows.length}`;
    while (rows.some(row => row.id === id)) id += "-";
    rows.push({id, key: "", label: ""});
    if (!presetSheets.includes(sheet)) return;
    for (const values of Object.values(models)) values[sheet][id] = "";
}

export function removeParameter(groups, models, sheet, row) {
    const rows = groups[sheet];
    const index = rows.indexOf(row);
    if (index < 0) return;
    rows.splice(index, 1);
    if (!presetSheets.includes(sheet)) return;
    for (const values of Object.values(models)) delete values[sheet][row.id];
}

function sheetLabels(brand, sheet, rows) {
    const layout = schema({oem: brand, platform: platforms[brand]});
    const labels = {};
    rows.forEach(({key, label}, index) => {
        try {
            if (!key.trim()) throw new Error("请填写参数名。");
            checkName(key);
            if (key in labels) throw new Error(`参数名 ${key} 重复。`);
            if (key in layout.FlashPath) throw new Error(`${key} 是刷写路径保留字段。`);
            if (/[\x00-\x1f]/.test(label) || [...label].length > 256)
                throw Object.assign(new Error("注释请勿包含控制字符，最多 256 个字符。"), {fieldIndex: 1});
            labels[key] = label;
        } catch (error) {
            error.message = `${brand} · ${platforms[brand]} / ${sheetNames[sheet]} 第 ${index + 1} 行：${error.message}`;
            throw Object.assign(error, {brand, sheet, index});
        }
    });
    return labels;
}

export function parameterLibrary(library, definitions) {
    const result = {};
    for (const [brand, groups] of Object.entries(definitions)) {
        const labels = bySheet(sheet => sheetLabels(brand, sheet, groups[sheet]));
        const models = {};
        for (const [name, values] of Object.entries(library[brand].models)) {
            models[name] = bySheet(sheet => Object.fromEntries(
                groups[sheet].map(({id, key}) => [key, values[sheet][id]]),
            ), presetSheets);
        }
        result[brand] = {labels, models};
    }
    return result;
}
