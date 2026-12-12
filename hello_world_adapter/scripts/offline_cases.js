/*
 * 离线用例提供器入口（Manifest 顶层 OfflineCaseProvider）。
 *
 * 从当前表单的 CANOE_PROJECT 工程包解析 CANoe 风格配置与用例：
 * - canoe.json 决定配置与版本组；
 * - 配置引用的测试环境（.cfg → .tse → .vxt）提供测试组与用例；
 * - 没有测试环境时解析 JSON .cfg 的 TestUnits/TestCases。
 *
 * 只读取宿主暂存的只读 input:// 工程包，不访问 CLI/COM/网络，无顶层副作用。
 * 工程包缺失或无可用例时返回合法空树，让选择对话框显示空态。
 *
 * 解析过程经 task.info 上报结构化进度标记（见 PROGRESS_MARKER）：界面据此显示当前
 * 正在解析的 cfg，宿主据此按 cfg 分别计算停滞超时。上报失败不影响解析结果。
 */
import * as task from "@atech/task";

import { loadProjectCases, projectCaseTree } from "./hello_world/project_cases.js";

/* 进度标记前缀：与宿主 src/service/application/offline/provider.rs 的常量必须一致。 */
const PROGRESS_MARKER = "__offline_case_progress__";

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

/*
 * 把解析进度交给宿主：载荷是紧凑 JSON，宿主按前缀识别后投影到快照。
 * 基座（非任务）环境没有 task 模块时静默跳过，绝不让进度影响解析。
 */
function reportProgress(update) {
    try {
        task.info(PROGRESS_MARKER + JSON.stringify(update));
    } catch (error) {
        // 进度是旁路信息；上报失败不应打断工程解析。
    }
}

export function provideCases(input) {
    const files = input && typeof input === "object"
        && input.files && typeof input.files === "object" ? input.files : {};
    const projectUri = text(files.CANOE_PROJECT);
    if (projectUri === "") {
        return { version: 2, nodes: [] };
    }
    // 用例提供器只读工程包与清单输入，不查询设备绑定（本插件无设备属性）。
    const project = loadProjectCases(projectUri, {
        extractionRoot: "temp://hello-offline-cases-" + Date.now() + "-"
            + Math.floor(Math.random() * 1000000000),
        onProgress: reportProgress
    });
    for (const cfg of project.configurations) {
        if (cfg.missing.length) {
            task.warning(cfg.path + " 缺少测试模块 " + cfg.missing.join(", "));
        }
    }
    return projectCaseTree(project);
}
