import * as fs from "@atech/fs";

import { projectCaseTree, readProjectCases } from "./canoe_test/project_cases.js";
import { loadProjectPlan } from "./canoe_test/project_plan.js";

// 宿主已把当前表单的 ZIP 暂存到只读 input://。每次请求使用独立临时目录。
export function provideCases(input) {
    const files = input && typeof input === "object" ? input.files : null;
    const projectUri = files && typeof files.CANOE_PROJECT === "string"
        ? files.CANOE_PROJECT.trim() : "";
    if (!projectUri) {
        return { version: 1, cases: [] };
    }
    const extractionRoot = "temp://canoe-offline-cases-" + Date.now()
        + "-" + Math.floor(Math.random() * 1000000000);
    fs.extractZip(projectUri, extractionRoot);
    const devices = input && typeof input === "object" ? input.devices : null;
    const deviceVersion = devices && typeof devices.CANOE_VERSION === "string"
        ? devices.CANOE_VERSION : "";
    const project = loadProjectPlan(extractionRoot, deviceVersion);
    return projectCaseTree(readProjectCases(project));
}
