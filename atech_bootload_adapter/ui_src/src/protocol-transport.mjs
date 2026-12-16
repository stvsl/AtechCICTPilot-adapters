import "../lib/auto-ui.js";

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
    let lifecycle;
    let init;
    function send(kind, body, id = `r${++requestId}`) {
        port.postMessage(envelope(kind, session, ++sendSeq, id, body));
    }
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
            if (message.kind === "host.theme") {
                globalThis.atechApplyTheme(message.body, windowRef);
                return;
            }
            if (message.kind === "host.action") {
                lifecycle.onAction({id: message.id, action: message.body.action});
                return;
            }
            if (message.kind === "host.before_close") {
                if (!["window", "cancel", "confirm"].includes(message.body.reason)) throw new Error("关闭原因无效。");
                send("ui.before_close_result", lifecycle.onBeforeClose(), message.id);
                return;
            }
            if (message.kind === "host.closed") {
                port.removeEventListener("message", onPortMessage);
                fail(new Error("配置页已关闭。"));
                try {
                    lifecycle.onDestroy();
                    send("ui.closed", {}, message.id);
                } finally {
                    port.close();
                    port = undefined;
                }
                return;
            }
            const item = pending.get(message.id);
            if (!item) return; // 迟到或无关的回执不能结束本次保存。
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
            session = message.session;
            receiveSeq = message.seq;
            init = message.body;
            globalThis.atechApplyTheme(init, windowRef);
            port = event.ports[0];
            port.addEventListener("message", onPortMessage);
            port.start?.();
            windowRef.removeEventListener("message", onWindowMessage);
            clearTimeout(readyTimer);
            readyResolve();
        } catch (error) { fail(error); }
    };
    windowRef.addEventListener("message", onWindowMessage);
    const hello = envelope("ui.ready", "pending", 1, "ready-1", {schemaVersion: 2, readSelection: true});
    try { parent.postMessage(hello, trustedOrigin, []); } catch (error) { fail(error); }
    readyTimer = setTimeout(() => fail(new Error("连接宿主超时；请在宿主页面中打开此插件。")), timeoutMs);
    const request = async (id, kind, body, transfer = [], responseKinds = []) => {
        await ready;
        if (!REQUEST_KINDS.has(kind)) throw new Error("UI 请求类型未获允许。");
        const message = envelope(kind, session, ++sendSeq, id, body);
        return new Promise((resolve, reject) => {
            pending.set(id, {resolve, reject, responseKinds});
            try { port.postMessage(message, transfer); } catch (error) { pending.delete(id); reject(error); }
        });
    };
    return {
        version: VERSION,
        async initialize() {
            await ready;
            // 先建立关闭通道，授权不足或配置损坏时仍可取消。
            if (!Array.isArray(init.capabilities) || !["project", "task"].includes(init.mode)) {
                throw new Error("宿主能力上下文无效。");
            }
            if (!init.capabilities.includes("save_archive")) throw new Error("宿主未签发配置归档能力。");
            if (init.selection != null && !init.capabilities.includes("read_selection")) {
                throw new Error("宿主未授权读取所选配置。");
            }
            return init;
        },
        async stageConfiguration({id, packageId, archive: bytes, action}) {
            const digest = await sha256(bytes);
            const archive = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            const body = await request(id, "ui.config_archive", {
                action, mode: init.mode, packageId, archive, sha256: digest, size: bytes.byteLength,
            }, [archive], ["host.config_archive_result"]);
            const expected = init.mode === "task" ? "accepted_for_task" : "accepted_for_project_form";
            if ((Object.hasOwn(body, "mode") && body.mode !== init.mode) || body.status !== expected) {
                throw new Error("宿主未确认配置归档交接。");
            }
            return {accepted: true};
        },
        bindLifecycle(handlers) { lifecycle = handlers; },
        state(body) { send("ui.state", body); },
        actionResult(id, body) { send("ui.action_result", body, id); },
        initError(error) {
            if (!port) throw error;
            send("ui.init_error", {message: error.message});
        },
    };
}

export {validateEnvelope};
