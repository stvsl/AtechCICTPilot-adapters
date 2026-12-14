// 工程目录或 ZIP 内的 .plan 按相对路径分组。扫描期间不获取原生路径，不启动厂商软件。
import { openProjectRoot, planIndex } from "./vcarea/selection.js";
import * as task from "@atech/task";
import * as fs from "@atech/fs";

const PROJECT_FIELD = "VCAR_EA_PROJECT";

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

function emptyTree() {
    return { version: 2, nodes: [] };
}

export function provideCases(input) {
    const projectUri = text(input?.files?.[PROJECT_FIELD]);
    if (projectUri === "") return emptyTree();
    let root;
    try {
        root = openProjectRoot(projectUri, "temp://case-selection-project");
    } catch (error) {
        throw new Error(`${PROJECT_FIELD} 读取或解压失败：${error.message}`);
    }
    const prefix = `${root}/`;
    task.scanProgress({current: 1, total: 2, title: "枚举计划文件"});
    const planPaths = [];
    for (const entry of fs.list(root, true)) {
        if (!entry || entry.type !== "file"
                || !String(entry.name).toLowerCase().endsWith(".plan")) {
            continue;
        }
        const relative = entry.uri.startsWith(prefix) ? entry.uri.substring(prefix.length) : "";
        if (relative !== "") {
            planPaths.push(relative);
        }
    }
    if (planPaths.length === 0) {
        return emptyTree();
    }
    // 内部系统全量接受：不再限制工程内 .plan 数量（用户口径）。
    // 稳定排序：按工程内相对路径字典序，选择树与后续执行选择器一致。
    task.scanProgress({current: 2, total: 2, title: "构建计划目录树"});
    planPaths.sort();
    return planIndex(planPaths).tree;
}
