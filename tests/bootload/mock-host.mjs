// 独立预览宿主：仅在回环站点打开交付页，不写工程或任务。
import {validateEnvelope} from "../../atech_bootload_adapter/ui/src/protocol-transport.mjs";

if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) throw new Error("仅限本地预览。");
const frame = document.querySelector("iframe");
const status = document.querySelector("ate-alert");
const dark = document.querySelector("ate-switch");
dark.checked = window.matchMedia("(prefers-color-scheme: dark)").matches;
function appearance() {
    const body = {theme: dark.checked ? "dark" : "light"};
    globalThis.atechApplyTheme(body, window);
    return body;
}
const buttons = document.querySelectorAll("ate-button");
const {port1: port, port2} = new MessageChannel();
let seq = 0;
let ready = false;
let pending;
const packet = (kind, body, id = `mock-${seq + 1}`) => ({
    protocol: "atech.plugin-ui", version: 1, session: "preview", seq: ++seq, kind, body, id,
});
function refresh() {
    for (const button of buttons) button.disabled = !!pending || (!ready && button.value !== "cancel");
}
function close(reason) {
    pending = packet("host.before_close", {reason});
    port.postMessage(pending);
}
for (const button of buttons) {
    button.onclick = () => {
        if (button.value === "cancel") close("cancel");
        else {
            pending = packet("host.action", {action: button.value});
            port.postMessage(pending);
        }
        refresh();
    };
}
port.onmessage = ({data}) => {
    const {kind, body, id} = validateEnvelope(data, "preview");
    if (kind === "ui.state") ready = true;
    else if (kind === "ui.init_error") status.textContent = body.message;
    else if (pending?.id !== id) return;
    else if (kind === "ui.config_archive") {
        const valid = body.action === pending.body.action && body.packageId === "demo"
            && body.archive instanceof ArrayBuffer && body.archive.byteLength === body.size && body.size > 0;
        port.postMessage(valid ? packet("host.config_archive_result", {status: "accepted_for_task"}, id)
            : packet("host.error", {message: "模拟宿主拒绝归档。"}, id));
    } else if (kind === "ui.action_result") {
        status.textContent = body.ok ? "模拟应用成功" : body.message;
        if (body.ok && pending.body.action === "confirm") close("confirm");
        else pending = undefined;
    } else if (kind === "ui.before_close_result") {
        if (body.saving || (body.dirty && !window.confirm("放弃未应用的修改？"))) pending = undefined;
        else {
            pending = packet("host.closed", {});
            port.postMessage(pending);
        }
    } else if (kind === "ui.closed") {
        port.close();
        document.body.textContent = "配置页已关闭，刷新可重新预览。";
    }
    refresh();
};
function connect(event) {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    const hello = validateEnvelope(event.data);
    if (hello.kind !== "ui.ready" || hello.body.schemaVersion !== 2) return;
    window.removeEventListener("message", connect);
    frame.contentWindow.postMessage(packet("host.init", {mode: "task", packageId: "demo",
        capabilities: ["save_archive"], ...appearance()}), location.origin, [port2]);
    dark.disabled = false;
    dark.onchange = () => port.postMessage(packet("host.theme", appearance()));
    refresh();
}
window.addEventListener("message", connect);
frame.src = "../../atech_bootload_adapter/ui/";
