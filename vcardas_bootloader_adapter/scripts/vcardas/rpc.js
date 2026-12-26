import * as websocket from "@atech/websocket";
import * as task from "@atech/task";

const SDK_URL = "ws://localhost:8777";

export class RpcConnection {
    constructor({websocketApi = websocket, taskApi = task, checkWaiting = () => taskApi.checkCancelled()} = {}) {
        this.api = websocketApi;
        this.task = taskApi;
        this.checkWaiting = checkWaiting;
        this.handle = null;
    }

    open(timeoutMs = 1000) {
        this.close();
        this.handle = this.api.connect({url: SDK_URL, timeoutMs}).handle;
    }

    close() {
        const handle = this.handle;
        this.handle = null;
        if (handle !== null) {
            try {
                this.api.close(handle);
            } catch (_) {
                // 超时或取消后仍须先隔离旧连接，不能复用迟到响应。
            }
        }
    }

    receive(method) {
        // 退出回执发出后 DAS 随即关闭套接字。收尾时立即接收最后一帧，避免在轮询休眠期间丢失回执。
        if (method === "ExitApplication") { return this.api.receive(this.handle, 30000); }
        // 宿主对单次阻塞接收另有 30 秒上限。零时限轮询返回 null，始终只等原请求的回包。
        const started = this.task.monotonicMs();
        let nextLog = 15000;
        let interval = 20;
        while (true) {
            const message = this.api.receive(this.handle, 0);
            if (message !== null) { return message; }
            const elapsed = this.task.monotonicMs() - started;
            this.checkWaiting(method, elapsed);
            if (elapsed >= nextLog) {
                this.task.info(`正在等待 VCarDAS 返回 ${method}，已等待 ${Math.floor(elapsed / 1000)} 秒`);
                nextLog = elapsed + 15000;
            }
            this.task.sleep(interval);
            interval = Math.min(interval * 2, 500);
        }
    }

    call(method, parameters = [], ignoreWarnings = false) {
        if (this.handle === null) {
            throw new Error(`SDK 连接已废弃，不能调用 ${method}`);
        }
        const request = {MethodName: method, Parameters: parameters};
        if (ignoreWarnings) {
            request.Options = {IgnoreWarningDialogs: true};
        }
        let response;
        try {
            this.api.sendText(this.handle, JSON.stringify(request));
            const message = this.receive(method);
            if (!message || message.type !== "text") {
                throw new Error(`${method} 收到非文本响应`);
            }
            response = JSON.parse(message.text);
            // 新版用户文件写接口没有业务返回值；仍须检查 Success 并回读来源。
            if (!response || typeof response !== "object" || Array.isArray(response)
                    || typeof response.Success !== "boolean"
                    || (response.Success && method !== "UserFileAdd" && !("Result" in response))) {
                throw new Error(`${method} 响应结构损坏`);
            }
            if (ignoreWarnings || response.Warnings !== undefined) {
                if (!Array.isArray(response.Warnings)
                        || response.Warnings.some((warning) => !warning
                            || typeof warning.Message !== "string"
                            || warning.Severity !== "Warning")) {
                    throw new Error(`${method} 警告字段损坏`);
                }
            }
        } catch (error) {
            this.close();
            throw error;
        }
        for (const warning of response.Warnings || []) {
            this.task.warning(`VCarDAS 接口警告 · ${method}: ${warning.Message}`);
        }
        if (!response.Success) {
            const missing = `Remote method '${method}' not found.`;
            if (response.Error === missing || response.Error === `RPC invocation failed: ${missing}`) {
                const error = new Error(`当前 VCarDAS 缺少 ${method} 接口，请在能力配置中选择支持`
                    + `测试配置、执行进度和实验销毁查询的 SDK 版。SDK 原因：${response.Error}`);
                error.missingMethod = method;
                throw error;
            }
            const error = new Error(`${method}: ${response.Error || "SDK 拒绝请求"}`);
            if (typeof response.Error === "string") {
                error.sdkMessage = response.Error.replace(/^RPC invocation failed: /, "");
            }
            throw error;
        }
        return response.Result;
    }
}
