import {normalizeConfiguration} from "./configuration.mjs";
import {configurationArchive, initialSelection} from "./task-archive.mjs";

export function mockRequested(location) {
    return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
        && ["http:", "https:"].includes(location.protocol)
        && new URLSearchParams(location.search).get("mock") === "1";
}

export function createHostApi(transport) {
    if (transport?.version !== 1 || typeof transport.initialize !== "function"
            || typeof transport.stageConfiguration !== "function") {
        throw new Error("未连接兼容的插件 UI 宿主；本地开发请使用 ?mock=1。");
    }
    let source;
    return {
        async initialize() {
            const init = await transport.initialize();
            if (typeof init?.packageId !== "string" || !init.packageId.trim()) throw new Error("宿主未提供有效的包标识。");
            const selection = initialSelection(init);
            source = {packageId: init.packageId, selection};
            return selection?.form ?? {};
        },
        async stageConfiguration(configuration, action = "apply") {
            if (!source) throw new Error("配置尚未初始化。");
            if (!["apply", "confirm"].includes(action)) throw new Error("无效的保存操作。");
            const archive = configurationArchive(configuration, source.selection);
            const receipt = await transport.stageConfiguration({action, packageId: source.packageId, archive});
            if (receipt?.accepted !== true) throw new Error("宿主未确认暂存，参数尚未应用。");
            return {archive};
        },
    };
}

// 快照只记录表单输入；校验、归档和等待回执期间不再读取禁用的表单。
export function createEditor(transport, view) {
    const host = createHostApi(transport);
    let baseline;
    let current;
    let saving = false;
    let destroyed = false;
    const state = () => ({dirty: current !== baseline, saving});
    function onChange() {
        if (saving || destroyed || baseline === undefined) return;
        const snapshot = JSON.stringify(view.read());
        if (snapshot === current) return;
        current = snapshot;
        transport.state(state());
    }
    function onBeforeClose() {
        if (!saving && !destroyed && baseline !== undefined) current = JSON.stringify(view.read());
        return state();
    }
    function onDestroy() {
        destroyed = true;
        view.destroy();
    }
    function onReady() {
        baseline = current = JSON.stringify(view.read());
        view.busy(false);
        transport.state(state());
    }
    async function onInit() {
        transport.bindLifecycle({onBeforeClose, onDestroy});
        const configuration = await host.initialize();
        if (destroyed) return;
        view.onLoad(configuration);
        onReady();
    }
    function onValidate(draft) {
        return normalizeConfiguration(draft);
    }
    function onApplied(result, submitted) {
        baseline = submitted;
        view.applied(result);
    }
    async function onApply(action) {
        if (saving || destroyed || baseline === undefined) return;
        const draft = view.read();
        const submitted = current = JSON.stringify(draft);
        const configuration = onValidate(draft);
        saving = true;
        view.busy(true);
        try {
            transport.state(state());
            const result = await host.stageConfiguration(configuration, action);
            if (destroyed) return;
            onApplied(result, submitted);
        } finally {
            saving = false;
            if (!destroyed) {
                view.busy(false);
                current = JSON.stringify(view.read());
                transport.state(state());
            }
        }
        if (action === "confirm" && current === baseline) transport.close("confirm");
    }
    function cancel() {
        if (!saving && !destroyed) transport.close("cancel");
    }
    return {onInit, onChange, onApply, cancel};
}
