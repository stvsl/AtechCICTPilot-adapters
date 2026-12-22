import * as mqtt from "@atech/mqtt";
import * as task from "@atech/task";

/** EA 外部调用接口文档规定的 MQTT 默认连接参数。 */
const DEFAULT_BROKER_CONFIGURATION = Object.freeze({
    ServerUri: "mqtt://127.0.0.1:11883",
    UserName: "VCarAPI",
    Password: "VCarAPI",
    KeepAliveSeconds: 60,
});
const APPLICATION_NAME = "AtechCICTPilot.exe";
const CLIENT_NAME = "AtechCICTPilot";

// 宿主接口要求传入正 int32 毫秒超时，统一取协议上限；插件自身不再设置
// 业务超时或总等待时限，取消任务仍会中断等待。
const HOST_CALL_TIMEOUT_MS = 2147483647;
// post.always 不响应普通阶段的取消。逐条限制清理调用，确保还能释放剩余资源。
const CLEANUP_REQUEST_MS = 5000;
// 以下只是轮询/重试间隔与稳定窗口，不是超时限制。
const DEFAULT_REPORT_EVENT_SETTLE_MS = 500;
const ACCESS_RETRY_INTERVAL_MS = 1000;
const ACCESS_RESEND_INTERVAL_MS = 4000;
export const REPORT_IDLE_RETRY_MS = 15000;
const PROJECT_CONFIGURATION_RETRY_INTERVAL_MS = 1000;
const PROBE_REPORT_INTERVAL_MS = 3000;
const RECEIVE_POLL_INTERVAL_MS = 250;
const EXECUTOR_PROBE_INTERVAL_MS = 1000;
const EXECUTOR_EXIT_GRACE_MS = 15000;

// 实测 VCarEA 1.8.4.0826：宿主同一时刻只处理一个业务接口，并发请求会被立即
// 拒绝（`Code=1`、消息“其他接口正在工作，请稍后重试！”），且该拒绝应答不复用
// 请求 ID。打开工程应答后宿主仍在后台恢复 TBF 与加载 XIL 环境（实测窗口最长
// 约 33 秒），期间所有业务请求都会被这样拒绝，因此识别到该应答后必须稍后重发，
// 而不是一直等待。
const BUSY_REJECTION_TEXT = "其他接口正在工作";
const DEFAULT_BUSY_RETRY_INTERVAL_MS = 1000;
const BUSY_RETRY_REPORT_INTERVAL_MS = 5000;

const DEFAULT_PROJECT_READY_SETTLE_MS = 5000;

// 内部系统全量接受正常输入：不再限制单次执行可产生的报告事件条数，
// 也不再因超出上限丢弃事件（用户口径：内部系统全量接受）。

/**
 * 宿主“接口忙”拒绝错误。
 *
 * 宿主对并发请求的拒绝应答不回显请求 ID，适配器无法按 ID 匹配，只能按
 * 状态代码与消息文本识别；持续重发直到收到真正应答或任务取消。
 */
class VcareaBusyError extends Error {
    constructor(responseTopic, requestId, attempts, hostMessage) {
        super(`VCarEA 接口忙，本次请求被拒绝 ${attempts} 次：${hostMessage}`
            + `（${responseTopic}；${requestId}）`);
        this.name = "VcareaBusyError";
        this.responseTopic = responseTopic;
        this.hostMessage = hostMessage;
    }
}

/** 保留 VCarEA 业务应答字段，供上层只重试明确的瞬态错误。 */
class VcareaResponseError extends Error {
    constructor(requestId, code, messageText) {
        super(
            `VCarEA 请求 ${requestId} 失败：Code=${code}`
            + `（${statusDescription(code)}）`
            + (messageText === "" ? "" : `，${messageText}`));
        this.name = "VcareaResponseError";
        this.responseCode = code;
        this.responseMessage = messageText;
    }
}

export const TOPICS = Object.freeze({
    will: "KY/VCar/Will",
    accessRequest: "KY/VCar/AccessInformation/Request",
    accessResponse: "KY/VCar/AccessInformation/Response",
    projectRequest: "KY/VCar/EA/ProjectManagement/Request",
    projectResponse: "KY/VCar/EA/ProjectManagement/Response",
    configurationsRequest: "KY/VCar/EA/Configurations/Request",
    configurationsResponse: "KY/VCar/EA/Configurations/Response",
    settingRequest: "KY/VCar/EA/SettingConfiguration/Request",
    settingResponse: "KY/VCar/EA/SettingConfiguration/Response",
    environmentRequest: "KY/VCar/EA/Environment/Request",
    environmentResponse: "KY/VCar/EA/Environment/Response",
    plansRequest: "KY/VCar/EA/Plans/Request",
    plansResponse: "KY/VCar/EA/Plans/Response",
    planOperationRequest: "KY/VCar/EA/Plan/Operation/Request",
    planOperationResponse: "KY/VCar/EA/Plan/Operation/Response",
    planExecuteRequest: "KY/VCar/EA/Plan/Execute/Request",
    planExecuteResponse: "KY/VCar/EA/Plan/Execute/Response",
    reportDownloadRequest: "KY/VCar/EA/Report/Download/Request",
    reportDownloadResponse: "KY/VCar/EA/Report/Download/Response",
    reportPushRequest: "KY/VCar/EA/Report/Push/Request",
    reportPushResponse: "KY/VCar/EA/Report/Push/Response",
    executionPortRequest: "KY/VCar/EA/Execution/MqttPort/Request",
    executionPortResponse: "KY/VCar/EA/Execution/MqttPort/Response",
});

/**
 * 测试报告事件主题。
 *
 * 实测 VCarEA 1.8.4.0826：执行事件由宿主从执行器 broker 转发到主 broker，
 * 主题统一带 `KY/` 前缀。Plan 执行以 `Plan/Stop` 或 `Run/Stop` 为终止
 * 信号；`Case/Stop` 仅表示 Plan 内的子 Case 完成，不能结束当前 Plan。
 * 文档里 `VCar/EA/TestReport/...`（无前缀）的写法与实测转发主题不一致。
 * 订阅整个前缀既能覆盖已知事件，也能接住 Plan 内的 Case/Step 明细。
 */
const REPORT_TOPIC_PREFIX = "KY/VCar/EA/TestReport/";
export const REPORT_TOPIC_SUBSCRIPTION = `${REPORT_TOPIC_PREFIX}#`;
export const REPORT_TOPICS = Object.freeze({
    caseStop: `${REPORT_TOPIC_PREFIX}Case/Stop`,
    runStop: `${REPORT_TOPIC_PREFIX}Run/Stop`,
    planStop: `${REPORT_TOPIC_PREFIX}Plan/Stop`,
});

const RESPONSE_TOPICS = Object.freeze([
    TOPICS.accessResponse,
    TOPICS.projectResponse,
    TOPICS.configurationsResponse,
    TOPICS.settingResponse,
    TOPICS.environmentResponse,
    TOPICS.plansResponse,
    TOPICS.planOperationResponse,
    TOPICS.planExecuteResponse,
    TOPICS.reportDownloadResponse,
    TOPICS.reportPushResponse,
    TOPICS.executionPortResponse,
]);

const STATUS_TEXT = Object.freeze({
    1: "失败",
    2: "超时",
    3: "非法调用",
    4: "系统错误",
    104: "项目已关闭或未打开",
    105: "缺少测试配置",
    106: "缺少测试台配置",
    107: "mrtd 连接失败",
    108: "执行步骤无效",
    109: "执行 Plan 无效",
});

let connectionHandle = null;
let currentClientId = "";
let subscriptions = [];
let reportEvents = [];
let brokerConfiguration = {...DEFAULT_BROKER_CONFIGURATION};

function optionString(name, fallback = "") {
    const value = task.option(name, fallback);
    return value === undefined || value === null ? fallback : String(value);
}

function optionalBoolean(name) {
    const value = task.option(name, undefined);
    if (value === undefined || value === null) {
        return null;
    }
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

function randomHex(length) {
    let result = "";
    while (result.length < length) {
        result += Math.floor(Math.random() * 0x100000000)
            .toString(16).padStart(8, "0");
    }
    return result.substring(0, length);
}

/** 按文档建议生成“进程名 + 16 字节 GUID”形式的 MQTT Client ID。 */
function createClientId() {
    const hex = randomHex(32);
    const guid = `${hex.substring(0, 8)}-${hex.substring(8, 12)}`
        + `-${hex.substring(12, 16)}-${hex.substring(16, 20)}`
        + `-${hex.substring(20)}`;
    return `${CLIENT_NAME}_${guid}`;
}

function jsonBytes(value) {
    return new TextEncoder().encode(JSON.stringify(value));
}

function parseJsonBytes(value, description) {
    let parsed;
    try {
        parsed = JSON.parse(new TextDecoder().decode(value));
    } catch (error) {
        throw new Error(`${description} 不是有效的 UTF-8 JSON：${error.message}`);
    }
    if (parsed === null || typeof parsed !== "object") {
        throw new Error(`${description} 必须是 JSON 对象`);
    }
    return parsed;
}

function messagePayload(message) {
    return message && message.payload !== undefined
        ? message.payload : new Uint8Array(0);
}

function compactEventValue(value, key = "", depth = 0) {
    if (key === "ResourceBase64" && typeof value === "string") {
        return {Base64Length: value.length};
    }
    if (depth >= 8) {
        return "<省略过深的事件数据>";
    }
    if (Array.isArray(value)) {
        return value.map((item) => compactEventValue(item, "", depth + 1));
    }
    if (value !== null && typeof value === "object") {
        const result = {};
        for (const property of Object.keys(value)) {
            result[property] = compactEventValue(
                value[property], property, depth + 1);
        }
        return result;
    }
    return value;
}

function appendReportEvent(topic, payload) {
    // 内部系统全量接受：报告事件全部保留，不再按条数上限丢弃最旧事件。
    reportEvents.push({
        Topic: topic,
        ReceivedAt: Date.now(),
        Data: compactEventValue(payload),
    });
}

function requireConnected() {
    if (connectionHandle === null || !mqtt.isConnected(connectionHandle)) {
        throw new Error("VCarEA MQTT 连接尚未建立或已经断开");
    }
}

function statusDescription(code) {
    return STATUS_TEXT[code] || "未知状态";
}

function isRetryableAccessError(error) {
    if (error instanceof VcareaBusyError) {
        return true;
    }
    const code = error && error.code !== undefined
        ? String(error.code).toUpperCase() : "";
    return code === "MQTT_ERROR" || code === "TIMEOUT";
}

/**
 * 判断工程配置请求是否属于可重试的瞬态失败。
 *
 * 以下两种应答都说明宿主尚未准备好接受配置，且都没有产生配置副作用，
 * 重发是安全的：
 * 1. 工程树仍在后台恢复时返回的“当前项目未找到路径…的测试配置”业务错误；
 * 2. 宿主正在处理其它接口时返回的忙拒绝（见 BUSY_REJECTION_TEXT）。
 */
function isProjectConfigurationRetryableError(error) {
    if (error instanceof VcareaBusyError) {
        return true;
    }
    if (!(error instanceof VcareaResponseError)
            || error.responseCode !== 1) {
        return false;
    }
    const message = String(error.responseMessage || "");
    return message.includes("当前项目") && message.includes("未找到路径")
        && message.includes("配置");
}

// 宿主忙拒绝后的重发间隔（重试节奏，不是超时限制）。
export function busyRetryInterval() {
    return DEFAULT_BUSY_RETRY_INTERVAL_MS;
}

export function initializeProtocol() {
    currentClientId = createClientId();
    reportEvents = [];
}

/** 使用 Connector SDK 返回的宿主实际 MQTT 参数覆盖文档默认值。 */
export function configureBroker(configuration) {
    if (connectionHandle !== null) {
        throw new Error("VCarEA MQTT 已连接，不能再修改 broker 配置");
    }
    if (configuration === null || typeof configuration !== "object") {
        throw new Error("Connector MQTT 配置必须是对象");
    }
    const serverUri = String(configuration.ServerUri || "").trim();
    if (!/^mqtts?:\/\//i.test(serverUri)) {
        throw new Error(`Connector 返回的 MQTT ServerUri 无效：${serverUri}`);
    }
    const keepAliveSeconds = Number(configuration.KeepAliveSeconds);
    if (!Number.isInteger(keepAliveSeconds)
            || keepAliveSeconds < 0 || keepAliveSeconds > 65535) {
        throw new Error(
            "Connector 返回的 MQTT KeepAliveSeconds 必须在 0 到 65535 之间");
    }
    brokerConfiguration = {
        ServerUri: serverUri,
        UserName: typeof configuration.UserName === "string"
            ? configuration.UserName : "",
        Password: typeof configuration.Password === "string"
            ? configuration.Password : "",
        KeepAliveSeconds: keepAliveSeconds,
    };
    task.info(
        `已应用 Connector MQTT 配置：${brokerConfiguration.ServerUri}；`
        + `KeepAlive=${brokerConfiguration.KeepAliveSeconds}s`);
}

export function clientId() {
    if (currentClientId === "") {
        throw new Error("VCarEA MQTT 客户端尚未初始化");
    }
    return currentClientId;
}

export function createRequest(data) {
    const request = {
        ID: `${clientId()}-${Date.now()}-${randomHex(8)}`,
        ClientID: clientId(),
    };
    if (data !== undefined) {
        request.Data = data;
    }
    const targetClientId = optionString("TargetClientID").trim();
    if (targetClientId !== "") {
        request.TargetClientID = targetClientId;
    }
    const broadcast = optionalBoolean("IsBroadcast");
    if (broadcast !== null) {
        request.IsBroadcast = broadcast;
    }
    return request;
}

export function publishJson(topic, value, timeoutMs = HOST_CALL_TIMEOUT_MS) {
    requireConnected();
    mqtt.publish(connectionHandle, {
        topic,
        payload: jsonBytes(value),
        qos: 1,
        retained: false,
    }, timeoutMs);
}

export function receiveMessage(timeoutMs = RECEIVE_POLL_INTERVAL_MS) {
    requireConnected();
    return mqtt.receive(connectionHandle, timeoutMs);
}

export function subscribe(topic, qos = 1) {
    requireConnected();
    if (subscriptions.includes(topic)) {
        return;
    }
    mqtt.subscribe(connectionHandle, topic, qos);
    subscriptions.push(topic);
}

export function unsubscribe(topic) {
    if (connectionHandle === null || !subscriptions.includes(topic)) {
        return;
    }
    mqtt.unsubscribe(connectionHandle, topic);
    subscriptions = subscriptions.filter((entry) => entry !== topic);
}

/** 判断消息是否为宿主转发的测试报告事件，并保留不含大块 Base64 的快照。 */
export function routeProtocolMessage(message) {
    if (!message || !String(message.topic).startsWith(REPORT_TOPIC_PREFIX)) {
        return false;
    }
    try {
        appendReportEvent(
            message.topic,
            parseJsonBytes(messagePayload(message), `报告事件 ${message.topic}`));
    } catch (error) {
        task.warning(`忽略无法解析的 VCarEA 报告事件：${error.message}`);
        return true;
    }
    if (message.topic === REPORT_TOPICS.caseStop
            || message.topic === REPORT_TOPICS.planStop) {
        task.resetTimeout();
    }
    return true;
}

/** 当消息属于指定应答时返回已校验的应答，否则返回 null。 */
export function responseFromMessage(message, responseTopic, requestId) {
    if (!message || message.topic !== responseTopic) {
        return null;
    }
    const response = parseJsonBytes(
        messagePayload(message), `VCarEA 应答 ${responseTopic}`);
    if (String(response.ID || "") !== String(requestId)) {
        return null;
    }
    const code = Number(response.Code);
    if (!Number.isInteger(code)) {
        throw new Error(`VCarEA 应答 ${requestId} 的 Code 字段无效`);
    }
    if (code !== 0) {
        const messageText = String(response.Msg || "").trim();
        throw new VcareaResponseError(requestId, code, messageText);
    }
    return response;
}

/**
 * 提取宿主的“接口忙”拒绝应答。
 *
 * 实测 1.8.4.0826：并发请求会立即收到 `Code=1` 且消息为“其他接口正在工作，
 * 请稍后重试！”的应答，该应答的 `ID` 由宿主重新生成，与请求完全不匹配，
 * 因此不能按 ID 匹配（按 ID 匹配会把拒绝当成无关消息而一直等待）。
 * 返回非空字符串表示命中忙拒绝，调用方应稍后重发同一请求。
 */
export function busyRejectionMessage(message, responseTopic) {
    if (!message || message.topic !== responseTopic) {
        return null;
    }
    let response = null;
    try {
        response = parseJsonBytes(
            messagePayload(message), `VCarEA 应答 ${responseTopic}`);
    } catch (_) {
        return null;
    }
    if (Number(response.Code) !== 1) {
        return null;
    }
    const messageText = String(response.Msg || "").trim();
    return messageText.includes(BUSY_REJECTION_TEXT) ? messageText : null;
}

/**
 * 记录忙拒绝重试进度：首次命中与之后的报告间隔各输出一次，避免刷屏。
 *
 * @param {{count: number, reportedAt: number}} state 调用方持有的重试状态。
 */
export function reportBusyRetry(state, responseTopic, hostMessage) {
    state.count += 1;
    const now = task.monotonicMs();
    if (state.count > 1
            && now - state.reportedAt < BUSY_RETRY_REPORT_INTERVAL_MS) {
        return;
    }
    state.reportedAt = now;
    task.info(
        `VCarEA 正忙，${responseTopic} 第 ${state.count} 次被拒绝：`
        + `${hostMessage}（稍后自动重发）`);
}

function waitForResponse(responseTopic, requestId, accept, resend, onBusy, remaining = null, checkExecutor = null) {
    requireConnected();
    const busyState = {count: 0, reportedAt: 0};
    // 无应答只重试接入登记和获取报告下载信息，保留原 ID 接受迟到应答。
    const retryMs = responseTopic === TOPICS.accessResponse ? ACCESS_RESEND_INTERVAL_MS
        : responseTopic === TOPICS.reportDownloadResponse ? REPORT_IDLE_RETRY_MS : 0;
    let sentAt = retryMs ? task.monotonicMs() : 0;
    while (true) {
        task.checkCancelled();
        if (checkExecutor) checkExecutor();
        if (retryMs && task.monotonicMs() - sentAt >= retryMs) {
            if (responseTopic === TOPICS.reportDownloadResponse) {
                task.info("尚未收到 VCarEA 报告下载应答，重新请求下载信息");
            }
            resend();
            sentAt = task.monotonicMs();
        }
        const message = receiveMessage(remaining
            ? Math.min(RECEIVE_POLL_INTERVAL_MS, remaining()) : RECEIVE_POLL_INTERVAL_MS);
        if (message === null || message === undefined) {
            continue;
        }
        if (routeProtocolMessage(message)) {
            continue;
        }
        const busyMessage = busyRejectionMessage(message, responseTopic);
        if (busyMessage !== null) {
            if (onBusy) onBusy();
            reportBusyRetry(busyState, responseTopic, busyMessage);
            task.sleep(remaining ? Math.min(busyRetryInterval(), remaining()) : busyRetryInterval());
            resend();
            if (retryMs) sentAt = task.monotonicMs();
            continue;
        }
        const response = responseFromMessage(message, responseTopic, requestId);
        if (response === null) {
            continue;
        }
        if (accept !== null && !accept(response)) {
            continue;
        }
        return response;
    }
}

export function request(requestTopic,
                        responseTopic,
                        data,
                        accept = null,
                        onBusy = null,
                        checkExecutor = null) {
    const requestData = createRequest(data);
    const resend = () => publishJson(requestTopic, requestData);
    resend();
    return waitForResponse(responseTopic, requestData.ID, accept, resend, onBusy, null, checkExecutor);
}

// 仅用于收尾的停止与关闭指令。发布和等待共用一份预算，不因无应答重复下发。
export function requestCleanup(requestTopic, responseTopic, data) {
    const end = task.monotonicMs() + CLEANUP_REQUEST_MS;
    const remaining = () => {
        const ms = end - task.monotonicMs();
        if (ms <= 0) throw new Error(`未收到清理应答 ${responseTopic}，操作结果未知`);
        return ms;
    };
    const payload = createRequest(data);
    const send = () => publishJson(requestTopic, payload, remaining());
    send();
    return waitForResponse(responseTopic, payload.ID, null, send, null, remaining);
}

// HTML 已出现时，VCarEA 仍可能独占报告数据库。明确拒绝后重新申请打包。
export function requestReportDownload(reportPath) {
    for (;;) {
        task.checkCancelled();
        try {
            return request(TOPICS.reportDownloadRequest,
                TOPICS.reportDownloadResponse, {ReportPath: reportPath});
        } catch (error) {
            const locked = error instanceof VcareaResponseError
                && error.responseCode === 4
                && /vcar_ea_data_report\.db/i.test(error.responseMessage)
                && /being used by another process|另一个?进程正在使用|正由另一个?进程使用/i.test(error.responseMessage);
            if (!locked) throw error;
            task.info("VCarEA 报告数据库仍被占用，1 秒后重试打包");
            task.sleep(1000);
        }
    }
}

/**
 * 配置工程的 TCF/TBF。
 *
 * 工程树尚在后台加载或宿主正忙时按“可重试的瞬态失败”重试
 * （见 isProjectConfigurationRetryableError）：前者的应答确认配置未生效，
 * 后者的应答确认宿主没有执行任何操作，重发都不会重复未知副作用；完全没有
 * 无法确认是否已执行的请求在任务取消前持续等待，不按时间自动判失败。
 */
export function configureProjectConfiguration(operationType,
                                              configPath,
                                              constraintUpdate) {
    if (operationType !== 0 && operationType !== 1) {
        throw new Error("VCarEA 配置类型只能是 0（TCF）或 1（TBF）");
    }
    const path = String(configPath || "").trim();
    if (path === "") {
        throw new Error("VCarEA 工程配置路径不能为空");
    }
    let attempts = 0;
    let lastError = null;
    while (true) {
        task.checkCancelled();
        attempts += 1;
        try {
            return request(
                TOPICS.settingRequest,
                TOPICS.settingResponse,
                {
                    OperationType: operationType,
                    ConstaraintUpdate: Boolean(constraintUpdate),
                    ConfigPath: path,
                });
        } catch (error) {
            if (!isProjectConfigurationRetryableError(error)) {
                if (error instanceof VcareaResponseError) {
                    const kind = operationType === 0 ? "TCF" : "TBF";
                    const uiFailure = error.responseCode === 4
                        && error.responseMessage.includes("UI Thread")
                        && error.responseMessage.includes("SettingConfigurationApiCommand");
                    const detail = uiFailure ? "，VCarEA 工程树界面处理异常" : "";
                    error.message = "设置 " + kind + " 失败" + detail + "（" + path + "）：" + error.message;
                }
                throw error;
            }
            lastError = error;
        }
        if (attempts % 10 === 0) {
            task.info(
                `VCarEA 工程配置仍在初始化，已重试 ${attempts} 次：`
                + lastError.message);
        }
        task.sleep(PROJECT_CONFIGURATION_RETRY_INTERVAL_MS);
    }
}

// 1.8.4 打开工程后几毫秒就可能返回完整列表，此时工程树仍在加载。
// 接口没有独立的就绪标志。连续核对两类路径，保留大小写和同类文件的选择顺序。
export function waitForProjectConfigurations(probeIntervalMs,
        settleMs = DEFAULT_PROJECT_READY_SETTLE_MS) {
    let signature = null;
    let stableSince = 0;
    const reset = () => { signature = null; };
    return waitForProjectList(probeIntervalMs, {
        title: "工程配置", key: "Configurations",
        requestTopic: TOPICS.configurationsRequest, responseTopic: TOPICS.configurationsResponse,
        reset,
        select(entries, elapsed) {
            const paths = entries.map(entry => String(entry?.Path || "").trim());
            const groups = [".tcf", ".tbf"].map(suffix =>
                paths.filter(path => path.toLowerCase().endsWith(suffix)));
            if (groups.some(group => group.length === 0)) {
                reset();
                return [];
            }
            const current = JSON.stringify(groups);
            if (current !== signature) {
                signature = current;
                stableSince = elapsed;
            }
            return elapsed - stableSince >= settleMs ? entries : [];
        },
        pending: "TCF/TBF 配置列表尚未齐全或未连续稳定 " + settleMs + " ms"
    });
}

/** Plan 列表中出现至少一个有效计划即视为工程执行树就绪。 */
function projectPlans(entries) {
    return entries.filter((entry) =>
        String(entry && entry.Path ? entry.Path : "")
            .toLowerCase().endsWith(".plan"));
}

/**
 * 轮询 Plan 列表，直到 VCarEA 工程树公开可执行的测试计划。
 *
 * 本地存在 `.plan` 只能证明文件已经解压，不能证明 VCarEA 已经加载并接受
 * 该计划。因此执行集合只来自 Plans 接口，不在接口返回空列表时回退到磁盘。
 */
export function waitForProjectPlans(probeIntervalMs) {
    return waitForProjectList(probeIntervalMs, {
        title: "Plan 列表", key: "Plans",
        requestTopic: TOPICS.plansRequest, responseTopic: TOPICS.plansResponse,
        select: projectPlans, pending: "Plan 列表中尚未出现可执行的 .plan 文件"
    });
}

// 只重试查询，不重复发送打开或执行计划的请求；不设总等待时限。
function waitForProjectList(probeIntervalMs, probe) {
    const interval = Math.max(1, Math.floor(Number(probeIntervalMs) || 0));
    const startedAt = task.monotonicMs();
    let lastReport = 0;
    let reason = probe.pending;
    while (true) {
        task.checkCancelled();
        let response = null;
        try {
            response = request(probe.requestTopic, probe.responseTopic, undefined, null, probe.reset);
        } catch (error) {
            task.checkCancelled();
            if (probe.reset) probe.reset();
            reason = error.message;
        }
        const elapsed = task.monotonicMs() - startedAt;
        if (response !== null) {
            const entries = probe.select(Array.isArray(response.Data) ? response.Data : [], elapsed);
            if (entries.length) return { [probe.key]: entries, WaitedMs: elapsed };
            reason = probe.pending;
        }
        if (elapsed - lastReport >= PROBE_REPORT_INTERVAL_MS) {
            lastReport = elapsed;
            task.info("VCarEA " + probe.title + "仍在初始化，已等待 "
                + Math.round(elapsed / 1000) + " 秒，" + reason);
        }
        task.sleep(interval);
    }
}

/**
 * 判断“实验环境未启动”的幂等应答错误。
 *
 * 实测停止环境时 VCarEA 可能返回 Code=0 且消息为“未启动实验环境，
 * 请先启动实验环境”；若某些版本以非零 Code 表达同一语义，清理阶段
 * 也不应视为失败。
 */
export function isEnvironmentNotRunningError(error) {
    return error instanceof VcareaResponseError
        && String(error.responseMessage || "").includes("未启动");
}

function disconnectCurrentConnection() {
    if (connectionHandle === null) {
        return;
    }
    const handle = connectionHandle;
    connectionHandle = null;
    subscriptions = [];
    try {
        mqtt.disconnect(handle, HOST_CALL_TIMEOUT_MS);
    } catch (_) {
        // 重连路径只负责丢弃失效句柄，最终清理阶段会记录可诊断的断开失败。
    }
}

function connectBroker() {
    if (connectionHandle !== null && mqtt.isConnected(connectionHandle)) {
        return;
    }
    disconnectCurrentConnection();
    const will = {
        ID: `${clientId()}-will`,
        ClientID: clientId(),
        Data: {AppName: APPLICATION_NAME},
    };
    const result = mqtt.connect({
        serverUri: brokerConfiguration.ServerUri,
        // 报告推送的单个二进制分包可能超过默认的 256 KiB。
        packetBudget: 4 * 1024 * 1024,
        clientId: clientId(),
        username: brokerConfiguration.UserName,
        password: new TextEncoder().encode(brokerConfiguration.Password),
        keepAliveSeconds: brokerConfiguration.KeepAliveSeconds,
        connectTimeoutMs: HOST_CALL_TIMEOUT_MS,
        cleanSession: true,
        cleanStart: true,
        will: {
            topic: TOPICS.will,
            payload: jsonBytes(will),
            qos: 1,
            retained: false,
        },
    });
    connectionHandle = result.handle;
    subscriptions = [];
    // 报告事件只在主 broker 上转发（主题带 KY/ 前缀）；执行器 broker 仅存于
    // 执行期间且使用动态凭据，适配器不连接它。
    for (const topic of [...RESPONSE_TOPICS, REPORT_TOPIC_SUBSCRIPTION]) {
        subscribe(topic, 1);
    }
    task.info(`已连接 VCarEA MQTT 服务：${brokerConfiguration.ServerUri}`);
}

/** 连接 MQTT，并重试接入握手直到 VCarEA 的业务 API 完成初始化；不设总等待时限。 */
export function connectEaApi(checkProcess = null) {
    const startedAt = task.monotonicMs();
    let attempts = 0;
    let lastError = null;
    while (true) {
        task.checkCancelled();
        if (checkProcess !== null) {
            checkProcess();
        }
        attempts += 1;
        try {
            connectBroker();
            const response = request(
                TOPICS.accessRequest,
                TOPICS.accessResponse,
                {AccessAPPName: APPLICATION_NAME, Target: "VCarEA"});
            task.info(
                `VCarEA API 客户端登记成功：${response.Msg || "succeed"}`);
            return;
        } catch (error) {
            if (!isRetryableAccessError(error)) {
                throw error;
            }
            lastError = error;
            if (connectionHandle !== null
                    && !mqtt.isConnected(connectionHandle)) {
                disconnectCurrentConnection();
            }
        }
        if (attempts % 10 === 0) {
            const waitedSeconds = Math.round((task.monotonicMs() - startedAt) / 1000);
            task.info(
                `已等待 VCarEA API 接入就绪 ${waitedSeconds} 秒，最近错误：`
                + lastError.message);
        }
        task.sleep(ACCESS_RETRY_INTERVAL_MS);
    }
}

export function isConnected() {
    return connectionHandle !== null && mqtt.isConnected(connectionHandle);
}

export function reportEventCount() {
    // 事件不再丢弃，计数就是缓冲区长度。
    return reportEvents.length;
}

export function reportEventsSince(index) {
    const requestedIndex = Math.max(0, Number(index) || 0);
    // 不再丢弃事件，索引即数组下标；保留 DroppedEventCount 字段及其恒定 0 值，
    // 既有的执行结果消费者（vcarea_test.js）无需改动。
    return {
        Events: reportEvents.slice(requestedIndex),
        DroppedEventCount: 0,
    };
}

// 执行应答可能晚于管理器启动。请求前取基线，两段等待共享同一次观察。
// 只有观察到本轮启动、随后连续退出且没有结束事件，才判为中断。
export function watchPlanExecutor(probe, startIndex) {
    let absent = false;
    let observed = false;
    let missingSince = null;
    let nextProbe = 0;
    let warned = false;
    let scanned = startIndex;
    let caseStops = 0;
    let stopped = false;
    function check() {
        if (stopped) return;
        const now = task.monotonicMs();
        if (now < nextProbe) return;
        nextProbe = now + EXECUTOR_PROBE_INTERVAL_MS;
        while (scanned < reportEvents.length) {
            const topic = reportEvents[scanned++].Topic;
            if (topic === REPORT_TOPICS.planStop || topic === REPORT_TOPICS.runStop) {
                stopped = true;
                return;
            }
            if (topic === REPORT_TOPICS.caseStop) ++caseStops;
        }
        let running;
        try {
            running = probe();
        } catch (error) {
            task.checkCancelled();
            if (!warned) {
                task.warning(`无法查询 VCarEA 执行管理器，继续等待结束事件：${error.message}`);
                warned = true;
            }
        }
        if (running !== false) {
            if (running === true && absent && !observed) {
                observed = true;
                task.info("已观察到本轮 VCarEA 执行管理器启动");
            }
            // 查询失败、无法观察或进程恢复都打断连续缺失。
            missingSince = null;
            return;
        }
        absent = true;
        if (!observed) return;
        if (missingSince === null) {
            missingSince = now;
            task.warning("VCarEA 执行管理器已退出，等待迟到的计划结束事件");
        } else if (now - missingSince >= EXECUTOR_EXIT_GRACE_MS) {
            const error = new Error("VCarEA 执行管理器已退出 15 秒，未收到 Plan/Stop 或 Run/Stop，"
                + `已收到 ${caseStops} 条 Case/Stop。请检查 VCarEA 日志中的无效用例、信号映射和执行器异常。`);
            error.name = "ExecutorExitedError";
            throw error;
        }
    }
    check();
    return check;
}

/**
 * 等待当前 Plan 执行结束。
 *
 * Plan 内部的 Case/Stop 只表示一个子 Case 完成，不能结束 Plan。执行完成
 * 仅接受 Plan/Stop 或 Run/Stop。先扫描缓冲区里已有的终止事件，再继续接收；
 * 收到首个终止事件后保留固定的 500 毫秒收尾窗口吸纳迟到事件；不设总等待时限。
 */
export function waitForPlanStop(startIndex, checkExecutor = null) {
    const settleMs = DEFAULT_REPORT_EVENT_SETTLE_MS;
    let stopObservedAt = null;
    let scanned = startIndex;
    let caseStops = 0;
    let lastLog = task.monotonicMs();
    const scanBufferedEvents = () => {
        const snapshot = reportEventsSince(scanned);
        scanned += snapshot.Events.length;
        for (const event of snapshot.Events) {
            if (event.Topic === REPORT_TOPICS.caseStop) caseStops += 1;
            if (stopObservedAt === null
                    && (event.Topic === REPORT_TOPICS.planStop
                        || event.Topic === REPORT_TOPICS.runStop)) {
                stopObservedAt = task.monotonicMs();
            }
        }
    };
    scanBufferedEvents();
    while (true) {
        task.checkCancelled();
        if (stopObservedAt !== null
                && task.monotonicMs() - stopObservedAt >= settleMs) {
            return;
        }
        if (stopObservedAt === null && checkExecutor) checkExecutor();
        if (stopObservedAt === null && task.monotonicMs() - lastLog >= 15000) {
            task.info(`已收到 ${caseStops} 条 Case/Stop，仍在等待 Plan/Stop 或 Run/Stop`);
            lastLog = task.monotonicMs();
        }
        const message = receiveMessage(RECEIVE_POLL_INTERVAL_MS);
        if (message === null || message === undefined) {
            continue;
        }
        if (routeProtocolMessage(message)) {
            scanBufferedEvents();
        }
    }
}

export function disconnect() {
    if (connectionHandle === null) {
        return;
    }
    const handle = connectionHandle;
    connectionHandle = null;
    subscriptions = [];
    mqtt.disconnect(handle, CLEANUP_REQUEST_MS);
}

export function resetProtocol() {
    connectionHandle = null;
    currentClientId = "";
    subscriptions = [];
    reportEvents = [];
    brokerConfiguration = {...DEFAULT_BROKER_CONFIGURATION};
}
