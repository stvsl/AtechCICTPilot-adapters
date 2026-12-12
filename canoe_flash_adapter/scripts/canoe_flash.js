import { optionalRequirement } from "@utils/input.js";
import * as fs from "@atech/fs";
import * as task from "@atech/task";

import {
    CanoeSession, canoeStartMode, collectionCount, collectionItems,
    errorMessage, optionalProperty, release, throwIfAutomationDisconnected
} from "@sdk/canoe/session.js";

/*
 * CANoe Automation 模型保留在适配器中；宿主只提供通用 COM 桥，
 * 诊断和 CAPL 逻辑由 CANoe 工程中的 FlashDownLoad 测试模块负责。
 */
const CONTRACT_VERSION = "1.0";
const DEFAULT_FLASH_MODULE = "FlashDownLoad";
const DEFAULT_INPUT_DIRECTORY = "Input";
const DEFAULT_CONFIGURATION_TIMEOUT_MS = 120000;
const DEFAULT_FLASH_TIMEOUT_MS = 1800000;
const CANOE_AUTOMATION_READY_TIMEOUT_MS = 120000;
const CANOE_MEASUREMENT_STOP_TIMEOUT_MS = 120000;
const CANOE_CONFIGURATION_READY_TIMEOUT_MS = 120000;
const CANOE_TEST_SETUP_READY_TIMEOUT_MS = 120000;
const CANOE_POLL_INTERVAL_MS = 250;

let userFiles = null;
let flashModule = null;
let flashReport = null;
let projectDescriptor = null;
let projectRootUri = "";
let configurationUri = "";
let firmwareUri = "";
let reportUri = "";
let inputDirectoryUri = "";
let flashParameters = {};
let flashStarted = false;

function debug(message) {
    task.info(`[CANoe 调试] ${message}`);
}

const canoe = new CanoeSession({
    version: task.device("CANOE_VERSION"),
    intervalMs: CANOE_POLL_INTERVAL_MS,
    debug
});
const wait = canoe.waiter;

function requireSafeRelativePath(value, field) {
    if (typeof value !== "string" || value.length === 0
            || value.includes("\\") || value.startsWith("/")
            || value.includes(":")
            || value.split("/").some((part) => part === "" || part === "." || part === "..")) {
        throw new Error(`${field} 必须为安全的相对路径`);
    }
    return value;
}

function baseName(uri) {
    const parts = String(uri).split("/");
    const name = parts[parts.length - 1];
    if (!name || name === "." || name === "..") {
        throw new Error(`无法从以下路径确定文件名 ${uri}`);
    }
    return name;
}

function clamp(value, lower, upper) {
    return Math.max(lower, Math.min(upper, Number(value)));
}

function readJson(uri, field) {
    if (!uri || !fs.exists(uri)) {
        throw new Error(`${field} 不存在`);
    }
    let value;
    try {
        value = JSON.parse(fs.readText(uri));
    } catch (error) {
        throw new Error(`${field} 的 JSON 格式无效，${error.message}`);
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`${field} 必须包含 JSON 对象`);
    }
    return value;
}

function escapeXml(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

function applySystemVariables(uri, values) {
    if (!uri || Object.keys(values).length === 0) {
        return;
    }
    let xml = fs.readText(uri);
    let changed = 0;
    xml = xml.replace(/<variable\b[^>]*>/gi, (tag) => {
        const nameMatch = tag.match(/\bname\s*=\s*([\"'])(.*?)\1/i);
        if (!nameMatch || !Object.prototype.hasOwnProperty.call(values, nameMatch[2])) {
            return tag;
        }
        const value = escapeXml(values[nameMatch[2]]);
        const startValue = new RegExp("\\bstartValue\\s*=\\s*([\\\"'])(.*?)\\1", "i");
        changed += 1;
        if (startValue.test(tag)) {
            return tag.replace(startValue, `startValue=\"${value}\"`);
        }
        return tag.replace(/\s*\/?>(\s*)$/, ` startValue=\"${value}\"$&`);
    });
    if (changed > 0) {
        fs.writeText(uri, xml);
        task.info(`已更新 ${changed} 个 CANoe 系统变量，文件为 ${uri}`);
    }
}

function findFile(rootUri, predicate) {
    if (!rootUri || !fs.exists(rootUri)) {
        return "";
    }
    const entries = fs.list(rootUri, true);
    for (const entry of entries) {
        if (entry.type === "file" && predicate(entry)) {
            return entry.uri;
        }
    }
    return "";
}

function descriptorPath(name, fallback) {
    const value = projectDescriptor && projectDescriptor[name];
    return value === undefined || value === null || value === "" ? fallback : value;
}

function normalizeName(value) {
    return String(value).trim().toLowerCase();
}

function findNamed(collection, expectedName) {
    const wanted = normalizeName(expectedName);
    for (const item of collectionItems(collection)) {
        try {
            if (normalizeName(item.get("Name")) === wanted) {
                return item;
            }
        } catch (error) {
            throwIfAutomationDisconnected(error);
            // 后续缺少模块的错误会包含可操作的模块名称。
        }
    }
    return null;
}

function stateIsTerminal(state) {
    const value = normalizeName(state);
    return value === "0" || value === "stopped" || value === "finished"
        || value === "completed" || value === "passed" || value === "failed"
        || value === "cstopped" || value === "cfinished"
        || value === "ccompleted" || value === "cpassed" || value === "cfailed"
        || value === "cverdictpassed" || value === "cverdictfailed";
}

function moduleFinished() {
    if (!flashStarted) {
        return false;
    }
    const running = optionalProperty(flashModule, "Running");
    if (running !== undefined) {
        return running !== true;
    }
    const state = optionalProperty(flashModule, "State");
    if (state !== undefined) {
        return stateIsTerminal(state);
    }
    const report = reportPathUri();
    return Boolean(report && fs.exists(report));
}

function stopFlashModule() {
    if (flashModule !== null && !moduleFinished()) {
        flashModule.call("Stop");
    }
}

function moduleProgress() {
    const progress = optionalProperty(flashModule, "Progress");
    if (progress === undefined) {
        return 0;
    }
    const value = Number(progress);
    return Number.isFinite(value) ? clamp(value, 0, 100) : 0;
}

function moduleVerdict() {
    const verdict = optionalProperty(flashModule, "Verdict");
    return verdict === undefined ? "" : normalizeName(verdict);
}

function verdictPassed(verdict) {
    const value = normalizeName(verdict);
    return value === "passed" || value === "pass" || value === "cverdictpassed"
        || value === "0";
}

function nativePathToWorkspaceUri(nativePath) {
    if (!nativePath || !projectRootUri) {
        return "";
    }
    const root = fs.nativePath(projectRootUri).replace(/\\/g, "/").replace(/\/$/, "");
    const candidate = String(nativePath).replace(/\\/g, "/");
    const lowerRoot = root.toLowerCase();
    const lowerCandidate = candidate.toLowerCase();
    if (lowerCandidate !== lowerRoot && !lowerCandidate.startsWith(`${lowerRoot}/`)) {
        return "";
    }
    const relative = candidate.substring(root.length).replace(/^\/+/, "");
    return relative ? `${projectRootUri}/${relative}` : projectRootUri;
}

function reportPathUri() {
    if (reportUri && fs.exists(reportUri)) {
        return reportUri;
    }
    if (flashReport === null) {
        return "";
    }
    const native = optionalProperty(flashReport, "LastWrittenFullName")
        || optionalProperty(flashReport, "LastWrittenFullPath");
    return nativePathToWorkspaceUri(native);
}

function expectedVersion() {
    if (projectDescriptor && projectDescriptor.ExpectedVersion) {
        return String(projectDescriptor.ExpectedVersion);
    }
    if (flashParameters.ExpectedVersion) {
        return String(flashParameters.ExpectedVersion);
    }
    const name = baseName(firmwareUri);
    const withoutExtension = name.replace(/\.[^.]+$/, "");
    const separator = withoutExtension.lastIndexOf("_");
    return separator >= 0 ? withoutExtension.substring(separator + 1) : withoutExtension;
}

function extractReportedVersion(uri) {
    if (!uri || !fs.exists(uri)) {
        return "";
    }
    const text = fs.readText(uri);
    const patterns = [
        /softwareVer\s*[:=]\s*[\"']?([^\"'\s<]+)/i,
        /ECUSoftwareVersionNumber\s*[=:>]\s*[\"']?([^\"'\s<]+)/i,
        /F189\s*[:=]\s*[\"']?([^\"'\s<]+)/i,
        /software[_ ]?version\s*[:=]\s*[\"']?([^\"'\s<]+)/i
    ];
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match && match[1]) {
            return match[1].trim();
        }
    }
    return "";
}

function hasFlashTestSetup() {
    const currentConfiguration = canoe.configuration;
    const setup = optionalProperty(currentConfiguration, "TestSetup");
    const environments = setup === undefined || setup === null
        ? null : optionalProperty(setup, "TestEnvironments");
    return environments !== null && environments !== undefined
        && collectionCount(environments) > 0;
}

async function openConfiguration() {
    if (canoe.application === null) {
        throw new Error("尚未连接 CANoe 自动化服务");
    }
    await canoe.openConfiguration(configurationUri, {
        setupReady: hasFlashTestSetup,
        setupDescription: "CANoe 测试环境加载完成",
        configurationTimeoutMs: CANOE_CONFIGURATION_READY_TIMEOUT_MS,
        setupTimeoutMs: CANOE_TEST_SETUP_READY_TIMEOUT_MS,
        measurementStopTimeoutMs: CANOE_MEASUREMENT_STOP_TIMEOUT_MS
    });
}

export async function prepare(projectPackage, softwarePackage) {
    projectRootUri = "workspace://canoe-project";
    configurationUri = "";
    firmwareUri = "";
    reportUri = "";
    projectDescriptor = null;
    flashParameters = {};
    inputDirectoryUri = "";
    flashStarted = false;
    fs.extractZip(projectPackage, projectRootUri);
    const descriptorUri = `${projectRootUri}/canoe-project.json`;
    if (!fs.exists(descriptorUri)) {
        throw new Error("CANOE_PROJECT 必须包含 canoe-project.json");
    }
    projectDescriptor = readJson(descriptorUri, "canoe-project.json");
    if (Array.isArray(projectDescriptor)) {
        throw new Error("canoe-project.json 必须包含一个对象");
    }
    if (String(projectDescriptor.ContractVersion) !== CONTRACT_VERSION) {
        throw new Error(`不支持此 canoe-project.json 契约版本 ${projectDescriptor.ContractVersion}`);
    }

    const configurationPath = requireSafeRelativePath(
        descriptorPath("Configuration", ""), "Configuration");
    configurationUri = `${projectRootUri}/${configurationPath}`;
    if (!fs.exists(configurationUri)) {
        throw new Error(`缺少 CANoe 配置 ${configurationPath}`);
    }
    canoe.validateProjectVersion(configurationUri);

    const inputPath = requireSafeRelativePath(
        descriptorPath("InputDirectory", DEFAULT_INPUT_DIRECTORY), "InputDirectory");
    inputDirectoryUri = `${projectRootUri}/${inputPath}`;
    if (!fs.exists(inputDirectoryUri)) {
        fs.mkdir(inputDirectoryUri);
    }
    const firmwareName = baseName(softwarePackage);
    firmwareUri = `${inputDirectoryUri}/${firmwareName}`;
    fs.copy(softwarePackage, firmwareUri, true);

    const parametersUri = optionalRequirement("FLASH_PARAMETERS");
    if (parametersUri) {
        const parameters = readJson(parametersUri, "FLASH_PARAMETERS");
        const variables = parameters.sysVariables || parameters.SysVariables
            || parameters.variables || parameters.Variables;
        flashParameters = variables && typeof variables === "object"
            ? Object.assign({}, parameters, variables) : parameters;
    }
    const variablePath = descriptorPath("SystemVariableFile", "");
    const variableUri = variablePath
        ? `${projectRootUri}/${requireSafeRelativePath(variablePath, "SystemVariableFile")}`
        : (() => {
            const variableDirectory = descriptorPath("SystemVariableDirectory", "");
            const directoryUri = variableDirectory
                ? `${projectRootUri}/${requireSafeRelativePath(variableDirectory, "SystemVariableDirectory")}`
                : projectRootUri;
            return findFile(directoryUri,
                            (entry) => entry.name.toLowerCase().endsWith(".vsysvar"));
        })();
    if (variableUri && !fs.exists(variableUri)) {
        throw new Error(`缺少 CANoe 系统变量文件 ${variablePath}`);
    }
    if (variableUri && !Object.prototype.hasOwnProperty.call(flashParameters, "fileName")) {
        flashParameters.fileName = firmwareName;
    }
    applySystemVariables(variableUri, flashParameters);
    task.info(`CANoe 工程已准备好，配置文件为 ${configurationUri}`);
    task.progress(5);
}

export async function launch() {
    const startMode = canoeStartMode();
    if (startMode.attachExisting) {
        task.info("正在连接已运行的 CANoe 进程");
        await canoe.launch({
            attachExisting: true
        });
        return;
    }
    const executable = canoe.installedExecutable();
    await canoe.launch({
        attachExisting: false,
        executable,
        clearTimeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS,
    });
    task.info(`已从检测到的安装目录启动 CANoe ${canoe.version} 进程 (PID=${canoe.process.pid})`);
}

export async function connect() {
    await canoe.connect({
        attached: canoe.attached,
        timeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS
    });
    task.info(canoe.attached
        ? "已连接到运行中的 CANoe 实例"
        : "已连接 CANoe 自动化服务");
}

export async function startMeasurement() {
    await openConfiguration();
    await canoe.ensureMeasurementStarted({
        readyTimeoutMs: CANOE_AUTOMATION_READY_TIMEOUT_MS,
        startTimeoutMs: DEFAULT_CONFIGURATION_TIMEOUT_MS
    });
    task.progress(10);
}

export async function validateContract() {
    await openConfiguration();
    userFiles = canoe.configuration.get("UserFiles");
    const setup = canoe.configuration.get("TestSetup");
    const environments = setup.get("TestEnvironments");
    const environment = collectionItems(environments)[0];
    if (environment === undefined) {
        throw new Error("CANoe 配置中没有测试环境");
    }
    const modules = environment.get("TestModules");
    const moduleName = descriptorPath("FlashModule", DEFAULT_FLASH_MODULE);
    flashModule = findNamed(modules, moduleName);
    if (flashModule === null) {
        throw new Error(`找不到 CANoe 测试模块 ${moduleName}`);
    }
    flashModule.set("Enabled", true);
    flashStarted = false;
    flashReport = optionalProperty(flashModule, "Report");
    userFiles.call("Add", fs.nativePath(firmwareUri));
    task.info(`CANoe 模块 ${moduleName} 已加载`);
    task.progress(15);
}

export async function flash() {
    const timeout = Number(projectDescriptor && projectDescriptor.FlashTimeoutMs)
        || DEFAULT_FLASH_TIMEOUT_MS;
    if (flashModule === null) {
        throw new Error("尚未加载 FlashDownLoad 模块");
    }
    flashModule.set("ExecuteRepeatedly", false);
    flashModule.call("Start");
    flashStarted = true;
    await wait.delay(100, {onCancel: stopFlashModule});
    await wait.until(() => {
        const finished = moduleFinished();
        if (!finished) {
            const progress = moduleProgress();
            task.progress(15 + Math.round(progress * 0.8));
        }
        return finished;
    }, {
        timeoutMs: timeout,
        intervalMs: 500,
        description: "FlashDownLoad 刷写完成",
        isReady: (value) => value === true,
        onCancel: stopFlashModule
    });
    reportUri = reportPathUri();
    const reportedVersion = extractReportedVersion(reportUri);
    const expected = expectedVersion();
    const verdict = moduleVerdict();
    if (!reportedVersion || reportedVersion !== expected
            || (verdict && !verdictPassed(verdict))) {
        throw new Error(`刷写校验失败，预期版本为 ${expected}，实际版本为 ${reportedVersion || "<empty>"}`);
    }
    task.progress(96);
}

export async function collectArtifacts() {
    const artifactPaths = Array.isArray(projectDescriptor && projectDescriptor.Artifacts)
        ? projectDescriptor.Artifacts.slice() : [];
    const finalReportUri = reportPathUri();
    const projectPrefix = `${projectRootUri}/`;
    if (finalReportUri && finalReportUri.startsWith(projectPrefix)) {
        const relativeReport = finalReportUri.substring(projectPrefix.length);
        if (!artifactPaths.includes(relativeReport)) {
            artifactPaths.push(relativeReport);
        }
    }
    for (const [index, path] of artifactPaths.entries()) {
        const relativePath = requireSafeRelativePath(path, "Artifacts 中的路径");
        const source = `${projectRootUri}/${relativePath}`;
        if (!fs.exists(source)) {
            task.warning(`缺少 CANoe 产物 ${relativePath}`);
            continue;
        }
        const destination = `artifact://canoe/${relativePath}`;
        fs.copy(source, destination, true);
        const mediaType = relativePath.toLowerCase().endsWith(".json")
            ? "application/json" : "application/octet-stream";
        // 最终报告使用单实例槽位；其余附加产物按清单顺序生成 ASCII 实例名，
        // 避免工程相对路径中的非 ASCII 字符或冒号进入产物标识。
        if (source === finalReportUri) {
            task.publish("REPORT_URI", destination, baseName(relativePath),
                         mediaType, "");
        } else {
            task.publish("ARTIFACT", destination, baseName(relativePath),
                         mediaType, "", `a${index}`);
        }
    }
    task.progress(100);
}

export async function cleanup() {
    try {
        try {
            stopFlashModule();
        } catch (error) {
            task.warning(`无法停止 FlashDownLoad，${errorMessage(error)}`);
        }
        await canoe.close({
            quit: canoe.ownsProcess || Boolean(task.option("QuitAttachedInstance", false))
        });
    } finally {
        release(flashReport);
        release(flashModule);
        release(userFiles);
        userFiles = null;
        flashModule = null;
        flashReport = null;
        projectDescriptor = null;
        projectRootUri = "";
        configurationUri = "";
        firmwareUri = "";
        reportUri = "";
        inputDirectoryUri = "";
        flashParameters = {};
        flashStarted = false;
    }
}
