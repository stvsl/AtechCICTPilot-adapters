/*
 * 离线用例提供器入口（Manifest 顶层 OfflineCaseProvider）。
 *
 * 读取宿主复制到只读 input:// 的 VCarEA 工程包，解压到 temp:// 后递归枚举
 * .plan 文件，按所在目录分组，叶子 caseName 为工程内相对路径。工程包缺失或
 * 其中没有 .plan 时返回空 cases，让选择对话框正常显示“暂无可选用例”，而不是
 * 以异常结束；真正读取/解压失败才抛错。不访问 CLI/COM/网络，无顶层副作用。
 */
import * as fs from "@atech/fs";

const PROJECT_FIELD = "VCAR_EA_PROJECT";
// 每次请求都有独立的 temp:// 根；直接解压到根下的固定目录，无需预先创建父目录。
const PROJECT_ROOT_URI = "temp://case-selection-project";
const MAXIMUM_GROUP_NAME_LENGTH = 256;
const MAXIMUM_CASE_TREE_LEAVES = 4096;

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

function emptyTree() {
    return { version: 1, cases: [] };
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
 * 按目录分组生成选择树。计划相对路径按字典序稳定排序；同一目录内保持该
 * 顺序。根目录下的计划直接作为顶层叶子返回（目录名为空，不能作为分组名）；
 * 目录名超过平台分组名上限时同样退化为顶层叶子，避免整棵树校验失败。
 */
function planTree(planPaths) {
    const cases = [];
    const groups = new Map();
    for (const planPath of planPaths) {
        const separator = planPath.lastIndexOf("/");
        const directory = separator < 0 ? "" : planPath.substring(0, separator);
        const leaf = { caseName: planPath, variant: null };
        if (directory === "" || directory.length > MAXIMUM_GROUP_NAME_LENGTH) {
            cases.push(leaf);
            continue;
        }
        let group = groups.get(directory);
        if (group === undefined) {
            group = { name: directory, children: [] };
            groups.set(directory, group);
            cases.push(group);
        }
        group.children.push(leaf);
    }
    return { version: 1, cases };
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
    if (planPaths.length > MAXIMUM_CASE_TREE_LEAVES) {
        throw new Error(`工程内 .plan 文件超过平台用例树上限 `
                        + `${MAXIMUM_CASE_TREE_LEAVES} 个`);
    }
    // 稳定排序：按工程内相对路径字典序，选择树与后续执行选择器一致。
    planPaths.sort();
    return planTree(planPaths);
}
