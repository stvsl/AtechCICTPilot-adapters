import {configurationArchive, readSelection} from "./task-archive.mjs";

const PROTOCOL = "atech.plugin-ui";
const VERSION = 1;
const MESSAGE_LIMIT = 1024 * 1024;
const REQUEST_KINDS = new Set(["ui.config_archive"]);

function envelope(kind, session, seq, id, body) {
    return {protocol: PROTOCOL, version: VERSION, session, seq, kind, id, body};
}

function validateEnvelope(value, expectedSession = null) {
    if (!value || typeof value !== "object" || value.protocol !== PROTOCOL || value.version !== VERSION
            || typeof value.session !== "string" || !value.session
            || !Number.isSafeInteger(value.seq) || value.seq < 1
            || typeof value.kind !== "string" || typeof value.id !== "string" || !value.id
            || !value.body || typeof value.body !== "object" || Array.isArray(value.body)) {
        throw new Error("宿主消息包络无效。");
    }
    if (expectedSession !== null && value.session !== expectedSession) {
        throw new Error("宿主会话已失效。");
    }
    if (JSON.stringify(value).length > MESSAGE_LIMIT) throw new Error("宿主消息超过大小限制。");
    return value;
}

function safeSource(event, parent, parentOrigin) {
    return event.source === parent && event.origin === parentOrigin;
}

async function sha256(bytes) {
    if (!globalThis.crypto?.subtle) throw new Error("当前宿主不支持归档摘要校验。");
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

function archiveBuffer(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    throw new Error("宿主归档回执缺少可传输二进制。");
}

async function archiveReceipt(value) {
    if (!value || (value.status !== "saved" && value.status !== "committed")) throw new Error("宿主未确认配置归档。");
    const bytes = archiveBuffer(value.bytes);
    if (bytes.byteLength === 0 || bytes.byteLength > 64 * 1024 || value.byteLength !== bytes.byteLength || typeof value.sha256 !== "string") throw new Error("宿主归档回执元数据无效。");
    if (await sha256(bytes) !== value.sha256.toLowerCase()) throw new Error("宿主归档摘要校验失败。");
    return bytes;
}

export function createProtocolTransport({windowRef = globalThis.window, parentOrigin, timeoutMs = 10000} = {}) {
    if (!windowRef || typeof windowRef.addEventListener !== "function" || !windowRef.parent) {
        throw new Error("当前页面没有可用的宿主窗口。");
    }
    const parent = windowRef.parent;
    const injectedOrigin = globalThis.atechPluginUiParentOrigin;
    const trustedOrigin = parentOrigin || (typeof injectedOrigin === "string" ? injectedOrigin : "") || (globalThis.document?.referrer ? new URL(globalThis.document.referrer).origin : "");
    if (!/^https?:$/.test(new URL(trustedOrigin || "https://invalid").protocol) || !trustedOrigin) {
        throw new Error("缺少可信宿主来源；不能从 host.init 自证。");
    }
    let port;
    let session;
    let receiveSeq = 0;
    let sendSeq = 0;
    let requestId = 0;
    let init;
    let selection;
    const pending = new Map();
    let readyResolve;
    let readyReject;
    let readyTimer;
    const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
    const fail = (error) => {
        const reason = error instanceof Error ? error : new Error(String(error));
        if (!session) readyReject(reason);
        for (const item of pending.values()) item.reject(reason);
        pending.clear();
    };
    const onPortMessage = (event) => {
        try {
            const message = validateEnvelope(event.data, session);
            if (message.seq <= receiveSeq) throw new Error("宿主消息序号重复或倒退。");
            receiveSeq = message.seq;
            const item = pending.get(message.id);
            if (!item) throw new Error("宿主消息关联 ID 未知。");
            pending.delete(message.id);
            if (message.kind === "host.error") {
                item.reject(new Error(message.body.message || `宿主操作失败：${message.body.code || "UNKNOWN"}`));
            } else if (item.responseKinds.length && !item.responseKinds.includes(message.kind)) {
                item.reject(new Error(`宿主响应类型无效：${message.kind}`));
            } else {
                item.resolve(message.body);
            }
        } catch (error) { fail(error); }
    };
    const onWindowMessage = (event) => {
        if (!safeSource(event, parent, trustedOrigin) || !event.ports?.[0]) return;
        try {
            const message = validateEnvelope(event.data);
            if (message.kind !== "host.init" || session || message.seq < 1) throw new Error("宿主初始化消息无效。");
            if (!Array.isArray(message.body.capabilities) || !["project", "task"].includes(message.body.mode)) {
                throw new Error("宿主能力上下文无效。");
            }
            if (!message.body.capabilities.includes("save_archive")) {
                throw new Error("宿主未签发配置归档能力。");
            }
            if (message.body.selection != null) {
                if (!message.body.capabilities.includes("read_selection")) throw new Error("宿主未授权读取所选配置。");
                selection = readSelection(message.body.selection);
            }
            session = message.session;
            receiveSeq = message.seq;
            init = message.body;
            port = event.ports[0];
            port.addEventListener("message", onPortMessage);
            port.start?.();
            windowRef.removeEventListener("message", onWindowMessage);
            clearTimeout(readyTimer);
            readyResolve();
        } catch (error) { fail(error); }
    };
    windowRef.addEventListener("message", onWindowMessage);
    const hello = envelope("ui.ready", "pending", 1, "ready-1", {schemaVersion: 1, readSelection: true});
    try { parent.postMessage(hello, "*", []); } catch (error) { fail(error); }
    readyTimer = setTimeout(() => fail(new Error("连接宿主超时；请在宿主页面中打开此插件。")), timeoutMs);
    const request = async (kind, body, transfer = [], responseKinds = []) => {
        await ready;
        if (!REQUEST_KINDS.has(kind)) throw new Error("UI 请求类型未获允许。");
        const id = `r${++requestId}`;
        const message = envelope(kind, session, ++sendSeq, id, body);
        return new Promise((resolve, reject) => {
            pending.set(id, {resolve, reject, responseKinds});
            try { port.postMessage(message, transfer); } catch (error) { pending.delete(id); reject(error); }
        });
    };
    return {
        version: VERSION,
        async listEngineeringPackages(type) {
            await ready;
            if (type !== "ATECH_FLASH_PARAMETERS_PACKAGE") return [];
            const records = Array.isArray(init.engineeringPackages) ? init.engineeringPackages : [{
                id: init.source?.packageId,
                name: init.source?.packageName || init.source?.packageId,
                filename: init.source?.configFileName || "configuration.zip",
                configuration: selection?.form ?? init.config,
            }];
            return records.filter((item) => item && typeof item.id === "string").map((item) => ({
                id: item.id, name: item.name || item.id, filename: item.filename || "configuration.zip",
                configuration: item.configuration ?? init.config ?? {},
            }));
        },
        async stageConfiguration({packageId, configuration}) {
            await ready;
            const selectedPackageId = String(packageId || "");
            const bytes = archiveBuffer(configurationArchive(configuration, selection));
            const digest = await sha256(bytes);
            const configArchive = {format: "atech-bootload-config/v1", byteLength: bytes.byteLength, sha256: digest, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)};
            const body = await request("ui.config_archive", {mode: init.mode, packageId: selectedPackageId, archive: configArchive.bytes, sha256: digest, size: bytes.byteLength}, [configArchive.bytes], ["host.config_archive_result"]);
            if (!body || !["accepted_for_project_form", "accepted_for_task", "accepted"].includes(body.status)) {
                throw new Error("宿主未确认配置归档交接。");
            }
            return {configuration, archive: bytes, accepted: true};
        },
        close() {
            if (port && session) {
                const message = envelope("ui.close", session, ++sendSeq, `close-${++requestId}`, {});
                port.postMessage(message);
            }
            port?.close?.();
            port = undefined;
            session = undefined;
        },
    };
}

export {validateEnvelope};
