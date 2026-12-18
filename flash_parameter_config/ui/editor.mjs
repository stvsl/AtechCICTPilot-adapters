import {connectConfigView} from "./config-view.mjs";
import {schema, sheets, projectTree, selectModel, loadConfig, buildArchive, workbookValues} from "./model.mjs";

const $ = id => document.getElementById(id);
const lifecycle = new AbortController();
const options = {signal: lifecycle.signal};
// 仅保留当前窗口的切换现场；归档只带选中平台的模板。
const drafts = new Map();
let config, template, bridge, library, tree, pending, focusAfterSave;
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
}

function showFile() {
    const ready = Boolean(template);
    $("required").textContent = ready ? "已导入" : "必选";
    $("required").classList.toggle("ready", ready);
    $("source").classList.toggle("ready", ready);
    $("source").textContent = source || "仅回填非空 DID，保留通用和专项参数。";
    $("fileHint").textContent = ready ? `${Math.ceil(template.length / 1024)} KB · ${/\.xlsm$/i.test(source) ? "输出为无宏 XLSX" : "从原表恢复全部三组参数"}` : ".xlsx / .xlsm，最大 2 MiB";
    $("importExcel").hidden = ready;
    $("replaceExcel").hidden = $("refill").hidden = !ready;
}

// 先计算实际受影响的非空项。确认前不替换当前模板和任务参数。
function review(question, action, trigger, apply) {
    if (!question) {
        apply();
    } else {
        pending = {apply, trigger};
        lock();
        $("review").setAttribute("confirm-label", action);
        $("review").show(question, null);
    }
    bridge?.changed();
}

function resolve(accept) {
    if (!pending) return;
    const {apply, trigger} = pending;
    pending = undefined;
    lock();
    if (accept) apply();
    $(accept && trigger === "importExcel" ? "replaceExcel" : trigger).focus();
    bridge?.changed();
}

function replaced(values, previous = config.values) {
    return sheets.reduce((count, sheet) => count + Object.entries(previous[sheet] ?? {})
        .filter(([key, value]) => value.trim() && values[sheet]?.[key] !== value).length, 0);
}

function selection(id, label, names, value, change) {
    const field = document.createElement("ate-select");
    field.id = id;
    field.setAttribute("label", label);
    const placeholder = new Option(`请选择${label}`, "");
    placeholder.disabled = placeholder.hidden = true;
    field.append(placeholder, ...names.map(name => new Option(name, name)));
    field.disabled = !names.length;
    field.value = value;
    field.addEventListener("change", () => change(field.value));
    return field;
}

function choose(oem, platform = "", model = "") {
    // 上级变更只清空下级。用户明确选定车型后，才恢复同平台草稿或加载预设。
    const current = schema(config);
    const layout = schema({oem, platform});
    const draft = model && layout ? drafts.get(layout) : null;
    const previous = draft?.config ?? config;
    const restore = draft && previous.model === model;
    const next = {...previous};
    if (!restore) selectModel(next, oem, platform, model, library);
    const count = model && layout ? replaced(next.values, previous.values) : 0;
    if (count) $("model").value = config.model;
    review(count ? `切换到 ${model} 会按新车型预设替换或移除 ${count} 项已填参数，保留同名 DID 和原表。` : "", "确认切换", "model", () => {
        if (current !== layout) {
            if (current && config.model) drafts.set(current, {config, template, source});
            template = null;
            source = "";
        }
        if (draft) {
            template = draft.template;
            source = draft.source;
            drafts.delete(layout);
        }
        config = next;
        $("tabs").value = "General";
        render();
        if (restore) message("status", "已恢复本次编辑的车型参数");
    });
}

function render() {
    const {oem, platform, model, values, labels} = config;
    const platforms = tree[oem] ?? {};
    const names = platforms[platform] ?? [];
    const missing = model && !names.includes(model);
    const layout = schema(config);
    $("levels").replaceChildren(
        selection("oem", "厂商", Object.keys(tree), oem, name => choose(name)),
        selection("platform", "平台", Object.keys(platforms), platform, name => choose(oem, name)),
        selection("model", "车型", missing ? [model, ...names] : names, model, name => choose(oem, platform, name)),
    );
    message("error");
    message("importError");
    message("status");
    for (const sheet of sheets) $(sheet).replaceChildren();
    const unsupported = (oem && !Object.keys(platforms).length) || (platform && !layout);
    $("business").hidden = $("importer").hidden = !layout || !model;
    $("prompt").hidden = Boolean(unsupported || model);
    if (unsupported) return message("warning", "当前项目尚不支持刷写配置。请选择吉利 1.0平台或奇瑞 EEA5.0。");
    message("warning", warning || (missing ? "此车型已从预设移除，仍可编辑任务中的参数。" : ""));
    if (!model) return;
    showFile();
    for (const sheet of sheets) {
        const panel = $(sheet);
        const fields = Object.entries(labels[sheet]);
        if (!fields.length) {
            const hint = document.createElement("small");
            hint.textContent = "此分组暂无参数，请在插件设置的「平台参数定义」中添加。";
            panel.append(hint);
        }
        for (const [key, label] of fields) {
            const field = document.createElement("ate-input");
            field.setAttribute("name", key);
            field.setAttribute("label", label || key);
            field.title = `${sheet} · ${key}`;
            field.value = values[sheet][key];
            field.addEventListener("input", () => {
                values[sheet][key] = field.value;
                field.removeAttribute("aria-invalid");
                message("error");
                message("status");
                bridge?.changed();
            });
            panel.append(field);
        }
    }
}

function refill(bytes, name) {
    const {values, count} = workbookValues(config, bytes, {restore: !name});
    const affected = replaced(values);
    const question = name
        ? `导入 ${name} 会替换 ${affected} 项已填 DID，保留通用、专项参数和未匹配的 DID。`
        : `从原表恢复通用、专项参数和 DID 数据会替换 ${affected} 项已填参数，空白或未匹配项将清空。`;
    const trigger = name ? (template ? "replaceExcel" : "importExcel") : "refill";
    review(affected ? question : "", name ? "确认导入" : "确认恢复", trigger, () => {
        config.values = values;
        if (name) {
            template = bytes;
            source = name;
            revision++;
        }
        render();
        if (count) message("status", `已从原表回填 ${count} 项${name ? " DID" : "参数"}`);
        else message("warning", name ? "已导入文件，未匹配到非空 DID，现有参数保持不变。" : "原表中未匹配到非空参数。请检查参数表和平台。");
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
        // 读取结束后先解除编辑区锁定，确认条才能正确接收键盘焦点。
        reading = false;
        lock();
        refill(bytes, file.name);
    } catch (error) {
        message("importError", `导入失败：${error.message}`);
    } finally {
        $("excel").value = "";
        reading = false;
        lock();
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
    $("tabs").addEventListener("tabchange", () => message("status"), options);
    $("review").addEventListener("confirm", () => resolve(true), options);
    $("review").addEventListener("cancel", () => resolve(false), options);
}

function archive(submitted) {
    try {
        const state = JSON.parse(submitted);
        if (state.reviewing) throw new Error("请先确认或取消参数替换。");
        if (state.reading || revision !== state.revision) throw new Error("参数表正在更新，请稍后保存。");
        return buildArchive(state.config, template);
    } catch (error) {
        if (!pending) {
            if (error.sheet) {
                $("tabs").value = error.sheet;
                focusAfterSave = [...$(error.sheet).querySelectorAll("ate-input")].find(field => field.getAttribute("name") === error.key);
                focusAfterSave?.setAttribute("aria-invalid", "true");
            }
            message(!template && !$("importer").hidden ? "importError" : "error", error.message);
        }
        throw error;
    }
}

function destroy() {
    lifecycle.abort();
    drafts.clear();
    lock();
    pending = bridge = template = undefined;
}

function setSaving(value) {
    saving = value;
    lock();
    if (!value && focusAfterSave) {
        focusAfterSave.focus();
        focusAfterSave = null;
    }
}

connectConfigView({initialize, snapshot, buildArchive: archive, destroy, setSaving})
    .then(connection => { bridge = connection; })
    .catch(error => {
        $("failure").textContent = error.message || "配置读取失败";
        $("failure").hidden = false;
        destroy();
    });
