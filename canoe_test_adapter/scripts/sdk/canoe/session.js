import * as com from "@atech/com";
import * as cli from "@atech/cli";
import * as fs from "@atech/fs";
import * as task from "@atech/task";

import {Poller, errorMessage} from "@atech/utils/wait.js";
import {deadline} from "@atech/utils/time.js";

const CANOE_PROG_ID = "CANoe.Application";
const CANOE_EXECUTABLE_ID = "CANOE_EXECUTABLE";
const CANOE_COM_REGISTRAR_ID = "CANOE_COM_REGISTRAR";
const SUPPORTED_CANOE_VERSIONS = ["15", "16", "17", "18", "19", "20"];
const DEFAULT_TIMEOUT_MS = 2147483647;
const COM_REGISTRATION_TIMEOUT_MS = 60000;
const CANOE_CLASS_FACTORY_GRACE_MS = 5000;
const CANOE_NOT_READY_CODE = "CANOE_NOT_READY";
const CANOE_INSTANCE_MISMATCH_CODE = "CANOE_INSTANCE_MISMATCH";
const CANOE_VERSION_MISMATCH_CODE = "CANOE_VERSION_MISMATCH";
const CANOE_COM_REGISTRATION_FAILED_CODE = "CANOE_COM_REGISTRATION_FAILED";

function normalizeCanoeVersion(value) {
    const version = String(value === undefined || value === null ? "" : value).trim();
    if (!SUPPORTED_CANOE_VERSIONS.includes(version)) {
        throw new Error(
            `不支持 CANoe 版本“${version}”，可选版本为 `
            + SUPPORTED_CANOE_VERSIONS.join(", "));
    }
    return version;
}

function configurationHeader(bytes) {
    // CANoe 的版本字段为 ASCII；UTF-16 文件头按 BOM 解码，正文只读取前 4 KiB。
    const littleEndian = bytes[0] === 0xff && bytes[1] === 0xfe;
    const bigEndian = bytes[0] === 0xfe && bytes[1] === 0xff;
    if (!littleEndian && !bigEndian) {
        return new TextDecoder().decode(bytes);
    }
    let text = "";
    for (let index = 2; index + 1 < bytes.length; index += 2) {
        const code = littleEndian
            ? bytes[index] | (bytes[index + 1] << 8)
            : (bytes[index] << 8) | bytes[index + 1];
        text += String.fromCharCode(code);
    }
    return text;
}

function release(object) {
    if (object === null || object === undefined) {
        return;
    }
    try {
        object.release();
    } catch (_) {
        // 宿主会在阶段结束时回收仍未释放的 COM 句柄。
    }
}

function optionalProperty(object, name) {
    if (object === null || object === undefined) {
        return undefined;
    }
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

function contextualError(context, error) {
    const wrapped = new Error(`${context}: ${errorMessage(error)}`);
    if (error && typeof error.code === "string") {
        wrapped.code = error.code;
    }
    if (error && error.details && typeof error.details === "object") {
        wrapped.details = error.details;
    }
    return wrapped;
}

function processOutput(result) {
    return [result && result.standardError, result && result.standardOutput]
        .map((value) => String(value === undefined || value === null ? "" : value).trim())
        .filter((value) => value !== "")
        .join("; ");
}

function hresult(error) {
    const detail = error && error.details && error.details.hresult;
    if (detail !== undefined && detail !== null && String(detail).trim() !== "") {
        return String(detail).trim().toLowerCase();
    }
    const match = errorMessage(error).match(/0x[0-9a-f]{8}/i);
    return match ? match[0].toLowerCase() : "";
}

function isAutomationDisconnectFailure(error) {
    const code = hresult(error);
    return code === "0x800706ba" || code === "0x800706be"
        || code === "0x80010108"
        || /rpc server is unavailable|rpc 服务器不可用|远程过程调用失败|object invoked has disconnected|对象已与其客户端断开连接/i
            .test(errorMessage(error));
}

function isTransientComFailure(error) {
    const message = errorMessage(error);
    return !isAutomationDisconnectFailure(error)
        && ((error && error.code === CANOE_NOT_READY_CODE)
            || /0x80010001|0x8001010a|0x8001010d|call was rejected|调用被拒绝|server busy|服务器忙/i
                .test(message));
}

function isTransientActivationFailure(error) {
    return (error && error.code === CANOE_INSTANCE_MISMATCH_CODE)
        || isTransientComFailure(error) || isAutomationDisconnectFailure(error)
        || /0x80080005|server execution failed|服务器运行失败/i
            .test(errorMessage(error));
}

function normalizeNativePath(value) {
    let path = String(value === undefined || value === null ? "" : value).trim();
    if (path.length >= 2
            && ((path.startsWith('"') && path.endsWith('"'))
                || (path.startsWith("'") && path.endsWith("'")))) {
        path = path.substring(1, path.length - 1).trim();
    }
    path = path.replace(/\\/g, "/");
    if (path.toLowerCase().startsWith("//?/")) {
        path = path.substring(4);
    }
    return path.replace(/\/+$/, "").toLowerCase();
}

function parentNativePath(path) {
    const normalized = normalizeNativePath(path);
    const separator = normalized.lastIndexOf("/");
    return separator < 0 ? "" : normalized.substring(0, separator);
}

function registeredCanoeExecutable(comApi, allowMissing) {
    try {
        return String(comApi.registeredLocalServerExecutable(CANOE_PROG_ID)).trim();
    } catch (error) {
        const code = hresult(error);
        const missing = (error && error.code === "NOT_FOUND")
            || code === "0x80040154" || code === "0x800401f3";
        if (allowMissing && missing) {
            return "";
        }
        const wrapped = contextualError(
            "无法检查 CANoe 自动化服务的 COM 注册信息", error);
        wrapped.canoeFatal = true;
        throw wrapped;
    }
}

export function ensureCanoeComRegistration(executable, {
    comApi = com,
    cliApi = cli,
    timeoutMs = COM_REGISTRATION_TIMEOUT_MS
} = {}) {
    const expectedExecutable = String(executable || "").trim();
    if (normalizeNativePath(expectedExecutable) === "") {
        throw new Error("注册 COM 需要指定 CANoe 可执行文件");
    }
    const before = registeredCanoeExecutable(comApi, true);
    if (normalizeNativePath(before) === normalizeNativePath(expectedExecutable)) {
        task.info(`CANoe 自动化服务的 COM 注册信息已匹配 ${expectedExecutable}`);
        return {changed: false, before, after: before};
    }

    let registrar;
    try {
        registrar = cliApi.resolveExecutable(CANOE_COM_REGISTRAR_ID);
    } catch (error) {
        const wrapped = contextualError(
            "找不到指定的 CANoe COM 注册程序", error);
        wrapped.canoeFatal = true;
        throw wrapped;
    }
    task.info("正在将 CANoe 自动化服务的 COM 注册信息切换到指定版本，"
        + "请在 Windows 管理员提示中确认");
    let result;
    try {
        result = cliApi.runElevated({
            executable: registrar,
            arguments: [],
            workingDirectoryUri: "executable://",
            timeoutMs
        });
    } catch (error) {
        const wrapped = contextualError(
            "无法切换 CANoe 自动化服务的 COM 注册信息", error);
        wrapped.canoeFatal = true;
        throw wrapped;
    }
    if (!result || result.crashed || Number(result.exitCode) !== 0) {
        const output = processOutput(result);
        const suffix = output === "" ? "" : `: ${output}`;
        const error = new Error(
            `CANoe COM 注册失败，退出码为 ${result && result.exitCode}${suffix}`);
        error.code = CANOE_COM_REGISTRATION_FAILED_CODE;
        error.canoeFatal = true;
        throw error;
    }

    const after = registeredCanoeExecutable(comApi, false);
    if (normalizeNativePath(after) !== normalizeNativePath(expectedExecutable)) {
        const error = new Error(
            "CANoe 自动化服务注册后仍指向错误的程序，"
            + `预期路径为“${expectedExecutable}”，实际路径为"${after || "unknown"}"`);
        error.code = CANOE_COM_REGISTRATION_FAILED_CODE;
        error.details = {expectedExecutable, registeredExecutable: after};
        error.canoeFatal = true;
        throw error;
    }
    task.info(`CANoe 自动化服务现已注册到 ${after}`);
    return {changed: true, before, after};
}

function versionText(version) {
    if (version === null || version === undefined) {
        return "";
    }
    if (typeof version !== "object") {
        return String(version).trim();
    }
    const parts = [];
    for (const name of ["Major", "Minor", "Build", "Patch"]) {
        const value = optionalProperty(version, name);
        if (value !== undefined && value !== null && String(value).trim() !== "") {
            parts.push(String(value).trim());
        }
    }
    return parts.join(".");
}

export class CanoeSession {
    constructor({version, intervalMs = 250, debug = null, diagnoseOpen = null} = {}) {
        this.diagnoseOpen = diagnoseOpen;
        this.version = normalizeCanoeVersion(version);
        this.waiter = new Poller({intervalMs, debug, isFatal: error => error?.canoeFatal === true});
        this.debug = typeof debug === "function" ? debug : () => {};
        this.application = null;
        this.measurement = null;
        this.configuration = null;
        this.configurationUri = "";
        this.process = null;
        this.ownsProcess = false;
        this.attached = false;
        this.measurementRunning = false;
        this.executable = "";
        this.launchedAt = 0;
    }

    validateProjectVersion(configurationUri) {
        const details = {
            configurationPath: configurationUri,
            projectVersion: "unknown",
            expectedVersion: this.version
        };
        const fail = (reason, message) => {
            // 版本不匹配提示仅展示双方版本，路径保留在结构化诊断信息中。
            const error = new Error(reason === "versionMismatch" ? message
                : `${message}（配置文件 ${configurationUri}，`
                    + `工程版本 ${details.projectVersion}，CANOE_VERSION 为 ${this.version}）`);
            error.code = "INVALID_ARGUMENT";
            error.details = {...details, reason};
            error.canoeFatal = true;
            throw error;
        };
        if (!configurationUri.toLowerCase().endsWith(".cfg")) {
            fail("invalidConfiguration", "CANoe 配置必须为 .cfg 文件");
        }
        let header;
        try {
            header = configurationHeader(fs.readBytes(configurationUri, 4096));
        } catch (error) {
            fail("unreadableHeader", `无法读取 CANoe 配置文件头，${errorMessage(error)}`);
        }
        const lines = header.split("\n");
        // 首个数字是配置格式号，第二个数字才是 CANoe 软件主版本。
        const signature = /^;CANoe Version[ \t]+\|[0-9]+\|([1-9][0-9]*)\|[0-9]+\|/
            .exec((lines[0] || "").trim());
        if (!signature || Number(signature[1]) > 0xffffffff) {
            fail("unknownVersion", "无法从 .cfg 文件头识别 CANoe 软件版本");
        }
        details.projectVersion = signature[1];
        const secondLine = (lines[1] || "").trim();
        if (secondLine.startsWith("Version:")) {
            const softwareVersion = /^Version:[ \t]*([1-9][0-9]*)\.[0-9]+(?:[. \t]|$)/
                .exec(secondLine);
            if (!softwareVersion || softwareVersion[1] !== signature[1]) {
                fail("conflictingVersions", ".cfg 文件头中的 CANoe 版本记录冲突");
            }
        }
        // 能力配置指定实际运行版本，仅允许加载同版本或更低版本的工程。
        if (Number(details.projectVersion) > Number(this.version)) {
            fail("versionMismatch", "CANoe 版本不匹配，"
                + `工程版本为 ${details.projectVersion}，`
                + `当前 CANoe 版本为 ${this.version}。`);
        }
        task.info(Number(details.projectVersion) === Number(this.version)
            ? `CANoe 版本一致，工程版本和 CANOE_VERSION 均为 ${this.version} (${configurationUri})`
            : `CANoe 版本兼容，工程版本为 ${details.projectVersion}，CANOE_VERSION 为 ${this.version} (${configurationUri})`);
    }

    installedExecutable() {
        return cli.resolveExecutable(CANOE_EXECUTABLE_ID);
    }

    async clearExisting(timeoutMs = DEFAULT_TIMEOUT_MS) {
        let existingApplication = null;
        try {
            existingApplication = com.getActive(CANOE_PROG_ID);
        } catch (_) {
            return;
        }
        try {
            existingApplication.call("Quit");
            task.info("已在启动新实例前关闭原有 CANoe 实例");
        } catch (error) {
            throw contextualError("无法关闭原有 CANoe 实例", error);
        } finally {
            release(existingApplication);
        }
        await this.waiter.until(() => {
            let activeApplication = null;
            try {
                activeApplication = com.getActive(CANOE_PROG_ID);
                return false;
            } catch (_) {
                return true;
            } finally {
                release(activeApplication);
            }
        }, {
            timeoutMs,
            description: "原有 CANoe 自动化服务停止",
            isReady: (value) => value === true
        });
    }

    async launch({attachExisting = false, executable = "",
        clearTimeoutMs = DEFAULT_TIMEOUT_MS} = {}) {
        this.attached = Boolean(attachExisting);
        if (this.attached) {
            this.ownsProcess = false;
            return;
        }
        if ((this.application !== null && this.application !== undefined)
                || this.process !== null) {
            return;
        }
        const executablePath = executable === undefined || executable === null
            ? "" : String(executable).trim();
        if (executablePath === "") {
            throw new Error("启动新实例需要指定 CANoe 可执行文件");
        }
        await this.clearExisting(clearTimeoutMs);
        ensureCanoeComRegistration(executablePath);

        try {
            this.debug(`正在启动指定的 CANoe 程序 ${executablePath}`);
            this.process = cli.start({
                executable: executablePath,
                arguments: ["-embedding"]
            });
            this.executable = executablePath;
            this.launchedAt = task.monotonicMs();
            this.ownsProcess = true;
        } catch (error) {
            throw contextualError("无法启动指定的 CANoe 程序", error);
        }
    }

    processExitError() {
        let result;
        try {
            result = cli.wait(this.process, 0);
        } catch (error) {
            const wrapped = contextualError(
                "CANoe 进程停止后无法读取进程信息", error);
            wrapped.canoeFatal = true;
            return wrapped;
        }
        const state = result.crashed ? "崩溃" : "退出";
        const output = processOutput(result);
        const suffix = output === "" ? "" : `: ${output}`;
        const error = new Error(
            `CANoe 进程意外${state}，退出码为 ${result.exitCode} `
            + `(PID=${this.process.pid}，程序路径为 ${this.executable})${suffix}`);
        error.canoeFatal = true;
        return error;
    }

    ensureLaunchedProcessRunning() {
        if (this.process === null) {
            const error = new Error(
                "启动阶段未启动 CANoe 进程");
            error.canoeFatal = true;
            throw error;
        }
        if (!cli.isRunning(this.process)) {
            throw this.processExitError();
        }
    }

    ensureOwnedProcessRunning() {
        if (!this.attached && this.ownsProcess) {
            this.ensureLaunchedProcessRunning();
        }
    }

    validateApplication(application) {
        let version = null;
        let applicationVersion;
        try {
            version = application.get("Version");
            applicationVersion = versionText(version);
        } catch (error) {
            throw contextualError(
                "无法识别 CANoe 自动化服务版本", error);
        } finally {
            release(version);
        }

        let fullName = "";
        let applicationPath = "";
        if (this.executable !== "") {
            try {
                fullName = application.get("FullName");
                applicationPath = application.get("Path");
            } catch (error) {
                throw contextualError(
                    "无法识别已启动的 CANoe 自动化服务程序", error);
            }

            const expected = normalizeNativePath(this.executable);
            const actualFullName = normalizeNativePath(fullName);
            const actualPath = normalizeNativePath(applicationPath);
            const matches = actualFullName !== ""
                ? actualFullName === expected
                : actualPath === expected || actualPath === parentNativePath(expected);
            const actual = String(fullName || applicationPath || "").trim();
            if (!matches) {
                const versionDetail = applicationVersion
                    ? `，版本为 ${applicationVersion}` : "";
                const error = new Error(
                    `CANoe 自动化服务实例不匹配，指定程序为 "${this.executable}", `
                    + `实际连接的程序为 "${actual || "unknown"}"${versionDetail}`);
                error.code = CANOE_INSTANCE_MISMATCH_CODE;
                error.canoeFatal = true;
                throw error;
            }
        }

        const actualMajorVersion = applicationVersion.split(".")[0];
        if (actualMajorVersion !== this.version) {
            const error = new Error(
                `CANoe 自动化服务版本不匹配，指定版本为 "${this.version}", `
                + `实际连接的版本为 "${applicationVersion || "unknown"}"`);
            error.code = CANOE_VERSION_MISMATCH_CODE;
            error.canoeFatal = true;
            throw error;
        }

        if (this.executable === "") {
            this.debug(`已确认 CANoe 自动化服务版本为 ${applicationVersion}`);
            return {fullName: "", path: "", version: applicationVersion};
        }

        const actual = String(fullName || applicationPath || "").trim();
        this.debug(`已确认 CANoe 自动化服务程序为 ${actual}`
            + (applicationVersion ? `，版本为 ${applicationVersion}` : ""));
        return {
            fullName: String(fullName || ""),
            path: String(applicationPath || ""),
            version: applicationVersion
        };
    }

    tryAdoptStartedApplication() {
        let candidate = null;
        try {
            this.ensureLaunchedProcessRunning();
            candidate = com.getActive(CANOE_PROG_ID);
            this.ensureLaunchedProcessRunning();
            this.adopt(candidate, null);
            candidate = null;
            return true;
        } catch (error) {
            release(candidate);
            this.ensureLaunchedProcessRunning();
            if (error && error.code === CANOE_VERSION_MISMATCH_CODE) {
                throw error;
            }
            if (error && error.code === CANOE_INSTANCE_MISMATCH_CODE) {
                this.debug(`未使用当前运行的 CANoe 实例，${errorMessage(error)}`);
            }
            return false;
        }
    }

    async waitForClassFactory(timeoutMs) {
        // 优先从 ROT 取得显式启动的实例；部分 CANoe 版本不会及时注册，
        // 此时等待类工厂稳定后再回退到 ProgID 激活。
        await this.waiter.until(() => {
            this.ensureLaunchedProcessRunning();
            if (this.tryAdoptStartedApplication()) {
                return true;
            }
            return task.monotonicMs() - this.launchedAt >= CANOE_CLASS_FACTORY_GRACE_MS;
        }, {
            timeoutMs,
            description: "CANoe 进程初始化自动化服务",
            isReady: (ready) => ready === true
        });
    }

    async activateStartedApplication(timeoutMs) {
        await this.waiter.until(() => {
            this.ensureLaunchedProcessRunning();
            let candidate = null;
            try {
                candidate = com.create(CANOE_PROG_ID);
                this.ensureLaunchedProcessRunning();
                this.adopt(candidate, null);
                candidate = null;
                return true;
            } catch (error) {
                release(candidate);
                this.ensureLaunchedProcessRunning();
                if (error && error.code === CANOE_INSTANCE_MISMATCH_CODE) {
                    error.canoeFatal = false;
                }
                throw error;
            }
        }, {
            timeoutMs,
            description: "指定的 CANoe 自动化服务接受 COM 激活",
            isReady: (value) => value === true,
            retryOnError: (error) => isTransientActivationFailure(error)
        });
    }

    async waitForMeasurement(timeoutMs = DEFAULT_TIMEOUT_MS) {
        await this.waiter.until(() => {
            try {
                this.ensureOwnedProcessRunning();
                this.refreshMeasurement();
                return true;
            } catch (error) {
                if (!isTransientComFailure(error)) {
                    error.canoeFatal = true;
                    throw error;
                }
                return false;
            }
        }, {
            timeoutMs,
            description: "CANoe 测量对象就绪",
            isReady: (value) => value === true
        });
    }

    async connect({attached = false, timeoutMs = DEFAULT_TIMEOUT_MS} = {}) {
        this.attached = Boolean(attached);
        if (this.application !== null && this.application !== undefined) {
            if (!this.attached) {
                await this.waitForMeasurement(timeoutMs);
            }
            return;
        }
        if (this.attached) {
            await this.waiter.until(() => this.tryConnect(), {
                timeoutMs,
                description: "CANoe 自动化服务就绪",
                isReady: (value) => value === true
            });
            return;
        }
        const budget = deadline(timeoutMs);
        await this.waitForClassFactory(budget.remainingMs());
        if (this.application === null || this.application === undefined) {
            await this.activateStartedApplication(budget.remainingMs());
        }
        await this.waitForMeasurement(budget.remainingMs());
    }

    tryConnect() {
        if (!this.attached) {
            return false;
        }
        let candidate = null;
        try {
            candidate = com.getActive(CANOE_PROG_ID);
            this.adopt(candidate, null);
            candidate = null;
            this.refreshMeasurement();
            return true;
        } catch (error) {
            release(candidate);
            if (error && error.code === CANOE_VERSION_MISMATCH_CODE) {
                throw error;
            }
            return false;
        }
    }

    adopt(application, measurement) {
        this.validateApplication(application);
        if (this.measurement !== measurement) {
            release(this.measurement);
        }
        if (this.application !== application) {
            release(this.application);
        }
        this.application = application;
        this.measurement = measurement;
    }

    refreshMeasurement() {
        if (this.application === null || this.application === undefined) {
            const error = new Error("尚未连接 CANoe 自动化服务");
            error.canoeFatal = true;
            throw error;
        }
        let candidate = null;
        try {
            candidate = this.application.get("Measurement");
            if (candidate === null || candidate === undefined) {
                const error = new Error("CANoe 测量对象尚未就绪");
                error.code = CANOE_NOT_READY_CODE;
                throw error;
            }
            candidate.get("Running");
            if (this.measurement !== candidate) {
                release(this.measurement);
            }
            this.measurement = candidate;
            candidate = null;
        } finally {
            release(candidate);
        }
    }

    recoverMeasurement(error) {
        if (!isTransientComFailure(error)) {
            return false;
        }
        this.ensureOwnedProcessRunning();
        if (this.attached) {
            this.tryConnect();
        } else {
            try {
                this.refreshMeasurement();
            } catch (_) {
                // 保留当前 Automation 对象，下一轮继续读取其状态。
            }
        }
        return true;
    }

    recoverConfiguration(error) {
        if (!isTransientComFailure(error)) {
            return false;
        }
        this.ensureOwnedProcessRunning();
        if (this.attached && this.tryConnect()) {
            release(this.configuration);
            this.configuration = null;
        } else if (!this.attached) {
            release(this.configuration);
            this.configuration = null;
        }
        return true;
    }

    async readMeasurementRunning(timeoutMs = DEFAULT_TIMEOUT_MS,
        description = "CANoe 测量对象就绪") {
        return this.waiter.until(() => {
            this.ensureOwnedProcessRunning();
            if (this.measurement === null || this.measurement === undefined) {
                this.refreshMeasurement();
            }
            return this.measurement.get("Running") === true;
        }, {
            timeoutMs,
            description,
            isReady: (value) => typeof value === "boolean",
            retryOnError: (error) => this.recoverMeasurement(error)
        });
    }

    async callMeasurementCommand(command, expectedRunning,
        timeoutMs = DEFAULT_TIMEOUT_MS) {
        this.ensureOwnedProcessRunning();
        if (this.measurement === null || this.measurement === undefined) {
            this.refreshMeasurement();
        }
        try {
            this.measurement.call(command);
            return;
        } catch (error) {
            if (!isTransientComFailure(error)) {
                throw error;
            }
            // 调用返回失败时先读取真实状态，避免重复触发已经生效的命令。
            const running = await this.readMeasurementRunning(
                timeoutMs, "CANoe 测量对象恢复");
            if (running === expectedRunning) {
                return;
            }
            this.ensureOwnedProcessRunning();
            this.measurement.call(command);
        }
    }

    async waitForMeasurementState(expected, timeoutMs, description) {
        await this.waiter.until(() => {
            this.ensureOwnedProcessRunning();
            if (this.measurement === null || this.measurement === undefined) {
                this.refreshMeasurement();
            }
            return this.measurement.get("Running") === expected;
        }, {
            timeoutMs,
            description,
            isReady: (value) => value === true,
            retryOnError: (error) => this.recoverMeasurement(error)
        });
    }

    async stopMeasurementBeforeOpening(timeoutMs = DEFAULT_TIMEOUT_MS) {
        const running = await this.readMeasurementRunning(
            timeoutMs, "CANoe 测量对象就绪");
        if (!running) {
            this.measurementRunning = false;
            return;
        }
        this.debug("正在停止原有测量");
        await this.callMeasurementCommand("Stop", false, timeoutMs);
        await this.waitForMeasurementState(
            false, timeoutMs,
            "打开配置前停止 CANoe 测量");
        this.measurementRunning = false;
    }

    checkOpenResult(resultOverride) {
        let openResult = resultOverride;
        if (openResult === undefined || openResult === null) {
            openResult = optionalProperty(this.configuration,
                                          "OpenConfigurationResult");
        }
        if (openResult === undefined || openResult === null) {
            openResult = optionalProperty(this.application,
                                          "OpenConfigurationResult");
        }
        if (openResult === undefined || openResult === null) {
            return true;
        }

        const resultCode = typeof openResult === "number"
            ? openResult : propertyOr(openResult, ["result", "Result"]);
        const openError = optionalProperty(openResult, "ErrorMessage");
        release(openResult);
        if (resultCode === undefined || resultCode === null
                || Number(resultCode) === 0) {
            return true;
        }
        if (Number(resultCode) === 2) {
            task.warning(`CANoe 打开配置时出现警告${
                openError ? `: ${openError}` : ""}`);
            return true;
        }
        const detail = openError ? `: ${openError}` : `，返回码为 ${resultCode}`;
        const error = new Error(`CANoe 打开配置失败${detail}`);
        error.canoeFatal = true;
        throw error;
    }

    async waitForConfiguration(timeoutMs = DEFAULT_TIMEOUT_MS) {
        await this.waiter.until(() => {
            this.ensureOwnedProcessRunning();
            if (this.configuration === null || this.configuration === undefined) {
                const opened = this.application.get("Configuration");
                if (opened === null || opened === undefined) {
                    return false;
                }
                this.configuration = opened;
            }
            return this.checkOpenResult();
        }, {
            timeoutMs,
            description: "CANoe 配置加载完成",
            isReady: (value) => value === true,
            retryOnError: (error) => this.recoverConfiguration(error)
        });
    }

    async openConfiguration(configurationUri, {
        setupReady = null,
        setupDescription = "CANoe 完成测试配置加载",
        configurationTimeoutMs = DEFAULT_TIMEOUT_MS,
        setupTimeoutMs = DEFAULT_TIMEOUT_MS,
        measurementStopTimeoutMs = DEFAULT_TIMEOUT_MS
    } = {}) {
        if (this.application === null || this.application === undefined) {
            const error = new Error("尚未连接 CANoe 自动化服务");
            error.canoeFatal = true;
            throw error;
        }
        this.ensureOwnedProcessRunning();
        const requestedUri = String(configurationUri);
        const currentUri = String(this.configurationUri || "");
        if (this.configuration !== null && this.configuration !== undefined
                && currentUri.toLowerCase() !== requestedUri.toLowerCase()) {
            await this.closeConfiguration({timeoutMs: measurementStopTimeoutMs});
        }
        if (this.configuration === null || this.configuration === undefined) {
            try {
                await this.stopMeasurementBeforeOpening(measurementStopTimeoutMs);
                release(this.measurement);
                this.measurement = null;
                this.debug(`正在调用 Application.Open 打开工程 (${configurationUri})`);
                const nativePath = fs.nativePath(configurationUri);
                const startedAt = task.monotonicMs();
                let result;
                try {
                    result = this.application.call("Open", nativePath, true, false);
                } catch (error) {
                    const failure = contextualError("CANoe 调用 Application.Open 失败", error);
                    try {
                        const message = this.diagnoseOpen && await this.diagnoseOpen(error, configurationUri, this.version,
                            this.process && this.process.pid, startedAt, cli, task);
                        if (message) task.warning(message);
                    } finally {
                        // 诊断不可用或记录被取消时仍交回原始 COM 回执。
                        throw failure;
                    }
                }
                this.checkOpenResult(result);
                this.configurationUri = requestedUri;
            } catch (error) {
                if (error && typeof error === "object") {
                    error.canoeFatal = true;
                }
                throw error;
            }
        }
        try {
            await this.waitForConfiguration(configurationTimeoutMs);
        } catch (error) {
            if (error && typeof error === "object") {
                error.canoeFatal = true;
            }
            throw error;
        }
        if (typeof setupReady === "function") {
            await this.waiter.until(() => {
                this.ensureOwnedProcessRunning();
                return setupReady();
            }, {
                timeoutMs: setupTimeoutMs,
                description: setupDescription,
                isReady: (value) => value === true,
                retryOnError: (error) => this.recoverConfiguration(error)
            });
        }
        return this.configuration;
    }

    async closeConfiguration({timeoutMs = DEFAULT_TIMEOUT_MS} = {}) {
        let closeError = null;
        try {
            if (this.application !== null && this.application !== undefined) {
                await this.stopMeasurementBeforeOpening(timeoutMs);
            }
        } catch (error) {
            closeError = error;
        } finally {
            release(this.configuration);
            release(this.measurement);
            this.configuration = null;
            this.measurement = null;
            this.configurationUri = "";
            this.measurementRunning = false;
        }
        if (closeError !== null) {
            throw closeError;
        }
    }

    async ensureMeasurementStarted({readyTimeoutMs = DEFAULT_TIMEOUT_MS,
        startTimeoutMs = DEFAULT_TIMEOUT_MS} = {}) {
        const running = await this.readMeasurementRunning(
            readyTimeoutMs,
            "CANoe 测量对象就绪");
        if (!running) {
            await this.callMeasurementCommand("Start", true, readyTimeoutMs);
        }
        await this.waitForMeasurementState(
            true, startTimeoutMs, "CANoe 测量启动");
        this.measurementRunning = true;
        return running;
    }

    async close({quit = false} = {}) {
        try {
            try {
                if (this.measurement !== null && this.measurementRunning
                        && this.measurement.get("Running") === true) {
                    this.measurement.call("Stop");
                }
            } catch (error) {
                task.warning(`无法停止 CANoe 测量，${errorMessage(error)}`);
            }
            try {
                if (this.application !== null && quit) {
                    this.application.call("Quit");
                }
            } catch (error) {
                task.warning(`无法退出 CANoe，${errorMessage(error)}`);
            }
            this.releaseProcess();
        } finally {
            this.releaseHandles();
            this.process = null;
            this.ownsProcess = false;
            this.attached = false;
            this.measurementRunning = false;
            this.executable = "";
            this.configurationUri = "";
            this.launchedAt = 0;
        }
    }

    releaseProcess() {
        if (this.process === null) {
            return;
        }
        try {
            if (cli.isRunning(this.process)) {
                cli.terminate(this.process, 3000);
            }
        } catch (error) {
            task.warning(`无法终止 CANoe 进程，${errorMessage(error)}`);
        }
        try {
            cli.release(this.process);
        } catch (error) {
            task.warning(`无法释放 CANoe 进程，${errorMessage(error)}`);
        }
        this.process = null;
    }

    releaseHandles() {
        release(this.configuration);
        release(this.measurement);
        release(this.application);
        this.configuration = null;
        this.measurement = null;
        this.application = null;
        this.configurationUri = "";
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
    throw new Error("NEW_CANOE_WHEN_START 必须为 true 或 false");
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

function throwIfAutomationDisconnected(error) {
    if (!isAutomationDisconnectFailure(error)) {
        return;
    }
    if (error && typeof error === "object") {
        error.canoeFatal = true;
        throw error;
    }
    const disconnected = new Error(`CANoe 自动化服务已断开，${error}`);
    disconnected.canoeFatal = true;
    throw disconnected;
}

export {
    canoeStartMode,
    collectionCount,
    collectionItems,
    propertyOr,
    throwIfAutomationDisconnected,
    errorMessage,
    isAutomationDisconnectFailure,
    isTransientComFailure,
    optionalProperty,
    release
};
