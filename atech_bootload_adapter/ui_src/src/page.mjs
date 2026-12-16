import {installFormValidation} from "../lib/components.mjs";
import {defaults} from "./configuration.mjs";
import {createEditor, mockRequested} from "./host-api.mjs";
import {createProtocolTransport} from "./protocol-transport.mjs";

const form = document.querySelector("#configuration");
const listeners = new AbortController();
const {signal} = listeners;
const confirmButton = document.querySelector("#confirm");
const cancel = document.querySelector("#cancel");
const editor = document.querySelector("#editor");
const connectionTitle = document.querySelector("#connection-title");
const status = document.querySelector("#status");
const apply = document.querySelector("#apply");
const download = document.querySelector("#download");
const can = document.querySelector("#can-parameters");
const doip = document.querySelector("#doip-parameters");
const field = (name) => form.elements.namedItem(name);
const injectedTransport = globalThis.atechBootloadUIHost;
const mock = injectedTransport === undefined && mockRequested(location);
let archiveUrl;

function showStatus(message, error = false) {
    status.textContent = message;
    status.dataset.error = String(error);
}

function clearDownload() {
    if (archiveUrl) {
        URL.revokeObjectURL(archiveUrl);
        archiveUrl = undefined;
    }
    download.removeAttribute("href");
    download.hidden = true;
}

function updateMode() {
    const isCan = field("mode").value === "can-download";
    can.hidden = can.disabled = !isCan;
    doip.hidden = doip.disabled = isCan;
    connectionTitle.textContent = isCan ? "CAN 参数" : "DoIP 参数";
}

function onLoad(configuration) {
    for (const [name, value] of Object.entries({...defaults, ...configuration})) {
        const control = field(name);
        if (typeof value === "boolean") control.checked = value;
        else control.value = value;
    }
    field("mode").closest("boot-select").refresh();
    editor.disabled = false;
    updateMode();
    showStatus(mock ? "开发模拟" : "");
}

function read() {
    const draft = Object.fromEntries(new FormData(form));
    for (const name of ["timeout", "stall-timeout", "channel", "baud", "route-timeout"]) {
        if (name in draft) draft[name] = field(name).valueAsNumber;
    }
    if (draft.mode === "can-download") draft.fd = field("fd").checked;
    return draft;
}

function busy(saving) {
    editor.disabled = apply.disabled = confirmButton.disabled = saving;
    cancel.disabled = saving;
    if (saving) {
        clearDownload();
        showStatus("正在应用配置…");
    }
}

function applied({archive}) {
    if (mock && archive instanceof Uint8Array) {
        archiveUrl = URL.createObjectURL(new Blob([archive], {type: "application/zip"}));
        download.href = archiveUrl;
        download.hidden = false;
    }
    showStatus(mock ? "示例配置已生成。" : "配置已应用。");
}

function destroy() {
    listeners.abort();
    clearDownload();
    form.remove();
    if (mock) document.querySelector("main").textContent = "配置页已关闭，刷新可重新预览。";
}

async function onCreate() {
    installFormValidation(form, signal);
    const transport = mock ? (await import("./mock-host.mjs")).createMockHost()
        : injectedTransport ?? createProtocolTransport();
    const session = createEditor(transport, {read, onLoad, busy, applied, destroy});
    field("mode").addEventListener("change", updateMode, {signal});
    form.addEventListener("input", (event) => {
        clearDownload();
        showStatus(mock ? "开发模拟" : "");
        if (event.target !== field("mode")) session.onChange();
    }, {signal});
    form.addEventListener("change", session.onChange, {signal});
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (editor.disabled) return;
        try {
            await session.onApply(event.submitter === confirmButton ? "confirm" : "apply");
        } catch (error) {
            if (!signal.aborted) showStatus(error.message, true);
        }
    }, {signal});
    cancel.addEventListener("click", session.cancel, {signal});
    try {
        await session.onInit();
    } catch (error) {
        cancel.disabled = false;
        throw error;
    }
}

onCreate().catch((error) => showStatus(error.message, true));
