import {ENGINEERING_PACKAGE_TYPE, normalizeConfiguration} from "./configuration.mjs";
import {configurationYaml} from "./task-archive.mjs";

export function mockRequested(location) {
    return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
        && ["http:", "https:"].includes(location.protocol)
        && new URLSearchParams(location.search).get("mock") === "1";
}

// 此对象仅是示例页面的适配边界，不等于应用壳的正式插件桥接协议。
export function createHostApi(transport) {
    if (transport?.version !== 1 || typeof transport.listEngineeringPackages !== "function"
            || typeof transport.stageConfiguration !== "function") {
        throw new Error("未连接兼容的插件 UI 宿主；本地开发请使用 ?mock=1。");
    }
    return {
        async listEngineeringPackages() {
            const items = await transport.listEngineeringPackages(ENGINEERING_PACKAGE_TYPE);
            if (!Array.isArray(items)) throw new Error("宿主返回的工程包列表无效。");
            const seen = new Set();
            return items.map(({id, name, filename, configuration}) => {
                if ([id, name, filename].some((value) => typeof value !== "string" || !value.trim())
                        || seen.has(id) || !/[.]zip$/i.test(filename)) {
                    throw new Error("宿主返回了无效或重复的工程包。");
                }
                seen.add(id);
                // 宿主尚未保存过参数时不要强行规范化：空配置应回落到插件默认值。
                const hasConfiguration = configuration && Object.keys(configuration).length > 0;
                return {id, name, filename,
                    configuration: hasConfiguration ? normalizeConfiguration(configuration) : {}};
            });
        },
        async stageConfiguration(packageId, configuration) {
            if (typeof packageId !== "string" || !packageId.trim()) throw new Error("请选择工程包。");
            const normalized = normalizeConfiguration(configuration);
            const receipt = await transport.stageConfiguration({
                engineeringPackageType: ENGINEERING_PACKAGE_TYPE, packageId, configuration: normalized,
                entries: [{path: "bootload.yaml", text: configurationYaml(normalized)}],
            });
            if (receipt?.accepted !== true) throw new Error("宿主未确认暂存，参数尚未应用。");
            return {configuration: normalized, archive: receipt.archive};
        },
    };
}
