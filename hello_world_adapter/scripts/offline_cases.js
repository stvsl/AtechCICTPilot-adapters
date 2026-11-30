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
 */
import { loadProjectCases, projectCaseTree } from "./hello_world/project_cases.js";

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

export function provideCases(input) {
    const files = input && typeof input === "object"
        && input.files && typeof input.files === "object" ? input.files : {};
    const projectUri = text(files.CANOE_PROJECT);
    if (projectUri === "") {
        return { version: 1, cases: [] };
    }
    const devices = input && typeof input === "object"
        && input.devices && typeof input.devices === "object" ? input.devices : {};
    const project = loadProjectCases(projectUri, {
        deviceVersion: text(devices.CANOE_VERSION),
        extractionRoot: "temp://hello-offline-cases-" + Date.now() + "-"
            + Math.floor(Math.random() * 1000000000)
    });
    return projectCaseTree(project);
}
