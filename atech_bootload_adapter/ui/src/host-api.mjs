import {normalizeConfiguration} from "./configuration.mjs";
import {configurationArchive, initialSelection} from "./task-archive.mjs";

export function createHostApi(transport) {
    if (transport?.version !== 1 || typeof transport.initialize !== "function"
            || typeof transport.stageConfiguration !== "function") {
        throw new Error("未连接兼容的插件 UI 宿主。");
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
        async stageConfiguration(configuration, {id, action}) {
            if (!source) throw new Error("配置尚未初始化。");
            if (!id || !["apply", "confirm"].includes(action)) throw new Error("无效的保存操作。");
            const archive = configurationArchive(configuration, source.selection);
            const receipt = await transport.stageConfiguration({id, action, packageId: source.packageId, archive});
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
    async function onInit() {
        transport.bindLifecycle({onAction, onBeforeClose, onDestroy});
        try {
            const configuration = await host.initialize();
            if (destroyed) return;
            view.onLoad(configuration);
            baseline = current = JSON.stringify(view.read());
            transport.state(state());
        } catch (error) {
            if (destroyed) return;
            transport.initError(error);
        }
    }
    async function onAction({id, action}) {
        if (destroyed) return;
        if (saving || baseline === undefined || !["apply", "confirm"].includes(action)) {
            transport.actionResult(id, {ok: false, message: "当前无法执行此操作。"});
            return;
        }
        let result;
        try {
            const draft = view.read();
            current = JSON.stringify(draft);
            view.validate();
            const configuration = normalizeConfiguration(draft);
            saving = true;
            view.busy(true);
            transport.state(state());
            await host.stageConfiguration(configuration, {id, action});
            baseline = current;
            result = {ok: true};
        } catch (error) {
            result = {ok: false, message: error.message};
        }
        if (destroyed) return;
        saving = false;
        view.busy(false);
        current = JSON.stringify(view.read());
        // 宿主先取得最新脏状态，再根据同一请求的结果决定是否关闭。
        transport.state(state());
        transport.actionResult(id, result);
    }
    return {onInit, onChange};
}
