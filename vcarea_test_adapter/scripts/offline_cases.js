/*
 * 离线用例提供器入口（Manifest 顶层 OfflineCaseProvider）。
 *
 * 读取宿主复制到只读 input:// 的 VCarEA 工程包，解压到 temp:// 后递归枚举
 * .plan 文件，按所在目录分组，叶子显示文件名。工程包缺失或
 * 其中没有 .plan 时返回空树，让选择对话框正常显示“暂无可选用例”，而不是
 * 以异常结束；真正读取/解压失败才抛错。不访问 CLI/COM/网络，无顶层副作用。
 */
import { planIndex } from "./vcarea/selection.js";
import * as task from "@atech/task";
import * as fs from "@atech/fs";

const PROJECT_FIELD = "VCAR_EA_PROJECT";
// 每次请求都有独立的 temp:// 根；直接解压到根下的固定目录，无需预先创建父目录。
const PROJECT_ROOT_URI = "temp://case-selection-project";

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

function emptyTree() {
    return { version: 2, nodes: [] };
}

/*
 * 把解压根下的虚拟 URI 转为工程内相对 POSIX 路径。只接受解压根内的条目；
 * 其它 URI（不应出现）直接跳过，避免把根外路径当作用例名。
 */
function relativePath(uri) {
    const prefix = `${PROJECT_ROOT_URI}/`;
    const value = text(uri);
    return value.startsWith(prefix) ? value.substring(prefix.length) : "";
}

/*
 * 提供器函数：参数与返回结构按 docs/offline-case-selection.md。
 */
export function provideCases(input) {
    const files = input && typeof input === "object"
        && input.files && typeof input.files === "object"
        ? input.files : {};
    const projectUri = text(files[PROJECT_FIELD]);
    if (projectUri === "") {
        // 表单尚未选择工程包：没有可枚举来源，返回空树。
        return emptyTree();
    }
    try {
        // 目标目录必须不存在：fs.extractArchive 以“目标已存在”拒绝重复解压。
        fs.extractArchive(projectUri, PROJECT_ROOT_URI);
    } catch (error) {
        throw new Error(`${PROJECT_FIELD} 读取或解压失败：${error.message}`);
    }
    task.scanProgress({current: 1, total: 2, title: "枚举计划文件"});
    const planPaths = [];
    for (const entry of fs.list(PROJECT_ROOT_URI, true)) {
        if (!entry || entry.type !== "file"
                || !String(entry.name).toLowerCase().endsWith(".plan")) {
            continue;
        }
        const relative = relativePath(entry.uri);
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
