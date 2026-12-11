/*
 * CANoe 测试模块解析（纯文本，不访问文件系统）。
 *
 * 与平台侧工程包解析器（dotrust-module-asset CanoeEngineeringPackageParser）同口径：
 * 用例来自 .cfg/.tse 测试节点引用的模块，并按最近的测试节点类型区分——
 *   VXmlTestNode：只取 .vxt/.xml 的 testgroup/capltestcase；子树里的 CAPL 源码与
 *                 .cbf 是该 XML 测试模块的组成/编译产物，不单独枚举；
 *   VCaplTestNode：CAPL 测试模块，取 .can/.cin/.c 的 testcase 定义、.cbf 编译产物
 *                 符号 name()\0\0name\0，.canencr/.cinencr 回退同目录同名 .cbf。
 * 本模块只做文本/字节解析，文件读取与错误策略由 project_cases.js 决定；
 * 对象转储按行解析成对象树（与平台 parseObjectTree 一致），不做逐行多次扫描。
 */

export const TEST_NODE_TYPES = ["VCaplTestNode", "VXmlTestNode"];
const GROUP_PREFIX = /^(TG\d+)_/;
const UNGROUPED_NAME = "-";
const CHUNK_BYTES = 8192;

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

/*
 * 解析 CANoe 对象转储文本为对象树（与平台 parseObjectTree 一致）：
 * `X n Begin_Of_Object` 与 `End_Of_Object X n` 成对，`<VFileName ...> 1 "path"`
 * 记为当前节点的文件引用。
 */
/*
 * 逐字符扫描的快速路径：只访问含标记的行，不再对全文做 `replace(/\r\n/g)` 两遍拷贝、
 * 也不 `split("\n")` 生成逐行数组、更不逐行跑 3 个正则。Boa 下这三项在 25 MB 级
 * 对象转储上要多花数倍时间；此实现与平台 parseObjectTree 同口径：
 *   ^\s*(\S+)\s+(\d+)\s+Begin_Of_Object\s*$
 *   ^\s*End_Of_Object\s+(\S+)\s+(\d+)\s*$
 *   <VFileName\s+V9\s+(\w+)>\s+(\d+)\s+(?:base=(\w+)\s+)?"([^"]*)"
 */
function isSpaceCode(code) {
    return code === 32 || (code >= 9 && code <= 13) || code === 0x00A0 || code === 0x1680
        || (code >= 0x2000 && code <= 0x200A) || code === 0x2028 || code === 0x2029
        || code === 0x202F || code === 0x205F || code === 0x3000 || code === 0xFEFF;
}

function isDigitCode(code) {
    return code >= 48 && code <= 57;
}

function isWordCode(code) {
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90)
        || (code >= 97 && code <= 122) || code === 95;
}

function lineStartOf(body, index) {
    let start = index;
    while (start > 0) {
        const code = body.charCodeAt(start - 1);
        if (code === 10 || code === 13) {
            break;
        }
        start -= 1;
    }
    return start;
}

function lineEndOf(body, index) {
    const length = body.length;
    let end = index;
    while (end < length) {
        const code = body.charCodeAt(end);
        if (code === 10 || code === 13) {
            break;
        }
        end += 1;
    }
    return end;
}

function skipSpaces(body, index, end) {
    let cursor = index;
    while (cursor < end && isSpaceCode(body.charCodeAt(cursor))) {
        cursor += 1;
    }
    return cursor;
}

function skipNonSpaces(body, index, end) {
    let cursor = index;
    while (cursor < end && !isSpaceCode(body.charCodeAt(cursor))) {
        cursor += 1;
    }
    return cursor;
}

function skipDigits(body, index, end) {
    let cursor = index;
    while (cursor < end && isDigitCode(body.charCodeAt(cursor))) {
        cursor += 1;
    }
    return cursor;
}

function skipWords(body, index, end) {
    let cursor = index;
    while (cursor < end && isWordCode(body.charCodeAt(cursor))) {
        cursor += 1;
    }
    return cursor;
}

/* 行内匹配：与正则等价的前提是不得跨越行边界。 */
function matchesAt(body, index, end, text) {
    if (index < 0 || index + text.length > end) {
        return false;
    }
    for (let offset = 0; offset < text.length; offset += 1) {
        if (body.charCodeAt(index + offset) !== text.charCodeAt(offset)) {
            return false;
        }
    }
    return true;
}

/* ^\s*End_Of_Object\s+(\S+)\s+(\d+)\s*$ 的整行判定（捕获组与原实现一样不使用）。 */
function isObjectEndLine(body, start, end) {
    let cursor = skipSpaces(body, start, end);
    if (!matchesAt(body, cursor, end, "End_Of_Object")) {
        return false;
    }
    cursor += 13; // "End_Of_Object"
    const tokenStart = skipSpaces(body, cursor, end);
    if (tokenStart === cursor) {
        return false;
    }
    cursor = skipNonSpaces(body, tokenStart, end);
    if (cursor === tokenStart) {
        return false;
    }
    const digitStart = skipSpaces(body, cursor, end);
    if (digitStart === cursor) {
        return false;
    }
    cursor = skipDigits(body, digitStart, end);
    if (cursor === digitStart) {
        return false;
    }
    return skipSpaces(body, cursor, end) === end;
}

/* ^\s*(\S+)\s+(\d+)\s+Begin_Of_Object\s*$ → 返回节点类型，未匹配返回 null。 */
function objectBeginType(body, start, end) {
    const tokenStart = skipSpaces(body, start, end);
    const tokenEnd = skipNonSpaces(body, tokenStart, end);
    if (tokenEnd === tokenStart) {
        return null;
    }
    const digitStart = skipSpaces(body, tokenEnd, end);
    if (digitStart === tokenEnd) {
        return null;
    }
    let cursor = skipDigits(body, digitStart, end);
    if (cursor === digitStart) {
        return null;
    }
    const markerStart = skipSpaces(body, cursor, end);
    if (markerStart === cursor) {
        return null;
    }
    cursor = markerStart;
    if (!matchesAt(body, cursor, end, "Begin_Of_Object")) {
        return null;
    }
    cursor += 15; // "Begin_Of_Object"
    if (skipSpaces(body, cursor, end) !== end) {
        return null;
    }
    return body.substring(tokenStart, tokenEnd);
}

/* <VFileName\s+V9\s+(\w+)>\s+(\d+)\s+(?:base=(\w+)\s+)?"([^"]*)" → 引号内文本。 */
function matchReferenceAt(body, at, end) {
    let cursor = at + 10;
    let afterSpace = skipSpaces(body, cursor, end);
    if (afterSpace === cursor) {
        return null;
    }
    cursor = afterSpace;
    if (!matchesAt(body, cursor, end, "V9")) {
        return null;
    }
    cursor += 2;
    afterSpace = skipSpaces(body, cursor, end);
    if (afterSpace === cursor) {
        return null;
    }
    cursor = skipWords(body, afterSpace, end);
    if (cursor === afterSpace || cursor >= end || body.charCodeAt(cursor) !== 62) {
        return null;
    }
    cursor += 1;
    afterSpace = skipSpaces(body, cursor, end);
    if (afterSpace === cursor) {
        return null;
    }
    cursor = skipDigits(body, afterSpace, end);
    if (cursor === afterSpace) {
        return null;
    }
    afterSpace = skipSpaces(body, cursor, end);
    if (afterSpace === cursor) {
        return null;
    }
    cursor = afterSpace;
    if (matchesAt(body, cursor, end, "base=")) {
        const wordEnd = skipWords(body, cursor + 5, end);
        if (wordEnd > cursor + 5) {
            const spaceEnd = skipSpaces(body, wordEnd, end);
            if (spaceEnd > wordEnd) {
                cursor = spaceEnd;
            }
        }
    }
    if (cursor >= end || body.charCodeAt(cursor) !== 34) {
        return null;
    }
    const close = body.indexOf('"', cursor + 1);
    if (close < 0 || close > end) {
        return null;
    }
    return body.substring(cursor + 1, close);
}

export function parseObjectTree(content) {
    const root = { type: "ROOT", children: [], fileReferences: [] };
    const stack = [root];
    const body = String(content === undefined || content === null ? "" : content);
    const length = body.length;
    let search = 0;
    // 三个标记各自缓存“下一次出现位置”：indexOf 只在缓存落后于 search 时才重扫，
    // 否则稀有标记会在每次迭代里重扫全文，退化成 O(n²)。
    let beginAt = body.indexOf("Begin_Of_Object", 0);
    let endAt = body.indexOf("End_Of_Object", 0);
    let referenceAt = body.indexOf("<VFileName", 0);
    while (search < length) {
        if (beginAt >= 0 && beginAt < search) { beginAt = body.indexOf("Begin_Of_Object", search); }
        if (endAt >= 0 && endAt < search) { endAt = body.indexOf("End_Of_Object", search); }
        if (referenceAt >= 0 && referenceAt < search) { referenceAt = body.indexOf("<VFileName", search); }
        let marker = -1;
        if (beginAt >= 0) {
            marker = beginAt;
        }
        if (endAt >= 0 && (marker < 0 || endAt < marker)) {
            marker = endAt;
        }
        if (referenceAt >= 0 && (marker < 0 || referenceAt < marker)) {
            marker = referenceAt;
        }
        if (marker < 0) {
            break;
        }
        const start = lineStartOf(body, marker);
        const end = lineEndOf(body, marker);
        search = end;
        while (search < length) {
            const code = body.charCodeAt(search);
            if (code !== 10 && code !== 13) {
                break;
            }
            search += 1;
        }
        if (isObjectEndLine(body, start, end)) {
            if (stack.length > 1) {
                stack.pop();
            }
            continue;
        }
        const type = objectBeginType(body, start, end);
        if (type !== null) {
            const node = { type, children: [], fileReferences: [] };
            stack[stack.length - 1].children.push(node);
            stack.push(node);
            continue;
        }
        const raw = fileReferencePath(body, start, end);
        if (raw !== null) {
            const path = raw.trim();
            if (path !== "") {
                stack[stack.length - 1].fileReferences.push(path);
            }
        }
    }
    return root;
}

function fileReferencePath(body, start, end) {
    let at = start;
    while (at < end) {
        const found = body.indexOf("<VFileName", at);
        if (found < 0 || found >= end) {
            return null;
        }
        const path = matchReferenceAt(body, found, end);
        if (path !== null) {
            return path;
        }
        at = found + 10;
    }
    return null;
}

/*
 * 测试节点（VCaplTestNode/VXmlTestNode）及其后代引用的模块路径。
 *
 * 按最近的测试节点类型区分用例来源（与平台 collectModulePaths 同口径）：
 * - VXmlTestNode：用例来自它自己的 .vxt/.xml 测试环境；子树里的 .can/.cin/.c/
 *   .cbf 是该 XML 测试模块的 CAPL 组成/编译产物，不是独立测试节点，不枚举，
 *   也不计入缺失；
 * - VCaplTestNode：CAPL 测试模块，保留 .can/.cin/.c/.cbf（加密源码回退同名 .cbf）。
 */
export function testNodeModuleReferences(content) {
    const references = [];
    const collect = (node, context) => {
        let type = context;
        if (TEST_NODE_TYPES.includes(node.type)) {
            type = node.type;
        }
        if (type !== null) {
            for (const reference of node.fileReferences) {
                if (type === "VXmlTestNode" && !isVxtModule(reference)) {
                    continue;
                }
                pushReference(references, reference);
            }
        }
        for (const child of node.children) {
            collect(child, type);
        }
    };
    collect(parseObjectTree(content), null);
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

/*
 * 字节按 latin-1 转字符串：与平台 ISO_8859_1 读取口径一致。
 * 直接用字节视图分块批量转换；逐字节 push 成数组再 apply 的写法在解释器里是
 * 每字节一次脚本层操作，数 MiB 的编译产物会直接吃掉提供器预算。
 */
function latin1Text(bytes) {
    const pieces = [];
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
        const end = Math.min(offset + CHUNK_BYTES, bytes.length);
        pieces.push(String.fromCharCode.apply(null, bytes.subarray(offset, end)));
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
