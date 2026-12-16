import {connectConfigView} from "./config-view.mjs";
import {schema, applyPreset, projectTree, selectModel, loadConfig, buildArchive} from "./model.mjs";
import {readWorkbook} from "./workbook.mjs";

const $ = id => document.getElementById(id);
const lifecycle = new AbortController();
const options = {signal: lifecycle.signal};
// 仅保留当前窗口的切换现场；归档只带选中平台的模板。
const drafts = new Map();
let config, template, bridge, library, tree, pending;
let source = "", warning = "";
let revision = 0, reading = false, saving = false;
const snapshot = () => JSON.stringify({config, revision, reading, reviewing: Boolean(pending)});

function message(id, text = "") {
    $(id).textContent = text;
    $(id).hidden = !text;
}

function lock() {
    $("editor").inert = saving || reading || lifecycle.signal.aborted;
    $("inputs").inert = $("business").inert = Boolean(pending);
    $("review").hidden = !pending;
}

function showFile() {
    const ready = Boolean(template);
    $("required").textContent = ready ? "已导入" : "必选";
    $("required").classList.toggle("ready", ready);
    $("source").classList.toggle("ready", ready);
    $("source").textContent = source || "导入后自动填写基础参数和 DID。";
    $("fileHint").textContent = ready ? `${Math.ceil(template.length / 1024)} KB · ${/\.xlsm$/i.test(source) ? "输出为无宏 XLSX" : "恢复基础参数和 DID"}` : ".xlsx / .xlsm，最大 2 MiB";
    $("importExcel").hidden = ready;
    $("replaceExcel").hidden = $("refill").hidden = !ready;
}

// 先计算实际受影响的非空项。确认前不替换当前模板和任务参数。
function review(question, apply) {
    if (!question) {
        apply();
    } else {
        pending = apply;
        $("question").textContent = question;
        lock();
        $("review").scrollIntoView({block:"nearest"});
        $("cancel").focus();
    }
    bridge?.changed();
}

function resolve(accept) {
    const apply = pending;
    pending = undefined;
    lock();
    message("error");
    if (accept) apply?.();
    bridge?.changed();
}

function replaced(values) {
    return Object.entries(config.values).filter(([key, value]) => value !== "" && values[key] !== value).length;
}

function selection(id, label, names, value, change) {
    const field = document.createElement("ate-select");
    field.id = id;
    field.setAttribute("label", label);
    field.append(...names.map(name => new Option(name, name)));
    if (!names.length) field.append(new Option("暂无选项", ""));
    field.disabled = !names.length;
    field.value = value;
    field.addEventListener("change", () => change(field.value));
    return field;
}

function choose(oem, platform, model) {
    const platforms = tree[oem];
    platform ??= Object.keys(platforms)[0] ?? "";
    const switching = oem !== config.oem || platform !== config.platform;
    const draft = switching && drafts.get(schema({oem, platform}));
    const names = platforms[platform] ?? [];
    model ??= draft ? draft.config.model : names.includes("SX11-A7") ? "SX11-A7" : names[0] ?? "";
    if (switching) {
        if (schema(config)) drafts.set(schema(config), {config: {...config}, template, source});
        template = draft?.template ?? null;
        source = draft?.source ?? "";
    }
    const next = draft ? draft.config : {...config};
    if (!draft) selectModel(next, oem, platform, model, library);
    const count = switching ? 0 : replaced(next.values);
    if (count) $("model").value = config.model;
    review(count ? `切换到 ${model} 会清空 ${count} 项基础参数，保留 DID 和原表。继续切换？` : "", () => {
        config = next;
        $("tabs").value = "base";
        render();
    });
}

function render() {
    const {oem, platform, model, values, labels} = config;
    const names = tree[oem][platform] ?? [];
    const missing = !names.includes(model);
    const layout = schema(config);
    $("levels").replaceChildren(
        selection("oem", "厂商", Object.keys(tree), oem, name => choose(name)),
        selection("platform", "平台", Object.keys(tree[oem]), platform, name => choose(oem, name)),
        selection("model", "车型", missing && model ? [model, ...names] : names, model, name => choose(oem, platform, name)),
    );
    message("error");
    message("importError");
    message("status");
    $("business").hidden = $("importer").hidden = !layout;
    if (!layout) return message("warning", "此平台尚不支持刷写配置。请选择吉利 1.0平台或奇瑞 EEA5.0。");
    message("warning", warning || (missing ? "此车型已从预设移除，仍可编辑任务中的参数。" : ""));
    showFile();
    const keys = Object.keys(labels);
    $("empty").hidden = keys.length > 0;
    $("load").hidden = missing || !keys.length;
    $("vehicle").textContent = `${model} · 可选预设`;
    $("tools").hidden = $("load").hidden;
    const groups = ["general", "special", "extra", "did"];
    for (const group of groups) $(group).replaceChildren();
    for (const [key, label] of Object.entries({...labels, ...layout.DIDData})) {
        const group = key in layout.General ? "general" : key in layout.Special ? "special" : key in layout.DIDData ? "did" : "extra";
        const field = document.createElement("ate-input");
        field.setAttribute("name", key);
        field.setAttribute("label", label || key);
        field.title = key;
        field.value = values[key];
        field.addEventListener("input", () => {
            values[key] = field.value;
            message("error");
            message("status");
            bridge?.changed();
        });
        $(group).append(field);
    }
    // DID 面板的显隐只由标签页控制。
    for (const group of ["general", "special", "extra"]) {
        $(group).parentElement.hidden = !$(group).childElementCount;
    }
}

function loadPreset() {
    const next = {...config, values: {...config.values}};
    applyPreset(next, library);
    const count = replaced(next.values);
    review(count ? `载入 ${config.model} 预设会替换 ${count} 项已填写的基础参数，DID 不变。` : "", () => {
        config = next;
        render();
        message("status", "已载入车型预设");
    });
}

function refill(bytes, name) {
    const {oem, platform, model} = config;
    const data = readWorkbook(bytes, oem, platform, model);
    const values = {...config.values};
    const layout = schema(config);
    let count = 0;
    for (const key of Object.keys(values)) {
        if (!(key in layout.General || key in layout.Special || key in layout.DIDData)) continue;
        values[key] = data[key] ?? "";
        if (values[key] !== "") count++;
    }
    const affected = replaced(values);
    const operation = name ? `导入 ${name}` : "从原表恢复";
    review(affected ? `${operation} 会替换 ${affected} 项已填参数，原表中的空白项也会回填为空。` : "", () => {
        config.values = values;
        if (name) {
            template = bytes;
            source = name;
            revision++;
        }
        render();
        if (count) message("status", `已从原表回填 ${count} 项`);
        else message("warning", "已导入文件，但未匹配到非空参数。请检查参数表和平台。");
    });
}

async function importExcel() {
    const file = $("excel").files?.[0];
    if (!file) return;
    reading = true;
    lock();
    bridge?.changed();
    try {
        if (!/\.xls[xm]$/i.test(file.name)) throw new Error("请导入 .xlsx 或 .xlsm 参数表。");
        if (file.size > 2 * 1024 * 1024) throw new Error("参数表不能超过宿主单文件上限 2 MiB。");
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (lifecycle.signal.aborted) return;
        refill(bytes, file.name);
    } catch (error) {
        message("importError", `导入失败：${error.message}`);
    } finally {
        $("excel").value = "";
        reading = false;
        lock();
        if (pending) $("cancel").focus();
        bridge?.changed();
    }
}

function initialize(context) {
    ({config, template, library, warning} = loadConfig(context));
    tree = projectTree(library);
    if (template) source = "任务中保存的参数表";
    $("editor").hidden = false;
    render();
    for (const id of ["importExcel", "replaceExcel"]) {
        $(id).addEventListener("click", () => $("excel").click(), options);
    }
    $("excel").addEventListener("change", importExcel, options);
    $("refill").addEventListener("click", () => {
        try { refill(template); }
        catch (error) { message("importError", error.message); }
    }, options);
    $("load").addEventListener("click", loadPreset, options);
    $("tabs").addEventListener("change", event => {
        if (event.target === $("tabs")) message("status");
    }, options);
    $("accept").addEventListener("click", () => resolve(true), options);
    $("cancel").addEventListener("click", () => resolve(false), options);
    $("editor").addEventListener("keydown", event => {
        if (event.key === "Escape" && pending) {
            event.preventDefault();
            event.stopPropagation();
            resolve(false);
        }
    }, options);
}

function archive(submitted) {
    try {
        const state = JSON.parse(submitted);
        if (state.reviewing) throw new Error("请先确认或取消参数替换。");
        if (state.reading || revision !== state.revision) throw new Error("参数表正在更新，请稍后保存。");
        if (!schema(state.config)) throw new Error("请选择支持刷写配置的平台。");
        return buildArchive(state.config, template);
    } catch (error) {
        if (!pending && schema(config)) {
            if (template) $("tabs").value = "base";
            message(template ? "error" : "importError", error.message);
        }
        throw error;
    }
}

function destroy() {
    lifecycle.abort();
    drafts.clear();
    lock();
    bridge = template = undefined;
}

connectConfigView({initialize, snapshot, buildArchive: archive, destroy, setSaving(value) { saving = value; lock(); }})
    .then(connection => { bridge = connection; })
    .catch(error => {
        $("failure").textContent = error.message || "配置读取失败";
        $("failure").hidden = false;
        destroy();
    });
