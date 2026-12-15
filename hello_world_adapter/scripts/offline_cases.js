// 扫描只读取 input:// 下的工程。ZIP 独立解压，原目录直接枚举，均不获取本机路径。
import * as task from "@atech/task";

import { projectCaseTree, readProjectCases } from "./sdk/canoe/project_cases.js";
import { loadProjectPlan, openProjectRoot } from "./sdk/canoe/project_plan.js";

export function provideCases(input) {
    if (!input?.files?.CANOE_PROJECT) return {version: 2, nodes: []};
    const root = openProjectRoot(task.input("CANOE_PROJECT"), "temp://canoe-offline-cases");
    const devices = input && typeof input === "object" ? input.devices : null;
    const deviceVersion = devices && typeof devices.CANOE_VERSION === "string"
        ? devices.CANOE_VERSION : "";
    const project = loadProjectPlan(root, deviceVersion);
    const configurations = readProjectCases(project, { onProgress: task.scanProgress });
    for (const cfg of configurations) {
        if (cfg.missing.length) {
            task.warning(cfg.path + " 缺少测试模块 " + cfg.missing.join(", "));
        }
    }
    const tree = projectCaseTree(configurations);
    if (input.options?.includeEngineeringPackageId) {
        const hasModel = configurations.some(cfg => cfg.hasTestModules);
        const hasUnit = configurations.some(cfg => cfg.hasTestUnits);
        // 同一工程混用两种执行入口或没有判型依据时，保留用例树，等待明确类型。
        if (hasModel !== hasUnit) {
            tree.engineeringPackageId = hasModel
                ? "CANOE_TEST_PACKAGE_TEST_MODEL" : "CANOE_TEST_PACKAGE_TEST_UNIT";
        }
    }
    return tree;
}
