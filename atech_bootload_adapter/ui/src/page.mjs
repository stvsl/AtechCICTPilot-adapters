import {installFormValidation} from "../lib/components.mjs";
import {defaults} from "./configuration.mjs";
import {installPickers} from "./projects.mjs";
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

const addresses = new Map();
const rate = document.querySelector("#data-rate");

function installAddress(group, value) {
    const key = group.dataset.address;
    const parts = value.split(".");
    const controls = [];
    addresses.set(key, controls);
    for (let index = 0; index < 4; index++) {
        const input = document.createElement("input");
        input.inputMode = "numeric";
        input.pattern = "[0-9]{1,3}";
        input.maxLength = 3;
        input.required = true;
        input.placeholder = "0";
        input.value = parts[index] ?? "";
        input.setAttribute("aria-label", `${group.previousElementSibling.textContent} 第 ${index + 1} 段`);
        if (index) group.append(".");
        group.append(input);
        controls.push(input);
        input.addEventListener("input", () => {
            input.setCustomValidity(Number(input.value) > 255 ? "地址段不能超过 255。" : "");
        }, {signal});
        input.addEventListener("keydown", event => {
            if (event.key === ".") {
                event.preventDefault();
                controls[index + 1]?.select();
            } else if (event.key === "Backspace" && !input.value) {
                event.preventDefault();
                controls[index - 1]?.select();
            }
        }, {signal});
        input.addEventListener("paste", event => {
            const text = event.clipboardData.getData("text").trim();
            if (!text.includes(".")) return;
            event.preventDefault();
            if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(text)) {
                input.value = "";
                input.dispatchEvent(new Event("input", {bubbles: true}));
                return;
            }
            const values = text.split(".");
            controls.forEach((part, i) => {
                part.value = values[i];
                part.dispatchEvent(new Event("input", {bubbles: true}));
            });
        }, {signal});
    }
}

function showRate(visible) {
    rate.hidden = !visible;
    field("fd-baud").disabled = !visible;
}

function updateMode() {
    const isCan = field("mode").value === "can-download";
    can.hidden = can.disabled = !isCan;
    doip.hidden = doip.disabled = isCan;
    connectionTitle.textContent = isCan ? "CAN 参数" : "DoIP 参数";
}

function onLoad(configuration) {
    const values = {...defaults, ...configuration};
    for (const group of form.querySelectorAll("[data-address]")) {
        installAddress(group, values[group.dataset.address]);
    }
    for (const [name, value] of Object.entries(values)) {
        if (addresses.has(name)) continue;
        const control = field(name);
        if (typeof value === "boolean") control.checked = value;
        else control.value = value;
    }
    installPickers(field, signal);
    // 已有项目也可能由 CLI 自动启用 FD，此时保留明确配置的数据域速率。
    showRate(values.fd || values["fd-baud"] !== undefined);
    editor.disabled = false;
    updateMode();
}

function read() {
    const draft = Object.fromEntries(new FormData(form));
    for (const name of ["timeout", "stall-timeout", "channel", "route-timeout"]) {
        if (name in draft) draft[name] = field(name).valueAsNumber;
    }
    for (const name of ["force", "verbose"]) draft[name] = field(name).checked;
    if (draft.mode === "can-download") {
        draft.fd = field("fd").checked;
        for (const name of ["baud", "fd-baud"]) {
            if (!draft[name]) delete draft[name];
            else if (/^\d+$/.test(draft[name])) draft[name] = Number(draft[name]);
        }
    } else {
        for (const [key, parts] of addresses) draft[key] = parts.map(part => part.value).join(".");
    }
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
    form.addEventListener("input", (event) => {
        if (event.target.name === "mode") updateMode();
        if (event.target.name === "fd") showRate(event.target.checked);
        session.onChange();
    }, {signal});
    form.addEventListener("change", session.onChange, {signal});
    // Enter 和表单默认提交都不能替代宿主操作。
    form.addEventListener("submit", event => event.preventDefault(), {signal});
    await session.onInit();
}

// 只有无法建立宿主通道时，页面才自行显示连接错误。
onCreate().catch((error) => { status.textContent = error.message; });
