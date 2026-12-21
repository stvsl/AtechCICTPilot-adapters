import { deadline } from "@atech/utils/time.js";
import { selectedCases, selectionItems } from "./canoe_test/automation_selection.js";
import { BlfArchive, blfSnapshot } from "./canoe_test/blf_logs.js";
import { BlfRecorder, recordingEnabled } from "./canoe_test/blf_recorder.js";
import { openFaultDiagnostic } from "./sdk/canoe/open_diagnostics.js";
import { CaseResults } from "@atech/utils/results.js";
import { progressInRange } from "@atech/utils/progress.js";
import { requiredChoices } from "@atech/utils/input.js";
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
    CanoeSession, canoeStartMode, collectionCount, collectionItems,
    errorMessage, optionalProperty, propertyOr, release, throwIfAutomationDisconnected,
    isAutomationDisconnectFailure
} from "./sdk/canoe/session.js";
import { planSelectedCases } from "./canoe_test/case_selection.js";
import { readProjectCases } from "./sdk/canoe/project_cases.js";
import { loadProjectPlan, openProjectRoot, relativePath } from "./sdk/canoe/project_plan.js";
import {
    VERDICT_PASSED,
    VERDICT_UNAVAILABLE,
    verdictState
} from "./canoe_test/verdicts.js";

// 单用例允许长时间运行。每收到用例结果都会重置等待期限和阶段期限，
// 连续任务可跨日执行，连续 7 天没有进度才判定为停滞。
const CANOE_EXECUTION_NO_PROGRESS_TIMEOUT_MS = 604800000;
// 超大工程加载、启动测量和生成报告都可能耗时很长；以下等待只保留工作流协议上限兜底，
// 用户取消或停止任务仍会立即结束（约 24.8 天）。
const CANOE_WAIT_TIMEOUT_MS = 2147483647;
const CANOE_AUTOMATION_READY_TIMEOUT_MS = CANOE_WAIT_TIMEOUT_MS;
const CANOE_MEASUREMENT_STOP_TIMEOUT_MS = CANOE_WAIT_TIMEOUT_MS;
const CANOE_SABCMD_ID = "CANOE_SABCMD";
const CANOE_REPORT_VIEWER_ID = "CANOE_REPORT_VIEWER";
const CANOE_CONFIGURATION_READY_TIMEOUT_MS = CANOE_WAIT_TIMEOUT_MS;
const CANOE_TEST_SETUP_READY_TIMEOUT_MS = CANOE_WAIT_TIMEOUT_MS;
const CANOE_MEASUREMENT_START_TIMEOUT_MS = CANOE_WAIT_TIMEOUT_MS;
const CANOE_POLL_INTERVAL_MS = 250;
const CANOE_REPORT_GENERATION_TIMEOUT_MS = CANOE_WAIT_TIMEOUT_MS;
// 测试结束后先给 CANoe 一小段时间自行落盘报告；仍未出现时主动停止测试与测量，
// 通信测试工程只在测量结束时才把最终报告从暂存文件移到工程报告目录。
const CANOE_REPORT_SETTLE_TIMEOUT_MS = 15000;
// 长时间没有新判定时重取用例元素句柄，避免 CANoe 重建测试对象后一直读到旧值。
const CANOE_TEST_CASE_REFRESH_STALL_MS = 60000;
const CANOE_REPORT_CONVERSION_RETRY_INTERVAL_MS = 1000;
const CANOE_REPORT_STABLE_OBSERVATIONS = 3;
const REPORT_TYPE_VTESTREPORT = "vtestreport";
const REPORT_TYPE_XML = "XML";
const REPORT_TYPE_HTML = "HTML";
const REPORT_TYPE_PDF = "PDF";
const REPORT_TYPE_BLF = "BLF";
// 必须与 PackageInfo.json 中 CANOE_REPORT_TYPE.values 的 ID 及顺序一致。
const SUPPORTED_REPORT_TYPES = [
    REPORT_TYPE_VTESTREPORT,
    REPORT_TYPE_XML,
    REPORT_TYPE_HTML,
    REPORT_TYPE_PDF,
    REPORT_TYPE_BLF
];

function createRunState() {
    return {
        projectRootUri: "",
        configurationPlans: [],
        projectOutcomes: [],
        blfArchive: new BlfArchive(),
        summaryPublished: false,
        structuredResultsReported: false,
        publicationTypeCounts: {},
        reportTypes: [],
        publishedArtifactUris: [],
        resolvedReportViewerExecutable: "",
        caseResults: new CaseResults()
    };
}

function createBatchState() {
    return {
        testConfiguration: null,
        testConfigurationReport: null,
        testUnits: null,
        configurationUri: "",
        activeProject: null,
        currentReportPrefix: "",
        results: [],
        testMode: "project",
        communicationModules: [],
        activeCommunicationModules: [],
        generatedReports: [],
        reportErrors: [],
        reportFileTracker: new ReportFileTracker(),
        blfBaseline: null,
        recorder: null,
        measurementStarted: false,
        testStarted: false,
        expectedResultCount: 0,
        selectedTestCases: [],
        activeTestTarget: null,
        executionCompleted: false,
        lastCaseProgressAt: 0,
        pendingCases: new Map(),
        runningCaseId: null,
        startedTargets: []
    };
}

// 每个节点独享解释器。任务汇总跨阶段保留，工程句柄和轮询状态逐批重建。
let run = createRunState();
let batch = createBatchState();

function debug(message) {
    task.info(`[CANoe 调试] ${message}`);
}

const canoe = new CanoeSession({
    version: task.device("CANOE_VERSION"),
    diagnoseOpen: openFaultDiagnostic,
    intervalMs: CANOE_POLL_INTERVAL_MS,
    debug
});
const wait = canoe.waiter;

// py-canoe 的 TestConfiguration/TestModule 同样调用 Automation 的 Pause/Resume。
task.setPauseHandlers(
    () => {
        if (batch.activeTestTarget !== null) {
            batch.activeTestTarget.call("Pause");
        }
    },
    () => {
        if (batch.activeTestTarget !== null) {
            batch.activeTestTarget.call("Resume");
        }
    });

function baseName(uri) {
    const parts = String(uri).split("/");
    const name = parts[parts.length - 1];
    if (!name || name === "." || name === "..") {
        throw new Error(`无法从以下路径确定文件名 ${uri}`);
    }
    return name;
}

function normalize(value) {
    return String(value === undefined || value === null ? "" : value)
        .trim().toLowerCase();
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

function nativeReportUriWithinProject(nativePath) {
    if (!nativePath || !run.projectRootUri) return "";
    let candidate = String(nativePath).trim().replace(/\\/g, "/");
    if (/^file:\/\/\//i.test(candidate)) {
        candidate = candidate.slice(7).replace(/^\/(?=[a-z]:\/)/i, "");
    } else if (/^file:\/\//i.test(candidate)) {
        candidate = candidate.slice(5);
    }
    if (!candidate.startsWith("/") && !/^[a-z]:\//i.test(candidate)) {
        if (!candidate || candidate.split("/").some(part => part === "..")) return "";
        candidate = `${fs.nativePath(run.projectRootUri)}/${candidate}`;
    }
    try {
        return fs.uriWithin(run.projectRootUri, candidate);
    } catch (error) {
        if (["NOT_FOUND", "PERMISSION_DENIED", "INVALID_URI", "INVALID_ARGUMENT"].includes(error.code)) return "";
        throw error;
    }
}

function addReportError(message) {
    const text = String(message === undefined || message === null ? "" : message).trim();
    if (text !== "" && !batch.reportErrors.includes(text)) {
        batch.reportErrors.push(text);
    }
}

// 转换工具可能在工作目录旁生成临时文件。目录输入只允许读取厂商生成的原始报告。
function reportWorkRootUri() {
    return run.projectRootUri.startsWith("input://") ? "workspace://canoe-test" : run.projectRootUri;
}

function reportsDirectoryUri() {
    return `${reportWorkRootUri()}/reports`;
}

function nativeReportRequested() {
    return run.reportTypes.some(type => type !== REPORT_TYPE_BLF);
}

function blfRequested() {
    return run.reportTypes.includes(REPORT_TYPE_BLF);
}

function reportFileSnapshot(uris = null, baseline = false) {
    try {
        const entries = Array.isArray(uris)
            ? uris.filter((uri, index) => uris.indexOf(uri) === index)
                .filter((uri) => fs.exists(uri))
                .map((uri) => fs.stat(uri))
            : fs.list(run.projectRootUri, true);
        // 报告与 BLF 共用测量开始前的同一次工程枚举，日志归属按批次独立判断。
        if (baseline && blfRequested()) batch.blfBaseline = blfSnapshot(entries);
        if (!nativeReportRequested()) return [];
        return entries
            .filter((entry) => entry.type === "file"
                && isNativeReportUri(entry.uri))
            .map((entry) => ({
                uri: entry.uri,
                size: Number(entry.size) || 0,
                modifiedAt: entry.modifiedAt
            }));
    } catch (error) {
        // 缺失基线会把历史报告误识别为新报告，原地执行必须先完整记录原有文件。
        if (baseline && blfRequested()) {
            const warning = `无法建立 BLF 基线，本批跳过工程目录日志，${errorMessage(error)}`;
            batch.activeProject.LogWarnings.push(warning);
            task.warning(warning);
        }
        if (baseline && nativeReportRequested() && run.projectRootUri.startsWith("input://")) throw error;
        debug(`查找报告时无法检查工程文件，${errorMessage(error)}`);
        return [];
    }
}

function reportObjectWrittenUri(report) {
    // 只读取 CANoe 生成后的只读属性，绝不改写报告对象的输出路径。
    const nativePath = optionalProperty(report, "LastWrittenFullPath");
    const uri = nativeReportUriWithinProject(nativePath);
    return uri && isNativeReportUri(uri) ? uri : "";
}

function preferredNativeReportUris() {
    const uris = [];
    if (batch.testConfigurationReport !== null
            && batch.testConfigurationReport !== undefined) {
        const uri = reportObjectWrittenUri(batch.testConfigurationReport);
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
    const entries = batch.testConfigurationReport !== null
            && batch.testConfigurationReport !== undefined
        ? reportFileSnapshot(preferredUris) : reportFileSnapshot();
    const stableEntries = batch.reportFileTracker.observe(entries, preferredUris);
    return stableEntries.map((entry) => entry.uri);
}

function currentPlan() {
    return run.configurationPlans[batch.activeProject.Index - 1];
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
    const units = batch.testMode === "communication"
        ? (currentPlan().targets.length ? batch.activeCommunicationModules : batch.communicationModules)
        : batch.testUnits;
    const explicit = currentPlan().targets.length > 0;
    const refreshed = selectedCases(units, batch.testMode, currentPlan().targets);
    const key = item => explicit ? item.nodeId : item.location;
    const byId = new Map(refreshed.map(item => [key(item), item]));
    for (const item of batch.pendingCases.values()) {
        const candidate = byId.get(key(item));
        if (candidate) {
            item.object = candidate.object;
        }
    }
}

// CANoe 只确认模块启动，不能把所有已勾选的用例都当作正在执行。
// 按勾选回读的顺序推进，先结束前一条，再发布下一条的开始事件。
function startCase(item) {
    if (batch.runningCaseId === item.nodeId) return;
    run.caseResults.start(currentPlan().configId, item.nodeId);
    batch.runningCaseId = item.nodeId;
}

function clearInterruptedCase() {
    const item = batch.pendingCases.get(batch.runningCaseId);
    if (!item) return;
    run.caseResults.finish(currentPlan().configId, item.nodeId, item.name,
        "none", "测试中断，未取得判定", item.casePath);
    batch.runningCaseId = null;
}

function pollTestCases(stopped = false) {
    for (const item of batch.pendingCases.values()) {
        if (!stopped) startCase(item);
        const read = readProperty(item.object, "Verdict");
        const state = read.readable ? verdictState(read.value) : VERDICT_UNAVAILABLE;
        if (state === VERDICT_UNAVAILABLE) {
            if (stopped) {
                // 中断不补造后续用例的运行事件，仍需查找可能已返回的其他判定。
                clearInterruptedCase();
                continue;
            }
            if (!read.readable || task.monotonicMs() - batch.lastCaseProgressAt >= CANOE_TEST_CASE_REFRESH_STALL_MS) {
                debug("正在刷新 CANoe 用例句柄 " + item.name);
                batch.lastCaseProgressAt = task.monotonicMs();
                refreshSelectedTestCaseObjects();
            }
            // 只轮询当前用例，避免长列表每轮都请求尚未执行的用例。
            break;
        }
        if (stopped) startCase(item);
        const {nodeId, testUnit, name, casePath} = item;
        const verdict = String(read.value);
        const passed = state === VERDICT_PASSED;
        run.caseResults.finish(currentPlan().configId, nodeId, name,
            passed ? "passed" : "failed", verdict, casePath);
        batch.runningCaseId = null;
        batch.pendingCases.delete(nodeId);
        batch.results.push({nodeId, testUnit, name, verdict, passed});
        batch.lastCaseProgressAt = task.monotonicMs();
        task.resetTimeout();
        task.info(`[CANoe 用例结果] ${batch.results.length}/${batch.expectedResultCount} · `
            + `${name} · ${passed ? "通过" : "未通过"}（原始判定 ${verdict}）`);
    }
}

function configureUnits(units) {
    const plan = currentPlan();
    const explicit = plan.targets.length > 0;
    batch.selectedTestCases = selectedCases(units, batch.testMode, plan.targets, true);
    if (!batch.selectedTestCases.length || (explicit && batch.selectedTestCases.length !== plan.targets.length)) {
        throw new Error("CANoe 启用的用例数与执行计划不符");
    }
    if (!explicit) {
        batch.selectedTestCases.forEach((item, i) => { item.nodeId = caseRunKey(plan, i); });
        publishCaseList(plan, batch.selectedTestCases.map(item => item.name));
    }
    batch.expectedResultCount = batch.selectedTestCases.length;
    return Array.from(new Set(batch.selectedTestCases.map(item => item.owner)));
}

function caseRunKey(plan, position) {
    return `${plan.configId}_case_${position + 1}`;
}

function configurationName(plan) {
    const file = baseName(plan.configuration);
    const sameName = run.configurationPlans.some((other) => other !== plan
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
            nodeId: caseRunKey(plan, index), type: "case", name, status: "none"
        }))
    });
}

function addGeneratedReport(type, uri) {
    if (!batch.generatedReports.some((report) => report.type === type && report.uri === uri)) {
        batch.generatedReports.push({type, uri});
    }
}

function reportViewerExecutable() {
    if (run.resolvedReportViewerExecutable === "") {
        run.resolvedReportViewerExecutable = cli.resolveExecutable(
            CANOE_REPORT_VIEWER_ID);
        task.info(`已找到 CANoe ${canoe.version} 报告查看器 `
            + run.resolvedReportViewerExecutable);
    }
    return run.resolvedReportViewerExecutable;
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
            `CANoe ${canoe.version} 程序路径无效，${executable}`);
    }
    return directory;
}

function sabCommandExecutable() {
    return cli.resolveExecutable(CANOE_SABCMD_ID);
}

function onePageStylesheetPath() {
    return `${canoeExecutableDirectory()}/Report/onepage.xslt`;
}

// PowerShell 5.1 和 sabcmd 都需要还原 Win32 扩展路径。
function reportToolPath(path) {
    return String(path).trim().replace(/\\/g, "/")
        .replace(/^\/\/\?\/UNC\//i, "//")
        .replace(/^\/\/\?\//, "");
}

function nativeFileUri(path) {
    const normalized = reportToolPath(path);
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
    return `CANoe 报告查看器无法将“${nativeReportPath}”转换为 ${type} `
        + `(退出码 ${result.exitCode})${suffix}`;
}

async function runReportViewer(nativeReportUri, option, outputUri, type,
                               executable) {
    const nativeReportPath = fs.nativePath(nativeReportUri);
    if (!fs.exists(nativeReportUri)) {
        throw new Error(`找不到 CANoe 报告查看器需要的源报告 ${nativeReportPath}`);
    }
    // 转换不另设时限。宿主等待进程时仍检查任务取消，重试前也要检查。
    for (let attempt = 1; ; ++attempt) {
        task.checkCancelled();
        if (fs.exists(outputUri)) {
            // 每次尝试都清理目标，避免把失败尝试留下的文件误判为成功结果。
            fs.remove(outputUri);
        }
        const result = cli.run({
            executable,
            arguments: [
                `-r=${nativeReportPath}`,
                `${option}=${fs.nativePath(outputUri)}`
            ],
            workingDirectoryUri: reportWorkRootUri(),
            timeoutMs: 0
        });
        if (!result.crashed && result.exitCode === 0) {
            if (!fs.exists(outputUri)) {
                throw new Error(
                    `CANoe 报告查看器未生成所需的 ${type} 报告`);
            }
            if (attempt > 1) {
                task.info(`CANoe 报告查看器在第 ${attempt} 次尝试时生成了 ${type} 报告`);
            }
            return;
        }

        const failure = reportViewerFailure(result, type, nativeReportPath);
        if (fs.exists(outputUri)) {
            // 失败尝试可能留下不完整文件，立即清理，避免污染后续产物收集。
            fs.remove(outputUri);
        }
        if (!isTransientReportViewerFailure(result)) {
            throw new Error(failure);
        }
        debug(`报告查看器第 ${attempt} 次尝试未就绪，正在重试生成 ${type}，`
            + failure);
        await wait.delay(CANOE_REPORT_CONVERSION_RETRY_INTERVAL_MS);
    }
}

export function reportOutputUri(type, index, total) {
    const suffix = total === 1 ? "" : `-${index + 1}`;
    const prefix = batch.currentReportPrefix || "canoe-test";
    return `${reportsDirectoryUri()}/${prefix}-report${suffix}.${type.toLowerCase()}`;
}

function registerNativeReports(nativeReportUris) {
    for (const uri of nativeReportUris) {
        const lower = uri.toLowerCase();
        if (run.reportTypes.includes(REPORT_TYPE_VTESTREPORT)
                && lower.endsWith(".vtestreport")) {
            addGeneratedReport(REPORT_TYPE_VTESTREPORT, uri);
        }
        if (run.reportTypes.includes(REPORT_TYPE_XML) && lower.endsWith(".xml")) {
            addGeneratedReport(REPORT_TYPE_XML, uri);
        }
    }
}

function viewerInputUris(nativeReportUris) {
    const vtestReports = nativeReportUris.filter((uri) =>
        uri.toLowerCase().endsWith(".vtestreport"));
    return vtestReports.length > 0 ? vtestReports : nativeReportUris;
}

let reportSequence = 0;
function reportScratch() {
    return `temp://canoe-report-${Date.now()}-${++reportSequence}`;
}

function cleanReportScratch(dir) {
    try {
        if (fs.exists(dir)) fs.remove(dir, true);
    } catch (error) {
        task.warning(`清理报告临时目录失败：${errorMessage(error)}`);
    }
}

async function convertNativeReports(nativeReportUris, type, option,
                                    registerOutputs = true, onConverted = null) {
    const requested = run.reportTypes.includes(type)
        || (type === REPORT_TYPE_XML
            && run.reportTypes.includes(REPORT_TYPE_HTML));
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
        const dir = reportScratch();
        // 仅请求 HTML 时让查看器直接写入提取目录，不在工程中保留中间 XML。
        const outputUri = type === REPORT_TYPE_XML && !registerOutputs
            ? `${dir}/source.xml` : reportOutputUri(type, index, inputs.length);
        try {
            const start = type === REPORT_TYPE_XML ? task.monotonicMs() : 0;
            // 查看器打开旧版 vtestreport 会原地迁移，只传入临时副本。
            let input = inputs[index];
            if (input.toLowerCase().endsWith(".vtestreport")) {
                fs.mkdir(dir);
                input = `${dir}/source.vtestreport`;
                fs.copy(inputs[index], input, true);
            }
            await runReportViewer(input, option, outputUri, type, executable);
            if (registerOutputs) {
                outputs.push(outputUri);
                addGeneratedReport(type, outputUri);
            }
            if (type === REPORT_TYPE_XML) {
                task.info(`CANoe XML 导出耗时 ${task.monotonicMs() - start} 毫秒`);
            }
            // 导出完成后立即复用已迁移的同一份临时报告，下一份开始前清理。
            if (onConverted) onConverted(outputUri, dir, index, inputs.length);
        } catch (error) {
            if (task.isCancelled()) {
                throw error;
            }
            addReportError(errorMessage(error));
            task.warning(errorMessage(error));
        } finally {
            cleanReportScratch(dir);
        }
    }
    return outputs;
}

function sabCommandFailure(result, xmlPath) {
    const details = cliResultText(result);
    const suffix = details === "" ? "" : `: ${details}`;
    return `CANoe sabcmd 无法将“${xmlPath}”转换为 HTML `
        + `(退出码 ${result.exitCode})${suffix}`;
}

function runHtmlTransform(xmlUri, outputUri, executable, stylesheet) {
    const xmlPath = fs.nativePath(xmlUri);
    if (!fs.exists(xmlUri)) {
        throw new Error(`找不到生成 CANoe HTML 报告所需的源文件 ${xmlPath}`);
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
        workingDirectoryUri: reportWorkRootUri(),
        timeoutMs: 0
    });
    if (result.crashed || result.exitCode !== 0) {
        throw new Error(sabCommandFailure(result, xmlPath));
    }
    if (!fs.exists(outputUri)) {
        throw new Error("CANoe sabcmd 未生成所需的 HTML 报告");
    }
}

function stageReportScript(dir) {
    // 包资源没有本机路径。显式添加 UTF-8 BOM，避免 PowerShell 5.1 按本地代码页解析中文。
    for (const name of ["report_steps.cs", "report_rows.cs", "report_pages.html", "report_steps.ps1"]) {
        const source = fs.readText(`plugin://scripts/canoe_test/${name}`);
        fs.writeText(`${dir}/${name}`, "\uFEFF" + source, false);
    }
}

function runStepHelper(dir, args) {
    task.checkCancelled();
    const result = cli.run({
        executable: cli.resolveExecutable("CANOE_REPORT_STEPS"),
        arguments: ["-NoLogo", "-NoProfile", "-NonInteractive",
            "-ExecutionPolicy", "RemoteSigned", "-File",
            reportToolPath(fs.nativePath(`${dir}/report_steps.ps1`)), ...args],
        workingDirectoryUri: dir,
        timeoutMs: 0
    });
    if (result.crashed || result.exitCode !== 0) {
        throw new Error(cliResultText(result) || `退出码 ${result.exitCode}`);
    }
    return cliResultText(result);
}

// originals 为空数组表示只有 XML。已导出 XML 的临时目录由调用方准备并清理。
function htmlInput(xmlUri, originals, dir) {
    if (originals && !originals.length) return xmlUri;
    const output = `${dir}/steps.xml`;
    try {
        const start = task.monotonicMs();
        if (originals) {
            fs.mkdir(dir);
            for (let i = 0; i < originals.length; ++i) {
                task.checkCancelled();
                fs.copy(originals[i], `${dir}/${i}.vtestreport`, true);
            }
        }
        stageReportScript(dir);
        const source = `${dir}/source.xml`;
        if (xmlUri !== source) fs.copy(xmlUri, source, true);
        task.info("正在读取 CANoe 报告用例步骤");
        const count = runStepHelper(dir, ["-Viewer", reportToolPath(reportViewerExecutable())]);
        if (!fs.exists(output)) return xmlUri;
        task.info(`CANoe HTML 已提取 ${count} 条用例步骤，耗时 ${task.monotonicMs() - start} 毫秒`);
        return output;
    } catch (error) {
        if (task.isCancelled()) throw error;
        task.warning(`无法补充 CANoe 用例步骤，使用原 XML 生成 HTML：${errorMessage(error)}`);
        return xmlUri;
    }
}

function convertHtml(xml, dir, index, total, originals = null) {
    task.checkCancelled();
    const output = reportOutputUri(REPORT_TYPE_HTML, index, total);
    try {
        const executable = sabCommandExecutable();
        const stylesheet = onePageStylesheetPath();
        const input = htmlInput(xml, originals, dir);
        task.checkCancelled();
        const start = task.monotonicMs();
        // 只有提取成功时才能使用临时模板。转换或合并失败时绝不发布占位行。
        const stream = input !== xml && fs.exists(`${dir}/token`);
        runHtmlTransform(input, stream ? `${dir}/layout.html` : output, executable, stylesheet);
        if (stream) {
            runStepHelper(dir, ["-Merge"]);
            task.checkCancelled();
            fs.copy(`${dir}/complete.html`, output, true);
        }
        addGeneratedReport(REPORT_TYPE_HTML, output);
        task.info(`CANoe HTML 渲染耗时 ${task.monotonicMs() - start} 毫秒`);
    } catch (error) {
        if (task.isCancelled()) throw error;
        addReportError(errorMessage(error));
        task.warning(errorMessage(error));
    }
}

function convertXmlReportsToHtml(xmlReportUris, originals) {
    if (!run.reportTypes.includes(REPORT_TYPE_HTML) || xmlReportUris.length === 0) return;
    fs.mkdir(reportsDirectoryUri());
    for (let index = 0; index < xmlReportUris.length; ++index) {
        const dir = reportScratch();
        try {
            convertHtml(xmlReportUris[index], dir, index, xmlReportUris.length, originals);
        } finally {
            cleanReportScratch(dir);
        }
    }
}

/*
 * 测试结束后 CANoe 尚未把报告写到工程报告目录时，停止测试和 Measurement 让它落盘。
 * 通信测试工程在测量结束时才把暂存报告移到最终路径；这里只做一次尽力而为的触发，
 * 失败不打断报告等待（COM 断连仍按致命错误上抛）。
 */
function flushNativeReportOutputs() {
    debug("正在停止测试与测量，等待 CANoe 写入报告");
    if (batch.activeTestTarget !== null) {
        try {
            batch.activeTestTarget.call("Stop");
        } catch (error) {
            throwIfAutomationDisconnected(error);
            debug(`生成报告时未能停止 CANoe 测试，${errorMessage(error)}`);
        }
        batch.activeTestTarget = null;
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
        debug(`生成报告时未能停止 CANoe 测量，${errorMessage(error)}`);
    }
}

async function generateSelectedReports({ignoreCancellation = false,
                                        flushImmediately = false} = {}) {
    const settle = deadline(flushImmediately ? 0 : CANOE_REPORT_SETTLE_TIMEOUT_MS, task.monotonicMs);
    let flushRequested = false;
    const nativeReportUris = await waitForNativeReportOutputs({
        requested: nativeReportRequested(),
        waitForDiscovery: () => wait.until(
            async () => {
                const found = stableNativeReportUris();
                if (found.length > 0 || flushRequested
                        || settle.remainingMs() > 0) {
                    return found;
                }
                flushRequested = true;
                flushNativeReportOutputs();
                return found;
            },
            {
                timeoutMs: CANOE_REPORT_GENERATION_TIMEOUT_MS,
                description: "CANoe 生成报告",
                isReady: (value) => value.length > 0
            }),
        abortOnError: throwIfAutomationDisconnected,
        recordError: addReportError
    });
    registerNativeReports(nativeReportUris);

    if (nativeReportUris.length === 0 && nativeReportRequested()) {
        addReportError("CANoe 未生成原生测试报告");
    }
    if (run.reportTypes.includes(REPORT_TYPE_VTESTREPORT)
            && !nativeReportUris.some((uri) =>
                uri.toLowerCase().endsWith(".vtestreport"))) {
        addReportError("CANoe 未生成所需的 vtestreport 报告");
    }
    if (ignoreCancellation) {
        const conversionTypes = run.reportTypes.filter((type) =>
            type === REPORT_TYPE_HTML || type === REPORT_TYPE_PDF
                || (type === REPORT_TYPE_XML
                    && !nativeReportUris.some((uri) =>
                        uri.toLowerCase().endsWith(".xml"))));
        if (conversionTypes.length > 0) {
            addReportError("取消任务时跳过报告转换，"
                + conversionTypes.join(", "));
        }
        publishSelectedReports();
        return;
    }
    const xmlReportUris = nativeReportUris.filter(uri => uri.toLowerCase().endsWith(".xml"));
    const html = run.reportTypes.includes(REPORT_TYPE_HTML);
    const xml = run.reportTypes.includes(REPORT_TYPE_XML);
    if ((xml || html) && xmlReportUris.length === 0) {
        await convertNativeReports(nativeReportUris, REPORT_TYPE_XML, "-e", xml,
            html ? (uri, dir, index, total) => {
                publishSelectedReports();
                convertHtml(uri, dir, index, total);
            } : null);
    } else if (html) {
        // 工程自行输出两种格式时，按报告唯一标识配对，不依赖文件名或顺序。
        publishSelectedReports();
        const originals = nativeReportUris.filter(uri => uri.toLowerCase().endsWith(".vtestreport"));
        convertXmlReportsToHtml(xmlReportUris, originals);
    }
    publishSelectedReports();
    await convertNativeReports(nativeReportUris, REPORT_TYPE_PDF, "-p");
    publishSelectedReports();
}

function elementsFor(object) {
    return propertyOr(object, ["SequenceEx", "Elements", "Sequence"], null);
}

function collectCommunicationModules(environment, output) {
    const modules = selectionItems(optionalProperty(environment, "TestModules") || []);
    // 两个集合可能是同一批模块的不同视图。保留同集合中的所有同名实例。
    output.push(...modules);
    for (const item of selectionItems(optionalProperty(environment, "Items") || [])) {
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

async function configureVtest(configurations) {
    const target = currentPlan().targets[0];
    batch.testConfiguration = target && target.testConfiguration
        ? uniqueOwner(configurations, [target.testConfiguration], "TestConfiguration")
        : target && configurations.length === 1 ? configurations[0]
        : !target && configurations.find(item => optionalProperty(item, "Enabled") !== false);
    if (!batch.testConfiguration) {
        throw new Error("CANoe 无法唯一定位可执行的 TestConfiguration");
    }
    if (target) {
        if (batch.testConfiguration.get("Enabled") === false) {
            batch.testConfiguration.set("Enabled", true);
            if (batch.testConfiguration.get("Enabled") !== true) {
                throw new Error("CANoe 测试配置未启用");
            }
        }
        if (target.profile) {
            batch.testConfiguration.call("SetVariantProfileAsync", target.profile);
            await wait.until(() => batch.testConfiguration.call("GetCurrentVariantProfile"), {
                timeoutMs: 30000,
                description: "CANoe 切换到变体配置 " + target.profile,
                isReady: value => value === target.profile
            });
        }
    }
    batch.testUnits = batch.testConfiguration.get("TestUnits");
    configureUnits(batch.testUnits);
    if (target && target.profile && batch.testConfiguration.call("GetCurrentVariantProfile") !== target.profile) {
        throw new Error("CANoe Variant Profile 在勾选后已改变");
    }
    if (nativeReportRequested()) {
        batch.testConfigurationReport = optionalProperty(batch.testConfiguration, "Report");
    }
}

function configureCommunication(environments) {
    const target = currentPlan().targets[0];
    const chosen = target && target.environment
        ? uniqueOwner(environments, [target.environment, baseName(target.environmentPath)], "TestEnvironment")
        : null;
    batch.communicationModules = [];
    for (const environment of environments) {
        if (chosen && environment !== chosen) {
            continue;
        }
        if (target && environment.get("Enabled") === false) {
            try {
                environment.set("Enabled", true);
            } catch (error) {
                throwIfAutomationDisconnected(error);
            }
            if (environment.get("Enabled") !== true) {
                throw new Error("CANoe 测试环境未启用");
            }
        }
        collectCommunicationModules(environment, batch.communicationModules);
    }
    if (target && target.module) {
        const module = uniqueOwner(batch.communicationModules, [target.module, target.moduleIdent,
            baseName(target.modulePath).replace(/\.[^.]+$/, "")], "TestModule");
        for (const other of batch.communicationModules) {
            if (other !== module && optionalProperty(other, "Enabled") !== false) {
                other.set("Enabled", false);
                if (other.get("Enabled") !== false) {
                    throw new Error("CANoe 其它模块仍然启用");
                }
            }
        }
        if (target.variant && optionalProperty(module, "TestVariant") !== target.variant) {
            module.set("TestVariant", target.variant);
            if (module.get("TestVariant") !== target.variant) {
                throw new Error("CANoe TestVariant 切换未生效 " + target.variant);
            }
        }
        batch.activeCommunicationModules = configureUnits([module]);
        if (target.variant && module.get("TestVariant") !== target.variant) {
            throw new Error("CANoe TestVariant 在勾选后已改变");
        }
    } else {
        batch.activeCommunicationModules = configureUnits(batch.communicationModules);
    }
}

async function configureProjectTests() {
    const start = task.monotonicMs();
    const plan = currentPlan();
    const batchName = "第 " + batch.activeProject.Index + "/" + run.configurationPlans.length
        + " 批，" + (plan.configuration || plan.configId);
    const count = plan.targets.length;
    task.info("正在选择用例（" + batchName + "，"
        + (count ? "计划 " + count + " 条" : "沿用工程勾选项") + "）");
    try {
        await selectProjectTests();
    } catch (error) {
        task.info("用例选择结束（" + batchName + "，耗时 " + (task.monotonicMs() - start)
            + " 毫秒），选择未完成，" + errorMessage(error));
        throw error;
    }
    task.info("用例选择结束（" + batchName + "，已确认 " + batch.selectedTestCases.length
        + " 条，耗时 " + (task.monotonicMs() - start) + " 毫秒）");
}

function selectProjectTests() {
    const setup = optionalProperty(canoe.configuration, "TestSetup");
    const environments = setup === undefined || setup === null
        ? null : optionalProperty(setup, "TestEnvironments");
    const activeEnvironments = environments === null || environments === undefined
        ? [] : selectionItems(environments).filter((environment) =>
            currentPlan().targets.length > 0
                || optionalProperty(environment, "Enabled") !== false);
    const target = currentPlan().targets[0];
    if (activeEnvironments.length > 0 && !(target && target.testConfiguration)) {
        batch.testMode = "communication";
        configureCommunication(activeEnvironments);
        return;
    }

    const configurations = optionalProperty(canoe.configuration, "TestConfigurations");
    const activeConfigurations = configurations === null || configurations === undefined
        ? [] : selectionItems(configurations).filter((configuration) =>
            currentPlan().targets.length > 0
                || optionalProperty(configuration, "Enabled") !== false);
    if (activeConfigurations.length > 0 && !(target && target.module)) {
        batch.testMode = "vtest";
        return configureVtest(activeConfigurations);
    }

    throw new Error("CANoe 工程中没有测试环境或测试配置");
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
    const first = collectionItems(configurations)[0];
    return first !== undefined
        && optionalProperty(first, "TestUnits") !== undefined;
}

function configureModuleExecution(module) {
    try {
        module.set("ExecuteRepeatedly", false);
    } catch (error) {
        throwIfAutomationDisconnected(error);
        // 部分 CANoe 版本或通信测试模块不支持该属性，继续使用工程配置的执行模式。
        task.warning("CANoe 测试模块不支持 ExecuteRepeatedly，"
            + `沿用模块的执行设置，${errorMessage(error)}`);
    }
}

async function openConfiguration() {
    if (canoe.application === null) {
        const error = new Error("尚未连接 CANoe 自动化服务");
        error.canoeFatal = true;
        throw error;
    }
    await canoe.openConfiguration(batch.configurationUri, {
        setupReady: hasProjectTestSetup,
        setupDescription: "CANoe 完成测试配置加载",
        configurationTimeoutMs: CANOE_CONFIGURATION_READY_TIMEOUT_MS,
        setupTimeoutMs: CANOE_TEST_SETUP_READY_TIMEOUT_MS,
        measurementStopTimeoutMs: CANOE_MEASUREMENT_STOP_TIMEOUT_MS
    });
    debug("已打开 CANoe 工程配置");
}

export async function prepare(projectPackage) {
    debug("开始准备工程");
    run = createRunState();
    batch = createBatchState();
    const root = openProjectRoot(projectPackage, "workspace://canoe-test/project");
    const project = loadProjectPlan(root, canoe.version);
    run.projectRootUri = project.rootUri;
    const configurations = readProjectCases(project);
    const selection = task.input("TEST_CASE_PATHS") ?? null;
    const planned = planSelectedCases(configurations, selection);
    run.configurationPlans = assignReportPrefixes(planned.plans);
    if (run.configurationPlans.length === 0) {
        throw new Error("TEST_CASE_PATHS 没有对应的 CANoe 工程或用例");
    }
    if (run.configurationPlans.length > 990) {
        throw new Error("CANOE_PROJECT 中的 .cfg 文件数量超过动态阶段上限");
    }
    for (const plan of run.configurationPlans) {
        if (plan.testCaseNames.length > 0) {
            publishCaseList(plan, plan.testCaseNames);
        }
    }
    // 首个工程提前核验，避免明知不兼容时仍启动 CANoe；后续工程到执行时再核验。
    canoe.validateProjectVersion(
        `${run.projectRootUri}/${run.configurationPlans[0].configuration}`);
    run.reportTypes = requiredChoices("CANOE_REPORT_TYPE", SUPPORTED_REPORT_TYPES);
    task.info(`CANoe 执行计划来源为 ${project.source}`);
    task.info(`CANoe 执行计划共 ${run.configurationPlans.length} 个配置`);
    run.configurationPlans.forEach((entry, index) => {
        task.info(`CANoe 工程 ${index + 1} · ${entry.configuration}`
            + (entry.testCaseNames.length > 0
                ? ` (测试用例 ${entry.testCaseNames.length > 8 ? entry.testCaseNames.length + " 条" : entry.testCaseNames.join("、")})` : ""));
    });
    debug(`准备完成，共 ${run.configurationPlans.length} 个工程，报告格式为 ${run.reportTypes.join(",")}`);
    task.progress(5);
}

export async function launch() {
    debug("正在启动 CANoe");
    const startMode = canoeStartMode();
    if (startMode.attachExisting) {
        debug("复用已运行的 CANoe 进程");
        task.info("正在连接已运行的 CANoe 进程");
        await canoe.launch({
            attachExisting: true
        });
        return;
    }
    const executable = canoe.installedExecutable();
    debug(`正在启动 CANoe ${canoe.version}，程序路径为 ${executable}`);
    debug(`将依次打开 ${run.configurationPlans.length} 个工程配置`);
    await canoe.launch({
        attachExisting: false,
        executable,
        clearTimeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS
    });
    debug(`已启动 CANoe 进程 (PID=${canoe.process.pid})`);
}

export async function connect() {
    debug("开始连接 CANoe");
    debug(canoe.attached
        ? "正在等待已运行的 CANoe 自动化服务"
        : "正在激活所配置的 CANoe 自动化服务");
    await canoe.connect({
        attached: canoe.attached,
        timeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS
    });
    debug("已连接 CANoe");
}

function prepareProjectExecution(index) {
    const plan = run.configurationPlans[index];
    if (plan === undefined) {
        throw new Error("CANoe 动态工程阶段引用了未知配置");
    }
    batch = createBatchState();
    batch.configurationUri = `${run.projectRootUri}/${plan.configuration}`;
    batch.currentReportPrefix = plan.reportPrefix;
    batch.activeProject = {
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
        Logs: [],
        LogWarnings: [],
        Artifacts: [],
        ReportsCollected: false
    };
    run.projectOutcomes.push(batch.activeProject);
}

function addProjectStage(index) {
    const plan = run.configurationPlans[index];
    if (plan === undefined) {
        throw new Error("无法为未知的 CANoe 配置添加动态阶段");
    }
    task.addStage({
        stageId: plan.configId,
        name: configurationName(plan),
        exportName: "executeProject",
        arguments: [index]
    });
}

function isFatalProjectError(error) {
    return Boolean(error && error.canoeFatal)
        || isAutomationDisconnectFailure(error);
}

function appendProjectExecutionError(message) {
    if (batch.activeProject === null || !message) {
        return;
    }
    const current = batch.activeProject.ExecutionError;
    if (!current.split("; ").includes(message)) {
        batch.activeProject.ExecutionError = current === ""
            ? message : `${current}; ${message}`;
    }
}

function updateProjectOutcome() {
    if (batch.activeProject === null) {
        return;
    }
    // 失败类 Verdict 也是已完成的用例，工程执行状态只检查结果是否齐全及流程错误。
    batch.activeProject.Completed = batch.executionCompleted && batch.expectedResultCount > 0
        && batch.results.length === batch.expectedResultCount;
    batch.activeProject.ExpectedResultCount = batch.expectedResultCount;
    batch.activeProject.Results = batch.results.map((result) => ({...result}));
    batch.activeProject.ReportErrors = batch.reportErrors.slice();
    batch.activeProject.Reports = batch.generatedReports.map((report) => ({
        Type: report.type,
        Uri: report.uri
    })).concat(batch.activeProject.Reports.filter(report => report.Type === REPORT_TYPE_BLF));
    batch.activeProject.Status = batch.activeProject.Completed
            && batch.activeProject.ExecutionError === ""
            && batch.activeProject.ReportErrors.length === 0
        ? "passed" : "failed";
}

async function closeMeasurementAndLogs() {
    let stopped = false;
    const started = batch.measurementStarted;
    try {
        await canoe.closeConfiguration({timeoutMs: CANOE_MEASUREMENT_STOP_TIMEOUT_MS});
        stopped = true;
    } finally {
        // 测量未能启动或未确认已停止时也应释放本批录制块。
        batch.measurementStarted = false;
        batch.recorder?.close(stopped);
    }
    // 录制和发布独立。所有收尾路径都在确认停测后统一判断两种来源是否允许发布。
    if (!started || !blfRequested()) return;
    if (batch.recorder?.root) {
        run.blfArchive.collect(batch.recorder.root, new Map(), batch.activeProject, true);
    }
    if (batch.blfBaseline !== null) {
        run.blfArchive.collect(run.projectRootUri, batch.blfBaseline, batch.activeProject);
    }
    const project = batch.activeProject;
    if (!project.Logs.length && !project.LogWarnings.length) {
        const warning = "本批未取得所选的 BLF，请检查工程录制状态和日志输出目录";
        project.LogWarnings.push(warning);
        task.warning(warning);
    }
}

async function closeProjectResources() {
    let cleanupError = null;
    if (batch.testStarted) {
        if (batch.testConfiguration !== null) {
            try {
                batch.testConfiguration.call("Stop");
            } catch (error) {
                try {
                    throwIfAutomationDisconnected(error);
                } catch (fatalError) {
                    cleanupError = fatalError;
                }
                if (cleanupError === null) {
                    cleanupError = error;
                    task.warning(`无法停止 CANoe 测试配置，${errorMessage(error)}`);
                }
            }
        }
        for (const module of batch.startedTargets) {
            if (module === batch.testConfiguration) continue;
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
                    task.warning(`无法停止 CANoe 通信测试模块，${errorMessage(error)}`);
                }
            }
        }
    }
    batch.activeTestTarget = null;
    try {
        const activeConfigurationUri = String(canoe.configurationUri || "");
        if (activeConfigurationUri.toLowerCase() === batch.configurationUri.toLowerCase()) {
            try {
                await closeMeasurementAndLogs();
            } catch (error) {
                if (cleanupError === null || isFatalProjectError(error)) {
                    cleanupError = error;
                }
            }
        } else {
            batch.recorder?.close(false);
            batch.measurementStarted = false;
        }
    } finally {
        release(batch.testConfigurationReport);
        release(batch.testUnits);
        release(batch.testConfiguration);
        batch.testConfiguration = null;
        batch.testConfigurationReport = null;
        batch.testUnits = null;
        batch.communicationModules = [];
        batch.activeCommunicationModules = [];
        batch.testStarted = false;
        batch.activeTestTarget = null;
    }
    if (cleanupError !== null) {
        throw cleanupError;
    }
}

export function beginExecution() {
    if (run.configurationPlans.length === 0) {
        throw new Error("没有可执行的 CANoe 配置");
    }
    task.info(`开始依次执行 ${run.configurationPlans.length} 个 CANoe 配置`);
    addProjectStage(0);
    task.progress(10);
}

export async function executeProject(index) {
    if (!Number.isInteger(index) || index < 0 || index >= run.configurationPlans.length) {
        throw new Error("CANoe 动态工程阶段索引无效");
    }
    prepareProjectExecution(index);
    const plan = run.configurationPlans[index];
    task.info(`正在打开 CANoe 工程 ${index + 1}/${run.configurationPlans.length} · ${plan.configuration}`);
    let fatalError = null;
    try {
        canoe.validateProjectVersion(batch.configurationUri);
        await configure();
        await startMeasurement();
        await execute();
        await collectCurrentProjectArtifacts();
    } catch (error) {
        appendProjectExecutionError(errorMessage(error));
        task.error(`CANoe 工程 ${plan.configuration} 执行失败，${errorMessage(error)}`);
        if (isFatalProjectError(error)) {
            fatalError = error;
        }
        try {
            await collectCurrentProjectArtifacts();
        } catch (reportError) {
            addReportError(`无法收集当前 CANoe 报告，${errorMessage(reportError)}`);
            if (isFatalProjectError(reportError)) {
                fatalError = fatalError || reportError;
            }
        }
    }

    try {
        await closeProjectResources();
    } catch (error) {
        appendProjectExecutionError(`工程清理失败，${errorMessage(error)}`);
        if (isFatalProjectError(error)) {
            fatalError = fatalError || error;
        }
    }
    updateProjectOutcome();
    task.info(`CANoe 工程 ${plan.configuration} 执行结束，${batch.activeProject.Status === "passed" ? "执行成功" : "执行失败"}`);
    if (fatalError !== null) {
        throw fatalError;
    }
    if (task.isCancelled()) {
        task.checkCancelled();
    }
    if (index + 1 < run.configurationPlans.length) {
        addProjectStage(index + 1);
    }
}

export function summarizeExecution() {
    updateProjectOutcome();
    publishExecutionSummary();
    const failures = run.projectOutcomes.filter((project) => project.Status !== "passed");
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
    if (run.configurationPlans.length === 0 || run.projectOutcomes.length !== run.configurationPlans.length) {
        throw new Error("CANoe 工程执行失败，尚有工程未执行");
    }
    task.progress(100);
}

async function startMeasurement() {
    task.checkCancelled();
    debug("正在启动测量");
    const running = await canoe.ensureMeasurementStarted({
        readyTimeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS,
        startTimeoutMs: CANOE_MEASUREMENT_START_TIMEOUT_MS
    });
    batch.measurementStarted = true;
    batch.recorder?.start();
    if (running) {
        debug("测量已在运行");
    }
    debug("测量已启动");
}

async function configure() {
    debug(`正在配置测试`);
    await openConfiguration();
    await configureProjectTests();
    configureNativeReport({
        mode: batch.testMode,
        requested: nativeReportRequested(),
        testConfigurationReport: batch.testConfigurationReport,
        format: nativeReportFormat(run.reportTypes),
        abortOnError: throwIfAutomationDisconnected
    });
    const reportFileBaseline = reportFileSnapshot(null, true);
    batch.reportFileTracker = new ReportFileTracker(
        reportFileBaseline, CANOE_REPORT_STABLE_OBSERVATIONS);
    if (recordingEnabled()) {
        batch.recorder = new BlfRecorder(batch.activeProject);
        batch.recorder.prepare(canoe.configuration);
    }
    debug(`测试配置完成（${batch.testMode === "communication" ? "通信测试" : "vTESTstudio"}）`);
}

async function execute() {
    debug(`开始执行测试，预计收到 ${batch.expectedResultCount} 条用例结果`);
    if (batch.selectedTestCases.length === 0) {
        throw new Error("尚未配置 CANoe 测试用例");
    }
    // 只有 Start 成功的当前目标能产生用例事件，避免读取尚未启动模块的旧判定。
    async function runTarget(target, items, running, description) {
        target.call("Start");
        batch.activeTestTarget = target;
        batch.testStarted = true;
        batch.startedTargets.push(target);
        batch.lastCaseProgressAt = task.monotonicMs();
        for (const item of items) {
            batch.pendingCases.set(item.nodeId, item);
        }
        await wait.until(() => {
            batch.recorder?.checkProjectRecording();
            pollTestCases();
            task.progress(progressInRange(10, 95, batch.results.length, batch.expectedResultCount,
                batch.activeProject.Index - 1, run.configurationPlans.length));
            return batch.pendingCases.size === 0 && (!running || !running());
        }, {
            timeoutMs: CANOE_EXECUTION_NO_PROGRESS_TIMEOUT_MS,
            progress: () => batch.results.length,
            description
        });
        batch.activeTestTarget = null;
    }
    if (batch.testMode === "communication") {
        if (batch.activeCommunicationModules.length === 0) {
            throw new Error("尚未配置 CANoe 通信测试模块");
        }
        const byModule = new Map();
        for (const item of batch.selectedTestCases) {
            if (!byModule.has(item.owner)) byModule.set(item.owner, []);
            byModule.get(item.owner).push(item);
        }
        for (const module of batch.activeCommunicationModules) {
            const items = byModule.get(module);
            if (!items?.length) throw new Error("通信模块没有已确认的用例");
            task.checkpoint();
            configureModuleExecution(module);
            // ITSTestModule7 没有 Running 等状态属性，通信模块以本次启动后的用例判定收齐为准。
            await runTarget(module, items, null,
                "CANoe 通信测试模块执行结束");
        }
    } else {
        if (batch.testConfiguration === null) {
            throw new Error("尚未设置 CANoe 测试配置");
        }
        await runTarget(batch.testConfiguration, batch.selectedTestCases,
            () => optionalProperty(batch.testConfiguration, "Running") === true,
            "CANoe 测试配置执行结束");
    }
    batch.executionCompleted = true;
    debug(`测试执行完成，收到 ${batch.results.length} 条用例结果`);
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
    if (run.publishedArtifactUris.includes(destination)) {
        if (batch.activeProject !== null
                && !batch.activeProject.Artifacts.includes(destination)) {
            batch.activeProject.Artifacts.push(destination);
        }
        return false;
    }
    fs.copy(source, destination, true);
    task.publish(slot, destination, baseName(relative), mediaType, group,
                 instance);
    run.publishedArtifactUris.push(destination);
    if (batch.activeProject !== null) {
        batch.activeProject.Artifacts.push(destination);
    }
    return true;
}

function publishSelectedReports() {
    for (const report of batch.generatedReports) {
        if (!fs.exists(report.uri)) {
            addReportError(`缺少请求的 CANoe ${report.type} 报告`);
            continue;
        }
        try {
            const root = report.uri.startsWith("workspace://") ? reportWorkRootUri() : run.projectRootUri;
            const sourceRelative = relativePath(root, report.uri);
            // 保留工程内相对目录，避免不同模块的同名报告互相覆盖。
            const relative = `reports/${batch.currentReportPrefix}/${sourceRelative}`;
            const count = (run.publicationTypeCounts[report.type] || 0) + 1;
            const instance = reportPublicationInstance(report.type, count);
            // 分组路径固定为「工程/报告类型」，界面据此逐级归类产物。
            const group = `${batch.currentReportPrefix}/${String(report.type).toLowerCase()}`;
            if (publishArtifact(report.uri, relative, "CANOE_REPORT", instance,
                                reportMediaType(report.type), group)) {
                run.publicationTypeCounts[report.type] = count;
            }
        } catch (error) {
            addReportError(`无法发布 CANoe ${report.type} 报告，${errorMessage(error)}`);
        }
    }
}

function reportStructuredResults() {
    if (run.structuredResultsReported || !run.caseResults.summary.total) return;
    run.structuredResultsReported = true;
    try {
        task.reportResult(run.caseResults.summary);
    } catch (error) {
        task.warning(`无法上报 CANoe 用例结果，${errorMessage(error)}`);
    }
}

function publishExecutionSummary() {
    if (run.summaryPublished) {
        return;
    }
    // 正常汇总和中断补收共用一次发布，摘要引用最终归档及分卷在包内的路径。
    run.blfArchive.publish(run.projectOutcomes);
    const summaryUri = "artifact://canoe-test/execution-result.json";
    const completed = run.configurationPlans.length > 0
        && run.projectOutcomes.length === run.configurationPlans.length
        && run.projectOutcomes.every((project) => project.Completed);
    const allResults = run.projectOutcomes.flatMap((project) => project.Results);
    const passed = completed
        && run.projectOutcomes.every((project) => project.Status === "passed")
        && allResults.every((result) => result.passed);
    const allReportErrors = run.projectOutcomes.flatMap((project) => project.ReportErrors);
    const executionErrors = run.projectOutcomes
        .map((project) => project.ExecutionError)
        .filter((message) => message !== "");
    fs.writeText(summaryUri, JSON.stringify({
        TaskId: task.id(),
        Completed: completed,
        Passed: passed,
        ProjectCount: run.configurationPlans.length,
        StartedProjectCount: run.projectOutcomes.length,
        CompletedProjectCount: run.projectOutcomes.filter((project) => project.Completed).length,
        Results: allResults,
        Projects: run.projectOutcomes,
        ExecutionErrors: executionErrors,
        ReportErrors: allReportErrors
    }, null, 2), true);
    task.publish("CANOE_EXECUTION_RESULT", summaryUri,
                 "CANoe 执行结果", "application/json", "");
    run.summaryPublished = true;
}

async function collectCurrentProjectArtifacts() {
    if (batch.activeProject === null || batch.activeProject.ReportsCollected) {
        return;
    }
    debug(`正在收集当前工程产物 (${batch.activeProject.Configuration})`);
    if (batch.testStarted && !batch.executionCompleted) {
        appendProjectExecutionError("用例尚未全部完成，CANoe 执行已中断");
        try {
            if (batch.activeTestTarget !== null) {
                batch.activeTestTarget.call("Stop");
                batch.activeTestTarget = null;
            }
            pollTestCases(true);
        } catch (error) {
            throwIfAutomationDisconnected(error);
            addReportError(`中断后无法完成 CANoe 收尾，${errorMessage(error)}`);
        } finally {
            // 即使 Stop 或 COM 回读失败，也不能把执行中标记带到下一批。
            clearInterruptedCase();
        }
    }
    if (batch.testStarted && nativeReportRequested()) {
        try {
            await generateSelectedReports({
                ignoreCancellation: task.isCancelled(),
                // 中断或取消时测试不会自行结束，直接停止测量让 CANoe 写出部分报告。
                flushImmediately: !batch.executionCompleted || task.isCancelled()
            });
        } catch (error) {
            throwIfAutomationDisconnected(error);
            if (task.isCancelled()) {
                throw error;
            }
            addReportError(`生成 CANoe 报告失败，${errorMessage(error)}`);
        }
    } else if (!batch.testStarted) {
        debug("测试未启动，跳过报告收集");
    }
    publishSelectedReports();
    batch.activeProject.ReportsCollected = true;
    updateProjectOutcome();
    debug(`当前工程原生及转换报告收集完成，共 ${batch.generatedReports.length} 份`);
}

export async function collectArtifacts() {
    debug("开始收集执行产物");
    if (batch.activeProject !== null && !batch.activeProject.ReportsCollected) {
        try {
            await collectCurrentProjectArtifacts();
        } catch (error) {
            appendProjectExecutionError(`收集最终报告失败，${errorMessage(error)}`);
            addReportError(errorMessage(error));
            updateProjectOutcome();
            task.warning(`无法收集 CANoe 最终报告，${errorMessage(error)}`);
        }
    }
    // 宿主中断工程阶段后仍会执行补收，此时正常收尾可能尚未运行。
    if (batch.measurementStarted || batch.recorder?.collection) {
        try {
            await closeMeasurementAndLogs();
        } catch (error) {
            appendProjectExecutionError(`结束测量并补收日志失败，${errorMessage(error)}`);
        }
    }
    updateProjectOutcome();
    try {
        publishExecutionSummary();
    } catch (error) {
        task.warning(`无法发布 CANoe 执行摘要，${errorMessage(error)}`);
    }
    reportStructuredResults();
    task.progress(100);
    debug(`产物收集完成，共 ${run.projectOutcomes.length} 个工程`);
}

export async function cleanup() {
    debug(`开始清理，测量${canoe.measurementRunning ? "运行中" : "已停止"}，测试${batch.testStarted ? "已启动" : "未启动"}，${canoe.ownsProcess ? "进程由本任务启动" : "复用已有进程"}`);
    try {
        if (batch.testStarted) {
            if (batch.testConfiguration !== null) {
                try {
                    debug("正在停止测试配置");
                    batch.testConfiguration.call("Stop");
                } catch (error) {
                    task.warning(`无法停止 CANoe 测试配置，${errorMessage(error)}`);
                }
            }
            for (const module of batch.startedTargets) {
                if (module === batch.testConfiguration) continue;
                try {
                    debug("正在停止通信测试模块");
                    module.call("Stop");
                } catch (error) {
                    task.warning(`无法停止 CANoe 通信测试模块，${errorMessage(error)}`);
                }
            }
        }
    } catch (error) {
        task.warning(`无法停止 CANoe 测试，${errorMessage(error)}`);
    }
    if (batch.measurementStarted || batch.recorder?.collection) {
        try {
            await closeMeasurementAndLogs();
        } catch (error) {
            task.warning(`清理 BLF 录制失败，${errorMessage(error)}`);
        }
    }
    run.blfArchive.publish(run.projectOutcomes);
    try {
        await canoe.close({
            quit: canoe.ownsProcess || Boolean(task.option("QuitAttachedInstance", false))
        });
    } finally {
        release(batch.testConfigurationReport);
        release(batch.testUnits);
        release(batch.testConfiguration);
        batch = createBatchState();
        run = createRunState();
        debug("清理完成");
    }
}
