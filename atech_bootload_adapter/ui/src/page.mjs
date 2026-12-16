import {defaults} from "./configuration.mjs";
import {installPickers} from "./projects.mjs";
import {createEditor} from "./host-api.mjs";
import {createProtocolTransport} from "./protocol-transport.mjs";

const form = document.querySelector("#configuration");
const listeners = new AbortController();
const {signal} = listeners;
const editor = document.querySelector("#editor");
const connectionPanel = document.querySelector("#connection-panel");
const status = document.querySelector("#status");
const can = document.querySelector("#can-parameters");
const doip = document.querySelector("#doip-parameters");
const field = name => form.field(name);

function showRate(visible) {
    const rate = field("fd-baud");
    rate.hidden = rate.disabled = !visible;
}

function updateMode() {
    const isCan = field("mode").value === "can-download";
    can.hidden = can.disabled = !isCan;
    doip.hidden = doip.disabled = isCan;
    connectionPanel.title = isCan ? "CAN 参数" : "DoIP 参数";
    connectionPanel.setAttribute("aria-label", connectionPanel.title);
}

function onLoad(configuration) {
    const values = {...defaults, ...configuration};
    form.load(values);
    installPickers(field);
    // 已有项目也可能由 CLI 自动启用 FD，此时保留明确配置的数据域速率。
    showRate(values.fd || values["fd-baud"] !== undefined);
    editor.disabled = false;
    updateMode();
}

function read() {
    const draft = form.values();
    if (draft.mode === "can-download") {
        for (const name of ["baud", "fd-baud"]) {
            if (!draft[name]) delete draft[name];
            else if (/^\d+$/.test(draft[name])) draft[name] = Number(draft[name]);
        }
    }
    return draft;
}

function destroy() {
    listeners.abort();
    form.remove();
}

async function onCreate() {
    const session = createEditor(createProtocolTransport(), {
        read, onLoad, destroy,
        validate() {
            if (!form.checkValidity()) throw new Error("请检查标出的配置项。");
        },
        busy(saving) { editor.disabled = saving; },
    });
    form.addEventListener("input", (event) => {
        if (event.target.name === "mode") updateMode();
        if (event.target.name === "fd") showRate(event.target.checked);
        session.onChange();
    }, {signal});
    form.addEventListener("change", session.onChange, {signal});
    await session.onInit();
}

// 只有无法建立宿主通道时，页面才自行显示连接错误。
onCreate().catch((error) => { status.textContent = error.message; });
