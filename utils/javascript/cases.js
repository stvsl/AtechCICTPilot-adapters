// 独立分发的插件共用此文件，测试检查各包内容一致。
import * as task from "@atech/task";

export function parseCaseSelectionText(source) {
    if (source === "") {
        return [];
    }
    const input = JSON.parse(source);
    if (!input || input.version !== 2 || !Array.isArray(input.caseIds)
            || input.caseIds.length === 0 || Object.keys(input).length !== 2) {
        throw new Error("用例选择必须是 V2 对象，caseIds 不能为空");
    }
    const seen = new Set();
    for (const id of input.caseIds) {
        if (typeof id !== "string" || !/^[A-Za-z0-9_.-]{1,128}$/.test(id) || seen.has(id)) {
            throw new Error("caseIds 包含无效或重复的 ID");
        }
        seen.add(id);
    }
    return input.caseIds;
}

// 分层散列只依赖工程相对路径和插件执行身份，不含本地解压目录或显示顺序。
export function caseIndex(namespace) {
    const tree = { version: 2, nodes: [] };
    const root = { id: namespace, children: tree.nodes };
    const folders = new Map();
    const targets = new Map();
    function directory(parent, name, key = name) {
        const identity = JSON.stringify([parent.id, key]);
        if (!folders.has(identity)) {
            const node = { id: "d_" + task.sha256(identity), type: "directory", name, children: [] };
            parent.children.push(node);
            folders.set(identity, node);
        }
        return folders.get(identity);
    }
    function leaf(parent, key, target) {
        const id = "c_" + task.sha256(JSON.stringify([parent.id, key]));
        if (targets.has(id)) {
            throw new Error("重复的用例执行身份 " + id);
        }
        parent.children.push({ id, type: "case", name: target.name });
        targets.set(id, { ...target, caseId: id });
    }
    function resolve(ids) {
        const selected = new Set(ids);
        if (selected.size !== ids.length) {
            throw new Error("用例选择 ID 重复");
        }
        for (const id of selected) {
            if (!targets.has(id)) {
                throw new Error("用例 ID 不在当前工程包内，请重新扫描并选择 " + id);
            }
        }
        return Array.from(targets.values()).filter(item => !selected.size || selected.has(item.caseId));
    }
    return { tree, root, directory, leaf, resolve };
}

// 执行事件沿用 task/case 契约，只发布本批次命中的目录分支。
export function executionNodes(nodes, selected, scope = "") {
    const output = [];
    for (const node of nodes) {
        if (node.type === "case") {
            if (selected.has(node.id)) {
                output.push({ nodeId: node.id, type: "case", name: node.name, status: "none" });
            }
        } else {
            const children = executionNodes(node.children, selected, scope);
            if (children.length) {
                output.push({ nodeId: scope + node.id, type: "group", name: node.name, children });
            }
        }
    }
    return output;
}
