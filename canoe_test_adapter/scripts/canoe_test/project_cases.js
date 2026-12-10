/*
 * 沿用 Hello World 的 CANoe 工程解析规则。用例来自 .cfg/.tse 引用的
 * XML、CAPL 或编译模块，文件均从宿主解压后的归档内读取。
 */
import * as fs from "@atech/fs";

import {
    fileNameReferences,
    parseTestEnvironment,
    resolveProjectReference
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

const MAX_CONFIGURATIONS = 64;
const MAX_CASE_OCCURRENCES = 10000;
const MAX_UNIQUE_CASES = 4096;
const MAX_CASE_NAME_LENGTH = 4096;
const MAX_GROUP_NAME_LENGTH = 256;
const MAX_TEXT_BYTES = 4 * 1024 * 1024;
/* 测试模块文本单文件上限；超限按“枚举不完整”处理，不用单个模块阻断任务。 */
const MAX_MODULE_TEXT_BYTES = 2 * 1024 * 1024;
/*
 * .cbf 编译产物按整文件扫描：宿主单次读取上限 64 MiB；这里取更小的值作为
 * 输入规模边界（限制单次解析的内存占用），超过即记为“枚举不完整”，不做部分解析。
 */
const MAX_COMPILED_SCAN_BYTES = 4 * 1024 * 1024;
const MAXIMUM_TEST_MODULES = 256;

function fail(message) {
    throw new Error(message);
}

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

function baseName(path) {
    return path.substring(path.lastIndexOf("/") + 1);
}

function decodeUtf8(bytes, offset) {
    const pieces = [];
    let codes = [];
    const flush = () => {
        if (codes.length > 0) {
            pieces.push(String.fromCharCode.apply(null, codes));
            codes = [];
        }
    };
    let index = offset;
    while (index < bytes.length) {
        const first = bytes[index] & 0xFF;
        if (first < 0x80) {
            codes.push(first);
            index += 1;
            if (codes.length >= 4096) {
                flush();
            }
            continue;
        }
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
        if (index + count >= bytes.length) {
            return null;
        }
        for (let step = 1; step <= count; ++step) {
            const next = bytes[index + step] & 0xFF;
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
        if (code > 0xFFFF) {
            const value = code - 0x10000;
            codes.push(0xD800 + (value >> 10), 0xDC00 + (value & 0x3FF));
        } else {
            codes.push(code);
        }
        index += count + 1;
    }
    flush();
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
    let out = "";
    const chunk = [];
    for (let index = offset; index < bytes.length; ++index) {
        chunk.push(bytes[index] & 0xFF);
        if (chunk.length >= 4096) {
            out += String.fromCharCode.apply(null, chunk);
            chunk.length = 0;
        }
    }
    if (chunk.length > 0) {
        out += String.fromCharCode.apply(null, chunk);
    }
    return out;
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
 * .cfg 可能采用 UTF-16，按字节限制读取后再检查解码长度。
 */
function readProjectStructureText(file) {
    const bytes = readModuleBytes(file, MAX_TEXT_BYTES * 2);
    if (bytes === null) {
        return null;
    }
    const content = decodeProjectBytes(bytes);
    if (content.length > MAX_TEXT_BYTES) {
        fail("工程文件过大: " + file.relative);
    }
    return content;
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
        return null;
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
 * 测试设置再引用 .vxt。单配置包还可枚举未关联的 .vxt，留待 Automation 确认归属。
 */
function testEnvironmentUnits(configurationFile, content, byPath, allowArchiveFallback) {
    const resolve = (fromRelative, reference) => {
        const relative = resolveProjectReference(fromRelative, reference);
        if (relative === null) {
            return null;
        }
        const file = byPath.get(relative.toLowerCase());
        return file === undefined ? undefined : file;
    };
    const picked = [];
    for (const reference of fileNameReferences(content)) {
        const file = resolve(configurationFile.relative, reference);
        if (file === null || file === undefined) {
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
        const settings = readModuleText(file, MAX_MODULE_TEXT_BYTES);
        if (settings === null) {
            continue;
        }
        for (const nested of fileNameReferences(settings)) {
            const environment = resolve(file.relative, nested);
            if (environment !== undefined && environment !== null
                    && environment.relative.toLowerCase().endsWith(".vxt")) {
                picked.push(environment);
            }
        }
    }
    const associated = picked.length > 0;
    const environments = !associated && allowArchiveFallback
        ? Array.from(byPath.values()).filter((file) =>
            file.relative.toLowerCase().endsWith(".vxt"))
        : dedupeFiles(picked);
    const resolvedEnvironments = dedupeFiles(environments);
    const units = [];
    for (const file of resolvedEnvironments) {
        const environment = readModuleText(file, MAX_MODULE_TEXT_BYTES);
        if (environment === null) {
            continue;
        }
        const parsed = parseTestEnvironment(environment);
        // 一个配置引用多个测试环境时用文件名区分同名测试组。
        const prefix = resolvedEnvironments.length > 1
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
    return { units, associated };
}

/*
 * 读取测试模块字节：状态未知、超过上限或读取失败返回 null。
 * 调用方把 null 记为“枚举不完整”，不因为单个模块阻断整个工程包。
 */
function readModuleBytes(file, maximum) {
    try {
        const size = fs.stat(file.uri)?.size;
        if (typeof size !== "number" || size > maximum) {
            return null;
        }
        const bytes = fs.readBytes(file.uri, maximum);
        return typeof bytes?.length === "number" ? bytes : null;
    } catch (error) {
        return null;
    }
}

/* 读取测试模块文本；解码口径与 .cfg/.tse 一致（BOM → UTF-8 → latin-1）。 */
function readModuleText(file, maximum) {
    const bytes = readModuleBytes(file, maximum);
    return bytes === null ? null : decodeProjectBytes(bytes);
}

/*
 * 按平台口径收集一个配置的用例：.cfg/.tse 测试节点引用的测试模块。
 *
 * 与平台 CanoeEngineeringPackageParser 一致地处理 .vxt/.xml、.can/.cin/.c 与 .cbf，
 * 并对 .canencr/.cinencr 回退同目录同名 .cbf；同一配置内同名用例只在首次出现处保留。
 * 枚举不完整时，执行阶段可通过 Automation 确认静态解析遗漏的用例。
 */
function configurationUnits(configurationFile, content, byPath, allowArchiveFallback) {
    const locate = (fromRelative, reference) => {
        const relative = resolveProjectReference(fromRelative, reference);
        return relative === null ? null : byPath.get(relative.toLowerCase());
    };
    const units = [];
    const byUnit = new Map();
    const seenCases = new Set();
    const compiledNames = new Map();
    const references = [];
    let complete = true;
    const collect = (base, values) => {
        for (const value of values) {
            if (references.length >= MAXIMUM_TEST_MODULES) {
                complete = false;
                return;
            }
            references.push({ base, reference: value });
        }
    };
    if (content !== null) {
        collect(configurationFile.relative, testNodeModuleReferences(content));
        for (const reference of testSetupReferences(content)) {
            const settings = locate(configurationFile.relative, reference);
            if (settings === undefined) {
                complete = false;
                continue;
            }
            if (settings === null) {
                continue;
            }
            const settingsContent = readModuleText(settings, MAX_MODULE_TEXT_BYTES);
            if (settingsContent === null) {
                complete = false;
                continue;
            }
            collect(settings.relative, testNodeModuleReferences(settingsContent));
        }
    }
    const appendUnit = (name, cases) => {
        let unit = byUnit.get(name);
        for (const caseName of cases) {
            if (caseName === "" || seenCases.has(caseName)) {
                continue;
            }
            if (unit === undefined) {
                unit = { name, cases: [] };
                byUnit.set(name, unit);
                units.push(unit);
            }
            seenCases.add(caseName);
            unit.cases.push(caseName);
        }
    };
    const appendGroups = (groups) => {
        for (const group of groups) {
            appendUnit(group.name, group.cases);
        }
    };
    const compiledCases = (file) => {
        const key = file.relative.toLowerCase();
        if (!compiledNames.has(key)) {
            const bytes = readModuleBytes(file, MAX_COMPILED_SCAN_BYTES);
            compiledNames.set(key, bytes === null ? null : compiledModuleCases(bytes));
        }
        return compiledNames.get(key);
    };
    const appendCompiled = (file) => {
        const names = compiledCases(file);
        if (names === null) {
            return false;
        }
        appendGroups(groupModuleCases(names));
        return true;
    };
    const resolved = [];
    for (const item of references) {
        const located = locate(item.base, item.reference);
        if (located === undefined) {
            complete = false;
            continue;
        }
        if (located === null) {
            continue;
        }
        resolved.push(located);
    }
    const modules = dedupeFiles(resolved);
    const vxtPrefixes = modules.filter((file) => isVxtModule(file.relative)).length > 1;
    for (const file of modules) {
        const suffix = moduleSuffix(file.relative);
        if (suffix === ".vxt" || suffix === ".xml") {
            const environment = readModuleText(file, MAX_MODULE_TEXT_BYTES);
            if (environment === null) {
                complete = false;
                continue;
            }
            const parsed = parseTestEnvironment(environment);
            for (const group of parsed.groups) {
                const cases = dedupeNames(group.cases.filter((name) => name !== ""));
                if (cases.length === 0) {
                    continue;
                }
                appendUnit(vxtPrefixes
                    ? baseName(file.relative) + " / " + group.name : group.name, cases);
            }
            continue;
        }
        if (suffix === ".can" || suffix === ".cin" || suffix === ".c") {
            const source = readModuleText(file, MAX_MODULE_TEXT_BYTES);
            if (source === null) {
                complete = false;
                continue;
            }
            appendGroups(groupModuleCases(caplSourceCases(source)));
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
            if (sibling === undefined || sibling === null || !appendCompiled(sibling)) {
                complete = false;
            }
        }
    }
    if (units.length === 0) {
        // 没有可用的测试节点模块：退回测试环境链路（配置 → 测试设置 → .vxt，
        // 以及工程内全部 .vxt）。该链路不是平台口径，枚举结果记为不完整。
        const fallback = testEnvironmentUnits(
            configurationFile, content, byPath, allowArchiveFallback);
        for (const unit of fallback.units) {
            appendUnit(unit.name, unit.cases);
        }
        return { units, complete: false, associated: fallback.associated };
    }
    return { units, complete, associated: true };
}

export function readProjectCases(project) {
    if (project.configurations.length > MAX_CONFIGURATIONS) {
        fail("工程配置超过 " + MAX_CONFIGURATIONS + " 个");
    }
    const byPath = new Map(project.files.map((file) => [file.relative.toLowerCase(), file]));
    const names = new Set();
    let occurrences = 0;
    return project.configurations.map(({ configuration, file }) => {
        const content = readProjectStructureText(file);
        const jsonUnits = parseCfgCases(content, file);
        const { units, complete, associated } = jsonUnits === null
            ? configurationUnits(file, content, byPath, project.allowArchiveFallback)
            : { units: jsonUnits, complete: true, associated: true };
        const cases = [];
        for (const unit of units) {
            if (unit.name.length > MAX_GROUP_NAME_LENGTH) {
                fail("测试单元名过长: " + unit.name);
            }
            for (const name of unit.cases) {
                if (++occurrences > MAX_CASE_OCCURRENCES) {
                    fail("工程用例出现次数超过 " + MAX_CASE_OCCURRENCES);
                }
                names.add(name);
                if (names.size > MAX_UNIQUE_CASES) {
                    fail("工程用例超过 " + MAX_UNIQUE_CASES + " 条");
                }
                cases.push({ name, unit: unit.name });
            }
        }
        return { configuration, path: file.relative, cases, complete, associated };
    });
}

function groupDisplayName(path) {
    return path.length <= MAX_GROUP_NAME_LENGTH
        ? path : path.substring(0, MAX_GROUP_NAME_LENGTH - 3) + "...";
}

/*
 * 生成离线选择树：每个配置一个分组；有 TestUnit 时再分单元组。
 * 平台树要求 caseName 唯一，因此同名用例只在首次出现处保留叶子；
 * 执行计划仍会把同名用例展开到列出该用例的各个工程。
 */
export function projectCaseTree(configurations) {
    const seen = new Set();
    const cases = [];
    for (const configuration of configurations) {
        const unitOrder = [];
        const byUnit = new Map();
        for (const item of configuration.cases) {
            if (seen.has(item.name)) {
                continue;
            }
            seen.add(item.name);
            const unit = item.unit;
            if (!byUnit.has(unit)) {
                byUnit.set(unit, []);
                unitOrder.push(unit);
            }
            byUnit.get(unit).push({ caseName: item.name, variant: null });
        }
        if (unitOrder.length === 0) {
            continue;
        }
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
        cases.push({
            name: groupDisplayName(configuration.path),
            children
        });
    }
    return { version: 1, cases };
}

