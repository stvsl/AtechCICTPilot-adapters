/*
 * CANoe 风格工程包解析（hello_world 模拟）。
 *
 * 解析顺序：
 * 1. 解压 CANOE_PROJECT。
 * 2. 查找唯一 canoe.json，选择版本组（给出调用方版本提示时取 <= 该值的最高组，
 *    否则取最高版本组）；没有 canoe.json 时递归发现全部 .cfg 并按相对路径排序。
 * 3. 逐个读取选中的 .cfg：JSON 形式的 .cfg 按其中的 TestUnits/TestCases 解析；
 *    真实 CANoe 工程把用例放在测试环境 .vxt 里，配置（.cfg）先引用测试设置
 *    （.tse），测试设置再引用 .vxt，因此按这条链路读取测试组与用例。
 *    配置链不到任何 .vxt 时退回工程内全部 .vxt，并记录来源便于排查。
 * 4. CANoe 的 .cfg/.tse 是本地代码页的对象转储，可能不是 UTF-8；这些文件按
 *    字节读取后解码（BOM 优先，其次合法 UTF-8，最后按 latin-1 保底），
 *    只依赖其中的 ASCII 结构与路径，绝不猜测二进制内容。
 *
 * 本模块只做工程包解析与纯结构投影，不写工作区、不产生任务事件。
 *
 * 用例条数、工程包与单个文件大小都不设上限（内部系统要求全量接受，规模由工程本身
 * 决定）。这里只保留名称/路径这类结构校验：它们防的是畸形输入，不按数量或字节拒绝。
 */
import * as fs from "@atech/fs";

import {
    fileNameReferences,
    parseTestEnvironment,
    resolveProjectReference,
    referenceNameCandidates
} from "./canoe_test_environment.js";
import {
    caplSourceCases,
    compiledModuleCases,
    compiledSibling,
    groupModuleCases,
    isVxtModule,
    moduleSuffix,
    testNodeModuleReferences,
    testSetupReferences
} from "./canoe_test_modules.js";

const CANOE_MANIFEST_NAME = "canoe.json";
const MAX_CASE_NAME_LENGTH = 4096;
const MAX_GROUP_NAME_LENGTH = 256;
/*
 * 字节→字符串的分块字节数：String.fromCharCode 只接受参数列表，必须分块调用。
 * 该值同时决定单次批量转换的规模（过大在部分解释器里会触顶参数上限）。
 */
const BYTE_CHUNK_BYTES = 65536;
/* 非 ASCII 字节定位：原生正则扫描，避免脚本层逐字节判断。 */
const NON_ASCII = /[^\x00-\x7F]/g;
/* 会被真正解析的测试模块后缀：与下面模块循环的分支保持一致。 */
const PARSED_MODULE_SUFFIXES = [".vxt", ".xml", ".can", ".cin", ".c", ".cbf", ".canencr", ".cinencr"];
/*
 * 记录“引用了但不在包内”的模块后缀：只在界面上说明本配置枚举不完整，
 * 不能因此把其它配置的用例并进来。.tse 也记录，便于定位断链位置。
 */
const MISSING_MODULE_SUFFIXES = PARSED_MODULE_SUFFIXES.concat([".tse"]);
/* 平台用例树中存在、但本插件枚举不到的用例，在执行树里单独成组。 */
const UNENUMERATED_UNIT_NAME = "未枚举用例";

function fail(message) {
    throw new Error(message);
}

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

// 配置身份按“不区分大小写、/ 分隔”比较：variant 与配置路径来自同一份解析结果。
function configurationKey(value) {
    return text(value).replace(/\\/g, "/").toLowerCase();
}

function directoryOf(path) {
    const separator = path.lastIndexOf("/");
    return separator < 0 ? "" : path.substring(0, separator);
}

/*
 * 解析进度上报：只在调用方提供了 report 时调用，异常一律吞掉。
 *
 * 进度是给界面和宿主看门狗用的旁路信息，任何解释器差异都不能让工程解析失败；
 * 报文字段由 offline_cases.js 组装成宿主认识的标记。
 */
function notify(report, update) {
    if (report === null) {
        return;
    }
    try {
        report(update);
    } catch (error) {
        // 进度上报失败不影响解析结果。
    }
}

function baseName(path) {
    const separator = path.lastIndexOf("/");
    return separator < 0 ? path : path.substring(separator + 1);
}

function joinRelative(base, path) {
    return base === "" ? path : base + "/" + path;
}

function safeRelativeConfigurationPath(value, field) {
    if (typeof value !== "string") {
        fail(field + " 必须是相对 .cfg 路径字符串");
    }
    const path = value.trim();
    if (path === ""
            || path.includes("\\") || path.startsWith("/") || path.includes(":")
            || path.split("/").some((part) =>
                part === "" || part === "." || part === "..")
            || !path.toLowerCase().endsWith(".cfg")) {
        fail(field + " 必须是安全的相对 .cfg 路径: " + path);
    }
    return path;
}

function comparePath(left, right) {
    const leftKey = left.toLowerCase();
    const rightKey = right.toLowerCase();
    if (leftKey < rightKey) {
        return -1;
    }
    if (leftKey > rightKey) {
        return 1;
    }
    return left < right ? -1 : left > right ? 1 : 0;
}

function relativeTo(root, uri) {
    const prefix = root.endsWith("/") ? root : root + "/";
    const value = String(uri);
    return value.startsWith(prefix) ? value.substring(prefix.length) : "";
}

function listProjectFiles(root) {
    const files = [];
    for (const entry of fs.list(root, true)) {
        if (!entry || entry.type !== "file") {
            continue;
        }
        const relative = relativeTo(root, entry.uri);
        if (relative === "" || relative.split("/").some((part) =>
                part === "" || part === "." || part === "..")) {
            fail("工程包包含不安全路径: " + String(entry.uri));
        }
        files.push({
            relative,
            uri: entry.uri,
            name: baseName(relative)
        });
    }
    files.sort((left, right) => comparePath(left.relative, right.relative));
    return files;
}

function readProjectText(file) {
    let content;
    try {
        content = fs.readText(file.uri);
    } catch (error) {
        return null;
    }
    if (typeof content !== "string") {
        return null;
    }
    return content;
}

/*
 * 按字节读取工程文件；读取失败或运行时不支持时返回 null。
 *
 * 两个宿主运行时的 fs.readText 行为不同：一个对非 UTF-8 直接报错，另一个
 * 静默替换非法字节。CANoe 对象转储常见于本地代码页，因此结构解析统一走字节。
 */
function readProjectBytes(file) {
    try {
        const bytes = fs.readBytes(file.uri);
        if (bytes !== null && bytes !== undefined
                && typeof bytes.length === "number") {
            return bytes;
        }
    } catch (error) {
        return null;
    }
    return null;
}

/*
 * 把字节批量转成同长的 latin-1 字符串：每个字节恰好对应一个字符。
 * 逐字节 push 再 apply 的写法在解释器里是每个字节一次脚本层操作，25 MiB 级工程包
 * 会直接吃掉阶段预算；批量 apply 把同样的转换降为按块的原生调用。
 */
function bytesToLatin1(bytes, offset) {
    const pieces = [];
    for (let index = offset; index < bytes.length; index += BYTE_CHUNK_BYTES) {
        const end = Math.min(index + BYTE_CHUNK_BYTES, bytes.length);
        pieces.push(String.fromCharCode.apply(null, bytes.subarray(index, end)));
    }
    return pieces.join("");
}

/* 从 UTF-16 码点生成字符串；代理对按 JS 字符串语义拆成两个码元。 */
function fromCodePoint(code) {
    if (code > 0xFFFF) {
        const value = code - 0x10000;
        return String.fromCharCode(0xD800 + (value >> 10), 0xDC00 + (value & 0x3FF));
    }
    return String.fromCharCode(code);
}

/*
 * 严格 UTF-8 解码：合法返回字符串，非法/不完整返回 null（由调用方按 latin-1 兜底）。
 *
 * 先用批量转换得到逐字节视图，再用一次原生正则定位非 ASCII 位置：纯 ASCII 文件
 * （工程里绝大多数 .cfg/.tse）整块直接返回，只有多字节序列周围才走脚本层循环。
 */
function decodeUtf8(bytes, offset) {
    if (offset >= bytes.length) {
        return "";
    }
    const raw = bytesToLatin1(bytes, offset);
    const pieces = [];
    let copied = 0;
    NON_ASCII.lastIndex = 0;
    let found = NON_ASCII.exec(raw);
    while (found !== null) {
        const at = found.index;
        if (at > copied) {
            pieces.push(raw.substring(copied, at));
        }
        const first = raw.charCodeAt(at);
        let count;
        let code;
        if (first >= 0xC2 && first <= 0xDF) {
            count = 1;
            code = first & 0x1F;
        } else if (first >= 0xE0 && first <= 0xEF) {
            count = 2;
            code = first & 0x0F;
        } else if (first >= 0xF0 && first <= 0xF4) {
            count = 3;
            code = first & 0x07;
        } else {
            return null;
        }
        if (at + count >= raw.length) {
            return null;
        }
        for (let step = 1; step <= count; ++step) {
            const next = raw.charCodeAt(at + step);
            if (next < 0x80 || next > 0xBF) {
                return null;
            }
            code = (code << 6) | (next & 0x3F);
        }
        // 拒绝过长编码、UTF-16 代理区与超过 U+10FFFF 的码点。
        if ((count === 2 && code < 0x800) || (count === 3 && code < 0x10000)
                || (code >= 0xD800 && code <= 0xDFFF) || code > 0x10FFFF) {
            return null;
        }
        pieces.push(fromCodePoint(code));
        copied = at + count + 1;
        NON_ASCII.lastIndex = copied;
        found = NON_ASCII.exec(raw);
    }
    if (copied < raw.length) {
        pieces.push(raw.substring(copied));
    }
    return pieces.join("");
}

function decodeUtf16(bytes, offset, littleEndian) {
    const units = [];
    for (let index = offset; index + 1 < bytes.length; index += 2) {
        units.push(littleEndian
            ? (bytes[index] & 0xFF) | ((bytes[index + 1] & 0xFF) << 8)
            : ((bytes[index] & 0xFF) << 8) | (bytes[index + 1] & 0xFF));
    }
    let out = "";
    for (let index = 0; index < units.length; index += 4096) {
        out += String.fromCharCode.apply(null, units.slice(index, index + 4096));
    }
    return out;
}

function decodeLatin1(bytes, offset) {
    return bytesToLatin1(bytes, offset);
}

/*
 * 解码 CANoe 对象转储文本：BOM 优先，其次合法的 UTF-8，最后按 latin-1 保底。
 * latin-1 保底让 ASCII 的标记与路径保持原样，非 ASCII 内容不会参与路径判定。
 */
function decodeProjectBytes(bytes) {
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
        return decodeUtf16(bytes, 2, true);
    }
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
        return decodeUtf16(bytes, 2, false);
    }
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB
            && bytes[2] === 0xBF) {
        const utf8 = decodeUtf8(bytes, 3);
        return utf8 === null ? decodeLatin1(bytes, 0) : utf8;
    }
    const utf8 = decodeUtf8(bytes, 0);
    return utf8 === null ? decodeLatin1(bytes, 0) : utf8;
}

/**
 * 读取工程结构文本（.cfg/.tse/.vxt）：解码失败返回 null，由调用方决定兜底。
 */
function readProjectStructureText(file) {
    const bytes = readProjectBytes(file);
    if (bytes === null) {
        return null;
    }
    return decodeProjectBytes(bytes);
}

function findCanoeManifest(files) {
    const matches = files.filter((file) =>
        file.name.toLowerCase() === CANOE_MANIFEST_NAME);
    if (matches.length > 1) {
        fail("工程包包含多个 " + CANOE_MANIFEST_NAME + "，无法确定工程计划");
    }
    return matches.length === 1 ? matches[0] : null;
}


function parseCanoeManifest(content, field) {
    let entries;
    try {
        entries = JSON.parse(content);
    } catch (error) {
        fail(field + " 不是有效 JSON: " + error.message);
    }
    if (!Array.isArray(entries) || entries.length === 0) {
        fail(field + " 必须是非空 JSON 数组");
    }
    return entries.map((entry, index) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
            fail(field + "[" + index + "] 必须是对象");
        }
        const versionText = text(entry.CanoeVersion);
        if (!/^[1-9][0-9]*$/.test(versionText)) {
            fail(field + "[" + index + "].CanoeVersion 必须是正整数字符串");
        }
        const version = Number(versionText);
        if (!Number.isSafeInteger(version)) {
            fail(field + "[" + index + "].CanoeVersion 过大");
        }
        if (!Array.isArray(entry.Configuration) || entry.Configuration.length === 0) {
            fail(field + "[" + index + "].Configuration 必须是非空数组");
        }
        const configurations = entry.Configuration.map((path, pathIndex) =>
            safeRelativeConfigurationPath(path,
                field + "[" + index + "].Configuration[" + pathIndex + "]"));
        return { version, configurations };
    });
}

function parsePositiveInteger(value, field) {
    const source = text(value);
    if (source === "" || !/^[1-9][0-9]*$/.test(source)) {
        fail(field + " 必须是正整数");
    }
    const number = Number(source);
    if (!Number.isSafeInteger(number)) {
        fail(field + " 过大");
    }
    return number;
}

function availableConfigurations(files) {
    const available = new Map();
    for (const file of files) {
        if (!file.relative.toLowerCase().endsWith(".cfg")) {
            continue;
        }
        const key = file.relative.toLowerCase();
        if (!available.has(key)) {
            available.set(key, file.relative);
        }
    }
    return available;
}

function chooseManifestConfigurations(groups, baseDirectory, versionHint) {
    const versions = Array.from(new Set(groups.map((group) => group.version)))
        .sort((left, right) => right - left);
    let selectedVersion = versions[0];
    const requested = text(versionHint);
    if (requested !== "") {
        const target = parsePositiveInteger(requested, "versionHint");
        const compatible = versions.filter((version) => version <= target);
        if (compatible.length === 0) {
            fail("canoe.json 没有兼容指定版本 " + target + " 的配置组");
        }
        selectedVersion = compatible[0];
    }
    const chosen = [];
    const seen = new Set();
    for (const group of groups) {
        if (group.version !== selectedVersion) {
            continue;
        }
        for (const path of group.configurations) {
            const relative = joinRelative(baseDirectory, path);
            const key = relative.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                chosen.push(relative);
            }
        }
    }
    return { version: String(selectedVersion), configurations: chosen };
}






/* 用例项可以是字符串或 {Name}；两者之外的形状明确失败。 */
function caseNameOf(value, field) {
    if (typeof value === "string") {
        return text(value);
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        return text(value.Name);
    }
    fail(field + " 的用例项必须是字符串或 {Name}");
}

function parseCfgCases(content, file) {
    if (content === null) {
        return [];
    }
    const body = content.replace(/^\uFEFF/, "").trim();
    if (!body.startsWith("{")) {
        return null;
    }
    let value;
    try {
        value = JSON.parse(body);
    } catch (error) {
        return null;
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }
    const field = "工程包 .cfg " + file.relative;
    const units = [];
    if (Array.isArray(value.TestUnits)) {
        value.TestUnits.forEach((rawUnit, unitIndex) => {
            if (rawUnit === null || typeof rawUnit !== "object"
                    || Array.isArray(rawUnit)) {
                fail(field + " 的 TestUnits[" + unitIndex + "] 必须是对象");
            }
            const unitName = text(rawUnit.Name);
            if (unitName.length > MAX_GROUP_NAME_LENGTH) {
                fail(field + " 的 TestUnits[" + unitIndex + "].Name 过长");
            }
            const names = rawUnit.TestCases || rawUnit.TestCaseNames;
            if (names !== undefined && !Array.isArray(names)) {
                fail(field + " 的 TestUnits[" + unitIndex + "].TestCases 必须是数组");
            }
            const cases = (names || []).map((item, caseIndex) =>
                caseNameOf(item,
                    field + " 的 TestUnits[" + unitIndex + "].TestCases[" + caseIndex + "]"))
                .filter((name) => name !== "");
            units.push({ name: unitName, cases: dedupeNames(cases) });
        });
    } else {
        const names = value.TestCases || value.TestCaseNames;
        if (names !== undefined) {
            if (!Array.isArray(names)) {
                fail(field + " 的 TestCases 必须是数组");
            }
            const cases = names.map((item, index) =>
                caseNameOf(item, field + " 的 TestCases[" + index + "]"))
                .filter((name) => name !== "");
            units.push({ name: "", cases: dedupeNames(cases) });
        }
    }
    return units;
}

function dedupeNames(names) {
    const seen = new Set();
    const result = [];
    for (const name of names) {
        if (name.length > MAX_CASE_NAME_LENGTH) {
            fail("用例名过长: " + name);
        }
        if (!seen.has(name)) {
            seen.add(name);
            result.push(name);
        }
    }
    return result;
}


/*
 * 按小写相对路径去重，保持首次出现顺序。
 */
function dedupeFiles(files) {
    const seen = new Set();
    const result = [];
    for (const file of files) {
        const key = file.relative.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            result.push(file);
        }
    }
    return result;
}

/*
 * 从工程配置引用的测试环境读取用例。
 *
 * CANoe 把用例清单放在测试环境 .vxt 里：配置（.cfg）先引用测试设置（.tse），
 * 测试设置再引用 .vxt。引用里的绝对路径属于开发机工程目录，一律忽略；配置链
 * 不到任何 .vxt 时退回工程内全部 .vxt，并在来源里标注，便于排查。
 */
function testEnvironmentUnits(configurationFile, content, files, cache) {
    const byPath = new Map(files.map((file) => [file.relative.toLowerCase(), file]));
    const resolve = (fromRelative, reference) => {
        // 引用可能是 latin-1 兜底解码下的 UTF-8 乱码，按候选名逐个尝试。
        for (const candidate of referenceNameCandidates(reference)) {
            const relative = resolveProjectReference(fromRelative, candidate);
            if (relative === null) {
                continue;
            }
            const file = byPath.get(relative.toLowerCase());
            if (file !== undefined) {
                return file;
            }
        }
        return null;
    };
    const picked = [];
    for (const reference of fileNameReferences(content)) {
        const file = resolve(configurationFile.relative, reference);
        if (file === null) {
            continue;
        }
        const lower = file.relative.toLowerCase();
        if (lower.endsWith(".vxt")) {
            picked.push(file);
            continue;
        }
        if (!lower.endsWith(".tse")) {
            continue;
        }
        const settings = cachedStructureText(cache, file);
        if (settings === null) {
            fail("无法读取测试设置 " + file.relative);
        }
        for (const nested of fileNameReferences(settings)) {
            const environment = resolve(file.relative, nested);
            if (environment !== null
                    && environment.relative.toLowerCase().endsWith(".vxt")) {
                picked.push(environment);
            }
        }
    }
    // 严格按 .cfg 独立：只用本配置引用链上的测试环境。取不到就是“本配置没有可枚举
    // 用例”，绝不借用包内其它配置的 .vxt——那样列出的名字在 CANoe 里并不属于本配置，
    // 执行时会直接报 names do not match CANoe test cases。
    const environments = dedupeFiles(picked);
    const source = "test-environment";
    const units = [];
    for (const file of environments) {
        const environment = cachedStructureText(cache, file);
        if (environment === null) {
            fail("无法读取测试环境 " + file.relative);
        }
        const parsed = cachedEnvironment(cache, file, environment);
        // 一个配置引用多个测试环境时用文件名区分同名测试组。
        const prefix = environments.length > 1
            ? baseName(file.relative) + " / " : "";
        for (const group of parsed.groups) {
            const cases = dedupeNames(
                group.cases.filter((name) => name !== ""));
            if (cases.length === 0) {
                continue;
            }
            units.push({ name: prefix + group.name, cases });
        }
    }
    return { units, source };
}

/*
 * 读取测试模块字节：状态未知或读取失败返回 null。
 * 调用方把 null 记为“枚举不完整”，不因为单个模块阻断整个工程包。
 */
function readModuleBytes(file) {
    let size = null;
    try {
        const info = fs.stat(file.uri);
        if (info !== null && info !== undefined && typeof info.size === "number") {
            size = info.size;
        }
    } catch (error) {
        return null;
    }
    if (size === null) {
        return null;
    }
    try {
        const bytes = fs.readBytes(file.uri);
        if (bytes === null || bytes === undefined || typeof bytes.length !== "number") {
            return null;
        }
        return bytes;
    } catch (error) {
        return null;
    }
}

/* 读取测试模块文本；解码口径与 .cfg/.tse 一致（BOM → UTF-8 → latin-1）。 */
function readModuleText(file) {
    const bytes = readModuleBytes(file);
    return bytes === null ? null : decodeProjectBytes(bytes);
}

/*
 * 一次提供器调用的解析缓存。
 *
 * 同一个工程包的多个配置通常引用同一批测试模块（真实工程 6 个配置共用同一批
 * .tse/.vxt/.cbf）。没有缓存时每个配置都要重新读取、解码并解析全部模块，工作量
 * 按配置数线性放大；缓存按包内相对路径（小写）保存解码文本与解析结果，键与去重
 * 口径一致，保证与逐次重算完全同源。结构文本与模块文本分开保存。
 */
function newParseCache() {
    return {
        structure: new Map(),
        module: new Map(),
        references: new Map(),
        setups: new Map(),
        environments: new Map(),
        compiled: new Map(),
        capl: new Map()
    };
}

/* 结构文本（.cfg/.tse/.vxt）：失败（null）也缓存，避免重复读取与重复告警。 */
function cachedStructureText(cache, file) {
    const key = file.relative.toLowerCase();
    if (!cache.structure.has(key)) {
        cache.structure.set(key, readProjectStructureText(file));
    }
    return cache.structure.get(key);
}

/* 测试模块文本：读取失败返回 null，并按同一结论缓存。 */
function cachedModuleText(cache, file) {
    const key = file.relative.toLowerCase();
    if (!cache.module.has(key)) {
        cache.module.set(key, readModuleText(file));
    }
    return cache.module.get(key);
}

/* 测试节点子树的模块引用；同一份文本只解析一次。 */
function cachedTestReferences(cache, file, text) {
    if (text === null) {
        return [];
    }
    const key = file.relative.toLowerCase();
    if (!cache.references.has(key)) {
        cache.references.set(key, testNodeModuleReferences(text));
    }
    return cache.references.get(key);
}

/* 测试设置（.tse）引用；同一份文本只解析一次。 */
function cachedTestSetups(cache, file, text) {
    if (text === null) {
        return [];
    }
    const key = file.relative.toLowerCase();
    if (!cache.setups.has(key)) {
        cache.setups.set(key, testSetupReferences(text));
    }
    return cache.setups.get(key);
}

/* 测试环境（.vxt/.xml）分组；同一份文本只解析一次。 */
function cachedEnvironment(cache, file, text) {
    if (text === null) {
        return null;
    }
    const key = file.relative.toLowerCase();
    if (!cache.environments.has(key)) {
        cache.environments.set(key, parseTestEnvironment(text));
    }
    return cache.environments.get(key);
}

/* 编译产物符号名；读取失败返回 null，并按同一结论缓存。 */
function cachedCompiledCases(cache, file) {
    const key = file.relative.toLowerCase();
    if (!cache.compiled.has(key)) {
        const bytes = readModuleBytes(file);
        cache.compiled.set(key, bytes === null ? null : compiledModuleCases(bytes));
    }
    return cache.compiled.get(key);
}

/* CAPL 源码里的 testcase 定义名；同一份文本只解析一次。 */
function cachedCaplCases(cache, file, text) {
    if (text === null) {
        return null;
    }
    const key = file.relative.toLowerCase();
    if (!cache.capl.has(key)) {
        cache.capl.set(key, caplSourceCases(text));
    }
    return cache.capl.get(key);
}

/*
 * 引用指向包内相对路径但文件不存在时，判断包内是否存在同名加密源码：
 * 有则说明存在无法离线解析的模块，枚举结果必须标记为不完整。
 */
function hasEncryptedSibling(reference, base, files) {
    const relative = resolveProjectReference(base, reference);
    if (relative === null) {
        return false;
    }
    const lower = relative.toLowerCase();
    if (!lower.endsWith(".can") && !lower.endsWith(".cin")) {
        return false;
    }
    const stem = lower.substring(0, lower.lastIndexOf("."));
    return files.some((file) => {
        const candidate = file.relative.toLowerCase();
        return candidate === stem + ".canencr" || candidate === stem + ".cinencr";
    });
}

/*
 * 按平台口径收集一个配置的用例：.cfg/.tse 测试节点引用的测试模块。
 *
 * 与平台 CanoeEngineeringPackageParser 一致地处理 .vxt/.xml、.can/.cin/.c 与 .cbf，
 * 并对 .canencr/.cinencr 回退同目录同名 .cbf；同一配置内同名用例只在首次出现处保留。
 * 返回 { units, sources, complete }；complete=false 表示存在无法枚举的模块。
 */
function configurationUnits(configurationFile, content, files, cache, report) {
    const byPath = new Map(files.map((file) => [file.relative.toLowerCase(), file]));
    const locate = (fromRelative, reference) => {
        // 先在候选名里找存在的文件；都存在不了时，再用原引用判断是否“包内相对路径缺失”。
        for (const candidate of referenceNameCandidates(reference)) {
            const relative = resolveProjectReference(fromRelative, candidate);
            if (relative === null) {
                continue;
            }
            const file = byPath.get(relative.toLowerCase());
            if (file !== undefined) {
                return { missing: false, file };
            }
        }
        const relative = resolveProjectReference(fromRelative, reference);
        if (relative === null) {
            return { missing: false, file: null };
        }
        return { missing: true, file: null };
    };
    const units = [];
    const byUnit = new Map();
    const sources = [];
    const references = [];
    let complete = true;
    const collect = (base, values) => {
        for (const value of values) {
            references.push({ base, reference: value });
        }
    };
    if (content !== null) {
        collect(configurationFile.relative,
            cachedTestReferences(cache, configurationFile, content));
        for (const reference of cachedTestSetups(cache, configurationFile, content)) {
            const settings = locate(configurationFile.relative, reference);
            if (settings.file === null) {
                // 开发机绝对路径属正常引用；只有包内相对路径缺失才算枚举不完整。
                if (settings.missing) {
                    complete = false;
                }
                continue;
            }
            const settingsContent = cachedModuleText(cache, settings.file);
            if (settingsContent === null) {
                complete = false;
                continue;
            }
            collect(settings.file.relative,
                cachedTestReferences(cache, settings.file, settingsContent));
        }
    }
    // 按位置保留：同名用例在不同测试组/模块里是不同位置（CANoe 逐个元素执行），
    // 只在同一个测试组内去重，这样选择树显示的条数与 CANoe 实际执行条数一致，
    // 也仍然满足“同一父级内 caseName 唯一”。
    const appendUnit = (name, cases) => {
        let unit = byUnit.get(name);
        for (const caseName of cases) {
            if (caseName === "") {
                continue;
            }
            if (unit === undefined) {
                unit = { name, cases: [] };
                byUnit.set(name, unit);
                units.push(unit);
            }
            if (unit.cases.includes(caseName)) {
                continue;
            }
            unit.cases.push(caseName);
        }
    };
    const appendGroups = (groups) => {
        for (const group of groups) {
            appendUnit(group.name, group.cases);
        }
    };
    const compiledCases = (file) => {
        return cachedCompiledCases(cache, file);
    };
    const appendCompiled = (file) => {
        const names = compiledCases(file);
        if (names === null) {
            return false;
        }
        appendGroups(groupModuleCases(names));
        if (!sources.includes("compiled")) {
            sources.push("compiled");
        }
        return true;
    };
    const resolved = [];
    const missing = [];
    for (const item of references) {
        const located = locate(item.base, item.reference);
        if (located.file === null) {
            if (located.missing) {
                // 包内相对路径缺失：记入本配置的缺失模块清单，供界面提示；
                // 严禁用其它配置或全包的用例补齐。存在同名加密源码时模块以加密形式在包内，
                // 只记“枚举不完整”，不算“缺失”（与平台解析器同口径）。
                const normalized = item.reference.replace(/\\/g, "/").toLowerCase();
                const encrypted = hasEncryptedSibling(item.reference, item.base, files);
                if (!encrypted
                        && MISSING_MODULE_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
                        && !missing.includes(item.reference)) {
                    missing.push(item.reference);
                }
                if (encrypted) {
                    complete = false;
                }
            }
            continue;
        }
        resolved.push(located.file);
    }
    const modules = dedupeFiles(resolved);
    const vxtPrefixes = modules.filter((file) => isVxtModule(file.relative)).length > 1;
    for (const file of modules) {
        const suffix = moduleSuffix(file.relative);
        // 只对真正要解析的测试模块上报：配置里还会引用 DLL 等无关文件。
        if (PARSED_MODULE_SUFFIXES.includes(suffix)) {
            notify(report, {
                stage: "module",
                configuration: configurationFile.relative,
                module: file.relative
            });
        }
        if (suffix === ".vxt" || suffix === ".xml") {
            const parsed = cachedEnvironment(cache, file, cachedModuleText(cache, file));
            if (parsed === null) {
                complete = false;
                continue;
            }
            for (const group of parsed.groups) {
                const cases = dedupeNames(group.cases.filter((name) => name !== ""));
                if (cases.length === 0) {
                    continue;
                }
                appendUnit(vxtPrefixes
                    ? baseName(file.relative) + " / " + group.name : group.name, cases);
            }
            if (!sources.includes("test-environment")) {
                sources.push("test-environment");
            }
            continue;
        }
        if (suffix === ".can" || suffix === ".cin" || suffix === ".c") {
            const cases = cachedCaplCases(cache, file, cachedModuleText(cache, file));
            if (cases === null) {
                complete = false;
                continue;
            }
            appendGroups(groupModuleCases(cases));
            if (!sources.includes("capl")) {
                sources.push("capl");
            }
            continue;
        }
        if (suffix === ".cbf") {
            if (!appendCompiled(file)) {
                complete = false;
            }
            continue;
        }
        if (suffix === ".canencr" || suffix === ".cinencr") {
            const sibling = locate("", compiledSibling(file.relative));
            if (sibling.file === null) {
                complete = false;
                continue;
            }
            if (!appendCompiled(sibling.file)) {
                complete = false;
            }
        }
    }
    if (units.length === 0) {
        // 没有可用的测试节点模块：退回测试环境链路（配置 → 测试设置 → .vxt，
        // 以及工程内全部 .vxt）。该链路不是平台口径，枚举结果记为不完整。
        const fallback = testEnvironmentUnits(configurationFile, content, files, cache);
        for (const unit of fallback.units) {
            appendUnit(unit.name, unit.cases);
        }
        complete = false;
        if (!sources.includes(fallback.source)) {
            sources.push(fallback.source);
        }
    }
    return { units, sources, complete, missing };
}

/*
 * 从 .cfg 生成每个配置的用例：优先 JSON .cfg，其次 .cfg/.tse 测试节点引用的模块
 * （.vxt/.xml、.can/.cin/.c、.cbf），最后退回测试环境链路。
 *
 * 返回 { configurations, source, complete }；source 记录实际生效的来源，
 * complete=false 表示存在无法枚举的模块，供执行阶段区分“枚举不到”与“确实没有”。
 */
function configurationsFromCfgFiles(chosen, files, cache, report) {
    const byPath = new Map(files.map((file) => [file.relative.toLowerCase(), file]));
    const configurations = [];
    const sources = [];
    let complete = true;
    for (let index = 0; index < chosen.length; ++index) {
        const path = chosen[index];
        const file = byPath.get(path.toLowerCase());
        if (file === undefined) {
            fail("工程包缺少 .cfg 文件: " + path);
        }
        // 逐个配置上报：界面据此显示“正在解析哪个 cfg”，宿主据此按 cfg 分别计时。
        notify(report, {
            stage: "configuration",
            index: index + 1,
            total: chosen.length,
            configuration: file.relative
        });
        const content = cachedStructureText(cache, file);
        let units = content === null ? null : parseCfgCases(content, file);
        let configurationComplete = content !== null;
        let configurationMissing = [];
        if (units === null) {
            const modules = configurationUnits(file, content, files, cache, report);
            units = modules.units;
            configurationComplete = modules.complete;
            configurationMissing = modules.missing || [];
            for (const source of modules.sources) {
                if (!sources.includes(source)) {
                    sources.push(source);
                }
            }
        } else if (!sources.includes("cfg-json")) {
            sources.push("cfg-json");
        }
        if (!configurationComplete) {
            complete = false;
        }
        const cases = [];
        for (const unit of units) {
            for (const name of unit.cases) {
                cases.push({ name, unit: unit.name });
            }
        }
        configurations.push({
            path: file.relative,
            cases,
            complete: configurationComplete,
            missing: configurationMissing
        });
    }
    return { configurations, source: sources.join("+"), complete };
}

function limitProject(configurations) {
    // 只做结构校验与唯一用例名收集：条数不再设上限，规模由工程本身决定。
    const names = [];
    const seen = new Set();
    for (const configuration of configurations) {
        for (const item of configuration.cases) {
            if (item.unit.length > MAX_GROUP_NAME_LENGTH) {
                fail("测试单元名过长: " + item.unit);
            }
            if (item.name.length > MAX_CASE_NAME_LENGTH) {
                fail("用例名过长: " + item.name);
            }
            if (!seen.has(item.name)) {
                seen.add(item.name);
                names.push(item.name);
            }
        }
    }
    return names;
}

/*
 * 解析工程包并返回配置与用例结构。
 *
 * options.extractionRoot：可选解压目标（必须不存在）；默认使用唯一 temp:// 目录。
 * options.versionHint：可选的版本提示（调用方给出，不来自设备绑定）；未给出时取最高版本组。
 */
export function loadProjectCases(projectUri, options) {
    const settings = options || {};
    const extractionRoot = settings.extractionRoot
        || ("temp://hello-project-" + Date.now() + "-"
            + Math.floor(Math.random() * 1000000000));
    if (fs.exists(extractionRoot)) {
        fail("工程解压目标已存在: " + extractionRoot);
    }
    fs.extractZip(projectUri, extractionRoot);
    const files = listProjectFiles(extractionRoot);
    if (files.length === 0) {
        fail("工程包为空");
    }
    const available = availableConfigurations(files);
    const manifestFile = findCanoeManifest(files);
    let chosen;
    let version = null;
    let baseDirectory = "";
    if (manifestFile !== null) {
        const content = readProjectText(manifestFile);
        if (content === null) {
            fail("无法读取 " + manifestFile.relative);
        }
        baseDirectory = directoryOf(manifestFile.relative);
        const groups = parseCanoeManifest(content, manifestFile.relative);
        const selected = chooseManifestConfigurations(
            groups, baseDirectory, settings.versionHint);
        chosen = selected.configurations;
        version = selected.version;
    } else {
        chosen = Array.from(available.values()).sort(comparePath);
    }
    if (chosen.length === 0) {
        fail("工程包没有可用的 .cfg 配置");
    }
    for (const path of chosen) {
        if (!available.has(path.toLowerCase())) {
            fail("工程计划引用了不存在的 .cfg: " + path);
        }
    }
    // 用例来源：JSON .cfg 的 TestUnits/TestCases，或 .cfg/.tse 测试节点引用的测试模块。
    // onProgress 是可选的旁路回调：宿主据此显示当前 cfg 并按 cfg 计时，缺省不影响解析。
    const report = typeof settings.onProgress === "function" ? settings.onProgress : null;
    const cache = newParseCache();
    const fromCfg = configurationsFromCfgFiles(chosen, files, cache, report);
    let configurations = fromCfg.configurations;
    const source = fromCfg.source;
    // 用例文件路径已经相对于工程根；统一成 available 中的真实大小写路径。
    configurations = configurations.map((configuration) => {
        const actual = available.get(configuration.path.toLowerCase());
        if (actual === undefined) {
            fail("工程包缺少 .cfg 文件: " + configuration.path);
        }
        return {
            path: actual,
            cases: configuration.cases,
            complete: configuration.complete,
            missing: configuration.missing || []
        };
    });
    const caseNames = limitProject(configurations);
    return {
        configurations,
        caseNames,
        version,
        source,
        complete: fromCfg.complete,
        extractionRoot
    };
}

function groupDisplayName(path) {
    return path.length <= MAX_GROUP_NAME_LENGTH
        ? path : path.substring(0, MAX_GROUP_NAME_LENGTH - 3) + "...";
}

/*
 * 生成离线选择树：每个配置一个分组；有 TestUnit 时再分单元组。
 *
 * 不对配置之间做去重：同一个用例名会出现在多个 cfg（真实工程 6 个配置共享同一批
 * 测试环境），只保留首次出现会让界面看起来“只解析了一个 cfg”。叶子把所属配置路径
 * 写进 variant，界面按 (caseName, variant) 记录勾选，执行计划也只打开选中的配置。
 */
export function projectCaseTree(project) {
    const cases = [];
    for (const configuration of project.configurations) {
        const unitOrder = [];
        const byUnit = new Map();
        for (const item of configuration.cases) {
            const unit = item.unit;
            if (!byUnit.has(unit)) {
                byUnit.set(unit, []);
                unitOrder.push(unit);
            }
            byUnit.get(unit).push({ caseName: item.name, variant: configuration.path });
        }
        // 每个配置都要出现（哪怕 0 条用例）：CANoe 是按 cfg 独立加载与执行的，
        // 界面必须能看出“这个 cfg 在本包里没有可枚举用例”。
        const children = [];
        for (const unit of unitOrder) {
            const leaves = byUnit.get(unit);
            if (unit === "") {
                children.push(...leaves);
            } else {
                children.push({
                    name: unit,
                    children: leaves
                });
            }
        }
        const node = {
            name: groupDisplayName(configuration.path),
            children
        };
        // 无缺失也固定输出空数组：与平台解析结果同形，消费方统一判空。
        node.missing = Array.isArray(configuration.missing)
            ? configuration.missing.slice() : [];
        cases.push(node);
    }
    return { version: 1, cases };
}

/* 取得（必要时创建）配置内的测试单元；编号顺序与发布树一致。 */
function unitOf(entry, name) {
    let unit = entry.byUnit.get(name);
    if (unit === undefined) {
        unit = { name, cases: [] };
        entry.byUnit.set(name, unit);
        entry.units.push(unit);
        entry.unitNumbers.set(name, entry.units.length);
    }
    return unit;
}

/*
 * 把平台用例列表展开为执行位置。
 *
 * selection 是平台写回的 {caseName, variant} 列表：variant 是叶子所属配置路径，
 * 同名用例只在该配置内执行；不带 variant 的旧列表按工程顺序落到第一个列出该名字的
 * 配置。列表为空时执行全部位置。
 *
 * 工程包枚举不完整时（.cbf 超出扫描上限、加密源码缺同名 .cbf 等），平台用例树
 * 才是权威来源：本地枚举不到的用例不再判为错误，而是按告警执行并单独成组；
 * 枚举完整时保持严格失败，避免把选错工程包的用例静默执行。
 */
export function buildExecutionCases(project, selection) {
    const selected = new Map();
    for (const item of selection || []) {
        const name = text(item.caseName);
        if (name !== "") {
            selected.set(name, item.variant == null ? null : text(item.variant));
        }
    }
    const available = new Set(project.caseNames);
    const missing = Array.from(selected.keys()).filter((name) => !available.has(name));
    const unenumerated = [];
    const warnings = [];
    if (missing.length > 0) {
        if (project.complete !== false) {
            fail("TEST_CASE_IDS 中的用例不在工程包内: " + missing.join(", "));
        }
        unenumerated.push(...missing);
        warnings.push("工程包用例枚举不完整（存在无法解析的 CAPL 编译产物或加密源码），"
                      + "以下用例按平台用例树执行: " + missing.join(", "));
    }
    const byVariant = new Map();
    for (const configuration of project.configurations) {
        const key = configurationKey(configuration.path);
        if (!byVariant.has(key)) {
            byVariant.set(key, configuration);
        }
    }
    const owners = new Map();
    for (const [name, variant] of selected) {
        if (variant === null) {
            const owner = project.configurations.find((configuration) =>
                configuration.cases.some((item) => item.name === name));
            if (owner !== undefined) {
                owners.set(name, owner);
            }
            continue;
        }
        const owner = byVariant.get(configurationKey(variant));
        if (owner === undefined) {
            fail("TEST_CASE_IDS 中的用例 variant 不属于工程包配置: "
                 + name + " (" + variant + ")");
        }
        owners.set(name, owner);
    }
    const planned = project.configurations.map((configuration, configurationIndex) => ({
        configId: "CONFIG_" + String(configurationIndex + 1).padStart(2, "0"),
        configuration,
        units: [],
        byUnit: new Map(),
        unitNumbers: new Map()
    }));
    const executionCases = [];
    for (const entry of planned) {
        for (const item of entry.configuration.cases) {
            if (selected.size > 0 && owners.get(item.name) !== entry.configuration) {
                continue;
            }
            const unit = unitOf(entry, item.unit);
            // caseId 必须包含单元序号：不同测试组下同名用例的身份不能互相覆盖。
            const caseId = entry.configId
                + "_U" + String(entry.unitNumbers.get(item.unit)).padStart(2, "0")
                + "_C" + String(unit.cases.length + 1).padStart(3, "0");
            unit.cases.push({ caseId, name: item.name });
            executionCases.push({
                caseId,
                name: item.name,
                configId: entry.configId,
                configName: entry.configuration.path,
                unit: item.unit
            });
        }
    }
    if (unenumerated.length > 0) {
        const index = planned.findIndex(
            (entry) => entry.configuration.complete === false);
        const fallback = planned[index < 0 ? 0 : index];
        for (const name of unenumerated) {
            const owner = owners.get(name);
            const target = owner === undefined ? fallback
                : planned.find((entry) => entry.configuration === owner);
            if (target === undefined) {
                continue;
            }
            const unit = unitOf(target, UNENUMERATED_UNIT_NAME);
            const caseId = target.configId
                + "_U" + String(target.unitNumbers.get(UNENUMERATED_UNIT_NAME))
                    .padStart(2, "0")
                + "_C" + String(unit.cases.length + 1).padStart(3, "0");
            unit.cases.push({ caseId, name });
            executionCases.push({
                caseId,
                name,
                configId: target.configId,
                configName: target.configuration.path,
                unit: UNENUMERATED_UNIT_NAME
            });
        }
    }
    const configurations = [];
    for (const entry of planned) {
        if (entry.units.length > 0) {
            configurations.push({
                configId: entry.configId,
                name: entry.configuration.path,
                units: entry.units
            });
        }
    }
    return { configurations, cases: executionCases, unenumerated, warnings };
}

/* 按配置发布执行用例树；无单元的配置使用一个“测试用例”分组。 */
export function publishExecutionTrees(taskCase, execution) {
    for (const configuration of execution.configurations) {
        const nodes = configuration.units.map((unit, index) => ({
            nodeId: configuration.configId + "_U" + String(index + 1).padStart(2, "0"),
            name: unit.name === "" ? "测试用例" : unit.name,
            type: "group",
            children: unit.cases.map((item) => ({
                nodeId: item.caseId,
                name: item.name,
                type: "case"
            }))
        }));
        taskCase.publish({
            configId: configuration.configId,
            name: configuration.name,
            nodes
        });
    }
}
