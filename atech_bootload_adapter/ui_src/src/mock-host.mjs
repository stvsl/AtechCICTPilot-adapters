import {ENGINEERING_PACKAGE_TYPE, normalizeConfiguration} from "./configuration.mjs";
import {configurationYaml, taskArchive} from "./task-archive.mjs";

// 仅提供合成工程包和内存暂存；不访问真实工程、文件系统、工位或任务。
export function createMockHost() {
    const packages = new Map([
        ["demo-can", {name: "CAN · 示例参数包", filename: "demo-can.zip", configuration: {
            mode: "can-download", project: "DemoCAN", timeout: 1800, "stall-timeout": 60,
            driver: "DemoCANDriver", channel: 0, baud: 500000, fd: false,
        }}],
        ["demo-doip", {name: "DoIP · 示例参数包", filename: "demo-doip.zip", configuration: {
            mode: "doip-download", project: "DemoDoIP", timeout: 900, "stall-timeout": 45,
            entity: "192.0.2.10", "route-timeout": 2000,
        }}],
    ]);
    return {
        version: 1,
        async listEngineeringPackages(type) {
            if (type !== ENGINEERING_PACKAGE_TYPE) return [];
            return Array.from(packages, ([id, pkg]) => ({id, ...pkg, configuration: {...pkg.configuration}}));
        },
        async stageConfiguration({engineeringPackageType, packageId, configuration, entries}) {
            const pkg = packages.get(packageId);
            if (engineeringPackageType !== ENGINEERING_PACKAGE_TYPE || !pkg) {
                throw new Error("未找到可用的工程包。");
            }
            const normalized = normalizeConfiguration(configuration);
            if (entries?.length !== 1 || entries[0].path !== "bootload.yaml"
                    || entries[0].text !== configurationYaml(normalized)) {
                throw new Error("任务归档必须恰好包含与暂存参数一致的 bootload.yaml。");
            }
            const archive = taskArchive(entries[0].text);
            pkg.configuration = normalized;
            return {accepted: true, archive};
        },
    };
}
