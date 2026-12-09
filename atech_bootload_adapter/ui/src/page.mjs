import {installFormValidation} from "../lib/components.mjs";
import {createHostApi, mockRequested} from "./host-api.mjs";
import {createProtocolTransport} from "./protocol-transport.mjs";

const form = document.querySelector("#configuration");
installFormValidation(form);
const editor = document.querySelector("#editor");
const picker = document.querySelector("#package");
const packageNote = document.querySelector("#package-note");
const status = document.querySelector("#status");
const apply = document.querySelector("#apply");
const download = document.querySelector("#download");
const can = document.querySelector("#can-parameters");
const doip = document.querySelector("#doip-parameters");
const field = (name) => form.elements.namedItem(name);
const injectedTransport = globalThis.atechBootloadUIHost;
const mock = injectedTransport === undefined && mockRequested(location);
const defaults = {driver: "", channel: 0, baud: 500000, fd: false, entity: "", "route-timeout": 2000};
const packages = new Map();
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
}

function choosePackage() {
    const selected = packages.get(picker.value);
    if (!selected) {
        showStatus("没有可用的配置参数包。", true);
        return;
    }
    // 宿主没有现成参数时，使用插件默认值。
    for (const [name, value] of Object.entries({...defaults, ...(selected.configuration || {})})) {
        const control = field(name);
        if (typeof value === "boolean") control.checked = value;
        else control.value = value;
    }
    field("mode").closest("boot-select").refresh();
    packageNote.textContent = selected.filename;
    packageNote.hidden = !selected.filename;
    clearDownload();
    updateMode();
    showStatus(mock ? "开发模拟" : "");
}

async function start() {
    const transport = mock ? (await import("./mock-host.mjs")).createMockHost()
        : injectedTransport ?? createProtocolTransport();
    const host = createHostApi(transport);
    for (const entry of await host.listEngineeringPackages()) {
        packages.set(entry.id, entry);
        picker.add(new Option(entry.name, entry.id));
    }
    picker.closest("boot-select").refresh();
    if (!packages.size) {
        showStatus("没有可用的配置参数包。", true);
        return;
    }
    choosePackage();
    editor.disabled = false;
    apply.disabled = false;
    picker.addEventListener("change", choosePackage);
    field("mode").addEventListener("change", updateMode);
    form.addEventListener("input", () => {
        clearDownload();
        showStatus(mock ? "开发模拟" : "");
    });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (editor.disabled) return;
        const draft = Object.fromEntries(new FormData(form));
        const packageId = draft.packageId;
        for (const name of ["timeout", "stall-timeout", "channel", "baud", "route-timeout"]) {
            if (name in draft) draft[name] = field(name).valueAsNumber;
        }
        draft.fd = field("fd").checked;
        editor.disabled = true;
        apply.disabled = true;
        apply.textContent = "应用中…";
        clearDownload();
        showStatus("");
        try {
            const {configuration, archive} = await host.stageConfiguration(packageId, draft);
            packages.get(packageId).configuration = configuration;
            if (mock && archive instanceof Uint8Array) {
                archiveUrl = URL.createObjectURL(new Blob([archive], {type: "application/zip"}));
                download.href = archiveUrl;
                download.hidden = false;
            }
            showStatus(mock ? "示例配置已生成。" : "配置已应用。");
        } catch (error) {
            showStatus(error.message, true);
        } finally {
            editor.disabled = false;
            apply.disabled = false;
            apply.textContent = "应用配置";
        }
    });
}

start().catch((error) => showStatus(error.message, true));
