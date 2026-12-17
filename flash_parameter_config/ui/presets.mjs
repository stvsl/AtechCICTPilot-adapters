import {checkName, isBuiltinParameter, platforms, schema} from "./model.mjs";

export function editModel(library, oem, model, mode, name) {
    const {models} = library[oem];
    if (mode === "delete") {
        if (Object.keys(models).length === 1) throw new Error("请至少保留一个车型。");
        delete models[model];
        return Object.keys(models)[0];
    }
    checkName(name);
    if (name in models) throw new Error("车型名称已存在，请填写新名称。");
    models[name] = mode === "add"
        ? Object.fromEntries(Object.keys(models[model]).map(id => [id, ""]))
        : {...models[model]};
    if (mode === "rename") delete models[model];
    return name;
}

// 编辑时以稳定的行标识关联各车型值，允许暂时留空、交换参数名，保存时一次性转换。
export function parameterRows({labels}) {
    return Object.entries(labels).map(([id, label]) => ({id, key: id, label}));
}

export function addParameter(rows, models) {
    let id = `new-${rows.length}`;
    while (rows.some(row => row.id === id)) id += "-";
    for (const values of Object.values(models)) values[id] = "";
    rows.push({id, key: "", label: ""});
}

export function removeParameter(oem, rows, models, row) {
    const index = rows.indexOf(row);
    if (index < 0) return;
    if (isBuiltinParameter(oem, row.id)) throw new Error(`内置参数 ${row.id} 不能删除。`);
    rows.splice(index, 1);
    for (const values of Object.values(models)) delete values[row.id];
}

export function parameterLibrary(library, definitions) {
    const result = {};
    for (const [brand, rows] of Object.entries(definitions)) {
        const layout = schema({oem: brand, platform: platforms[brand]});
        const labels = {};
        rows.forEach(({key, label}, index) => {
            try {
                if (!key.trim()) throw new Error("请填写参数名。");
                checkName(key);
                if (key in labels) throw new Error(`参数名 ${key} 重复。`);
                if (key in layout.DIDData || key in layout.FlashPath) throw new Error(`${key} 是保留字段。`);
                labels[key] = label;
            } catch (error) {
                throw Object.assign(new Error(`${brand} · ${platforms[brand]} 第 ${index + 1} 行：${error.message}`), {brand, index});
            }
        });
        const models = {};
        for (const [name, values] of Object.entries(library[brand].models)) {
            models[name] = Object.fromEntries(rows.map(({id, key}) => [key, values[id]]));
        }
        result[brand] = {labels, models};
    }
    return result;
}
