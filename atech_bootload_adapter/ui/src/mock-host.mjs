// 从空配置开始；不访问真实工程、文件系统、工位或任务。
export function createMockHost() {
    let lifecycle;
    return {
        version: 1,
        bindLifecycle(handlers) { lifecycle = handlers; },
        state() {},
        close() {
            const {dirty, saving} = lifecycle.onBeforeClose();
            if (saving || (dirty && !window.confirm("放弃未应用的修改？"))) return;
            lifecycle.onDestroy();
        },
        async initialize() {
            return {packageId: "demo"};
        },
        async stageConfiguration({packageId, archive}) {
            return {accepted: packageId === "demo" && archive instanceof Uint8Array && archive.length > 0};
        },
    };
}
