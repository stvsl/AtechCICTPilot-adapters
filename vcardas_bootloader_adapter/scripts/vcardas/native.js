import * as cli from "@atech/cli";
import * as fs from "@atech/fs";
import * as task from "@atech/task";
import {deadline} from "@atech/utils/time.js";

// 本机控制端口由 VCarDAS 监听；任务通过独立进程持有跨会话的互斥锁。
export class NativeTools {
    constructor() {
        this.guard = null;
        this.guardReady = false;
        this.sequence = 0;
        this.executable = null;
        this.reports = new Map();
    }

    request(action, value = {}, timeoutMs = 30000, background = false) {
        if (this.executable === null) {
            this.executable = cli.resolveExecutable("VCARDAS_HELPER");
        }
        const requestUri = `temp://vcardas-native-${++this.sequence}.json`;
        fs.writeText(requestUri, JSON.stringify(value));
        const request = {
            executable: this.executable,
            arguments: ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA",
                "-ExecutionPolicy", "Bypass", "-File",
                fs.nativePath("plugin://scripts/vcardas/native.ps1"),
                "-Action", action, "-RequestFile", fs.nativePath(requestUri)],
            workingDirectoryUri: "workspace://",
            timeoutMs: background ? 0 : timeoutMs
        };
        if (background) {
            return cli.start(request);
        }
        const result = cli.run(request);
        if (result.crashed || result.exitCode !== 0) {
            throw new Error(`本机辅助操作 ${action} 失败：`
                + cli.decodeText(result.standardError || new Uint8Array()));
        }
        try {
            return JSON.parse(cli.decodeText(result.standardOutput));
        } catch (_) {
            throw new Error(`本机辅助操作 ${action} 返回了无效 JSON`);
        }
    }

    acquire() {
        if (this.guard) { throw new Error("不能重复申请 VCarDAS 控制端口独占锁"); }
        const readyUri = "temp://vcardas-guard-ready.json";
        if (fs.exists(readyUri)) {
            fs.remove(readyUri);
        }
        this.guard = this.request("guard", {readyPath: fs.nativePath(readyUri)}, 0, true);
        const budget = deadline(15000, task.monotonicMs);
        while (!fs.exists(readyUri)) {
            if (!this.running(this.guard)) {
                throw new Error("VCarDAS 控制端口 localhost:8777 锁进程已退出，请确认没有其他任务在使用");
            }
            const remaining = budget.remainingMs();
            if (remaining === 0) {
                throw new Error("等待 VCarDAS 本机控制端口 localhost:8777 独占锁超时");
            }
            task.sleep(Math.min(100, remaining));
        }
        this.guardReady = true;
        this.checkGuard();
    }

    checkGuard() {
        if (!this.guardReady || !this.running(this.guard)) {
            throw new Error("未持有 VCarDAS 本机控制端口 localhost:8777 独占锁或锁进程已退出");
        }
    }

    find(executable) {
        return this.request("find", {executable});
    }

    inspect(processId, requireEmpty = false) {
        return this.request("process", {processId, requireEmpty});
    }

    start(executable) {
        return cli.start({executable, arguments: ["--unattended"],
            workingDirectoryUri: "executable://", timeoutMs: 0});
    }

    disclaimerAuthorized() {
        try {
            const value = task.device("VCARDAS_ACCEPT_DISCLAIMER");
            return value === true || value === "true";
        } catch (error) {
            if (error?.code === "NOT_FOUND") { return false; }
            throw error;
        }
    }

    startup(identity, allowAccept, invoked) {
        return this.request("startup", {processId: identity.pid, executable: identity.path,
            startedAt: identity.startedAt, allowAccept, invoked});
    }

    compareFiles(pairs) {
        return this.request("compareFiles", {pairs}, 0);
    }

    running(process) {
        return cli.isRunning(process.handle);
    }

    finish(process) {
        if (process) {
            if (cli.isRunning(process.handle)) {
                cli.terminate(process.handle, 3000);
            }
            cli.release(process.handle);
        }
    }

    collect(target, reportPath, targetNumber) {
        if (typeof reportPath !== "string" || !reportPath.trim()) {
            throw new Error(`${target.name} 本轮报告路径无效`);
        }
        // 每个目标只执行一轮；收尾可能重复收到同一轮的就绪快照。
        const previous = this.reports.get(target.name);
        if (previous) {
            if (previous.reportPath !== reportPath || previous.targetNumber !== targetNumber) {
                throw new Error(`${target.name} 本轮报告路径或目标序号发生变化`);
            }
            if (!previous.published) {
                throw new Error(`${target.name} 报告发布中断，拒绝重复发布`);
            }
            return;
        }
        const outputUri = `artifact://reports/${target.name}`;
        fs.mkdir(outputUri);
        const receipt = this.request("collect", {source: reportPath, output: fs.nativePath(outputUri)}, 0);
        const files = fs.list(outputUri, true).filter((entry) => entry.type === "file");
        const bytes = files.reduce((sum, entry) => sum + entry.size, 0);
        if (!files.length || !(bytes > 0) || !receipt
                || receipt.files !== files.length || receipt.bytes !== bytes) {
            throw new Error(`${target.name} 报告为空或复制结果与回执不符`);
        }
        // 先登记再发布，避免部分发布后中断，收尾又从第一个实例开始重发。
        const report = {reportPath, targetNumber, published: false};
        this.reports.set(target.name, report);
        let fileNumber = 0;
        for (const entry of files) {
            const relative = entry.uri.substring(outputUri.length + 1);
            task.publish("report", entry.uri,
                `${target.name} ${relative}`, /\.html?$/i.test(entry.name)
                    ? "text/html" : "application/octet-stream",
                `VCarDAS/${target.name}/报告`,
                `t${targetNumber}-f${++fileNumber}`);
        }
        report.published = true;
    }

    waitExited(identity) {
        return this.request("waitExit", {processId: identity.pid,
            startedAt: identity.startedAt}, 35000);
    }

    release() {
        const guard = this.guard;
        this.guardReady = false;
        this.guard = null;
        this.finish(guard);
    }
}
