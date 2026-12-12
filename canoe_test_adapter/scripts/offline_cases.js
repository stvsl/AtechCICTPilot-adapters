/*
 * 离线用例提供器入口（Manifest 顶层 OfflineCaseProvider）。
 *
 * 解析 CANOE_PROJECT 工程包：解压后先按 canoe.json/相对路径规划配置（project_plan.js），
 * 再逐个读取配置引用的测试模块与用例（project_cases.js）。
 *
 * 只读取宿主暂存的只读 input:// 工程包，不访问 CLI/COM/网络，无顶层副作用。
 * 工程包缺失或无可用例时返回合法空树，让选择对话框显示空态。
 *
 * 由 SDK 以通用扫描事件上报位置。
 */
import * as fs from "@atech/fs";
import * as task from "@atech/task";

import { projectCaseTree, readProjectCases } from "@sdk/canoe/project_cases.js";
import { loadProjectPlan } from "@sdk/canoe/project_plan.js";

export function provideCases(input) {
    const files = input && typeof input === "object" ? input.files : null;
    const projectUri = files && typeof files.CANOE_PROJECT === "string"
        ? files.CANOE_PROJECT.trim() : "";
    if (!projectUri) {
        return { version: 2, nodes: [] };
    }
    const extractionRoot = "temp://canoe-offline-cases-" + Date.now()
        + "-" + Math.floor(Math.random() * 1000000000);
    fs.extractZip(projectUri, extractionRoot);
    const devices = input && typeof input === "object" ? input.devices : null;
    const deviceVersion = devices && typeof devices.CANOE_VERSION === "string"
        ? devices.CANOE_VERSION : "";
    const project = loadProjectPlan(extractionRoot, deviceVersion);
    const configurations = readProjectCases(project, { onProgress: task.scanProgress });
    for (const cfg of configurations) {
        if (cfg.missing.length) {
            task.warning(cfg.path + " 缺少测试模块 " + cfg.missing.join(", "));
        }
    }
    return projectCaseTree(configurations);
}
