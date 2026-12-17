import {connectConfigView} from "./config-view.mjs";
import {isBuiltinParameter, platforms, readLibrary, saveLibrary} from "./model.mjs";
import {editModel, addParameter, removeParameter, parameterRows, parameterLibrary} from "./presets.mjs";

const $ = id => document.getElementById(id);
const lifecycle = new AbortController();
const options = {signal: lifecycle.signal};
let storage, library, definitions, bridge, modelAction, confirmation, focusAfterSave;
const selected = new Map();
let oem;
const models = () => library[oem].models;
const current = () => selected.get(oem);
const changed = () => bridge?.changed();
const snapshot = () => JSON.stringify({library, definitions,
    pending: modelAction && $("modelName").value.trim() !== modelAction.initial ? $("modelName").value : undefined,
});

function listen(id, event, handler) {
    $(id).addEventListener(event, handler, options);
}

function paintSummary() {
    const count = Object.keys(models()).length;
    $("summary").textContent = `${count} 个车型 · ${definitions[oem].length} 个参数`;
    $("scope").textContent = `${oem} · ${platforms[oem]}　以下定义适用于全部 ${count} 个车型`;
}

function directory() {
    const names = Object.keys(models());
    $("search").value = "";
    $("models").configure(names.map(id => ({id, label:id})), current());
    paintSummary();
}

function updateDirectory({detail: {selectionVisible, matchCount, value}}) {
    dismiss();
    const hidden = !selectionVisible;
    const matches = $("search").value.trim() ? `匹配 ${matchCount} 项 · ` : "";
    $("target").textContent = matches + (hidden ? "未选中" : `已选：${value}`);
    $("copyModel").disabled = $("renameModel").disabled = hidden;
    $("deleteModel").disabled = hidden || Object.keys(models()).length === 1;
    $("filtered").hidden = !hidden;
    $("values").hidden = $("valueHeading").hidden = hidden;
}

function field(title, value, update) {
    const input = document.createElement("ate-input");
    input.setAttribute("aria-label", title);
    input.value = value;
    input.addEventListener("input", () => {
        dismiss();
        input.removeAttribute("aria-invalid");
        update(input.value);
        changed();
    });
    return input;
}

function empty(body, count, message) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = count;
    cell.textContent = message;
}

function renderValues() {
    const rows = definitions[oem];
    const values = models()[current()];
    $("current").textContent = current();
    const body = $("valueRows");
    body.replaceChildren();
    const count = () => {
        const filled = rows.filter(row => values[row.id].trim()).length;
        $("filled").textContent = `已填写 ${filled} / ${rows.length}`;
    };
    count();
    if (!rows.length) empty(body, 3, "请在「平台参数定义」中添加参数。");
    rows.forEach(({id, key, label}, index) => {
        const tr = body.insertRow();
        const name = key || `第 ${index + 1} 行（未命名）`;
        tr.insertCell().textContent = name;
        tr.insertCell().textContent = label || "—";
        tr.insertCell().append(field(`${name} 默认值`, values[id], value => {
            values[id] = value;
            count();
        }));
    });
    $("values").scrollTop = 0;
}

function dismiss() {
    if (!confirmation) return;
    const {detail, tr} = confirmation;
    confirmation = undefined;
    detail?.remove();
    tr?.removeAttribute("aria-selected");
    if (!detail) $("deleteReview").cancel();
}

function askDeleteModel() {
    dismiss();
    if (!$("models").selectionVisible || $("deleteModel").disabled) return;
    const name = current();
    confirmation = {brand:oem, name, bar:$("deleteReview")};
    // 主动取消时才回焦；搜索或换车型导致的失效不抢走当前输入焦点。
    $("deleteReview").show(`删除「${name}」及其全部默认值？`, null);
}

function deleteModel() {
    const target = confirmation;
    dismiss();
    if (target?.brand !== oem || target.name !== current() || !$("models").selectionVisible) return;
    selected.set(oem, editModel(library, oem, target.name, "delete"));
    directory();
    renderValues();
    $("addModel").focus();
    changed();
}

function button(text, variant, click) {
    const control = document.createElement("ate-button");
    control.textContent = text;
    if (variant) control.setAttribute("variant", variant);
    control.addEventListener("click", click);
    return control;
}

function askDelete(tr, row, index, used, trigger) {
    dismiss();
    const detail = $("rows").insertRow(tr.sectionRowIndex + 1);
    const bar = document.createElement("ate-confirm");
    const target = {detail, tr, brand:oem, bar};
    confirmation = target;
    tr.setAttribute("aria-selected", "true");
    const cell = detail.insertCell();
    cell.colSpan = 4;
    bar.setAttribute("variant", "danger");
    bar.setAttribute("confirm-label", "确认删除");
    bar.addEventListener("cancel", dismiss);
    bar.addEventListener("confirm", () => {
        if (confirmation !== target || target.brand !== oem || definitions[oem][index] !== row) return;
        dismiss();
        removeParameter(oem, definitions[oem], models(), row);
        renderDefinitions();
        const next = $("rows").rows[Math.min(index, definitions[oem].length - 1)];
        (next?.querySelector("ate-input") ?? $("addParam")).focus();
        changed();
    });
    cell.append(bar);
    const name = row.key || `第 ${index + 1} 行`;
    bar.show(`从 ${oem} · ${platforms[oem]} 的全部 ${Object.keys(models()).length} 个车型删除「${name}」？将清除 ${used} 个车型的默认值。`, trigger);
}

function renderDefinitions() {
    dismiss();
    paintSummary();
    const rows = definitions[oem];
    const all = Object.values(models());
    const body = $("rows");
    body.replaceChildren();
    if (!rows.length) empty(body, 4, "暂无参数，请点击新增参数。");
    rows.forEach((row, index) => {
        const tr = body.insertRow();
        const prefix = `第 ${index + 1} 行`;
        const builtin = isBuiltinParameter(oem, row.id);
        const key = field(`${prefix}参数名`, row.key, value => { row.key = value; });
        if (builtin) key.setAttribute("readonly", "");
        key.setAttribute("placeholder", "请输入参数名");
        tr.insertCell().append(key);
        tr.insertCell().append(field(`${prefix}注释`, row.label, value => { row.label = value; }));
        const used = all.filter(values => values[row.id].trim()).length;
        tr.insertCell().textContent = `${used} / ${all.length}`;
        const action = tr.insertCell();
        if (builtin) {
            const hint = document.createElement("small");
            hint.textContent = "内置参数";
            action.append(hint);
            return;
        }
        const remove = button("删除", "danger", () => askDelete(tr, row, index, used, remove));
        remove.setAttribute("aria-label", `删除${prefix}参数`);
        action.append(remove);
    });
}

function renderTab() {
    dismiss();
    if ($("tabs").value === "definitions") {
        renderDefinitions();
        $("parameters").scrollTop = 0;
    } else {
        directory();
        renderValues();
    }
}

function selectPlatform(brand) {
    oem = brand;
    $("platform").value = brand;
    paintSummary();
    renderTab();
}

const actions = {add:"新增空白车型", copy:"复制车型", rename:"车型改名"};

function closeForm() {
    modelAction = undefined;
    $("modelForm").hidden = true;
    $("modelActions").hidden = false;
    $("addModel").disabled = false;
    $("models").inert = $("platform").inert = false;
    $("search").disabled = false;
    changed();
}

function openForm(mode) {
    const name = current();
    dismiss();
    const initial = mode === "rename" ? name : "";
    modelAction = {mode, initial};
    $("modelPrompt").textContent = mode === "add" ? actions.add : `${actions[mode]}：${name}`;
    $("modelError").hidden = true;
    $("modelForm").hidden = false;
    if (mode === "add") { $("search").value = ""; $("models").filter(); }
    $("modelActions").hidden = true;
    $("addModel").disabled = true;
    $("models").inert = $("platform").inert = true;
    $("search").disabled = true;
    $("modelName").value = initial;
    $("modelName").focus();
}

function submitModel() {
    if (!modelAction) return;
    try {
        const name = editModel(library, oem, current(), modelAction.mode, $("modelName").value.trim());
        selected.set(oem, name);
        closeForm();
        directory();
        renderValues();
    } catch (error) {
        $("modelError").textContent = error.message;
        $("modelError").hidden = false;
        $("modelName").focus();
    }
}

function initialize(context) {
    storage = context.storage;
    library = readLibrary(storage);
    definitions = {};
    for (const [brand, version] of Object.entries(platforms)) {
        definitions[brand] = parameterRows(library[brand]);
        selected.set(brand, Object.keys(library[brand].models)[0]);
        const radio = document.createElement("ate-radio");
        radio.setAttribute("name", "platform");
        radio.setAttribute("label", `${brand} · ${version}`);
        radio.value = brand;
        $("platform").append(radio);
    }
    $("workspace").hidden = false;
    listen("models", "treeviewchange", updateDirectory);
    selectPlatform(Object.keys(platforms)[0]);
    listen("platform", "change", () => selectPlatform($("platform").value));
    listen("tabs", "beforetabchange", event => {
        if (!modelAction) return;
        event.preventDefault();
        $("modelError").textContent = "请先确认或取消当前车型操作。";
        $("modelError").hidden = false;
        $("modelName").focus();
    });
    listen("tabs", "tabchange", renderTab);
    listen("search", "input", () => $("models").filter($("search").value));
    listen("models", "change", () => {
        selected.set(oem, $("models").value);
        renderValues();
    });
    listen("deleteModel", "click", askDeleteModel);
    listen("deleteReview", "cancel", () => {
        if (!confirmation) return;
        dismiss();
        $("deleteModel").focus();
    });
    listen("deleteReview", "confirm", deleteModel);
    for (const mode of Object.keys(actions)) listen(`${mode}Model`, "click", () => openForm(mode));
    listen("cancelModel", "click", closeForm);
    listen("submitModel", "click", submitModel);
    listen("modelName", "input", () => { $("modelError").hidden = true; changed(); });
    listen("workspace", "keydown", event => {
        if (event.isComposing) return;
        if (event.key === "Escape" && (modelAction || confirmation)) {
            event.preventDefault();
            event.stopPropagation();
            if (modelAction) {
                const target = $(`${modelAction.mode}Model`);
                closeForm();
                target.focus();
            } else confirmation.bar.cancel();
        } else if (event.key === "Enter" && $("modelName").contains(event.target)) {
            event.preventDefault();
            submitModel();
        }
    });
    listen("addParam", "click", () => {
        addParameter(definitions[oem], models());
        renderDefinitions();
        const input = $("rows").lastElementChild.querySelector("ate-input");
        input.scrollIntoView({block:"nearest"});
        input.focus();
        changed();
    });
}

function saveSettings(submitted) {
    if (modelAction || confirmation) throw new Error("请先确认或取消当前操作。");
    const draft = JSON.parse(submitted);
    try {
        saveLibrary(storage, JSON.stringify(parameterLibrary(draft.library, draft.definitions)));
    } catch (error) {
        if (error.model) {
            $("tabs").value = "defaults";
            selected.set(error.brand, error.model);
            selectPlatform(error.brand);
        } else if (error.brand) {
            $("tabs").value = "definitions";
            selectPlatform(error.brand);
            focusAfterSave = $("rows").rows[error.index].querySelector("ate-input");
            focusAfterSave.setAttribute("aria-invalid", "true");
        }
        throw error;
    }
}

function setSaving(value) {
    $("workspace").inert = value || lifecycle.signal.aborted;
    if (!value && focusAfterSave) {
        focusAfterSave.focus();
        focusAfterSave = null;
    }
}

function destroy() {
    lifecycle.abort();
    setSaving(true);
    storage = bridge = confirmation = undefined;
}

connectConfigView({initialize, snapshot, saveSettings, destroy, setSaving})
    .then(connection => { bridge = connection; })
    .catch(error => {
        $("failure").textContent = error.message || "预设读取失败";
        $("failure").hidden = false;
        destroy();
    });
