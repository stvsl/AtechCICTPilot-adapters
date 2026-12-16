import "./auto-ui.js";

// 仅包装当前窗口的快照。跨任务持久化由宿主在应用/确定时完成。
function storageView(entries, writable) {
    function checkWrite() {
        if (!writable) throw new Error("当前页面只能读取插件设置");
    }
    return Object.freeze({
        get length() { return entries.size; },
        key(index) { return Array.from(entries.keys())[Number(index)] ?? null; },
        getItem(key) { return entries.get(String(key)) ?? null; },
        setItem(key, value) { checkWrite(); entries.set(String(key), String(value)); },
        removeItem(key) { checkWrite(); entries.delete(String(key)); },
        clear() { checkWrite(); entries.clear(); },
    });
}

// 任务和工程页提交 ZIP，独立设置页提交键值快照。
export async function connectConfigView({initialize, snapshot, buildArchive, saveSettings, destroy, setSaving, windowRef = window, parentOrigin}) {
    const parent = windowRef.parent;
    const origin = parentOrigin ?? windowRef.atechPluginUiParentOrigin;
    if (!origin || origin === "null" || origin === "*" || parent === windowRef) throw new Error("请从宿主打开配置页");
    const protocol = "atech.plugin-ui";
    let seq = 0;
    let session = "pending";
    const send = (kind, body, id) => ({protocol, version: 1, session, seq: ++seq, kind, id: id ?? `ui-${seq}`, body});
    function valid(m) {
        return m?.protocol === protocol && m.version === 1 && Number.isSafeInteger(m.seq) && m.seq > 0
            && typeof m.id === "string" && m.id && m.body && typeof m.body === "object" && !Array.isArray(m.body);
    }
    const {data, ports} = await new Promise((resolve, reject) => {
        function receive(event) {
            const m = event.data;
            if (event.source !== parent || event.origin !== origin || !valid(m) || m.kind !== "host.init"
                    || !event.ports?.[0] || typeof m.session !== "string" || !m.session || m.session === "pending") return;
            cleanup();
            resolve(event);
        }
        function cleanup() {
            clearTimeout(timer);
            windowRef.removeEventListener("message", receive);
        }
        const timer = setTimeout(() => { cleanup(); reject(new Error("宿主初始化超时")); }, 10000);
        windowRef.addEventListener("message", receive);
        try { parent.postMessage(send("ui.ready", {schemaVersion: 2, readSelection: true}), origin); }
        catch (error) { cleanup(); reject(error); }
    });
    globalThis.atechApplyTheme(data.body, windowRef);
    const port = ports[0];
    session = data.session;
    let received = data.seq;
    const {mode, packageId, capabilities, selection} = data.body;
    const settingsMode = mode === "settings";
    const entries = new Map(Object.entries(data.body.settings ?? {}));
    const status = settingsMode ? "saved_settings" : mode === "task" ? "accepted_for_task" : "accepted_for_project_form";
    let baseline;
    let saving = false;
    let closed = false;
    let pending;
    function capture() {
        const value = snapshot();
        if (typeof value !== "string") throw new Error("配置快照必须为字符串");
        return value;
    }
    function state() {
        // 快照不可读时按脏状态处理，避免误关或阻断失败回执。
        try { return {dirty: baseline !== undefined && capture() !== baseline, saving}; }
        catch { return {dirty: true, saving}; }
    }
    function changed() {
        if (!closed) port.postMessage(send("ui.state", state()));
    }
    port.onmessage = async ({data: m}) => {
        if (closed || !valid(m) || m.session !== session || m.seq <= received) return;
        received = m.seq;
        if (m.kind === "host.theme") {
            globalThis.atechApplyTheme(m.body, windowRef);
        } else if (m.kind === "host.action") {
            if (baseline !== undefined && !saving && ["apply", "confirm"].includes(m.body.action)) {
                await save(m.id, m.body.action);
            }
        } else if (m.kind === "host.before_close") {
            port.postMessage(send("ui.before_close_result", state(), m.id));
        } else if (m.kind === "host.closed") {
            closed = true;
            pending?.reject(new Error("配置页已关闭"));
            try {
                await destroy();
                port.postMessage(send("ui.closed", {}, m.id));
            } finally { port.close(); }
        } else if (m.id === pending?.id) {
            if (m.kind === "host.error") pending.reject(new Error(m.body.message || "保存失败"));
            if (m.kind === (settingsMode ? "host.settings_result" : "host.config_archive_result")) {
                if ((m.body.mode === undefined || m.body.mode === mode) && m.body.status === status) pending.resolve();
                else pending.reject(new Error("保存回执无效"));
            }
        }
    };
    try {
        if (!["task", "project", "settings"].includes(mode) || typeof packageId !== "string" || !packageId
                || !Array.isArray(capabilities) || !capabilities.includes(settingsMode ? "write_settings" : "save_archive")
                || (selection != null && !capabilities.includes("read_selection"))) throw new Error("宿主配置上下文无效");
        if (settingsMode && (!capabilities.includes("read_settings") || typeof saveSettings !== "function"))
            throw new Error("独立设置页缺少读写权限或保存处理器");
        const storage = capabilities.includes("read_settings") ? storageView(entries, settingsMode) : undefined;
        await initialize({...data.body, storage});
        if (closed) throw new Error("配置页已关闭");
        baseline = capture();
        changed();
    } catch (error) {
        if (!closed) port.postMessage(send("ui.init_error", {message: error?.message || "初始化失败"}));
        throw error;
    }

    async function save(id, action) {
        saving = true;
        let result;
        try {
            changed();
            const submitted = capture();
            setSaving?.(true);
            let archive;
            if (settingsMode) {
                await saveSettings(submitted);
                archive = new TextEncoder().encode(JSON.stringify(Object.fromEntries(entries))).buffer;
            } else {
                archive = await buildArchive(submitted);
            }
            if (!(archive instanceof ArrayBuffer) || !archive.byteLength) throw new Error("请生成非空 ZIP");
            const hash = await crypto.subtle.digest("SHA-256", archive);
            const sha256 = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
            if (closed) throw new Error("配置页已关闭");
            const request = send(settingsMode ? "ui.settings" : "ui.config_archive", {action, mode, packageId, archive, size: archive.byteLength, sha256}, id);
            await new Promise((resolve, reject) => {
                pending = {id, resolve, reject};
                port.postMessage(request, [archive]);
            });
            // 构建或等待回执时可能又有编辑，不把这些新修改误标为已保存。
            baseline = submitted;
            result = {ok: true};
        } catch (error) {
            result = {ok: false, message: error?.message || "保存失败"};
        } finally {
            pending = undefined;
            saving = false;
            if (!closed) {
                try { setSaving?.(false); }
                finally {
                    changed();
                    port.postMessage(send("ui.action_result", result, id));
                }
            }
        }
    }
    return {changed};
}
