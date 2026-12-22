import { CaseResults } from "@atech/utils/results.js";
import { progressInRange } from "@atech/utils/progress.js";
import { requiredChoices } from "@atech/utils/input.js";
import * as fs from "@atech/fs";
import * as task from "@atech/task";

import {
    cleanupConnector,
    ensureVcareaProcessRunning,
    executorManagerRunning,
    launchVcarea,
    readConnectorMqttConfiguration,
} from "./vcarea/connector.js";
import {
    TOPICS,
    connectEaApi,
    configureProjectConfiguration,
    configureBroker,
    disconnect,
    initializeProtocol,
    isConnected,
    isEnvironmentNotRunningError,
    reportEventCount,
    reportEventsSince,
    request,
    requestCleanup,
    resetProtocol,
    waitForProjectConfigurations,
    waitForProjectPlans,
    waitForPlanStop,
    watchPlanExecutor,
} from "./vcarea/protocol.js";
import { downloadReport } from "./vcarea/report.js";
import * as taskCase from "@atech/task/case";
import { executionCaseNodeIds, executionNodes } from "@atech/utils/cases.js";
import { openProjectRoot, planIndex } from "./vcarea/selection.js";

// 导出名称与阶段切分保持和 CANoe 测试适配器一致：prepare、launch、
// readMqttConfig、connect、configure、startMeasurement、execute、
// collectArtifacts、cleanup。

const PROJECT_ROOT_URI = "workspace://vcarea-test/project";
const RESULT_ARTIFACT_URI = "artifact://vcarea-test/execution-result.json";
const SUPPORTED_REPORT_TYPES = ["html", "pdf", "xlsx", "zip"];

// 以下仅为固定等待/轮询间隔，不是超时限制；相关等待持续到条件满足或任务取消。
const DEFAULT_PROJECT_READY_PROBE_INTERVAL_MS = 500;
const DEFAULT_ENVIRONMENT_SETTLE_MS = 1000;

/**
 * 报告渲染完成后出现在报告目录中的旧版格式后缀。
 *
 * 实测 VCarEA 在执行停止后异步渲染报告目录：`data/vcar_ea_data_report.db`
 * 先落盘，约 2~3 秒后 `<报告名>.html`、`<报告名>.pdf`、`<报告名>.xlsx`
 * 才写入；渲染完成前调用报告下载接口只能得到仅含数据库的 ZIP。
 */
const NATIVE_REPORT_FORMATS = ["html", "pdf", "xlsx"];
const REPORT_RENDER_PROBE_INTERVAL_MS = 500;

// 仅原地执行保留工程既有文件的状态，避免把同名旧报告计入本次执行。
let reportBaseline = null;
let projectRootUri = "";
let projectFileUri = "";
let projectPath = "";
let launchedPid = null;
let configuredWorkDirectory = "";
let deviceConfigurationPath = "";
let projectOpened = false;
let projectReady = false;
let environmentStarted = false;
let activePlanPath = "";
let activePlanMayBeOpen = false;
let activePlanExecuting = false;
let testConfigurationPath = "";
let testbenchConfigurationPath = "";
let requestedPlans = [];
let selectedPlans = [];
let reportTypes = [];
let caseResults = new CaseResults();
let executionResults = [];
let reportDownloads = [];
let collectionErrors = [];
let resultsPublished = false;
let activeExecutionResult = null;
let activeEventStart = 0;

// EA 协议没有原地暂停。仅在就绪查询、阶段边界和已结束的 Plan 之后设置检查点。
task.setPauseHandlers(() => {}, () => {});
/**
 * 工程文件清单与扩展名索引缓存。
 *
 * VCarEA 工程可能包含大量执行文件与报告产物，而 `fs.list` 每次都会递归遍历
 * 整个工程目录并为每个条目做一次文件系统查询；逐条路径解析再枚举一次会把
 * 配置阶段拖到分钟级，因此全工程只枚举一次，再按扩展名缓存归一化索引。
 * 工程目录在任务内只读，缓存不需要失效。
 */
const projectFileCache = new Map();
let projectEntryCache = null;

function optionBoolean(name, fallback) {
    const value = task.option(name, fallback);
    if (typeof value === "boolean") {
        return value;
    }
    const normalized = String(value).trim().toLowerCase();
    if (normalized === "true") {
        return true;
    }
    if (normalized === "false") {
        return false;
    }
    throw new Error(`${name} 必须是 true 或 false`);
}

function optionalDevice(key) {
    try {
        const value = task.device(key);
        return value === undefined || value === null ? "" : String(value).trim();
    } catch (_) {
        return "";
    }
}

function baseName(path) {
    const parts = String(path).replace(/\\/g, "/").split("/");
    return parts[parts.length - 1];
}

function fileStem(path) {
    return baseName(path).replace(/\.[^.]+$/, "");
}

function normalizedMatchPath(value) {
    return String(value === undefined || value === null ? "" : value)
        .trim().replace(/^file:\/\//i, "").replace(/\\/g, "/")
        .replace(/^\.\//, "").replace(/\/+$/g, "").toLowerCase();
}

function isAbsoluteNativePath(value) {
    const path = String(value || "");
    return path.startsWith("/") || path.startsWith("\\\\")
        || /^[A-Za-z]:[\\/]/.test(path);
}

function parseReportTypes() {
    const selected = requiredChoices("VCAR_EA_REPORT_TYPE", SUPPORTED_REPORT_TYPES,
        value => value.toLowerCase());
    const legacyFormats = selected.filter((type) => type !== "zip");
    if (legacyFormats.length > 0) {
        // 接口固定推送 ZIP（实测内含 html/pdf/xlsx），旧版格式将从 ZIP 中提取。
        task.info(
            `报告格式 ${legacyFormats.join("、")} 将从 VCarEA ZIP 报告中提取，`
            + "ZIP 本体一并保留为产物");
    }
    return selected;
}

/**
 * 工程文件清单（按扩展名缓存）。
 *
 * 返回候选数组与两张归一化路径索引：候选数组用于名称回退匹配，索引表用于
 * 路径精确匹配，避免逐条路径扫描整个清单。
 *
 * VCarEA 工程可能包含大量执行文件与报告产物，而 `fs.list` 每次都会递归遍历
 * 整个工程目录并为每个条目做一次文件系统查询；这里复用全工程枚举结果，
 * 再缓存当前扩展名的索引。工程目录在任务内只读，缓存不需要失效。
 */
function projectInventory(extension) {
    const suffix = extension.toLowerCase();
    let inventory = projectFileCache.get(suffix);
    if (inventory === undefined) {
        const candidates = [];
        const byNativePath = new Map();
        const byRelativePath = new Map();
        if (projectEntryCache === null) {
            projectEntryCache = fs.list(projectRootUri, true);
        }
        for (const entry of projectEntryCache) {
            if (entry.type !== "file"
                    || !entry.name.toLowerCase().endsWith(suffix)) {
                continue;
            }
            const nativePath = fs.nativePath(entry.uri);
            const candidate = {
                entry,
                nativePath,
                native: normalizedMatchPath(nativePath),
                relative: normalizedMatchPath(
                    projectRelativePath(entry.uri)),
            };
            candidates.push(candidate);
            appendInventoryIndex(byNativePath, candidate.native, candidate);
            appendInventoryIndex(byRelativePath, candidate.relative, candidate);
        }
        inventory = {candidates, byNativePath, byRelativePath};
        projectFileCache.set(suffix, inventory);
    }
    return inventory;
}

function appendInventoryIndex(index, key, candidate) {
    const bucket = index.get(key);
    if (bucket === undefined) {
        index.set(key, [candidate]);
        return;
    }
    bucket.push(candidate);
}

function projectFiles(extension) {
    return projectInventory(extension).candidates
        .map((candidate) => candidate.entry);
}

function requireSingleProjectFile() {
    const projects = projectFiles(".hlt");
    if (projects.length === 0) {
        throw new Error("VCarEA 工程目录中未找到 .hlt 工程文件");
    }
    if (projects.length > 1) {
        throw new Error(
            `VCarEA 工程目录中存在 ${projects.length} 个 .hlt 文件，无法确定要执行的工程`);
    }
    return projects[0].uri;
}

function resetExecutionState() {
    reportBaseline = null;
    projectRootUri = "";
    projectFileUri = "";
    projectPath = "";
    launchedPid = null;
    configuredWorkDirectory = "";
    deviceConfigurationPath = "";
    projectOpened = false;
    projectReady = false;
    environmentStarted = false;
    activePlanPath = "";
    activePlanMayBeOpen = false;
    activePlanExecuting = false;
    testConfigurationPath = "";
    testbenchConfigurationPath = "";
    requestedPlans = [];
    selectedPlans = [];
    reportTypes = [];
    caseResults = new CaseResults();
    executionResults = [];
    reportDownloads = [];
    collectionErrors = [];
    resultsPublished = false;
    activeExecutionResult = null;
    activeEventStart = 0;
    projectFileCache.clear();
    projectEntryCache = null;
}

function requirePrepared() {
    if (projectPath === "" || projectRootUri === "") {
        throw new Error("VCarEA 测试工程尚未准备");
    }
}

function projectRelativePath(uri) {
    const prefix = `${projectRootUri.replace(/\/$/, "")}/`;
    return String(uri).startsWith(prefix)
        ? String(uri).substring(prefix.length) : "";
}

// 报告由 VCarEA 写入工程内的子目录。原地执行交给宿主核对真实路径和挂载边界。
function projectUriForNativePath(nativePath) {
    const raw = String(nativePath || "").trim();
    if (raw === "" || projectRootUri === "") return "";
    if (reportBaseline !== null) {
        const uri = fs.uriWithin(projectRootUri, raw);
        return uri === projectRootUri ? "" : uri;
    }
    const root = String(fs.nativePath(projectRootUri) || "").trim();
    if (root === "") {
        return "";
    }
    const slashed = (value) => value.replace(/^file:\/\//i, "")
        .replace(/\\/g, "/").replace(/\/+$/g, "");
    const target = slashed(raw);
    const base = slashed(root);
    if (target.toLowerCase() === base.toLowerCase()) {
        return projectRootUri;
    }
    if (!target.toLowerCase().startsWith(`${base.toLowerCase()}/`)) {
        return "";
    }
    return `${projectRootUri}/${target.substring(base.length + 1)}`;
}

function isCurrentReportFile(entry) {
    if (reportBaseline === null) return true;
    const old = reportBaseline.get(entry.uri.toLowerCase());
    if (!old || entry.size !== old.size) return true;
    return ["modifiedAt", "createdAt"].some(key => {
        const before = old[key];
        const after = entry[key];
        return before != null && after != null && before.valueOf() !== after.valueOf();
    });
}

/**
 * 将项目清单返回的相对或绝对路径解析为工程清单中的候选条目。
 *
 * 路径归一化仅用于比较；返回的条目来自文件系统枚举，保留 VCarEA 工程树
 * 登记的真实大小写。VCarEA 在 Windows 上也会按路径字符串区分大小写。
 */
function resolveInventoryCandidate(path, extension) {
    const raw = String(path || "").trim();
    if (raw === "") {
        throw new Error(`VCarEA 返回了空的 ${extension} 路径`);
    }

    const target = normalizedMatchPath(raw);
    const root = normalizedMatchPath(fs.nativePath(projectRootUri));
    let relativeTarget = target;
    if (isAbsoluteNativePath(raw) && target.startsWith(`${root}/`)) {
        relativeTarget = target.substring(root.length + 1);
    }

    const inventory = projectInventory(extension);
    const exactMatches = [];
    for (const candidate of inventory.byNativePath.get(target) || []) {
        exactMatches.push(candidate);
    }
    for (const candidate of inventory.byRelativePath.get(relativeTarget) || []) {
        if (!exactMatches.includes(candidate)) {
            exactMatches.push(candidate);
        }
    }
    if (exactMatches.length === 1) {
        return exactMatches[0];
    }
    if (exactMatches.length > 1) {
        throw new Error(`项目路径 [${raw}] 匹配到多个本地文件`);
    }

    const targetName = baseName(relativeTarget);
    const matches = inventory.candidates.filter((candidate) =>
        candidate.relative.endsWith(`/${relativeTarget}`)
        || relativeTarget.endsWith(`/${candidate.relative}`)
        || baseName(candidate.relative) === targetName);
    if (matches.length === 1) {
        return matches[0];
    }
    if (matches.length > 1) {
        throw new Error(`项目路径 [${raw}] 匹配到多个本地文件`);
    }
    throw new Error(`无法在任务工程目录中解析 VCarEA 路径 [${raw}]`);
}

/** 解析工程内路径，返回文件系统枚举得到的文件 URI。 */
export function resolveInventoryUri(path, extension) {
    return resolveInventoryCandidate(path, extension).entry.uri;
}

function inventoryPaths(entries, extension) {
    const paths = [];
    const seenNativePaths = new Set();
    for (const entry of entries) {
        if (!entry || typeof entry !== "object") {
            continue;
        }
        const path = String(entry.Path || "").trim();
        if (path === "" || !path.toLowerCase().endsWith(extension)) {
            continue;
        }
        const candidate = resolveInventoryCandidate(path, extension);
        if (seenNativePaths.has(candidate.native)) {
            continue;
        }
        seenNativePaths.add(candidate.native);
        paths.push({
            Path: path,
            Uri: candidate.entry.uri,
            NativePath: candidate.nativePath,
            RelativePath: projectRelativePath(candidate.entry.uri),
            Name: baseName(path),
        });
    }
    return paths;
}

function localProjectPaths(extension) {
    return projectInventory(extension).candidates.map((candidate) => ({
        Path: projectRelativePath(candidate.entry.uri),
        Uri: candidate.entry.uri,
        NativePath: candidate.nativePath,
        Name: candidate.entry.name,
    }));
}

function responseArray(response, field) {
    const value = field === ""
        ? response.Data : response.Data && response.Data[field];
    return Array.isArray(value) ? value : [];
}

function chooseConfiguration(entries, extension, description) {
    const paths = inventoryPaths(entries, extension);
    const available = paths.length > 0 ? paths : localProjectPaths(extension);
    if (available.length === 0) {
        throw new Error(`VCarEA 工程缺少${description}（${extension}）`);
    }
    if (available.length > 1) {
        // TODO: 接口文档未定义多份同类配置的选择规则，暂选择接口返回顺序中的第一份。
        task.warning(
            `发现 ${available.length} 份${description}，暂选择第一份：${available[0].Path}`);
    }
    return available[0];
}

function selectPlans(entries) {
    const available = inventoryPaths(entries, ".plan");
    if (available.length === 0) {
        const localPlans = localProjectPaths(".plan");
        if (localPlans.length > 0) {
            throw new Error(
                `任务工程中存在 ${localPlans.length} 个 .plan 文件，`
                + "但 VCarEA 工程树未返回可执行 Plan");
        }
        throw new Error("VCarEA 工程中没有可执行的 Plan");
    }
    const plans = planIndex(available.map(item => item.RelativePath));
    const byPath = new Map(available.map(item => [item.RelativePath, item]));
    const selected = plans.resolve(requestedPlans);
    const paths = new Set(selected.map(item => JSON.stringify(item.casePath)));
    const nodes = executionNodes(plans.tree.nodes, paths);
    const nodeIds = executionCaseNodeIds(nodes);
    if (nodeIds.length !== selected.length) {
        throw new Error("VCarEA Plan 名称路径无法对应执行列表");
    }
    taskCase.publish({
        configId: "vcarea", name: "VCarEA",
        nodes
    });
    return selected.map((item, index) => ({ ...byPath.get(item.path),
        nodeId: nodeIds[index], casePath: item.casePath }));
}

function updateVariables() {
    const value = task.option("UpdateVariables", null);
    if (value === null || value === undefined || value === "") {
        return null;
    }
    if (!Array.isArray(value)) {
        throw new Error("UpdateVariables 必须是数组");
    }
    return value.map((entry, index) => {
        if (entry === null || typeof entry !== "object"
                || String(entry.VariableName || "").trim() === "") {
            throw new Error(`UpdateVariables[${index}] 缺少 VariableName`);
        }
        const valueMode = Number(entry.ValueMode === undefined
            ? 0 : entry.ValueMode);
        if (valueMode !== 0 && valueMode !== 1) {
            throw new Error(`UpdateVariables[${index}].ValueMode 只能是 0 或 1`);
        }
        return {
            VariableName: String(entry.VariableName),
            Value: entry.Value === undefined ? "" : entry.Value,
            ValueMode: valueMode,
        };
    });
}

function numericFailureCount(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
}

function evaluatePlanStatus(events) {
    let observedVerdict = false;
    let failed = false;
    for (const event of events) {
        const data = event && event.Data && typeof event.Data === "object"
            ? event.Data : {};
        if (event.Topic.endsWith("Step/Stop")
                && typeof data.IsPass === "boolean") {
            observedVerdict = true;
            failed = failed || !data.IsPass;
        }
        if (event.Topic.endsWith("/Stop")) {
            const counts = [
                data.PlanFailCount,
                data.CaseFailCount,
                data.StepFailCount,
            ];
            if (counts.some((value) => numericFailureCount(value) > 0)) {
                observedVerdict = true;
                failed = true;
            } else if (counts.some((value) => Number.isFinite(Number(value)))) {
                observedVerdict = true;
            }
        }
    }
    if (failed) {
        return "failed";
    }
    return observedVerdict ? "passed" : "completed";
}

function executionRequestData(planPath) {
    // 文档明确 ProjectPath、TCF、TBF 三个路径仅 Linux 版本需要；当前清单
    // 启动 Windows VCarEA，因此不向 Windows 服务发送这些可选字段。
    return {
        OperationType: 0,
        PlanPath: planPath,
        UpdateVariables: updateVariables(),
    };
}

function stopActivePlan() {
    if (!activePlanExecuting || activePlanPath === "" || !isConnected()) {
        return;
    }
    const response = requestCleanup(
        TOPICS.planExecuteRequest,
        TOPICS.planExecuteResponse,
        {OperationType: 1, PlanPath: activePlanPath});
    activePlanExecuting = false;
    return response;
}

function closeActivePlan(send = request) {
    if (!activePlanMayBeOpen || activePlanPath === "" || !isConnected()) {
        return;
    }
    send(
        TOPICS.planOperationRequest,
        TOPICS.planOperationResponse,
        {OperationType: 1, PlanPath: activePlanPath});
    activePlanMayBeOpen = false;
    activePlanExecuting = false;
    activePlanPath = "";
}
function addCollectionError(message) {
    const text = String(message || "").trim();
    if (text !== "" && !collectionErrors.includes(text)) {
        collectionErrors.push(text);
    }
}

function overallStatus() {
    if (executionResults.length === 0) {
        return "not_started";
    }
    if (executionResults.some((result) => result.Status === "interrupted")) {
        return "interrupted";
    }
    if (executionResults.some((result) => result.Status === "failed")) {
        return "failed";
    }
    if (executionResults.length > 0
            && executionResults.every((result) => result.Status === "passed")) {
        return "passed";
    }
    return "completed";
}

function publishExecutionSummary() {
    const summary = {
        TaskId: task.id(),
        ProjectPath: projectPath,
        Configurations: {
            TestConfigurationPath: testConfigurationPath,
            TestbenchConfigurationPath: testbenchConfigurationPath,
        },
        LegacyDeviceProperties: {
            WorkDirectory: configuredWorkDirectory,
            DeviceConfigurationPath: deviceConfigurationPath,
        },
        RequestedPlans: requestedPlans,
        ReportTypes: reportTypes,
        NativeReportType: "zip",
        Status: overallStatus(),
        Plans: executionResults,
        Reports: reportDownloads,
        CollectionErrors: collectionErrors,
    };
    fs.writeText(RESULT_ARTIFACT_URI, `${JSON.stringify(summary, null, 2)}\n`);
    task.publish(
        "VCAREA_EXECUTION_RESULT",
        RESULT_ARTIFACT_URI,
        "VCarEA 执行结果",
        "application/json",
        "");
}

function publishResults() {
    publishExecutionSummary();
    if (caseResults.summary.total) task.reportResult(caseResults.summary);
    resultsPublished = true;
}

// 1.8.4 的执行应答与报告器分别生成时间戳，末四位可能不同。
// 只核对同一工程目录、同一计划的候选，用 HTML 顶层运行 ID 消除歧义。
function renderedSibling(reportPath, events) {
    const run = events.find(event => event.Topic.endsWith("/Run/Stop"));
    const id = run?.Data?.ID || events.find(event => event.Data?.RunID)?.Data.RunID;
    const match = /^(.*[\\/])([^\\/]+_)\d{4}-\d{2}-\d{2}_\d{10}$/.exec(reportPath);
    if (!match || !/^[a-f0-9-]{36}$/i.test(id || "")) return "";
    const parent = projectUriForNativePath(match[1].slice(0, -1));
    if (!parent) return "";
    const matches = [];
    for (const dir of fs.list(parent, false)) {
        if (dir.type !== "directory" || !dir.name.startsWith(match[2])
            || !/^\d{4}-\d{2}-\d{2}_\d{10}$/.test(dir.name.slice(match[2].length))) continue;
        const html = fs.list(dir.uri, false).find(file => file.type === "file"
            && file.name === dir.name + ".html" && isCurrentReportFile(file));
        if (html && fs.readText(html.uri).includes('var ReportData=[{"id":"' + id + '"')) {
            matches.push(fs.nativePath(dir.uri));
        }
    }
    return matches.length === 1 ? matches[0] : "";
}

/**
 * 等待 VCarEA 渲染完成报告目录。
 *
 * 实测执行停止后报告目录先写入数据库文件，约 2~3 秒后 html/pdf/xlsx
 * 才渲染完成；在此之前下载报告只能得到仅含数据库的 ZIP（2026-09-24 实测
 * 5359 字节，而完整报告为 609889 字节）。这里按固定间隔轮询工程目录中的
 * 报告目录，直到请求的格式文件全部出现再下载；仅请求 ZIP 时等待完整的
 * 三种旧版格式。不设总等待时限，任务取消可中断等待。
 *
 * @returns {boolean} 是否满足下载前置条件。
 */
export function waitForReportRendered(reportPath, result = null) {
    const requested = reportTypes.filter((type) => type !== "zip");
    const needed = requested.length > 0 ? requested : NATIVE_REPORT_FORMATS;
    let lastLog = task.monotonicMs();
    while (true) {
        task.checkCancelled();
        let pending = "报告目录尚未生成";
        try {
            if (result && !result.OriginalReportPath) {
                const actual = renderedSibling(reportPath, result.ReportEvents);
                if (actual && actual !== reportPath) {
                    result.OriginalReportPath = reportPath;
                    result.ReportPath = reportPath = actual;
                    task.info("已按运行 ID 核对实际报告目录：" + actual);
                }
            }
            const directoryUri = projectUriForNativePath(reportPath);
            if (!directoryUri) {
                task.warning(`报告路径 [${reportPath}] 不在任务工程子目录内`);
                return false;
            }
            const files = fs.list(directoryUri, true).filter(entry => entry.type === "file");
            // 厂商会打包整个目录，不能把上次运行遗留的文件当作本次产物。
            if (files.every(isCurrentReportFile)) {
                const names = files.map(entry => entry.name.toLowerCase());
                const missing = needed.filter(format => !names.some(name => name.endsWith("." + format)));
                if (missing.length === 0) return true;
                pending = "尚缺 " + missing.join("、");
            } else {
                pending = "目录仍含历史文件";
            }
        } catch (error) {
            task.checkCancelled();
            if (error.code !== "NOT_FOUND") {
                task.warning(`报告路径 [${reportPath}] 无法访问：${error.message}`);
                return false;
            }
        }
        if (task.monotonicMs() - lastLog >= 10000) {
            ensureVcareaProcessRunning();
            task.info(`等待 VCarEA 渲染报告 [${reportPath}]，${pending}`);
            lastLog = task.monotonicMs();
        }
        task.sleep(REPORT_RENDER_PROBE_INTERVAL_MS);
    }
}

/** 阶段 1：打开工程目录或解压 ZIP，解析测试计划选择及报告格式。 */
export function prepare(projectPackage) {
    resetExecutionState();
    resetProtocol();
    if (typeof projectPackage !== "string" || projectPackage.trim() === "") {
        throw new Error("VCAR_EA_PROJECT 必须传入 VCarEA 工程目录或 ZIP");
    }
    const source = projectPackage.trim();
    if (!fs.exists(source)) {
        throw new Error("VCAR_EA_PROJECT 指向的工程不存在");
    }
    projectRootUri = openProjectRoot(source, PROJECT_ROOT_URI);
    projectFileUri = requireSingleProjectFile();
    if (projectRootUri === source) {
        reportBaseline = new Map(projectEntryCache
            .filter(entry => entry.type === "file")
            .map(entry => [entry.uri.toLowerCase(), entry]));
    }
    projectPath = fs.nativePath(projectFileUri);
    const planFiles = projectFiles(".plan");
    if (planFiles.length === 0) {
        throw new Error("VCarEA 工程目录中未找到 .plan 测试计划文件");
    }
    requestedPlans = task.input("TEST_PLAN_PATHS") ?? null;
    planIndex(planFiles.map(entry => projectRelativePath(entry.uri))).resolve(requestedPlans);
    reportTypes = parseReportTypes();
    configuredWorkDirectory = optionalDevice("VCAR_EA_WORK_DIR");
    deviceConfigurationPath = optionalDevice("VCAR_EA_DEVICE_CONFIG_PATH");
    if (configuredWorkDirectory !== "" || deviceConfigurationPath !== "") {
        // EA 文档没有加载这两个旧版字段的接口，只记录而不改变测试配置。
        task.info(
            `已记录旧版工位属性：工作目录=${configuredWorkDirectory || "未配置"}；`
            + `设备配置=${deviceConfigurationPath || "未配置"}`);
    }
    initializeProtocol();
    task.info(
        `VCarEA 工程已准备：${projectPath}；发现 Plan ${planFiles.length} 个；`
        + `计划筛选 ${requestedPlans == null ? "全部" : "已选择子树"}；`
        + `报告格式 ${reportTypes.join("、")}`);
    task.progress(5);
}

/** 阶段 2：默认启动 VCarEA；显式附加时复用已有实例。 */
export function launch() {
    requirePrepared();
    const result = launchVcarea(optionBoolean("AttachExisting", false));
    launchedPid = result.Started ? result.Pid : null;
    task.progress(15);
    return result;
}

/** 阶段 3：查询旧版 Connector 配置并交给新的 MQTT 执行流程。 */
export function readMqttConfig() {
    requirePrepared();
    const configuration = readConnectorMqttConfiguration();
    configureBroker(configuration);
    task.progress(20);
    return configuration;
}

/** 阶段 4：连接 MQTT，并等待 VCarEA 完成 API 客户端登记。 */
export function connect() {
    requirePrepared();
    ensureVcareaProcessRunning();
    connectEaApi(ensureVcareaProcessRunning);
    task.progress(25);
}

/** 阶段 5：打开工程，等待后台初始化完成，配置 TCF/TBF，然后确定待执行 Plan。 */
export function configure() {
    requirePrepared();
    if (!isConnected()) {
        throw new Error("配置工程前必须先连接 VCarEA MQTT 服务");
    }
    const probeIntervalMs = DEFAULT_PROJECT_READY_PROBE_INTERVAL_MS;
    // 请求未返回前无法确认 EA 是否已经打开工程，因此发送前就进入待清理状态。
    projectOpened = true;
    projectReady = false;
    const opened = request(
        TOPICS.projectRequest,
        TOPICS.projectResponse,
        {
            OperationType: 0,
            ProjectPath: projectPath,
            ConstaraintUpdate: optionBoolean("ConstraintUpdate", true),
        });
    task.info("等待 VCarEA 工程配置列表稳定");
    const ready = waitForProjectConfigurations(probeIntervalMs);
    projectReady = true;
    task.info(`VCarEA 工程配置列表已稳定（等待 ${ready.WaitedMs} ms）`);
    const openedConfigurations = responseArray(opened, "Configurations");
    const configurations = ready.Configurations.length > 0
        ? ready.Configurations : openedConfigurations;

    const tcf = chooseConfiguration(configurations, ".tcf", "测试配置");
    const tbf = chooseConfiguration(configurations, ".tbf", "测试台配置");
    const constraintUpdate = optionBoolean("ConstraintUpdate", true);
    configureProjectConfiguration(0, tcf.NativePath, constraintUpdate);
    configureProjectConfiguration(1, tbf.NativePath, constraintUpdate);
    testConfigurationPath = tcf.NativePath;
    testbenchConfigurationPath = tbf.NativePath;
    task.info("等待 VCarEA 返回可执行 Plan");
    const plans = waitForProjectPlans(probeIntervalMs);
    selectedPlans = selectPlans(plans.Plans);
    task.info(
        `VCarEA 工程已打开并配置：TCF=${tcf.Path}；TBF=${tbf.Path}；`
        + `待执行 Plan=${selectedPlans.length}`);
    task.progress(45);
}

/** 阶段 6：启动实验环境；启动应答即为就绪信号（实测同步加载 XIL 环境）。 */
export function startMeasurement() {
    if (!projectOpened) {
        throw new Error("启动实验环境前必须先打开 VCarEA 工程");
    }
    // 请求未返回前无法确认环境是否已经启动，因此发送前就进入待清理状态。
    environmentStarted = true;
    const startedAt = task.monotonicMs();
    request(
        TOPICS.environmentRequest,
        TOPICS.environmentResponse,
        {OperationType: 0});
    task.info(
        `VCarEA 实验环境已启动（应答耗时 ${task.monotonicMs() - startedAt} ms）`);
    if (DEFAULT_ENVIRONMENT_SETTLE_MS > 0) {
        task.sleep(DEFAULT_ENVIRONMENT_SETTLE_MS);
    }
    task.progress(55);
}

// VCarEA 1.8.4 会在启动执行器时写入本轮无效用例清单。只读本进程新生成的文件，
// 且必须与打开 Plan 时返回的条目 ID 对应。文件里的 RefPath 绝不用于访问磁盘。
function rejectedCases(result, requestedAt) {
    if (!Number.isSafeInteger(launchedPid) || launchedPid <= 0 || requestedAt === null) return [];
    const directory = projectFileUri.slice(0, projectFileUri.lastIndexOf("/"));
    const root = `${directory}/.hlt/App/${launchedPid}`;
    const ids = new Set(result.ContainedCases.map(item => item?.CaseID).filter(Boolean));
    if (!ids.size || !fs.exists(root)) return [];
    const packs = fs.list(root, true).filter(entry => entry.type === "file" && entry.uri.startsWith(root + "/")
        && entry.name === "TestDataPack.tdp"
        && /^\d+\/TestDataPack\.tdp$/.test(entry.uri.slice(root.length + 1))
        && entry.modifiedAt?.valueOf() >= requestedAt);
    if (packs.length !== 1) return [];
    const xml = fs.readText(packs[0].uri);
    if (!xml.includes("</TestDataPack>") || /<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
    const items = [];
    for (const block of xml.split("<InvalidCaseItem>").slice(1)) {
        const end = block.indexOf("</InvalidCaseItem>");
        if (end < 0) return [];
        const body = block.slice(0, end);
        const id = /<ID>([^<]+)<\/ID>/.exec(body)?.[1];
        const name = /<Name>([^<]+)<\/Name>/.exec(body)?.[1];
        if (ids.has(id) && name) {
            items.push({CaseID: id, Name: name.replace(/&lt;/g, "<").replace(/&gt;/g, ">")
                .replace(/&amp;/g, "&")});
        }
    }
    return items;
}

function describeExecutorExit(error, result, requestedAt) {
    try {
        const items = rejectedCases(result, requestedAt);
        if (!items.length) return;
        result.InvalidCases = items;
        const names = items.slice(0, 8).map(item => item.Name).join("、");
        error.message = `VCarEA 判定 ${items.length} 个用例无效：${names}`
            + (items.length > 8 ? " 等" : "") + "。" + error.message;
    } catch (readError) {
        task.checkCancelled();
        task.warning(`未能读取本轮 VCarEA 无效用例清单：${readError.message}`);
    }
}

/** 阶段 7：依次打开并执行选中的 Plan，保留接口应答及报告事件状态。 */
export function execute() {
    if (!environmentStarted) {
        throw new Error("执行测试前必须先启动 VCarEA 实验环境");
    }
    if (selectedPlans.length === 0) {
        throw new Error("没有可执行的 VCarEA Plan");
    }
    for (let index = 0; index < selectedPlans.length; ++index) {
        task.checkpoint();
        task.checkCancelled();
        const selected = selectedPlans[index];
        activePlanPath = selected.NativePath;
        activeEventStart = reportEventCount();
        activeExecutionResult = {
            Plan: selected.Path, ContainedCases: [], Status: "interrupted",
            ReportPath: "", Response: null, ReportEvents: [],
            DroppedReportEventCount: 0, Error: ""
        };
        // 先登记执行状态，任何请求失败或运行时中断都不能丢弃当前 Plan。
        executionResults.push(activeExecutionResult);
        let requestedAt = null;
        try {
            // 请求未返回前无法判断 EA 是否已经打开 Plan，因此在发送前进入待清理状态。
            activePlanMayBeOpen = true;
            const openedPlan = request(
                TOPICS.planOperationRequest,
                TOPICS.planOperationResponse,
                {OperationType: 0, PlanPath: activePlanPath});
            activeExecutionResult.ContainedCases = responseArray(openedPlan, "");
            task.info(
                `执行 VCarEA Plan ${index + 1}/${selectedPlans.length}：`
                + `${selected.Path}（返回 ${activeExecutionResult.ContainedCases.length} 个计划条目，含分组）`);
            activeEventStart = reportEventCount();
            const checkExecutor = watchPlanExecutor(executorManagerRunning, activeEventStart);
            caseResults.start("vcarea", selected.nodeId);
            activePlanExecuting = true;
            requestedAt = Date.now();
            const response = request(
                TOPICS.planExecuteRequest,
                TOPICS.planExecuteResponse,
                executionRequestData(activePlanPath), null, null, checkExecutor);
            activeExecutionResult.Response = response;
            activeExecutionResult.ReportPath = String(
                response && response.Data && response.Data.ReportPath || "").trim();
            // 子 Case 的停止事件不能结束 Plan；只等待 Plan/Stop 或 Run/Stop。
            waitForPlanStop(activeEventStart, checkExecutor);
            activePlanExecuting = false;
            const snapshot = reportEventsSince(activeEventStart);
            activeExecutionResult.ReportEvents = snapshot.Events;
            activeExecutionResult.DroppedReportEventCount = snapshot.DroppedEventCount;
            activeExecutionResult.Status = evaluatePlanStatus(snapshot.Events);
            caseResults.finish("vcarea", selected.nodeId, baseName(selected.Path),
                activeExecutionResult.Status === "completed" ? "none" : activeExecutionResult.Status,
                "", selected.casePath);
        } catch (error) {
            const exited = error.name === "ExecutorExitedError";
            if (exited) describeExecutorExit(error, activeExecutionResult, requestedAt);
            activeExecutionResult.Error = String(error.message || error);
            if (exited) {
                // 没有厂商判定，结束本地计时并保留中断原因，不计入通过或失败用例。
                caseResults.finish("vcarea", selected.nodeId, baseName(selected.Path),
                    "none", activeExecutionResult.Error, selected.casePath);
            }
            throw error;
        }
        closeActivePlan();
        activeExecutionResult = null;
        task.resetTimeout();
        task.progress(progressInRange(55, 90, index + 1, selectedPlans.length));
        task.checkpoint();
    }
}

// 中断时报告器可能只写出数据库，收尾只保存已有结果，不再启动渲染等待或下载。
function finalizeInterruptedExecution() {
    if (activeExecutionResult !== null) {
        if (activeExecutionResult.Status === "interrupted"
                && activeExecutionResult.Error === "") {
            activeExecutionResult.Error = "Plan 执行在完成前被中断";
        }
        try {
            const stopped = stopActivePlan();
            const path = String(stopped && stopped.Data && stopped.Data.ReportPath || "").trim();
            if (path !== "") {
                activeExecutionResult.ReportPath = path;
            }
        } catch (error) {
            addCollectionError(`停止中断 Plan 失败：${error.message}`);
        }
        const snapshot = reportEventsSince(activeEventStart);
        activeExecutionResult.ReportEvents = snapshot.Events;
        activeExecutionResult.DroppedReportEventCount = snapshot.DroppedEventCount;
    }
    publishResults();
}

/** 阶段 8：在可取消的普通阶段等待渲染并下载报告。 */
export function collectArtifacts() {
    publishExecutionSummary();
    let reportIndex = 0;
    for (const result of executionResults) {
        task.checkCancelled();
        if (result.ReportPath === "") {
            addCollectionError(`Plan [${result.Plan}] 的执行应答未返回 ReportPath`);
            continue;
        }
        reportIndex += 1;
        try {
            // 实测执行停止后 VCarEA 异步渲染报告：数据库先落盘、html/pdf/xlsx
            // 约 2~3 秒后才写入；渲染完成前下载只能得到仅含数据库的 ZIP。
            const rendered = waitForReportRendered(result.ReportPath, result);
            if (!rendered) {
                throw new Error("未确认报告属于本次执行，拒绝下载可能含有历史文件的 ZIP");
            }
            const downloaded = downloadReport(
                result.ReportPath, reportIndex, reportTypes);
            reportDownloads.push({
                Plan: result.Plan,
                ReportPath: result.ReportPath,
                ...downloaded,
            });
            publishExecutionSummary();
        } catch (error) {
            task.checkCancelled();
            addCollectionError(
                `下载 Plan [${result.Plan}] 报告失败：${error.message}`);
        }
    }
    publishResults();
    task.progress(100);
    // Plan 判定由用例事件和摘要保留，只有实际收集错误才使本阶段失败。
    if (collectionErrors.length > 0) {
        throw new Error(collectionErrors.join("；"));
    }
}

function cleanupCall(description, callback) {
    try {
        callback();
    } catch (error) {
        task.warning(`${description}失败：${error.message}`);
    }
}

/**
 * 停止实验环境。
 *
 * 实测 VCarEA 在环境未运行时返回 Code=0 且消息为“未启动实验环境，
 * 请先启动实验环境”；若某些版本以非零 Code 表达同一语义，
 * 同样按幂等成功处理。
 */
function stopEnvironment() {
    try {
        requestCleanup(
            TOPICS.environmentRequest,
            TOPICS.environmentResponse,
            {OperationType: 1});
    } catch (error) {
        if (isEnvironmentNotRunningError(error)) {
            task.info("VCarEA 实验环境此前未启动（按幂等成功处理）");
            return;
        }
        throw error;
    }
}
/** 清理阶段：关闭测试资源、MQTT、Connector SDK 和本次启动的宿主。 */
export function cleanup() {
    try {
        if (!resultsPublished) finalizeInterruptedExecution();
    } finally {
        releaseResources();
    }
}

function releaseResources() {
    if (isConnected()) {
        if (activePlanMayBeOpen) {
            cleanupCall("关闭活动 VCarEA Plan", () => closeActivePlan(requestCleanup));
        }
        if (environmentStarted) {
            cleanupCall("停止 VCarEA 实验环境", () => stopEnvironment());
            environmentStarted = false;
        }
        if (projectOpened) {
            cleanupCall("关闭 VCarEA 工程", () => requestCleanup(
                TOPICS.projectRequest,
                TOPICS.projectResponse,
                {
                    OperationType: 1,
                    ProjectPath: projectPath,
                    ConstaraintUpdate: optionBoolean("ConstraintUpdate", true),
                }));
            projectOpened = false;
            projectReady = false;
        }
        cleanupCall("断开 VCarEA MQTT", disconnect);
    }
    cleanupCall("清理 VCarEA Connector", cleanupConnector);
    resetProtocol();
    resetExecutionState();
    task.info("VCarEA 测试适配器清理完成");
    task.progress(100);
}
