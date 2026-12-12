import * as fs from "@atech/fs";
import * as cli from "@atech/cli";
import * as task from "@atech/task";
import * as taskCase from "@atech/task/case";

import {
    configureNativeReport,
    isTransientReportViewerFailure,
    nativeReportFormat,
    waitForNativeReportOutputs
} from "./canoe_test/report_automation.js";
import {
    cliResultText,
    isNativeReportUri,
    ReportFileTracker
} from "./canoe_test/report_files.js";
import {
    CanoeSession,
    isAutomationDisconnectFailure
} from "./canoe_test/session.js";
import { parseCaseSelectionText, planSelectedCases } from "./canoe_test/case_selection.js";
import { readProjectCases } from "./canoe_test/project_cases.js";
import { loadProjectPlan, relativePath } from "./canoe_test/project_plan.js";
import {
    VERDICT_PASSED,
    VERDICT_UNAVAILABLE,
    verdictState
} from "./canoe_test/verdicts.js";

const DEFAULT_TEST_TIMEOUT_MS = 1800000;
const CANOE_AUTOMATION_READY_TIMEOUT_MS = 120000;
const CANOE_MEASUREMENT_STOP_TIMEOUT_MS = 120000;
const CANOE_SABCMD_ID = "CANOE_SABCMD";
const CANOE_REPORT_VIEWER_ID = "CANOE_REPORT_VIEWER";
const CANOE_CONFIGURATION_READY_TIMEOUT_MS = 120000;
const CANOE_TEST_SETUP_READY_TIMEOUT_MS = 120000;
const CANOE_MEASUREMENT_START_TIMEOUT_MS = 120000;
const CANOE_POLL_INTERVAL_MS = 250;
const CANOE_REPORT_GENERATION_TIMEOUT_MS = 120000;
// 测试结束后先给 CANoe 一小段时间自行落盘报告；仍未出现时主动停止测试与测量，
// 通信测试工程只在测量结束时才把最终报告从暂存文件移到工程报告目录。
const CANOE_REPORT_SETTLE_TIMEOUT_MS = 15000;
// 长时间没有新判定时重取用例元素句柄，避免 CANoe 重建测试对象后一直读到旧值。
const CANOE_TEST_CASE_REFRESH_STALL_MS = 60000;
const CANOE_REPORT_CONVERSION_TIMEOUT_MS = 120000;
const CANOE_REPORT_CONVERSION_RETRY_INTERVAL_MS = 1000;
const CANOE_REPORT_STABLE_OBSERVATIONS = 3;
const REPORT_TYPE_VTESTREPORT = "vtestreport";
const REPORT_TYPE_XML = "XML";
const REPORT_TYPE_HTML = "HTML";
const REPORT_TYPE_PDF = "PDF";
// 必须与 PackageInfo.json 中 CANOE_REPORT_TYPE.values 的 ID 及顺序一致。
const SUPPORTED_REPORT_TYPES = [
    REPORT_TYPE_VTESTREPORT,
    REPORT_TYPE_XML,
    REPORT_TYPE_HTML,
    REPORT_TYPE_PDF
];

let testConfiguration = null;
let testConfigurationReport = null;
let testUnits = null;
let projectRootUri = "";
let configurationUri = "";
let configurationPlans = [];
let activeProject = null;
let projectOutcomes = [];
let summaryPublished = false;
let structuredResultsReported = false;
let currentReportPrefix = "";
let publicationTypeCounts = {};
let requestedTestCaseNames = [];
let results = [];
let testMode = "";
let communicationModules = [];
let activeCommunicationModules = [];
let reportTypes = [];
let generatedReports = [];
let reportErrors = [];
let reportFileTracker = new ReportFileTracker();
let publishedArtifactUris = [];
let testStarted = false;
let expectedResultCount = 0;
let projectTestSetupReady = false;
let selectedTestCases = [];
let resolvedReportViewerExecutable = "";
let activeTestTarget = null;
let executionCompleted = false;
let lastCaseProgressAt = 0;

function debug(message) {
    task.info(`[CANoe debug] ${message}`);
}

const canoe = new CanoeSession({
    version: task.device("CANOE_VERSION"),
    intervalMs: CANOE_POLL_INTERVAL_MS,
    debug
});
const wait = canoe.waiter;

// py-canoe 的 TestConfiguration/TestModule 同样调用 Automation 的 Pause/Resume。
task.setPauseHandlers(
    () => {
        if (activeTestTarget !== null) {
            activeTestTarget.call("Pause");
        }
    },
    () => {
        if (activeTestTarget !== null) {
            activeTestTarget.call("Resume");
        }
    });

function baseName(uri) {
    const parts = String(uri).split("/");
    const name = parts[parts.length - 1];
    if (!name || name === "." || name === "..") {
        throw new Error(`Unable to determine a file name from ${uri}`);
    }
    return name;
}

function normalize(value) {
    return String(value === undefined || value === null ? "" : value)
        .trim().toLowerCase();
}

function optionalRequirement(key) {
    try {
        return task.requirement(key);
    } catch (_) {
        return "";
    }
}

function canoeStartMode() {
    let value;
    try {
        value = task.device("NEW_CANOE_WHEN_START");
    } catch (_) {
        const attachExisting = Boolean(task.option("AttachExisting", false));
        return {attachExisting};
    }
    if (value === undefined || value === null || String(value).trim() === "") {
        const attachExisting = Boolean(task.option("AttachExisting", false));
        return {attachExisting};
    }
    if (typeof value === "boolean") {
        return {attachExisting: !value};
    }
    const normalized = String(value).trim().toLowerCase();
    if (normalized === "true") {
        return {attachExisting: false};
    }
    if (normalized === "false") {
        return {attachExisting: true};
    }
    throw new Error("NEW_CANOE_WHEN_START must be true or false");
}

function assignReportPrefixes(plans) {
    // 保留配置原名；Windows 目录不接受末尾的点或空格，空名使用固定回退。
    const stems = plans.map((plan) => baseName(plan.configuration)
        .replace(/\.cfg$/i, "").replace(/[. ]+$/g, "") || "canoe");
    const reserved = new Set(stems.map((stem) => stem.toLowerCase()));
    const occupied = new Set();
    return plans.map((plan, index) => {
        const stem = stems[index];
        let prefix = stem;
        if (occupied.has(prefix.toLowerCase())) {
            let sequence = 2;
            // 重名时追加编号，并跳过其他配置原本使用的名称。
            do {
                prefix = `${stem}-${sequence++}`;
            } while (occupied.has(prefix.toLowerCase())
                || reserved.has(prefix.toLowerCase()));
        }
        occupied.add(prefix.toLowerCase());
        const configId = "canoe_project_" + String(index + 1).padStart(3, "0");
        return {...plan, reportPrefix: prefix, configId};
    });
}

function collectionCount(collection) {
    try {
        const count = Number(collection.get("Count"));
        return Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
    } catch (error) {
        throwIfAutomationDisconnected(error);
        return 0;
    }
}

function collectionItem(collection, index) {
    try {
        return collection.item(index + 1);
    } catch (error) {
        throwIfAutomationDisconnected(error);
        return collection.item(index);
    }
}

function collectionItems(collection) {
    if (Array.isArray(collection)) {
        return collection.slice();
    }
    const items = [];
    const count = collectionCount(collection);
    for (let index = 0; index < count; ++index) {
        try {
            items.push(collectionItem(collection, index));
        } catch (error) {
            throwIfAutomationDisconnected(error);
            break;
        }
    }
    return items;
}

function optionalProperty(object, name) {
    try {
        return object.get(name);
    } catch (error) {
        throwIfAutomationDisconnected(error);
        return undefined;
    }
}

function propertyOr(object, names, fallback = undefined) {
    for (const name of names) {
        const value = optionalProperty(object, name);
        if (value !== undefined && value !== null) {
            return value;
        }
    }
    return fallback;
}

function release(object) {
    if (object === null || object === undefined) {
        return;
    }
    try {
        object.release();
    } catch (_) {
        // 工作线程退出时，宿主会回收仍未释放的句柄。
    }
}

function throwIfAutomationDisconnected(error) {
    if (!isAutomationDisconnectFailure(error)) {
        return;
    }
    if (error && typeof error === "object") {
        error.canoeFatal = true;
        throw error;
    }
    const disconnected = new Error(`CANoe Automation disconnected: ${error}`);
    disconnected.canoeFatal = true;
    throw disconnected;
}

function nativePathToWorkspaceUri(nativePath) {
    if (!nativePath || !projectRootUri) {
        return "";
    }
    const root = fs.nativePath(projectRootUri).replace(/\\/g, "/").replace(/\/$/, "");
    let candidate = String(nativePath).trim().replace(/\\/g, "/");
    if (candidate.toLowerCase().startsWith("file://")) {
        candidate = candidate.substring("file://".length).replace(/^\/+/, "");
    }
    const isAbsolute = candidate.startsWith("/")
        || candidate.startsWith("//") || /^[a-z]:\//i.test(candidate);
    if (!isAbsolute) {
        const relative = candidate.replace(/^\/+/, "");
        if (relative.split("/").some((part) => part === "..")) {
            return "";
        }
        return relative === "" ? projectRootUri : `${projectRootUri}/${relative}`;
    }
    const lowerRoot = root.toLowerCase();
    const lowerCandidate = candidate.toLowerCase();
    if (lowerCandidate !== lowerRoot && !lowerCandidate.startsWith(`${lowerRoot}/`)) {
        return "";
    }
    return `${projectRootUri}/${candidate.substring(root.length).replace(/^\/+/, "")}`;
}

function addReportError(message) {
    const text = String(message === undefined || message === null ? "" : message).trim();
    if (text !== "" && !reportErrors.includes(text)) {
        reportErrors.push(text);
    }
}

function reportsDirectoryUri() {
    return `${projectRootUri}/reports`;
}

function nativeReportRequested() {
    return reportTypes.length > 0;
}

function reportFileSnapshot(uris = null) {
    try {
        const entries = Array.isArray(uris)
            ? uris.filter((uri, index) => uris.indexOf(uri) === index)
                .filter((uri) => fs.exists(uri))
                .map((uri) => fs.stat(uri))
            : fs.list(projectRootUri, true);
        return entries
            .filter((entry) => entry.type === "file"
                && isNativeReportUri(entry.uri))
            .map((entry) => ({
                uri: entry.uri,
                size: Number(entry.size) || 0,
                modifiedAt: entry.modifiedAt
            }));
    } catch (error) {
        debug(`report discovery: unable to inspect project files: ${errorMessage(error)}`);
        return [];
    }
}

function reportObjectWrittenUri(report) {
    // 只读取 CANoe 生成后的只读属性，绝不改写报告对象的输出路径。
    const nativePath = optionalProperty(report, "LastWrittenFullPath");
    const uri = nativePathToWorkspaceUri(nativePath);
    return uri && isNativeReportUri(uri) ? uri : "";
}

function preferredNativeReportUris() {
    const uris = [];
    if (testConfigurationReport !== null
            && testConfigurationReport !== undefined) {
        const uri = reportObjectWrittenUri(testConfigurationReport);
        if (uri && !uris.includes(uri)) {
            uris.push(uri);
        }
    }
    return uris;
}

function stableNativeReportUris() {
    const preferredUris = preferredNativeReportUris();
    // VTEST 只检查 Report 对象确认的最终路径，避免目录扫描提前拾取
    // CANoe 随后还会删除并重建的临时报告。
    const entries = testConfigurationReport !== null
            && testConfigurationReport !== undefined
        ? reportFileSnapshot(preferredUris) : reportFileSnapshot();
    const stableEntries = reportFileTracker.observe(entries, preferredUris);
    return stableEntries.map((entry) => entry.uri);
}

function executionState(object, started = true) {
    if (!started || object === null || object === undefined) {
        return { known: false, running: false };
    }
    let known = false;
    for (const name of ["Running", "Executing", "IsRunning"]) {
        const value = optionalProperty(object, name);
        if (value !== undefined && value !== null) {
            known = true;
            if (value === true) {
                return { known: true, running: true };
            }
        }
    }
    const state = normalize(optionalProperty(object, "State"));
    if (state !== "") {
        known = true;
        return {
            known,
            running: state === "1" || state === "running"
                || state === "executing" || state === "started"
                || state === "active" || state === "cstarting"
        };
    }
    return { known, running: false };
}

function objectRunning(object, started = true) {
    return executionState(object, started).running;
}

function moduleRunning() {
    return objectRunning(testConfiguration, testStarted);
}

function testCaseId(testCase) {
    return String(optionalProperty(testCase, "Ident")
        || optionalProperty(testCase, "Id")
        || optionalProperty(testCase, "Name")
        || optionalProperty(testCase, "Title")
        || optionalProperty(testCase, "Caption") || "");
}

function testCaseName(testCase) {
    return String(optionalProperty(testCase, "Name")
        || optionalProperty(testCase, "Title")
        || optionalProperty(testCase, "Caption")
        || optionalProperty(testCase, "Id") || "");
}

function currentPlan() {
    return configurationPlans[activeProject.Index - 1];
}

function matchesLocation(target, candidate) {
    if (target.unit && !target.module && target.unit !== candidate.testUnit) {
        return false;
    }
    if (target.ident && candidate.ident && target.ident !== candidate.ident) {
        return false;
    }
    if (!(target.ident && target.ident === candidate.ident)
            && ![target.name, target.title].some(label => label
                && (label === candidate.name || label === candidate.id))) {
        return false;
    }
    const groups = (target.groups || []).filter(group => group.name);
    if (groups.length === 0) {
        return true;
    }
    const parents = candidate.parents;
    if (parents.length < groups.length) {
        return false;
    }
    return groups.every((group, i) => {
        const parent = parents[parents.length - groups.length + i];
        const ident = optionalProperty(parent, "Ident");
        if (ident && group.ident) {
            return ident === group.ident;
        }
        return [testCaseId(parent), testCaseName(parent)].some(name =>
            name && (name === group.ident || name === group.name));
    });
}

// 每次从新枚举的对象重新定位。不能凭顺序推断两个完全同名的 COM 对象。
function bindTargets(candidates) {
    const byLabel = new Map();
    for (const candidate of candidates) {
        for (const label of new Set([candidate.id, candidate.ident, candidate.name])) {
            if (!label) {
                continue;
            }
            if (!byLabel.has(label)) {
                byLabel.set(label, []);
            }
            byLabel.get(label).push(candidate);
        }
    }
    for (const target of currentPlan().targets) {
        const possible = new Set([target.ident, target.name, target.title]
            .flatMap(label => byLabel.get(label) || []));
        const found = Array.from(possible).filter(candidate => matchesLocation(target, candidate));
        if (found.length !== 1 || found[0].nodeId) {
            throw new Error("CANoe 无法唯一定位所选用例 " + target.name + " (" + target.caseId + ")");
        }
        found[0].nodeId = target.caseId;
    }
}

function walkElements(elements, unitName, parentEnabled = true, parents = []) {
    const local = [];
    for (const element of collectionItems(elements)) {
        const type = normalize(optionalProperty(element, "Type"));
        const id = testCaseId(element);
        const name = testCaseName(element);
        const state = optionalProperty(element, "Enabled");
        const enabled = parentEnabled && state !== false;
        const verdictValue = optionalProperty(element, "Verdict");
        const children = propertyOr(element, ["SequenceEx", "Elements", "Sequence"], null);
        const hasChildren = children !== undefined && children !== null
            && collectionCount(children) > 0;
        const isCase = type.includes("testcase") || type.includes("test_case")
            || (!hasChildren && verdictValue !== undefined && id !== "");
        if (isCase) {
            if (requestedTestCaseNames.length && typeof state !== "boolean") {
                throw new Error("无法确认 CANoe 用例的勾选状态 " + name);
            }
            local.push({ testUnit: unitName, id, name, enabled, parents, object: element,
                ident: String(optionalProperty(element, "Ident") || "") });
        }
        if (children !== undefined && children !== null) {
            const nested = walkElements(children, unitName, enabled, [...parents, element]);
            for (const child of nested) {
                local.push(child);
            }
        }
    }
    return local;
}

function selectProjectTestCases(candidates, unit) {
    const selected = candidates.filter(candidate => candidate.nodeId);
    // CANoe 启用测试模块或父组时会连带勾选子项，必须先完成父级操作。
    try {
        unit.set("Enabled", selected.length > 0);
    } catch (error) {
        throwIfAutomationDisconnected(error);
        // 部分版本由父级控制模块启用状态，最终以完整用例树的读回结果为准。
    }
    const parents = new Set();
    for (const candidate of selected) {
        candidate.parents.forEach((parent) => parents.add(parent));
    }
    // parents 按根到叶的遍历顺序插入，全部父组处理完后再设置叶子。
    for (const parent of parents) {
        try {
            parent.set("Enabled", true);
        } catch (error) {
            throwIfAutomationDisconnected(error);
        }
    }
    for (const candidate of candidates) {
        try {
            candidate.object.set("Enabled", Boolean(candidate.nodeId));
        } catch (error) {
            throwIfAutomationDisconnected(error);
        }
    }
    return selected;
}

function selectedTestCaseKey(value) {
    return value.nodeId || JSON.stringify([value.testUnit, value.id]);
}

function readProperty(object, name) {
    try {
        return {readable: true, value: object.get(name)};
    } catch (error) {
        throwIfAutomationDisconnected(error);
        return {readable: false, value: undefined};
    }
}

/*
 * 轮询只读已缓存用例元素的 Verdict：重新枚举整棵测试树在一次现场运行里要
 * 约 7 秒（39 条用例、每条约 6 次 Automation 调用），按 250 ms 轮询会把
 * CANoe 的 Automation 通道占满。元素句柄失效时按单元重走一遍树刷新句柄。
 */
function refreshSelectedTestCaseObjects() {
    const units = testMode === "communication"
        ? activeCommunicationModules
        : collectionItems(testUnits);
    const refreshed = readUnits(units).flatMap(entry => entry.candidates);
    if (requestedTestCaseNames.length) {
        bindTargets(refreshed);
    }
    for (const item of selectedTestCases) {
        const candidate = refreshed.find(other => requestedTestCaseNames.length
            ? other.nodeId === item.nodeId : other.location === item.location);
        if (candidate) {
            item.object = candidate.object;
        }
    }
}

function collectVerdicts() {
    const recorded = new Set(results.map(selectedTestCaseKey));
    const output = [];
    let unreadable = 0;
    for (const item of selectedTestCases) {
        if (recorded.has(selectedTestCaseKey(item))) {
            continue;
        }
        const read = readProperty(item.object, "Verdict");
        if (!read.readable) {
            ++unreadable;
            continue;
        }
        const state = verdictState(read.value);
        if (state === VERDICT_UNAVAILABLE) {
            continue;
        }
        output.push({
            nodeId: item.nodeId,
            testUnit: item.testUnit,
            id: item.id,
            name: item.name,
            verdict: String(read.value === undefined ? "" : read.value),
            passed: state === VERDICT_PASSED
        });
    }
    if (unreadable > 0) {
        debug(`execute: refreshing ${unreadable} unreadable CANoe test case handle(s)`);
        lastCaseProgressAt = Date.now();
        refreshSelectedTestCaseObjects();
    } else if (output.length === 0
            && Date.now() - lastCaseProgressAt >= CANOE_TEST_CASE_REFRESH_STALL_MS) {
        // 用例可能很慢：长时间没有新判定时重取一次句柄，防止旧代理一直返回未执行。
        debug("execute: refreshing CANoe test case handles after a long stall");
        lastCaseProgressAt = Date.now();
        refreshSelectedTestCaseObjects();
    }
    return output;
}

function sameTestCase(left, right) {
    return selectedTestCaseKey(left) === selectedTestCaseKey(right);
}

function recordCompletedResults(candidates) {
    for (const candidate of candidates) {
        if (results.some((result) => sameTestCase(result, candidate))) {
            continue;
        }
        results.push(candidate);
        lastCaseProgressAt = Date.now();
        taskCase.finish(candidate.nodeId, {
            configId: configurationPlans[activeProject.Index - 1].configId,
            result: candidate.passed ? "passed" : "failed",
            message: candidate.verdict
        });
        task.resetTimeout();
        task.info(`[CANoe result] ${results.length}/${expectedResultCount}: `
            + `${candidate.id} - ${candidate.verdict}`);
    }
}

function completedCaseCount(unitName) {
    return results.filter((result) => result.testUnit === unitName).length;
}

function readUnits(units) {
    return collectionItems(units).map((unit, index) => {
        const enabled = optionalProperty(unit, "Enabled") !== false;
        const name = String(optionalProperty(unit, "Name") || "");
        const candidates = walkElements(elementsFor(unit), name, enabled);
        candidates.forEach((candidate, i) => {
            candidate.location = JSON.stringify([index, name, i, candidate.id]);
        });
        return { unit, candidates };
    });
}

function configureUnits(units) {
    const plan = currentPlan();
    const explicit = requestedTestCaseNames.length > 0;
    if (explicit) {
        const entries = readUnits(units);
        bindTargets(entries.flatMap(entry => entry.candidates));
        for (const { unit, candidates } of entries) {
            if (!candidates.length) {
                unit.set("Enabled", false);
                if (unit.get("Enabled") !== false) {
                    throw new Error("CANoe 无法禁用不可枚举的测试单元");
                }
                continue;
            }
            selectProjectTestCases(candidates, unit);
        }
    }
    const entries = readUnits(units);
    const all = entries.flatMap(entry => entry.candidates);
    if (explicit) {
        bindTargets(all);
        for (const candidate of all) {
            if (candidate.enabled && !candidate.nodeId) {
                throw new Error("Unable to disable unselected CANoe test case: " + candidate.name);
            }
            if (candidate.nodeId && !candidate.enabled) {
                throw new Error("Unable to enable selected CANoe test case: " + candidate.name);
            }
        }
    }
    selectedTestCases = all.filter(candidate => candidate.enabled);
    if (!selectedTestCases.length || (explicit && selectedTestCases.length !== plan.targets.length)) {
        throw new Error("CANoe 启用的用例数与执行计划不符");
    }
    if (!explicit) {
        selectedTestCases.forEach((item, i) => { item.nodeId = caseNodeId(plan, i); });
        publishCaseList(plan, selectedTestCases.map(item => item.name || item.id));
    }
    expectedResultCount = selectedTestCases.length;
    return entries.filter(entry => entry.candidates.some(item => item.enabled)).map(entry => entry.unit);
}

function caseNodeId(plan, position) {
    return plan.configId + "_case_" + (position + 1);
}

function configurationName(plan) {
    const file = baseName(plan.configuration);
    const sameName = configurationPlans.some((other) => other !== plan
        && normalize(baseName(other.configuration)) === normalize(file));
    const target = plan.targets && plan.targets[0];
    return [sameName ? plan.configuration : file, target && target.environment,
        target && (target.module || target.testConfiguration), target && (target.variant || target.profile)]
        .filter(Boolean).join(" / ");
}

function publishCaseList(plan, names) {
    taskCase.publish({
        configId: plan.configId,
        name: configurationName(plan),
        nodes: plan.nodes || names.map((name, index) => ({
            nodeId: caseNodeId(plan, index), type: "case", name, status: "none"
        }))
    });
}

function addGeneratedReport(type, uri) {
    if (!generatedReports.some((report) => report.type === type && report.uri === uri)) {
        generatedReports.push({type, uri});
    }
}

function reportViewerExecutable() {
    if (resolvedReportViewerExecutable === "") {
        resolvedReportViewerExecutable = cli.resolveExecutable(
            CANOE_REPORT_VIEWER_ID);
        task.info(`Resolved CANoe ${canoe.version} Report Viewer executable: `
            + resolvedReportViewerExecutable);
    }
    return resolvedReportViewerExecutable;
}

function parentNativePath(path) {
    const normalized = String(path === undefined || path === null ? "" : path)
        .trim().replace(/\\/g, "/").replace(/\/+$/, "");
    const separator = normalized.lastIndexOf("/");
    return separator > 0 ? normalized.substring(0, separator) : "";
}

function canoeExecutableDirectory() {
    const executable = canoe.installedExecutable();
    const directory = parentNativePath(executable);
    if (directory === "") {
        throw new Error(
            `CANoe ${canoe.version} executable path is invalid: ${executable}`);
    }
    return directory;
}

function sabCommandExecutable() {
    return cli.resolveExecutable(CANOE_SABCMD_ID);
}

function onePageStylesheetPath() {
    return `${canoeExecutableDirectory()}/Report/onepage.xslt`;
}

function nativeFileUri(path) {
    // sabcmd 按原样读取文件 URI。先还原 Win32 扩展路径，保留空格、中文和百分号。
    const normalized = String(path).trim().replace(/\\/g, "/")
        .replace(/^\/\/\?\/UNC\//i, "//")
        .replace(/^\/\/\?\//, "");
    if (/^[A-Za-z]:\//.test(normalized)) {
        return `file:///${normalized}`;
    }
    if (normalized.startsWith("//")) {
        return `file:${normalized}`;
    }
    return normalized.startsWith("/")
        ? `file://${normalized}` : `file:///${normalized}`;
}


function reportViewerFailure(result, type, nativeReportPath) {
    const details = cliResultText(result);
    const suffix = details === "" ? "" : `: ${details}`;
    return `CANoe Report Viewer failed to create ${type} from "${nativeReportPath}" `
        + `(exit code ${result.exitCode})${suffix}`;
}

async function runReportViewer(nativeReportUri, option, outputUri, type,
                               executable) {
    const nativeReportPath = fs.nativePath(nativeReportUri);
    if (!fs.exists(nativeReportUri)) {
        throw new Error(`CANoe Report Viewer source report is missing: ${nativeReportPath}`);
    }
    const timeoutMs = CANOE_REPORT_CONVERSION_TIMEOUT_MS;
    const startedAt = Date.now();
    let attempt = 0;
    let lastFailure = "";
    while (true) {
        task.checkCancelled();
        const elapsed = Math.max(0, Date.now() - startedAt);
        if (attempt > 0 && elapsed >= timeoutMs) {
            throw new Error(lastFailure);
        }
        if (fs.exists(outputUri)) {
            // 每次尝试都清理目标，避免把失败尝试留下的文件误判为成功结果。
            fs.remove(outputUri);
        }
        ++attempt;
        const remaining = timeoutMs - elapsed;
        const result = cli.run({
            executable,
            arguments: [
                `-r=${nativeReportPath}`,
                `${option}=${fs.nativePath(outputUri)}`
            ],
            workingDirectoryUri: projectRootUri,
            timeoutMs: remaining
        });
        if (!result.crashed && result.exitCode === 0) {
            if (!fs.exists(outputUri)) {
                throw new Error(
                    `CANoe Report Viewer did not create the requested ${type} report`);
            }
            if (attempt > 1) {
                task.info(`CANoe Report Viewer created ${type} after ${attempt} attempts`);
            }
            return;
        }

        const failure = reportViewerFailure(result, type, nativeReportPath);
        lastFailure = failure;
        if (fs.exists(outputUri)) {
            // 失败尝试可能留下不完整文件，立即清理，避免污染后续产物收集。
            fs.remove(outputUri);
        }
        const retryRemaining = timeoutMs - Math.max(0, Date.now() - startedAt);
        if (!isTransientReportViewerFailure(result) || retryRemaining <= 1) {
            throw new Error(failure);
        }
        debug(`Report Viewer attempt ${attempt} is not ready; retrying ${type}: `
            + failure);
        await wait.delay(Math.min(CANOE_REPORT_CONVERSION_RETRY_INTERVAL_MS,
                                  retryRemaining - 1));
    }
}

export function reportOutputUri(type, index, total) {
    const suffix = total === 1 ? "" : `-${index + 1}`;
    const prefix = currentReportPrefix || "canoe-test";
    return `${reportsDirectoryUri()}/${prefix}-report${suffix}.${type.toLowerCase()}`;
}

function registerNativeReports(nativeReportUris) {
    for (const uri of nativeReportUris) {
        const lower = uri.toLowerCase();
        if (reportTypes.includes(REPORT_TYPE_VTESTREPORT)
                && lower.endsWith(".vtestreport")) {
            addGeneratedReport(REPORT_TYPE_VTESTREPORT, uri);
        }
        if (reportTypes.includes(REPORT_TYPE_XML) && lower.endsWith(".xml")) {
            addGeneratedReport(REPORT_TYPE_XML, uri);
        }
    }
}

function viewerInputUris(nativeReportUris) {
    const vtestReports = nativeReportUris.filter((uri) =>
        uri.toLowerCase().endsWith(".vtestreport"));
    return vtestReports.length > 0 ? vtestReports : nativeReportUris;
}

async function convertNativeReports(nativeReportUris, type, option,
                                    registerOutputs = true) {
    const requested = reportTypes.includes(type)
        || (type === REPORT_TYPE_XML
            && reportTypes.includes(REPORT_TYPE_HTML));
    if (!requested || nativeReportUris.length === 0) {
        return [];
    }
    let executable;
    try {
        executable = reportViewerExecutable();
    } catch (error) {
        addReportError(errorMessage(error));
        return [];
    }
    const inputs = viewerInputUris(nativeReportUris);
    const outputs = [];
    fs.mkdir(reportsDirectoryUri());
    for (let index = 0; index < inputs.length; ++index) {
        task.checkCancelled();
        const outputUri = reportOutputUri(type, index, inputs.length);
        try {
            await runReportViewer(inputs[index], option, outputUri, type,
                                  executable);
            outputs.push(outputUri);
            if (registerOutputs) {
                addGeneratedReport(type, outputUri);
            }
        } catch (error) {
            if (task.isCancelled()) {
                throw error;
            }
            addReportError(errorMessage(error));
            task.warning(errorMessage(error));
        }
    }
    return outputs;
}

function sabCommandFailure(result, xmlPath) {
    const details = cliResultText(result);
    const suffix = details === "" ? "" : `: ${details}`;
    return `CANoe sabcmd failed to create HTML from "${xmlPath}" `
        + `(exit code ${result.exitCode})${suffix}`;
}

function runHtmlTransform(xmlUri, outputUri, executable, stylesheet) {
    const xmlPath = fs.nativePath(xmlUri);
    if (!fs.exists(xmlUri)) {
        throw new Error(`CANoe HTML source report is missing: ${xmlPath}`);
    }
    if (fs.exists(outputUri)) {
        // 输出文件由本次转换独占，避免发布上一次执行遗留的 HTML。
        fs.remove(outputUri);
    }
    const result = cli.run({
        executable,
        arguments: [
            nativeFileUri(stylesheet),
            nativeFileUri(xmlPath),
            nativeFileUri(fs.nativePath(outputUri))
        ],
        workingDirectoryUri: projectRootUri,
        timeoutMs: CANOE_REPORT_CONVERSION_TIMEOUT_MS
    });
    if (result.crashed || result.exitCode !== 0) {
        throw new Error(sabCommandFailure(result, xmlPath));
    }
    if (!fs.exists(outputUri)) {
        throw new Error("CANoe sabcmd did not create the requested HTML report");
    }
}

function convertXmlReportsToHtml(xmlReportUris) {
    if (!reportTypes.includes(REPORT_TYPE_HTML) || xmlReportUris.length === 0) {
        return;
    }
    let executable;
    let stylesheet;
    try {
        executable = sabCommandExecutable();
        stylesheet = onePageStylesheetPath();
    } catch (error) {
        addReportError(errorMessage(error));
        return;
    }
    fs.mkdir(reportsDirectoryUri());
    for (let index = 0; index < xmlReportUris.length; ++index) {
        task.checkCancelled();
        const outputUri = reportOutputUri(
            REPORT_TYPE_HTML, index, xmlReportUris.length);
        try {
            runHtmlTransform(xmlReportUris[index], outputUri,
                             executable, stylesheet);
            addGeneratedReport(REPORT_TYPE_HTML, outputUri);
        } catch (error) {
            if (task.isCancelled()) {
                throw error;
            }
            addReportError(errorMessage(error));
            task.warning(errorMessage(error));
        }
    }
}

/*
 * 测试结束后 CANoe 尚未把报告写到工程报告目录时，停止测试和 Measurement 让它落盘。
 * 通信测试工程在测量结束时才把暂存报告移到最终路径；这里只做一次尽力而为的触发，
 * 失败不打断报告等待（COM 断连仍按致命错误上抛）。
 */
function flushNativeReportOutputs() {
    debug("report generation: stopping the test and measurement to flush CANoe reports");
    if (activeTestTarget !== null) {
        try {
            activeTestTarget.call("Stop");
        } catch (error) {
            throwIfAutomationDisconnected(error);
            debug(`report generation: unable to stop the CANoe test: ${errorMessage(error)}`);
        }
        activeTestTarget = null;
    }
    const measurement = canoe.measurement;
    if (measurement === null || measurement === undefined) {
        return;
    }
    try {
        if (measurement.get("Running") === true) {
            measurement.call("Stop");
        }
    } catch (error) {
        throwIfAutomationDisconnected(error);
        debug(`report generation: unable to stop the CANoe measurement: ${errorMessage(error)}`);
    }
}

async function generateSelectedReports({ignoreCancellation = false,
                                        flushImmediately = false} = {}) {
    const settleStartedAt = Date.now();
    const settleTimeoutMs = flushImmediately ? 0 : CANOE_REPORT_SETTLE_TIMEOUT_MS;
    let flushRequested = false;
    const nativeReportUris = await waitForNativeReportOutputs({
        requested: nativeReportRequested(),
        waitForDiscovery: () => wait.until(
            async () => {
                const found = stableNativeReportUris();
                if (found.length > 0 || flushRequested
                        || Date.now() - settleStartedAt < settleTimeoutMs) {
                    return found;
                }
                flushRequested = true;
                flushNativeReportOutputs();
                return found;
            },
            {
                timeoutMs: CANOE_REPORT_GENERATION_TIMEOUT_MS,
                description: "CANoe reports to be generated",
                isReady: (value) => value.length > 0,
                ignoreCancellation
            }),
        abortOnError: throwIfAutomationDisconnected,
        recordError: addReportError
    });
    registerNativeReports(nativeReportUris);

    if (nativeReportUris.length === 0 && reportTypes.length > 0) {
        addReportError("CANoe did not generate a native test report");
    }
    if (reportTypes.includes(REPORT_TYPE_VTESTREPORT)
            && !nativeReportUris.some((uri) =>
                uri.toLowerCase().endsWith(".vtestreport"))) {
        addReportError("CANoe did not generate the requested vtestreport output");
    }
    if (ignoreCancellation) {
        const conversionTypes = reportTypes.filter((type) =>
            type === REPORT_TYPE_HTML || type === REPORT_TYPE_PDF
                || (type === REPORT_TYPE_XML
                    && !nativeReportUris.some((uri) =>
                        uri.toLowerCase().endsWith(".xml"))));
        if (conversionTypes.length > 0) {
            addReportError("Report conversion was skipped during cancellation cleanup: "
                + conversionTypes.join(", "));
        }
        publishSelectedReports();
        return;
    }
    let xmlReportUris = nativeReportUris.filter((uri) =>
        uri.toLowerCase().endsWith(".xml"));
    const xmlRequired = reportTypes.includes(REPORT_TYPE_XML)
        || reportTypes.includes(REPORT_TYPE_HTML);
    if (xmlRequired && xmlReportUris.length === 0) {
        xmlReportUris = await convertNativeReports(
            nativeReportUris,
            REPORT_TYPE_XML,
            "-e",
            reportTypes.includes(REPORT_TYPE_XML));
    }
    publishSelectedReports();
    convertXmlReportsToHtml(xmlReportUris);
    publishSelectedReports();
    await convertNativeReports(nativeReportUris, REPORT_TYPE_PDF, "-p");
    publishSelectedReports();
}

function elementsFor(object) {
    return propertyOr(object, ["SequenceEx", "Elements", "Sequence"], null);
}

function collectCommunicationModules(environment, output) {
    const modules = collectionItems(optionalProperty(environment, "TestModules"));
    // 两个集合可能是同一批模块的不同视图。保留同集合中的所有同名实例。
    output.push(...modules);
    for (const item of collectionItems(optionalProperty(environment, "Items"))) {
        if (elementsFor(item)) {
            if (!modules.length) {
                output.push(item);
            }
        } else if (optionalProperty(item, "Items")) {
            collectCommunicationModules(item, output);
        }
    }
}

function uniqueOwner(objects, names, kind) {
    const labels = names.filter(Boolean).map(normalize);
    const found = objects.filter(object => ["Name", "FullName", "Title", "Ident", "FileName"].some(key => {
        const value = String(optionalProperty(object, key) || "");
        return value && [value, baseName(value.replace(/\\/g, "/")).replace(/\.[^.]+$/, "")]
            .some(name => labels.includes(normalize(name)));
    }));
    if (found.length !== 1) {
        throw new Error("CANoe 无法唯一定位 " + kind + " " + names.filter(Boolean).join(" / "));
    }
    return found[0];
}

async function configureVtest() {
    const configurations = collectionItems(canoe.configuration.get("TestConfigurations"));
    const target = currentPlan().targets[0];
    testConfiguration = target && target.testConfiguration
        ? uniqueOwner(configurations, [target.testConfiguration], "TestConfiguration")
        : target && configurations.length === 1 ? configurations[0]
        : !target && configurations.find(item => optionalProperty(item, "Enabled") !== false);
    if (!testConfiguration) {
        throw new Error("CANoe 无法唯一定位可执行的 TestConfiguration");
    }
    if (target) {
        testConfiguration.set("Enabled", true);
        if (target.profile) {
            testConfiguration.call("SetVariantProfileAsync", target.profile);
            await wait.until(() => testConfiguration.call("GetCurrentVariantProfile"), {
                timeoutMs: 30000,
                description: "CANoe Variant Profile " + target.profile,
                isReady: value => value === target.profile
            });
        }
    }
    testUnits = testConfiguration.get("TestUnits");
    configureUnits(testUnits);
    if (target && target.profile && testConfiguration.call("GetCurrentVariantProfile") !== target.profile) {
        throw new Error("CANoe Variant Profile 在勾选后已改变");
    }
    testConfigurationReport = optionalProperty(testConfiguration, "Report");
}

function configureCommunication() {
    const setup = canoe.configuration.get("TestSetup");
    const environments = collectionItems(setup.get("TestEnvironments"));
    const target = currentPlan().targets[0];
    const chosen = target && target.environment
        ? uniqueOwner(environments, [target.environment, baseName(target.environmentPath)], "TestEnvironment")
        : null;
    communicationModules = [];
    for (const environment of environments) {
        if ((chosen && environment !== chosen)
                || (!target && optionalProperty(environment, "Enabled") === false)) {
            continue;
        }
        if (target) {
            try {
                environment.set("Enabled", true);
            } catch (error) {
                throwIfAutomationDisconnected(error);
            }
            if (optionalProperty(environment, "Enabled") === false) {
                throw new Error("CANoe 测试环境未启用");
            }
        }
        collectCommunicationModules(environment, communicationModules);
    }
    if (target && target.module) {
        const module = uniqueOwner(communicationModules, [target.module, target.moduleIdent,
            baseName(target.modulePath).replace(/\.[^.]+$/, "")], "TestModule");
        for (const other of communicationModules) {
            if (other !== module) {
                other.set("Enabled", false);
                if (optionalProperty(other, "Enabled") === true) {
                    throw new Error("CANoe 其它模块仍然启用");
                }
            }
        }
        if (target.variant) {
            module.set("TestVariant", target.variant);
            if (module.get("TestVariant") !== target.variant) {
                throw new Error("CANoe TestVariant 切换未生效 " + target.variant);
            }
        }
        activeCommunicationModules = configureUnits([module]);
        if (target.variant && module.get("TestVariant") !== target.variant) {
            throw new Error("CANoe TestVariant 在勾选后已改变");
        }
    } else {
        activeCommunicationModules = configureUnits(communicationModules);
    }
}

function configureProjectTests() {
    const setup = optionalProperty(canoe.configuration, "TestSetup");
    const environments = setup === undefined || setup === null
        ? null : optionalProperty(setup, "TestEnvironments");
    const activeEnvironments = environments === null || environments === undefined
        ? [] : collectionItems(environments).filter((environment) =>
            requestedTestCaseNames.length > 0
                || optionalProperty(environment, "Enabled") !== false);
    const target = currentPlan().targets[0];
    if (activeEnvironments.length > 0 && !(target && target.testConfiguration)) {
        testMode = "communication";
        configureCommunication();
        return;
    }

    const configurations = optionalProperty(canoe.configuration, "TestConfigurations");
    const activeConfigurations = configurations === null || configurations === undefined
        ? [] : collectionItems(configurations).filter((configuration) =>
            requestedTestCaseNames.length > 0
                || optionalProperty(configuration, "Enabled") !== false);
    if (activeConfigurations.length > 0 && !(target && target.module)) {
        testMode = "vtest";
        return configureVtest();
    }

    throw new Error("CANoe project does not contain a TestEnvironment or TestConfiguration");
}

function hasProjectTestSetup() {
    // 会话在轮询期间可能刚替换了 Configuration 代理，优先读取会话的最新句柄。
    const currentConfiguration = canoe.configuration;
    const setup = optionalProperty(currentConfiguration, "TestSetup");
    const environments = setup === undefined || setup === null
        ? null : optionalProperty(setup, "TestEnvironments");
    if (environments !== null && environments !== undefined
            && collectionCount(environments) > 0) {
        const environment = collectionItems(environments)[0];
        if (environment === undefined) {
            return false;
        }
        // 不同 CANoe 版本会把通信测试模块暴露为 TestModules 或 Items。
        const modules = optionalProperty(environment, "TestModules");
        const items = optionalProperty(environment, "Items");
        return (modules !== undefined && modules !== null)
            || (items !== undefined && items !== null);
    }

    const configurations = optionalProperty(currentConfiguration, "TestConfigurations");
    if (configurations === null || configurations === undefined
            || collectionCount(configurations) === 0) {
        return false;
    }
    const testConfiguration = collectionItems(configurations)[0];
    return testConfiguration !== undefined
        && optionalProperty(testConfiguration, "TestUnits") !== undefined;
}

function errorMessage(error) {
    return error && error.message ? String(error.message) : String(error);
}

function configureModuleExecution(module) {
    try {
        module.set("ExecuteRepeatedly", false);
    } catch (error) {
        throwIfAutomationDisconnected(error);
        // 部分 CANoe 版本或通信测试模块不支持该属性，继续使用工程配置的执行模式。
        task.warning("CANoe test module does not support ExecuteRepeatedly; "
            + `using its configured execution mode: ${errorMessage(error)}`);
    }
}

function optionalRequirementText(key) {
    const value = optionalRequirement(key);
    if (value === undefined || value === null || String(value).trim() === "") {
        return "";
    }
    try {
        if (fs.exists(value)) {
            return fs.readText(value);
        }
    } catch (_) {
        // 调试运行时可以直接传入字面量。
    }
    return String(value);
}

function parseReportTypes(value) {
    const selected = [];
    for (const entry of String(value === undefined || value === null ? "" : value)
        .split(",")) {
        const reportType = entry.trim();
        if (reportType === "") {
            continue;
        }
        if (!SUPPORTED_REPORT_TYPES.includes(reportType)) {
            throw new Error(`CANOE_REPORT_TYPE contains an unsupported value: ${reportType}`);
        }
        if (!selected.includes(reportType)) {
            selected.push(reportType);
        }
    }
    if (selected.length === 0) {
        throw new Error("CANOE_REPORT_TYPE must select at least one report type");
    }
    return selected;
}


async function openConfiguration() {
    if (canoe.application === null) {
        const error = new Error("CANoe Automation is not connected");
        error.canoeFatal = true;
        throw error;
    }
    await canoe.openConfiguration(configurationUri, {
        setupReady: !projectTestSetupReady
            ? hasProjectTestSetup : null,
        setupDescription: "CANoe project test setup to finish loading",
        configurationTimeoutMs: CANOE_CONFIGURATION_READY_TIMEOUT_MS,
        setupTimeoutMs: CANOE_TEST_SETUP_READY_TIMEOUT_MS,
        measurementStopTimeoutMs: CANOE_MEASUREMENT_STOP_TIMEOUT_MS
    });
    projectTestSetupReady = true;
    debug("openConfiguration: completed");
}

export async function prepare(projectPackage) {
    debug("prepare: starting");
    projectRootUri = "workspace://canoe-test/project";
    configurationUri = "";
    configurationPlans = [];
    activeProject = null;
    projectOutcomes = [];
    summaryPublished = false;
    structuredResultsReported = false;
    currentReportPrefix = "";
    publicationTypeCounts = {};
    communicationModules = [];
    activeCommunicationModules = [];
    testConfiguration = null;
    testConfigurationReport = null;
    testUnits = null;
    reportTypes = [];
    generatedReports = [];
    reportErrors = [];
    reportFileTracker = new ReportFileTracker();
    publishedArtifactUris = [];
    testMode = "";
    requestedTestCaseNames = [];
    results = [];
    testStarted = false;
    executionCompleted = false;
    activeTestTarget = null;
    lastCaseProgressAt = 0;
    expectedResultCount = 0;
    selectedTestCases = [];
    projectTestSetupReady = false;
    debug("prepare: extracting project package");
    fs.extractZip(projectPackage, projectRootUri);
    const project = loadProjectPlan(projectRootUri, canoe.version);
    projectRootUri = project.rootUri;
    const configurations = readProjectCases(project);
    const selectedText = optionalRequirementText("TEST_CASE_IDS");
    const selection = parseCaseSelectionText(selectedText);
    const planned = planSelectedCases(configurations, selection);
    configurationPlans = assignReportPrefixes(planned.plans);
    if (configurationPlans.length === 0) {
        throw new Error("TEST_CASE_IDS 没有对应的 CANoe 工程或用例");
    }
    testMode = "project";
    if (configurationPlans.length > 990) {
        throw new Error("CANOE_PROJECT contains too many .cfg files for dynamic stages");
    }
    for (const plan of configurationPlans) {
        if (plan.testCaseNames.length > 0) {
            publishCaseList(plan, plan.testCaseNames);
        }
    }
    // 首个工程提前核验，避免明知不兼容时仍启动 CANoe；后续工程到执行时再核验。
    canoe.validateProjectVersion(
        `${projectRootUri}/${configurationPlans[0].configuration}`);
    reportTypes = parseReportTypes(optionalRequirementText("CANOE_REPORT_TYPE"));
    task.info(`CANoe project plan source: ${project.source}`);
    task.info(`CANoe project plan contains ${configurationPlans.length} configuration(s)`);
    configurationPlans.forEach((entry, index) => {
        task.info(`CANoe project ${index + 1}: ${entry.configuration}`
            + (entry.testCaseNames.length > 0
                ? ` (test cases: ${entry.testCaseNames.join(", ")})` : ""));
    });
    debug(`prepare: completed (projects=${configurationPlans.length}, reports=${reportTypes.join(",")})`);
    task.progress(5);
}

export async function launch() {
    debug("launch: starting");
    const startMode = canoeStartMode();
    if (startMode.attachExisting) {
        debug("launch: using an existing CANoe process");
        task.info("Attaching to an existing CANoe process");
        await canoe.launch({
            attachExisting: true
        });
        return;
    }
    const executable = canoe.installedExecutable();
    debug(`launch: starting discovered CANoe ${canoe.version} executable: ${executable}`);
    debug(`launch: ${configurationPlans.length} project configuration(s) will be opened in order`);
    await canoe.launch({
        attachExisting: false,
        executable,
        clearTimeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS
    });
    debug(`launch: CANoe process started (pid=${canoe.process.pid})`);
}

export async function connect() {
    debug("connect: starting");
    debug(canoe.attached
        ? "connect: waiting for the existing CANoe Automation server"
        : "connect: activating the configured CANoe Automation server");
    await canoe.connect({
        attached: canoe.attached,
        timeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS
    });
    debug("connect: completed");
}

function prepareProjectExecution(index) {
    const plan = configurationPlans[index];
    if (plan === undefined) {
        throw new Error("Dynamic CANoe project stage refers to an unknown configuration");
    }
    configurationUri = `${projectRootUri}/${plan.configuration}`;
    currentReportPrefix = plan.reportPrefix;
    requestedTestCaseNames = plan.testCaseNames.slice();
    communicationModules = [];
    activeCommunicationModules = [];
    testConfiguration = null;
    testConfigurationReport = null;
    testUnits = null;
    results = [];
    testMode = "project";
    generatedReports = [];
    reportErrors = [];
    reportFileTracker = new ReportFileTracker();
    testStarted = false;
    executionCompleted = false;
    expectedResultCount = 0;
    selectedTestCases = [];
    projectTestSetupReady = false;
    activeTestTarget = null;
    lastCaseProgressAt = 0;
    activeProject = {
        Index: index + 1,
        Configuration: plan.configuration,
        TestCaseNames: plan.testCaseNames.slice(),
        Status: "running",
        Completed: false,
        ExpectedResultCount: 0,
        Results: [],
        ExecutionError: "",
        ReportErrors: [],
        Reports: [],
        Artifacts: [],
        ReportsCollected: false
    };
    projectOutcomes.push(activeProject);
}

function addProjectStage(index) {
    const plan = configurationPlans[index];
    if (plan === undefined) {
        throw new Error("Unable to add a dynamic stage for an unknown CANoe configuration");
    }
    task.addStage({
        stageId: plan.configId,
        name: configurationName(plan),
        exportName: "executeProject",
        timeoutMs: 86400000,
        arguments: [index]
    });
}

function isFatalProjectError(error) {
    return Boolean(error && error.canoeFatal)
        || isAutomationDisconnectFailure(error);
}

function appendProjectExecutionError(message) {
    if (activeProject === null || !message) {
        return;
    }
    const current = activeProject.ExecutionError;
    if (!current.split("; ").includes(message)) {
        activeProject.ExecutionError = current === ""
            ? message : `${current}; ${message}`;
    }
}

function updateProjectOutcome() {
    if (activeProject === null) {
        return;
    }
    // 失败类 Verdict 也是已完成的用例，工程执行状态只检查结果是否齐全及流程错误。
    activeProject.Completed = executionCompleted && expectedResultCount > 0
        && results.length === expectedResultCount;
    activeProject.ExpectedResultCount = expectedResultCount;
    activeProject.Results = results.map((result) => ({...result}));
    activeProject.ReportErrors = reportErrors.slice();
    activeProject.Reports = generatedReports.map((report) => ({
        Type: report.type,
        Uri: report.uri
    }));
    activeProject.Status = activeProject.Completed
            && activeProject.ExecutionError === ""
            && activeProject.ReportErrors.length === 0
        ? "passed" : "failed";
}

async function closeProjectResources() {
    let cleanupError = null;
    if (testStarted) {
        if (testConfiguration !== null) {
            try {
                testConfiguration.call("Stop");
            } catch (error) {
                try {
                    throwIfAutomationDisconnected(error);
                } catch (fatalError) {
                    cleanupError = fatalError;
                }
                if (cleanupError === null) {
                    cleanupError = error;
                    task.warning(`Unable to stop CANoe TestConfiguration: ${errorMessage(error)}`);
                }
            }
        }
        for (const module of activeCommunicationModules) {
            try {
                module.call("Stop");
            } catch (error) {
                try {
                    throwIfAutomationDisconnected(error);
                } catch (fatalError) {
                    cleanupError = fatalError;
                }
                if (cleanupError === null) {
                    cleanupError = error;
                    task.warning(`Unable to stop CANoe communication module: ${errorMessage(error)}`);
                }
            }
        }
    }
    activeTestTarget = null;
    try {
        const activeConfigurationUri = String(canoe.configurationUri || "");
        if (activeConfigurationUri.toLowerCase() === configurationUri.toLowerCase()) {
            try {
                await canoe.closeConfiguration({
                    timeoutMs: CANOE_MEASUREMENT_STOP_TIMEOUT_MS
                });
            } catch (error) {
                if (cleanupError === null || isFatalProjectError(error)) {
                    cleanupError = error;
                }
            }
        }
    } finally {
        release(testConfigurationReport);
        release(testUnits);
        release(testConfiguration);
        testConfiguration = null;
        testConfigurationReport = null;
        testUnits = null;
        communicationModules = [];
        activeCommunicationModules = [];
        testStarted = false;
        activeTestTarget = null;
    }
    if (cleanupError !== null) {
        throw cleanupError;
    }
}

export function beginExecution() {
    if (configurationPlans.length === 0) {
        throw new Error("No CANoe configurations are available to execute");
    }
    task.info(`Starting ${configurationPlans.length} CANoe configuration(s) in order`);
    addProjectStage(0);
    task.progress(10);
}

export async function executeProject(index) {
    if (!Number.isInteger(index) || index < 0 || index >= configurationPlans.length) {
        throw new Error("Dynamic CANoe project stage index is invalid");
    }
    prepareProjectExecution(index);
    const plan = configurationPlans[index];
    task.info(`Opening CANoe project ${index + 1}/${configurationPlans.length}: ${plan.configuration}`);
    let fatalError = null;
    try {
        canoe.validateProjectVersion(configurationUri);
        await configure();
        await startMeasurement();
        await execute();
        await collectCurrentProjectArtifacts();
    } catch (error) {
        appendProjectExecutionError(errorMessage(error));
        task.error(`CANoe project failed: ${plan.configuration}: ${errorMessage(error)}`);
        if (isFatalProjectError(error)) {
            fatalError = error;
        }
        try {
            await collectCurrentProjectArtifacts();
        } catch (reportError) {
            addReportError(`Unable to collect the current CANoe report: ${errorMessage(reportError)}`);
            if (isFatalProjectError(reportError)) {
                fatalError = fatalError || reportError;
            }
        }
    }

    try {
        await closeProjectResources();
    } catch (error) {
        appendProjectExecutionError(`Project cleanup failed: ${errorMessage(error)}`);
        if (isFatalProjectError(error)) {
            fatalError = fatalError || error;
        }
    }
    updateProjectOutcome();
    task.info(`CANoe project ${plan.configuration} finished with status ${activeProject.Status}`);
    if (fatalError !== null) {
        throw fatalError;
    }
    if (task.isCancelled()) {
        task.checkCancelled();
    }
    if (index + 1 < configurationPlans.length) {
        addProjectStage(index + 1);
    }
}

export function summarizeExecution() {
    updateProjectOutcome();
    publishExecutionSummary();
    const failures = projectOutcomes.filter((project) => project.Status !== "passed");
    if (failures.length > 0) {
        const reasons = failures.map((project) => {
            const reason = [project.ExecutionError, ...project.ReportErrors].filter(Boolean).join("; ")
                || `测试未完成，已获得 ${project.Results.length}/${project.ExpectedResultCount} 条用例判定`;
            const license = reason.includes("Function is only available with valid application license.")
                ? "CANoe 需要有效的应用许可证 · " : "";
            return project.Configuration + " · " + license + reason;
        });
        throw new Error("CANoe 工程执行失败\n" + reasons.join("\n"));
    }
    if (configurationPlans.length === 0 || projectOutcomes.length !== configurationPlans.length) {
        throw new Error("CANoe 工程执行失败，尚有工程未执行");
    }
    task.progress(100);
}

async function startMeasurement() {
    debug("startMeasurement: starting");
    await openConfiguration();
    const running = await canoe.ensureMeasurementStarted({
        readyTimeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS,
        startTimeoutMs: CANOE_MEASUREMENT_START_TIMEOUT_MS
    });
    if (running) {
        debug("startMeasurement: measurement is already running");
    }
    debug("startMeasurement: completed");
    task.progress(10);
}

async function configure() {
    debug(`configure: starting (mode=${testMode})`);
    await openConfiguration();
    await configureProjectTests();
    configureNativeReport({
        mode: testMode,
        requested: nativeReportRequested(),
        testConfigurationReport,
        format: nativeReportFormat(reportTypes),
        abortOnError: throwIfAutomationDisconnected
    });
    const reportFileBaseline = reportFileSnapshot();
    reportFileTracker = new ReportFileTracker(
        reportFileBaseline, CANOE_REPORT_STABLE_OBSERVATIONS);
    debug(`configure: completed (mode=${testMode})`);
    task.progress(15);
}

async function execute() {
    debug(`execute: starting (mode=${testMode}, expectedResults=${expectedResultCount})`);
    const timeout = DEFAULT_TEST_TIMEOUT_MS;
    if (selectedTestCases.length === 0) {
        throw new Error("No CANoe test cases have been configured");
    }
    for (const item of selectedTestCases) {
        taskCase.start(item.nodeId, {configId: currentPlan().configId});
    }
    if (testMode === "communication") {
        if (activeCommunicationModules.length === 0) {
            throw new Error("No CANoe communication test modules have been configured");
        }
        for (const module of activeCommunicationModules) {
            task.checkpoint();
            const moduleName = String(optionalProperty(module, "Name") || "");
            const expectedModuleResultCount = selectedTestCases.filter((item) =>
                item.testUnit === moduleName).length;
            debug("execute: starting communication test module");
            configureModuleExecution(module);
            lastCaseProgressAt = Date.now();
            module.call("Start");
            activeTestTarget = module;
            testStarted = true;
            await wait.until(() => {
                const pending = objectRunning(module, true)
                    || completedCaseCount(moduleName) < expectedModuleResultCount;
                recordCompletedResults(collectVerdicts());
                task.progress(Math.min(90, 20 + results.length * 5));
                return !pending;
            }, {
                timeoutMs: timeout,
                progress: () => results.length,
                description: "CANoe communication test module to finish",
                isReady: (value) => value === true
            });
            recordCompletedResults(collectVerdicts());
            activeTestTarget = null;
        }
    } else {
        if (testConfiguration === null) {
            throw new Error("CANoe TestConfiguration has not been configured");
        }
        debug("execute: calling TestConfiguration.Start");
        testConfiguration.call("Start");
        activeTestTarget = testConfiguration;
        testStarted = true;
        lastCaseProgressAt = Date.now();
        await wait.until(() => {
            const pending = moduleRunning() || results.length < expectedResultCount;
            recordCompletedResults(collectVerdicts());
            const progress = results.length === 0
                ? 20 : Math.min(90, 20 + results.length * 5);
            task.progress(progress);
            return !pending;
        }, {
            timeoutMs: timeout,
            progress: () => results.length,
            description: "CANoe TestConfiguration to finish",
            isReady: (value) => value === true
        });
    }
    activeTestTarget = null;
    executionCompleted = true;
    recordCompletedResults(collectVerdicts());
    debug(`execute: completed (results=${results.length})`);
    task.progress(95);
}

export function reportMediaType(type) {
    if (type === REPORT_TYPE_XML) {
        return "application/xml";
    }
    if (type === REPORT_TYPE_HTML) {
        return "text/html";
    }
    if (type === REPORT_TYPE_PDF) {
        return "application/pdf";
    }
    return "application/octet-stream";
}

// 报告类型与同类型序号组成 ASCII 实例名，宿主再拼成 CANOE_REPORT.<实例>。
export function reportPublicationInstance(type, count) {
    return count === 1 ? type : `${type}-${count}`;
}

/*
 * 以 CANOE_REPORT 槽位发布报告。instance 只含报告类型与序号，
 * 由宿主派生产物标识；不再在脚本里拼接带冒号的 ID。
 */
function publishArtifact(source, relative, slot, instance, mediaType, group) {
    const destination = `artifact://canoe-test/${relative}`;
    if (publishedArtifactUris.includes(destination)) {
        if (activeProject !== null
                && !activeProject.Artifacts.includes(destination)) {
            activeProject.Artifacts.push(destination);
        }
        return false;
    }
    fs.copy(source, destination, true);
    task.publish(slot, destination, baseName(relative), mediaType, group,
                 instance);
    publishedArtifactUris.push(destination);
    if (activeProject !== null) {
        activeProject.Artifacts.push(destination);
    }
    return true;
}

function publishSelectedReports() {
    for (const report of generatedReports) {
        if (!fs.exists(report.uri)) {
            addReportError(`Requested CANoe ${report.type} report is missing`);
            continue;
        }
        try {
            const sourceRelative = relativePath(projectRootUri, report.uri);
            // 保留工程内相对目录，避免不同模块的同名报告互相覆盖。
            const relative = `reports/${currentReportPrefix}/${sourceRelative}`;
            const count = (publicationTypeCounts[report.type] || 0) + 1;
            const instance = reportPublicationInstance(report.type, count);
            // 分组路径固定为「工程/报告类型」，界面据此逐级归类产物。
            const group = `${currentReportPrefix}/${String(report.type).toLowerCase()}`;
            if (publishArtifact(report.uri, relative, "CANOE_REPORT", instance,
                                reportMediaType(report.type), group)) {
                publicationTypeCounts[report.type] = count;
            }
        } catch (error) {
            addReportError(`Unable to publish CANoe ${report.type} report: ${errorMessage(error)}`);
        }
    }
}

// 组合工程内稳定的用例编号：带上工程序号，避免不同工程内同名用例互相覆盖。
function structuredCaseId(projectIndex, result) {
    const unit = String(result.testUnit === undefined
        || result.testUnit === null ? "" : result.testUnit);
    const id = String(result.id === undefined || result.id === null
        ? "" : result.id);
    const composed = `P${projectIndex + 1}/`
        + (unit === "" ? "" : `${unit}/`) + id;
    // caseId 契约上限为 256 字符，超长时保留仍可定位的前缀。
    return composed.length <= 256 ? composed : composed.substring(0, 256);
}

/*
 * 收尾阶段把逐用例 Verdict 与工程级统计通过 task.reportResult 上报宿主。
 * 宿主据此生成 TASK_RESULT 的 summary 与 TASK_RESULT_CASES 明细；没有执行任何
 * 用例时保持静默，绝不把“未执行”伪造成“全部通过”。
 */
function reportStructuredResults() {
    if (structuredResultsReported) {
        return;
    }
    structuredResultsReported = true;
    let total = 0;
    let passed = 0;
    let failed = 0;
    const cases = [];
    projectOutcomes.forEach((project, projectIndex) => {
        for (const result of project.Results) {
            ++total;
            if (result.passed) {
                ++passed;
            } else {
                ++failed;
            }
            const id = String(result.id === undefined || result.id === null
                ? "" : result.id);
            if (id === "") {
                continue;
            }
            cases.push({
                caseId: result.nodeId || structuredCaseId(projectIndex, result),
                name: String(result.name === undefined
                    || result.name === null || result.name === ""
                    ? id : result.name),
                result: result.passed ? "passed" : "failed",
                durationMs: 0,
                message: String(result.verdict === undefined
                    || result.verdict === null ? "" : result.verdict)
            });
        }
    });
    if (total === 0) {
        return;
    }
    try {
        task.reportResult({total, passed, failed, cases});
    } catch (error) {
        task.warning(`Unable to report CANoe case results: ${errorMessage(error)}`);
    }
}

function publishExecutionSummary() {
    if (summaryPublished) {
        return;
    }
    const summaryUri = "artifact://canoe-test/execution-result.json";
    const completed = configurationPlans.length > 0
        && projectOutcomes.length === configurationPlans.length
        && projectOutcomes.every((project) => project.Completed);
    const allResults = projectOutcomes.flatMap((project) => project.Results);
    const passed = completed
        && projectOutcomes.every((project) => project.Status === "passed")
        && allResults.every((result) => result.passed);
    const allReportErrors = projectOutcomes.flatMap((project) => project.ReportErrors);
    const executionErrors = projectOutcomes
        .map((project) => project.ExecutionError)
        .filter((message) => message !== "");
    fs.writeText(summaryUri, JSON.stringify({
        TaskId: task.id(),
        Completed: completed,
        Passed: passed,
        ProjectCount: configurationPlans.length,
        StartedProjectCount: projectOutcomes.length,
        CompletedProjectCount: projectOutcomes.filter((project) => project.Completed).length,
        Results: allResults,
        Projects: projectOutcomes,
        ExecutionErrors: executionErrors,
        ReportErrors: allReportErrors
    }, null, 2), true);
    task.publish("CANOE_EXECUTION_RESULT", summaryUri,
                 "CANoe execution result", "application/json", "");
    summaryPublished = true;
}

async function collectCurrentProjectArtifacts() {
    if (activeProject === null || activeProject.ReportsCollected) {
        return;
    }
    debug(`collectCurrentProjectArtifacts: starting (${activeProject.Configuration})`);
    if (testStarted && !executionCompleted) {
        appendProjectExecutionError("CANoe execution was interrupted before all test cases completed");
        try {
            if (activeTestTarget !== null) {
                activeTestTarget.call("Stop");
                activeTestTarget = null;
            }
            recordCompletedResults(collectVerdicts());
        } catch (error) {
            throwIfAutomationDisconnected(error);
            addReportError(`Unable to finalize interrupted CANoe execution: ${errorMessage(error)}`);
        }
    }
    if (testStarted) {
        try {
            await generateSelectedReports({
                ignoreCancellation: task.isCancelled(),
                // 中断或取消时测试不会自行结束，直接停止测量让 CANoe 写出部分报告。
                flushImmediately: !executionCompleted || task.isCancelled()
            });
        } catch (error) {
            throwIfAutomationDisconnected(error);
            if (task.isCancelled()) {
                throw error;
            }
            addReportError(`CANoe report generation failed: ${errorMessage(error)}`);
        }
    } else {
        debug("collectCurrentProjectArtifacts: test did not start; no report is expected");
    }
    publishSelectedReports();
    activeProject.ReportsCollected = true;
    activeProject.ReportErrors = reportErrors.slice();
    activeProject.Reports = generatedReports.map((report) => ({
        Type: report.type,
        Uri: report.uri
    }));
    updateProjectOutcome();
    debug(`collectCurrentProjectArtifacts: completed (reports=${generatedReports.length})`);
}

export async function collectArtifacts() {
    debug("collectArtifacts: starting");
    if (activeProject !== null && !activeProject.ReportsCollected) {
        try {
            await collectCurrentProjectArtifacts();
        } catch (error) {
            appendProjectExecutionError(`Final report collection failed: ${errorMessage(error)}`);
            addReportError(errorMessage(error));
            updateProjectOutcome();
            task.warning(`Unable to collect final CANoe report: ${errorMessage(error)}`);
        }
    }
    updateProjectOutcome();
    try {
        publishExecutionSummary();
    } catch (error) {
        task.warning(`Unable to publish CANoe execution summary: ${errorMessage(error)}`);
    }
    reportStructuredResults();
    task.progress(100);
    debug(`collectArtifacts: completed (projects=${projectOutcomes.length})`);
}

export async function cleanup() {
    debug(`cleanup: starting (measurementRunning=${canoe.measurementRunning}, testStarted=${testStarted}, launchedByTask=${canoe.ownsProcess})`);
    try {
        if (testStarted) {
            if (testConfiguration !== null) {
                try {
                    debug("cleanup: calling TestConfiguration.Stop");
                    testConfiguration.call("Stop");
                } catch (error) {
                    task.warning(`Unable to stop CANoe TestConfiguration: ${errorMessage(error)}`);
                }
            }
            for (const module of activeCommunicationModules) {
                try {
                    debug("cleanup: stopping communication test module");
                    module.call("Stop");
                } catch (error) {
                    task.warning(`Unable to stop CANoe communication module: ${errorMessage(error)}`);
                }
            }
        }
    } catch (error) {
        task.warning(`Unable to stop CANoe test execution: ${errorMessage(error)}`);
    }
    try {
        await canoe.close({
            quit: canoe.ownsProcess || Boolean(task.option("QuitAttachedInstance", false))
        });
    } finally {
        release(testConfigurationReport);
        release(testUnits);
        release(testConfiguration);
        testConfiguration = null;
        testConfigurationReport = null;
        testUnits = null;
        communicationModules = [];
        activeCommunicationModules = [];
        requestedTestCaseNames = [];
        results = [];
        reportTypes = [];
        generatedReports = [];
        reportErrors = [];
        reportFileTracker = new ReportFileTracker();
        publishedArtifactUris = [];
        testMode = "";
        projectRootUri = "";
        configurationUri = "";
        configurationPlans = [];
        activeProject = null;
        projectOutcomes = [];
        summaryPublished = false;
        structuredResultsReported = false;
        currentReportPrefix = "";
        publicationTypeCounts = {};
        expectedResultCount = 0;
        selectedTestCases = [];
        testStarted = false;
        projectTestSetupReady = false;
        debug("cleanup: completed");
    }
}
