import {installFormValidation} from "../lib/components.mjs";
import {defaults} from "./configuration.mjs";
import {createEditor} from "./host-api.mjs";
import {createProtocolTransport} from "./protocol-transport.mjs";

const form = document.querySelector("#configuration");
const listeners = new AbortController();
const {signal} = listeners;
const editor = document.querySelector("#editor");
const connectionTitle = document.querySelector("#connection-title");
const status = document.querySelector("#status");
const can = document.querySelector("#can-parameters");
const doip = document.querySelector("#doip-parameters");
const field = (name) => form.elements.namedItem(name);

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
}

function read() {
    const draft = Object.fromEntries(new FormData(form));
    for (const name of ["timeout", "stall-timeout", "channel", "baud", "route-timeout"]) {
        if (name in draft) draft[name] = field(name).valueAsNumber;
    }
    if (draft.mode === "can-download") draft.fd = field("fd").checked;
    return draft;
}

function destroy() {
    listeners.abort();
    form.remove();
}

async function onCreate() {
    installFormValidation(form, signal);
    const session = createEditor(createProtocolTransport(), {
        read, onLoad, destroy,
        validate() {
            if (!form.checkValidity()) throw new Error("请检查标出的配置项。");
        },
        busy(saving) { editor.disabled = saving; },
    });
    field("mode").addEventListener("change", updateMode, {signal});
    form.addEventListener("input", (event) => {
        if (event.target !== field("mode")) session.onChange();
    }, {signal});
    form.addEventListener("change", session.onChange, {signal});
    // Enter 和表单默认提交都不能替代宿主操作。
    form.addEventListener("submit", event => event.preventDefault(), {signal});
    await session.onInit();
}

// 只有无法建立宿主通道时，页面才自行显示连接错误。
onCreate().catch((error) => { status.textContent = error.message; });
