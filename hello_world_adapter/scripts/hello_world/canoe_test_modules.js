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
 *
 * 解释器性能约束（Boa debug 构建实测）：每次字符串内建调用（indexOf/正则 exec）
 * 的开销在毫秒量级，因此这里绝不做「逐行 × 多次调用」的扫描，而是：
 *   1. 先用一次 indexOf 判断文本里是否存在测试节点与文件引用；
 *   2. 每个测试节点只做「一次起点正则 + 一次终点正则 + 一次块内引用正则」；
 *   3. 字节流按块转字符串后再用一次全局正则找符号，不逐字节调用。
 */

export const TEST_NODE_TYPES = ["VCaplTestNode", "VXmlTestNode"];
const GROUP_PREFIX = /^(TG\d+)_/;
const UNGROUPED_NAME = "-";
const FILE_REFERENCE_MARKER = "<VFileName";
const MAX_NAME_LENGTH = 64;
const CHUNK_BYTES = 8192;

/* 平台 FILE_REF_RE：`<VFileName V9 QL> 1 "path"`（允许 base= 前缀）。 */
const FILE_REFERENCE_PATTERN = /<VFileName\s+V9\s+(\w+)>\s+(\d+)\s+(?:base=(\w+)\s+)?"([^"]*)"/g;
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

/* 加密 CAPL 源码在包内的同名编译产物：.canencr/.cinencr → .cbf。 */
export function compiledSibling(path) {
    const value = String(path === undefined || path === null ? "" : path);
    const suffix = moduleSuffix(value);
    return suffix === ".canencr" || suffix === ".cinencr"
        ? value.substring(0, value.lastIndexOf(".")) + ".cbf" : "";
}

function pushReference(references, path) {
    const value = path.trim();
    if (value !== "" && !references.includes(value)) {
        references.push(value);
    }
}

/* 取一段文本里的全部 <VFileName> 引用（一次全局正则扫描）。 */
function collectReferences(block, references) {
    const pattern = new RegExp(FILE_REFERENCE_PATTERN.source, "g");
    let match = pattern.exec(block);
    while (match !== null) {
        pushReference(references, match[4]);
        match = pattern.exec(block);
    }
}

/*
 * 测试节点（VCaplTestNode/VXmlTestNode）及其后代引用的模块路径。
 * 与平台 collectModulePaths 同语义：节点自身的 Begin/End 之间即其子树。
 */
export function testNodeModuleReferences(content) {
    const body = String(content === undefined || content === null ? "" : content);
    if (body.indexOf(FILE_REFERENCE_MARKER) < 0) {
        return [];
    }
    const references = [];
    for (const type of TEST_NODE_TYPES) {
        if (body.indexOf(type) < 0) {
            continue;
        }
        const startPattern = new RegExp(
            "^\\s*" + type + "\\s+(\\d+)\\s+Begin_Of_Object\\s*$", "gm");
        let start = startPattern.exec(body);
        while (start !== null) {
            const rest = body.substring(start.index);
            const endPattern = new RegExp(
                "^End_Of_Object\\s+" + type + "\\s+" + start[1] + "\\s*$", "m");
            const end = endPattern.exec(rest);
            const block = end === null ? rest : rest.substring(0, end.index);
            collectReferences(block, references);
            start = startPattern.exec(body);
        }
    }
    return references;
}

/* 整份文本里出现的 .tse 测试设置引用；与平台 collectTestSetups 一致。 */
export function testSetupReferences(content) {
    const body = String(content === undefined || content === null ? "" : content);
    if (body.indexOf(FILE_REFERENCE_MARKER) < 0 || body.indexOf(".tse") < 0) {
        return [];
    }
    const references = [];
    const pattern = new RegExp(FILE_REFERENCE_PATTERN.source, "g");
    let match = pattern.exec(body);
    while (match !== null) {
        const path = match[4].trim();
        if (moduleSuffix(path) === ".tse") {
            pushReference(references, path);
        }
        match = pattern.exec(body);
    }
    return references;
}

/* CAPL 源码（.can/.cin/.c）里的 testcase 定义名。 */
export function caplSourceCases(content) {
    const names = [];
    const body = String(content === undefined || content === null ? "" : content);
    if (body.indexOf("testcase") < 0 && body.indexOf("testCase") < 0) {
        return names;
    }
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

/* 字节按 latin-1 转字符串：每个分块两次内建调用，避免逐字节循环。 */
function latin1Text(bytes) {
    const pieces = [];
    const slice = Function.prototype.call.bind(Array.prototype.slice);
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
        const end = Math.min(offset + CHUNK_BYTES, bytes.length);
        const chunk = slice(bytes.subarray(offset, end));
        pieces.push(String.fromCharCode.apply(null, chunk));
    }
    return pieces.join("");
}

/*
 * 编译产物（.cbf）里的 testcase 符号：name()\0\0name\0。
 * 与平台 CbfSymbolReader 同一签名；整块转字符串后一次正则扫描并逐条校验。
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
