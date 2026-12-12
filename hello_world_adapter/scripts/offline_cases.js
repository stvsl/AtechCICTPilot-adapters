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
 * 由 SDK 以通用扫描事件上报位置。
 */
import * as task from "@atech/task";

import { loadProjectCases, projectCaseTree } from "./hello_world/project_cases.js";

export function provideCases(input) {
    const files = input && typeof input === "object"
        && input.files && typeof input.files === "object" ? input.files : {};
    const projectUri = String(files.CANOE_PROJECT || "").trim();
    if (projectUri === "") {
        return { version: 2, nodes: [] };
    }
    // 用例提供器只读工程包与清单输入，不查询设备绑定（本插件无设备属性）。
    const project = loadProjectCases(projectUri, {
        extractionRoot: "temp://hello-offline-cases-" + Date.now() + "-"
            + Math.floor(Math.random() * 1000000000),
        onProgress: task.scanProgress
    });
    for (const cfg of project.configurations) {
        if (cfg.missing.length) {
            task.warning(cfg.path + " 缺少测试模块 " + cfg.missing.join(", "));
        }
    }
    return projectCaseTree(project);
}
