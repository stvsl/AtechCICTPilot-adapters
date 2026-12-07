/*
 * CANoe 测试模块解析（纯文本，不访问文件系统）。
 *
 * 与平台侧工程包解析器（dotrust-module-asset CanoeEngineeringPackageParser）同口径：
 * 用例来自 .cfg/.tse 测试节点引用的模块——
 *   .vxt/.xml   → testgroup/capltestcase（由 canoe_test_environment.js 解析）；
 *   .can/.cin/.c → CAPL 源码里的 testcase 定义；
 *   .cbf        → 编译产物符号 name()\0\0name\0；
 *   .canencr/.cinencr → 加密源码，回退同目录同名 .cbf。
 * 本模块只做文本/字节解析，文件读取与错误策略由 project_cases.js 决定。
 */

export const TEST_NODE_TYPES = ["VCaplTestNode", "VXmlTestNode"];
const GROUP_PREFIX = /^(TG\d+)_/;
const UNGROUPED_NAME = "-";

const OBJECT_BEGIN_PATTERN = /^\s*(\S+)\s+(\d+)\s+Begin_Of_Object\s*$/;
const OBJECT_END_PATTERN = /^\s*End_Of_Object\s+(\S+)\s+(\d+)\s*$/;
const FILE_REFERENCE_PATTERN = /<VFileName\s+V9\s+(\w+)>\s+(\d+)\s+(?:base=(\w+)\s+)?"([^"]*)"/;
const CAPL_TESTCASE_PATTERN = /^\s*(?:testcase|testCase)\s+([A-Za-z_]\w*)\s*\(/gm;
const COMPILED_SIGNATURE_PATTERN = /([A-Za-z_][A-Za-z0-9_]{0,63})\(\)\u0000\u0000/g;

/* 模块后缀判定：与平台 MODULE_SUFFIXES 对齐。 */
export function moduleSuffix(path) {
    const value = String(path === undefined || path === null ? "" : path);
    const index = value.lastIndexOf(".");
    return index < 0 ? "" : value.substring(index).toLowerCase();
}

export function isVxtModule(path) {
    const suffix = moduleSuffix(path);
    return suffix === ".vxt" || suffix === ".xml";
}

export function isCaplSourceModule(path) {
    const suffix = moduleSuffix(path);
    return suffix === ".can" || suffix === ".cin" || suffix === ".c";
}

export function isCompiledModule(path) {
    return moduleSuffix(path) === ".cbf";
}

export function isEncryptedModule(path) {
    const suffix = moduleSuffix(path);
    return suffix === ".canencr" || suffix === ".cinencr";
}

/* 加密 CAPL 源码在包内的同名编译产物：.canencr/.cinencr → .cbf。 */
export function compiledSibling(path) {
    const value = String(path === undefined || path === null ? "" : path);
    return isEncryptedModule(value)
        ? value.substring(0, value.lastIndexOf(".")) + ".cbf" : "";
}

/*
 * 解析 CANoe 对象转储文本为对象树（与平台 parseObjectTree 一致）：
 * `X n Begin_Of_Object` 与 `End_Of_Object X n` 成对，`<VFileName ...> 1 "path"`
 * 记为当前节点的文件引用。
 */
export function parseObjectTree(content) {
    const root = { type: "ROOT", children: [], fileReferences: [] };
    const stack = [root];
    const body = String(content === undefined || content === null ? "" : content)
        .replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    for (const line of body.split("\n")) {
        if (OBJECT_END_PATTERN.test(line)) {
            if (stack.length > 1) {
                stack.pop();
            }
            continue;
        }
        const begin = OBJECT_BEGIN_PATTERN.exec(line);
        if (begin !== null) {
            const node = { type: begin[1], children: [], fileReferences: [] };
            stack[stack.length - 1].children.push(node);
            stack.push(node);
            continue;
        }
        const reference = FILE_REFERENCE_PATTERN.exec(line);
        if (reference !== null) {
            const path = reference[4].trim();
            if (path !== "") {
                stack[stack.length - 1].fileReferences.push(path);
            }
        }
    }
    return root;
}

function walk(node, visit) {
    visit(node);
    for (const child of node.children) {
        walk(child, visit);
    }
}

/*
 * 测试节点（VCaplTestNode/VXmlTestNode）及其后代引用的模块路径；
 * 与平台 collectModulePaths 一致，只认测试节点子树里的 <VFileName>。
 */
export function testNodeModuleReferences(content) {
    const references = [];
    walk(parseObjectTree(content), (node) => {
        if (!TEST_NODE_TYPES.includes(node.type)) {
            return;
        }
        walk(node, (descendant) => {
            for (const reference of descendant.fileReferences) {
                const path = reference.trim();
                if (path !== "" && !references.includes(path)) {
                    references.push(path);
                }
            }
        });
    });
    return references;
}

/* 整份文本里出现的 .tse 测试设置引用；与平台 collectTestSetups 一致。 */
export function testSetupReferences(content) {
    const references = [];
    const body = String(content === undefined || content === null ? "" : content);
    const pattern = new RegExp(FILE_REFERENCE_PATTERN.source, "g");
    let match = pattern.exec(body);
    while (match !== null) {
        const path = match[4].trim();
        if (path !== "" && moduleSuffix(path) === ".tse"
                && !references.includes(path)) {
            references.push(path);
        }
        match = pattern.exec(body);
    }
    return references;
}

/* CAPL 源码（.can/.cin/.c）里的 testcase 定义名。 */
export function caplSourceCases(content) {
    const names = [];
    const body = String(content === undefined || content === null ? "" : content);
    const pattern = new RegExp(CAPL_TESTCASE_PATTERN.source, "gm");
    let match = pattern.exec(body);
    while (match !== null) {
        if (!names.includes(match[1])) {
            names.push(match[1]);
        }
        match = pattern.exec(body);
    }
    return names;
}

/* 字节按 latin-1 转字符串：与平台 ISO_8859_1 读取口径一致。 */
function latin1Text(bytes) {
    const text = [];
    const chunk = [];
    for (let index = 0; index < bytes.length; ++index) {
        chunk.push(bytes[index] & 0xFF);
        if (chunk.length >= 8192) {
            text.push(String.fromCharCode.apply(null, chunk));
            chunk.length = 0;
        }
    }
    if (chunk.length > 0) {
        text.push(String.fromCharCode.apply(null, chunk));
    }
    return text.join("");
}

/*
 * 编译产物（.cbf）里的 testcase 符号：name()\0\0name\0。
 * 与平台 CbfSymbolReader 同一签名；整体转字符串后再匹配，避免逐字节比较。
 */
export function compiledModuleCases(bytes) {
    const names = [];
    if (bytes === null || bytes === undefined || typeof bytes.length !== "number") {
        return names;
    }
    const text = latin1Text(bytes);
    const pattern = new RegExp(COMPILED_SIGNATURE_PATTERN.source, "g");
    let match = pattern.exec(text);
    while (match !== null) {
        const name = match[1];
        const copyStart = match.index + name.length + 4;
        if (text.charCodeAt(copyStart + name.length) === 0
                && text.substring(copyStart, copyStart + name.length) === name
                && !names.includes(name)) {
            names.push(name);
        }
        match = pattern.exec(text);
    }
    return names;
}

/* 用例名按 `TG{n}_` 前缀分组（平台 groupCases）；无前缀归入 "-"。 */
export function groupModuleCases(cases) {
    const groups = [];
    const byName = new Map();
    for (const name of cases) {
        const match = GROUP_PREFIX.exec(name);
        const groupName = match === null ? UNGROUPED_NAME : match[1];
        let group = byName.get(groupName);
        if (group === undefined) {
            group = { name: groupName, cases: [] };
            byName.set(groupName, group);
            groups.push(group);
        }
        group.cases.push(name);
    }
    return groups;
}
