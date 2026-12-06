import "../lib/panel.mjs";
import {createHostApi, mockRequested} from "./host-api.mjs";
import {createProtocolTransport} from "./protocol-transport.mjs";

const form = document.querySelector("#configuration");
const editor = document.querySelector("#editor");
const picker = document.querySelector("#package");
const packageNote = document.querySelector("#package-note");
const status = document.querySelector("#status");
const preview = document.querySelector("#preview");
const result = document.querySelector("#result");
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
    status.textContent = `${mock ? "开发模拟 · " : ""}${message}`;
    status.dataset.error = String(error);
}

function clearPreview() {
    if (archiveUrl) {
        URL.revokeObjectURL(archiveUrl);
        archiveUrl = undefined;
    }
    download.removeAttribute("href");
    download.hidden = true;
    preview.hidden = true;
}

function updateMode() {
    const isCan = field("mode").value === "can-download";
    can.hidden = can.disabled = !isCan;
    doip.hidden = doip.disabled = isCan;
}

function choosePackage() {
    const selected = packages.get(picker.value);
    if (!selected) {
        showStatus("宿主未提供匹配的工程包。");
        return;
    }
    // 宿主可能没有现成参数：回落到插件自身默认值；参数不合法时提示但保持可编辑。
    try {
    for (const [name, value] of Object.entries({...defaults, ...(selected.configuration || {})})) {
        const control = field(name);
        if (typeof value === "boolean") control.checked = value;
        else control.value = value;
    }
    packageNote.textContent = `工程包文件：${selected.filename}`;
    clearPreview();
    updateMode();
    showStatus("已载入工程包参数，可继续编辑。");
    } catch (error) {
        showStatus("工程包参数不可用：" + error.message, true);
    }
}

async function start() {
    const transport = mock ? (await import("./mock-host.mjs")).createMockHost()
        : injectedTransport ?? createProtocolTransport();
    const host = createHostApi(transport);
    for (const entry of await host.listEngineeringPackages()) {
        packages.set(entry.id, entry);
        picker.add(new Option(entry.name, entry.id));
    }
    if (!packages.size) {
        showStatus("宿主未提供匹配的工程包。");
        return;
    }
    choosePackage();
    editor.disabled = false;
    picker.addEventListener("change", choosePackage);
    field("mode").addEventListener("change", updateMode);
    form.addEventListener("input", clearPreview);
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
        clearPreview();
        try {
            const {configuration, archive} = await host.stageConfiguration(packageId, draft);
            packages.get(packageId).configuration = configuration;
            result.textContent = JSON.stringify(configuration, null, 2);
            if (mock && archive instanceof Uint8Array) {
                archiveUrl = URL.createObjectURL(new Blob([archive], {type: "application/zip"}));
                download.href = archiveUrl;
                download.hidden = false;
            }
            preview.hidden = false;
            showStatus(mock ? "参数已在内存暂存；可下载示例 ZIP，未写入真实任务。" : "宿主已确认暂存参数。");
        } catch (error) {
            showStatus(error.message, true);
        } finally {
            editor.disabled = false;
        }
    });
}

start().catch((error) => showStatus(error.message, true));
