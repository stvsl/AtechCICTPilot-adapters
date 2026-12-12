/*
 * 离线用例提供器入口（Manifest 顶层 OfflineCaseProvider）。
 *
 * 解析 CANOE_PROJECT 工程包：解压后先按 canoe.json/相对路径规划配置（project_plan.js），
 * 再逐个读取配置引用的测试模块与用例（project_cases.js）。
 *
 * 只读取宿主暂存的只读 input:// 工程包，不访问 CLI/COM/网络，无顶层副作用。
 * 工程包缺失或无可用例时返回合法空树，让选择对话框显示空态。
 *
 * 解析过程经 task.info 上报结构化进度标记（见 PROGRESS_MARKER）：界面据此显示当前
 * 正在解析的 cfg，宿主据此按 cfg 分别计算停滞超时。上报失败不影响解析结果。
 */
import * as fs from "@atech/fs";
import * as task from "@atech/task";

import { projectCaseTree, readProjectCases } from "./canoe_test/project_cases.js";
import { loadProjectPlan } from "./canoe_test/project_plan.js";

/* 进度标记前缀：与宿主 src/service/application/offline/provider.rs 的常量必须一致。 */
const PROGRESS_MARKER = "__offline_case_progress__";

/*
 * 把解析进度交给宿主：载荷是紧凑 JSON，宿主按前缀识别后投影到快照。
 * try 包住调用：任何宿主/解释器差异都不能让进度打断工程解析。
 */
function reportProgress(update) {
    try {
        task.info(PROGRESS_MARKER + JSON.stringify(update));
    } catch (error) {
        // 进度是旁路信息；上报失败不应打断工程解析。
    }
}

// 宿主已把当前表单的 ZIP 暂存到只读 input://。每次请求使用独立临时目录。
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
    const configurations = readProjectCases(project, { onProgress: reportProgress });
    for (const cfg of configurations) {
        if (cfg.missing.length) {
            task.warning(cfg.path + " 缺少测试模块 " + cfg.missing.join(", "));
        }
    }
    return projectCaseTree(configurations);
}
