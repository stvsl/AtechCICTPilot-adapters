/*
 * CANoe 风格工程包解析（hello_world 模拟）。
 *
 * 解析顺序：
 * 1. 解压 CANOE_PROJECT。
 * 2. 查找唯一 canoe.json，选择版本组（给了 CANOE_VERSION 时取 <= 该值的最高组，
 *    否则取最高版本组）；没有 canoe.json 时递归发现全部 .cfg 并按相对路径排序。
 * 3. 在同一目录按优先级查找 CANoe 风格用例文件 TEST_CASES.json/.txt 等；
 *    找到时按 Configuration + TestCaseNames 生成用例。
 * 4. 没有用例文件时，只解析 UTF-8 JSON 形式的 .cfg（TestUnits/TestCases）；
 *    真实 CANoe 二进制 .cfg 的用例名只能通过 COM 枚举，本模拟插件不解析。
 *
 * 本模块只做工程包解析与纯结构投影，不写工作区、不产生任务事件。
 */
import * as fs from "@atech/fs";

const CANOE_MANIFEST_NAME = "canoe.json";
const CASE_FILE_NAMES = [
    "test_cases.json",
    "test_cases.txt",
    "test-cases.json",
    "test-cases.txt",
    "cases.json",
    "cases.txt"
];
const MAX_CONFIGURATIONS = 64;
const MAX_CASE_OCCURRENCES = 10000;
const MAX_UNIQUE_CASES = 4096;
const MAX_CASE_NAME_LENGTH = 4096;
const MAX_GROUP_NAME_LENGTH = 256;
const MAX_PATH_LENGTH = 512;
const MAX_TEXT_BYTES = 4 * 1024 * 1024;

function fail(message) {
    throw new Error(message);
}

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

function directoryOf(path) {
    const separator = path.lastIndexOf("/");
    return separator < 0 ? "" : path.substring(0, separator);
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
    if (path === "" || path.length > MAX_PATH_LENGTH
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
    if (content.length > MAX_TEXT_BYTES) {
        fail("工程文件过大: " + file.relative);
    }
    return content;
}

function findCanoeManifest(files) {
    const matches = files.filter((file) =>
        file.name.toLowerCase() === CANOE_MANIFEST_NAME);
    if (matches.length > 1) {
        fail("工程包包含多个 " + CANOE_MANIFEST_NAME + "，无法确定工程计划");
    }
    return matches.length === 1 ? matches[0] : null;
}

function findCaseFile(files, directory) {
    const matches = [];
    for (const name of CASE_FILE_NAMES) {
        const expected = joinRelative(directory, name).toLowerCase();
        for (const file of files) {
            if (file.relative.toLowerCase() === expected) {
                matches.push(file);
            }
        }
    }
    if (matches.length > 1) {
        fail("工程包包含多个用例配置文件，无法确定用例来源: "
             + matches.map((file) => file.relative).join(", "));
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

function chooseManifestConfigurations(groups, baseDirectory, deviceVersion) {
    const versions = Array.from(new Set(groups.map((group) => group.version)))
        .sort((left, right) => right - left);
    let selectedVersion = versions[0];
    const requested = text(deviceVersion);
    if (requested !== "") {
        const target = parsePositiveInteger(requested, "CANOE_VERSION");
        const compatible = versions.filter((version) => version <= target);
        if (compatible.length === 0) {
            fail("canoe.json 没有兼容 CANOE_VERSION=" + target + " 的配置组");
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

function appendCaseNames(plans, byPath, configuration, names, field) {
    const key = configuration.toLowerCase();
    let plan = byPath.get(key);
    if (plan === undefined) {
        plan = { configuration, testCaseNames: [] };
        byPath.set(key, plan);
        plans.push(plan);
    }
    const seen = new Set(plan.testCaseNames);
    for (const rawName of names) {
        if (typeof rawName !== "string" || text(rawName) === "") {
            fail(field + " 的用例名必须是非空字符串");
        }
        const name = text(rawName);
        if (name.length > MAX_CASE_NAME_LENGTH) {
            fail(field + " 的用例名过长: " + name);
        }
        if (!seen.has(name)) {
            seen.add(name);
            plan.testCaseNames.push(name);
        }
    }
}

function parseJsonCaseFile(content, field, baseDirectory) {
    let entries;
    try {
        entries = JSON.parse(content);
    } catch (error) {
        fail(field + " 不是有效 JSON: " + error.message);
    }
    if (!Array.isArray(entries) || entries.length === 0) {
        fail(field + " 必须是非空 JSON 数组");
    }
    const plans = [];
    const byPath = new Map();
    entries.forEach((entry, index) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
            fail(field + "[" + index + "] 必须是对象");
        }
        const path = safeRelativeConfigurationPath(entry.Configuration,
            field + "[" + index + "].Configuration");
        if (!Array.isArray(entry.TestCaseNames) || entry.TestCaseNames.length === 0) {
            fail(field + "[" + index + "].TestCaseNames 必须是非空数组");
        }
        appendCaseNames(plans, byPath,
            joinRelative(baseDirectory, path), entry.TestCaseNames,
            field + "[" + index + "].TestCaseNames");
    });
    return plans;
}

function parseTextCaseFile(content, field, baseDirectory) {
    const plans = [];
    const byPath = new Map();
    content.split(/\r?\n/).forEach((rawLine, index) => {
        const line = rawLine.trim();
        if (line === "") {
            return;
        }
        const separator = line.indexOf(":");
        if (separator <= 0) {
            fail(field + " 第 " + (index + 1)
                 + " 行必须使用 <相对 .cfg 路径>:<用例>[,<用例>...] 格式");
        }
        const path = safeRelativeConfigurationPath(
            line.substring(0, separator).trim(),
            field + " 第 " + (index + 1) + " 行配置");
        const namesText = line.substring(separator + 1).trim();
        if (namesText === "") {
            fail(field + " 第 " + (index + 1) + " 行必须列出至少一个用例名");
        }
        appendCaseNames(plans, byPath,
            joinRelative(baseDirectory, path), namesText.split(","),
            field + " 第 " + (index + 1) + " 行用例");
    });
    if (plans.length === 0) {
        fail(field + " 未包含任何配置与用例");
    }
    return plans;
}

function parseCaseFile(file, content) {
    const field = "工程包用例文件 " + file.relative;
    const source = file.relative.toLowerCase();
    const body = content.replace(/^\uFEFF/, "");
    if (body.trim() === "") {
        fail(field + " 为空");
    }
    const isJson = source.endsWith(".json")
        || (!source.endsWith(".txt") && body.trim().startsWith("["));
    return isJson
        ? parseJsonCaseFile(body, field, directoryOf(file.relative))
        : parseTextCaseFile(body, field, directoryOf(file.relative));
}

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

function normalizeConfigurations(plans, chosen, available) {
    const chosenKeys = new Set(chosen.map((path) => path.toLowerCase()));
    const configurations = [];
    const seen = new Set();
    for (const plan of plans) {
        const normalized = plan.configuration;
        const key = normalized.toLowerCase();
        if (!available.has(key)) {
            fail("用例配置引用了工程包中不存在的 .cfg: " + normalized);
        }
        if (!chosenKeys.has(key)) {
            fail("用例配置不在选中版本的工程计划中: " + normalized);
        }
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        configurations.push({
            path: available.get(key),
            cases: plan.testCaseNames.map((name) => ({ name, unit: "" }))
        });
    }
    return configurations;
}

function configurationsFromCfgFiles(chosen, files) {
    const byPath = new Map(files.map((file) => [file.relative.toLowerCase(), file]));
    const configurations = [];
    for (const path of chosen) {
        const file = byPath.get(path.toLowerCase());
        if (file === undefined) {
            fail("工程包缺少 .cfg 文件: " + path);
        }
        const units = parseCfgCases(readProjectText(file), file);
        const cases = [];
        if (units !== null) {
            for (const unit of units) {
                for (const name of unit.cases) {
                    cases.push({ name, unit: unit.name });
                }
            }
        }
        configurations.push({ path: file.relative, cases });
    }
    return configurations;
}

function limitProject(configurations) {
    if (configurations.length > MAX_CONFIGURATIONS) {
        fail("工程配置超过 " + MAX_CONFIGURATIONS + " 个");
    }
    let occurrences = 0;
    const names = [];
    const seen = new Set();
    for (const configuration of configurations) {
        if (configuration.path.length > MAX_PATH_LENGTH) {
            fail("工程配置路径过长: " + configuration.path);
        }
        for (const item of configuration.cases) {
            occurrences += 1;
            if (occurrences > MAX_CASE_OCCURRENCES) {
                fail("工程用例出现次数超过 " + MAX_CASE_OCCURRENCES);
            }
            if (item.unit.length > MAX_GROUP_NAME_LENGTH) {
                fail("测试单元名过长: " + item.unit);
            }
            if (item.name.length > MAX_CASE_NAME_LENGTH) {
                fail("用例名过长: " + item.name);
            }
            if (!seen.has(item.name)) {
                seen.add(item.name);
                names.push(item.name);
                if (names.length > MAX_UNIQUE_CASES) {
                    fail("工程用例超过 " + MAX_UNIQUE_CASES + " 条");
                }
            }
        }
    }
    return names;
}

/*
 * 解析工程包并返回配置与用例结构。
 *
 * options.extractionRoot：可选解压目标（必须不存在）；默认使用唯一 temp:// 目录。
 * options.deviceVersion：可选 CANOE_VERSION 字符串；用于选择 canoe.json 版本组。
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
            groups, baseDirectory, settings.deviceVersion);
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
    const caseFile = findCaseFile(files, baseDirectory);
    let configurations;
    let source;
    if (caseFile !== null) {
        const content = readProjectText(caseFile);
        if (content === null) {
            fail("无法读取用例文件 " + caseFile.relative);
        }
        configurations = normalizeConfigurations(
            parseCaseFile(caseFile, content),
            chosen.map((path) => manifestFile === null
                ? path : joinRelative("", path)),
            available);
        source = caseFile.relative;
    } else {
        configurations = configurationsFromCfgFiles(chosen, files);
        source = "cfg-json";
    }
    // 用例文件路径已经相对于工程根；统一成 available 中的真实大小写路径。
    configurations = configurations.map((configuration) => {
        const actual = available.get(configuration.path.toLowerCase());
        if (actual === undefined) {
            fail("工程包缺少 .cfg 文件: " + configuration.path);
        }
        return { path: actual, cases: configuration.cases };
    });
    const caseNames = limitProject(configurations);
    return {
        configurations,
        caseNames,
        version,
        source,
        extractionRoot
    };
}

function groupDisplayName(path) {
    return path.length <= MAX_GROUP_NAME_LENGTH
        ? path : path.substring(0, MAX_GROUP_NAME_LENGTH - 3) + "...";
}

/*
 * 生成离线选择树：每个配置一个分组；有 TestUnit 时再分单元组。
 * 平台树要求 caseName 唯一，因此同名用例只在首次出现处保留叶子；
 * 执行阶段仍会把它展开到所有配置/单元（见 buildExecutionCases）。
 */
export function projectCaseTree(project) {
    const seen = new Set();
    const cases = [];
    for (const configuration of project.configurations) {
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

/*
 * 把平台用例列表展开为执行位置。selectedNames 为空时执行全部位置；
 * 同名用例出现在多个配置/单元时，会展开为多个内部 caseId。
 */
export function buildExecutionCases(project, selectedNames) {
    const selected = new Set((selectedNames || [])
        .map((name) => text(name)).filter((name) => name !== ""));
    const available = new Set(project.caseNames);
    const missing = Array.from(selected).filter((name) => !available.has(name));
    if (missing.length > 0) {
        fail("TEST_CASE_IDS 中的用例不在工程包内: " + missing.join(", "));
    }
    const configurations = [];
    const executionCases = [];
    project.configurations.forEach((configuration, configurationIndex) => {
        const configId = "CONFIG_" + String(configurationIndex + 1).padStart(2, "0");
        const units = [];
        const byUnit = new Map();
        for (const item of configuration.cases) {
            if (selected.size > 0 && !selected.has(item.name)) {
                continue;
            }
            let unit = byUnit.get(item.unit);
            if (unit === undefined) {
                unit = { name: item.unit, cases: [] };
                byUnit.set(item.unit, unit);
                units.push(unit);
            }
            const caseId = configId + "_C" + String(unit.cases.length + 1).padStart(3, "0");
            unit.cases.push({ caseId, name: item.name });
            executionCases.push({
                caseId,
                name: item.name,
                configId,
                configName: configuration.path,
                unit: item.unit
            });
        }
        if (units.length > 0) {
            configurations.push({
                configId,
                name: configuration.path,
                units
            });
        }
    });
    return { configurations, cases: executionCases };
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
