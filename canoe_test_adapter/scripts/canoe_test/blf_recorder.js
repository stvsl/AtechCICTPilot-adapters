import * as task from "@atech/task";
import * as fs from "@atech/fs";
import { errorMessage, release, throwIfAutomationDisconnected } from "../sdk/canoe/session.js";

// 开关只控制补录，发布由任务所选的报告类型决定。
export function recordingEnabled() {
    const value = task.input("CANOE_ENABLE_RECORDING");
    if (value === true || value === false) return value;
    const text = String(value ?? "").trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(text)) return true;
    if (["", "false", "0", "no", "off"].includes(text)) return false;
    throw new Error("CANOE_ENABLE_RECORDING 必须为布尔值");
}

function blockCount(collection) {
    const count = collection.get("Count");
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("日志块数量无效");
    return count;
}

function normalized(path) {
    return String(path).replace(/\\/g, "/").toLowerCase();
}

// 仅操作当前批次新增的记录块。客户配置的触发器、过滤器和输出目录保持原样。
export class BlfRecorder {
    constructor(project) {
        this.project = project;
        this.root = "";
        this.directory = "";
        this.collection = null;
        this.block = null;
        this.trigger = null;
        this.projectTriggers = [];
        this.deferred = false;
        this.monitoring = false;
    }

    warn(text) {
        this.project.LogWarnings.push(text);
        task.warning(text);
    }

    // 有 BLF 配置时先等测量启动，自动触发和按条件触发的块在此之前可能都显示未录制。
    inspectProject(beforeMeasurement) {
        const count = blockCount(this.collection);
        for (let i = 1; i <= count; ++i) {
            const item = this.collection.item(i);
            try {
                const file = item.get("FullName");
                if (typeof file !== "string" || !file.trim()) throw new Error("无法识别工程日志格式");
                if (!file.trim().toLowerCase().endsWith(".blf")) continue;
                if (beforeMeasurement) return true;
                if (this.directory && this.owns(file)) continue;
                const trigger = item.get("Trigger");
                if (!trigger) throw new Error("工程 BLF 触发器不可用");
                this.projectTriggers.push(trigger);
            } finally {
                release(item);
            }
        }
        return this.projectRecording();
    }

    projectRecording() {
        return this.projectTriggers.some(trigger => {
            const active = trigger.get("Active");
            if (typeof active !== "boolean") throw new Error("工程 BLF 触发器状态未知");
            return active;
        });
    }

    prepare(configuration) {
        let setup;
        try {
            setup = configuration.get("OnlineSetup");
            this.collection = setup.get("LoggingCollection");
            this.deferred = this.inspectProject(true);
        } catch (error) {
            throwIfAutomationDisconnected(error);
            this.warn(`无法检查工程日志块，跳过主动录制，${errorMessage(error)}`);
            return;
        } finally {
            release(setup);
        }
        if (!this.deferred) this.addBlock();
    }

    addBlock() {
        let options;
        try {
            const key = task.sha256(JSON.stringify([task.id(), task.nodeId(), this.project.Index,
                task.monotonicMs()])).slice(0, 16);
            const root = `temp://blf-${key}`;
            if (fs.exists(root)) throw new Error("录制目录已存在");
            fs.mkdir(root);
            const file = fs.nativePath(`${root}/CANoe.blf`);
            const path = normalized(file);
            this.directory = path.slice(0, path.lastIndexOf("/") + 1);
            this.root = root;
            this.block = this.collection.call("Add", file);
            if (!this.owns(this.block.get("FullName"))) throw new Error("日志块未使用本批次的录制目录");
            this.trigger = this.block.get("Trigger");
            if (!this.trigger) throw new Error("日志块没有可用的触发器");
            try {
                options = this.block.get("FileNameOptions");
                options.set("IncrementAfterGrowth", true);
                options.set("IncrementationSize", 100 * 1024);
            } catch (error) {
                throwIfAutomationDisconnected(error);
                this.warn(`未能设置 BLF 按大小分卷，沿用 CANoe 默认设置，${errorMessage(error)}`);
            }
        } catch (error) {
            throwIfAutomationDisconnected(error);
            this.warn(`无法创建本批次的 BLF 录制，${errorMessage(error)}`);
        } finally {
            release(options);
        }
    }

    start() {
        if (!this.deferred && !this.trigger) return;
        try {
            if (this.inspectProject(false)) {
                this.yieldToProject();
                return;
            }
        } catch (error) {
            throwIfAutomationDisconnected(error);
            this.warn(`无法确认工程 BLF 录制状态，跳过主动录制，${errorMessage(error)}`);
            this.stopOwnTrigger();
            return;
        }
        if (this.deferred) this.addBlock();
        if (!this.trigger) return;
        this.monitoring = this.projectTriggers.length > 0;
        try {
            if (!this.trigger.get("Active")) this.trigger.call("Start");
            for (let i = 0; i < 10; ++i) {
                if (this.trigger.get("Active") === true) {
                    task.info(`CANoe 第 ${this.project.Index} 批 BLF 录制已启动`);
                    return;
                }
                task.sleep(100);
            }
            this.warn("CANoe 未确认 BLF 录制已启动");
        } catch (error) {
            throwIfAutomationDisconnected(error);
            task.checkCancelled();
            this.warn(`启动 BLF 录制失败，${errorMessage(error)}`);
        }
    }

    stopOwnTrigger() {
        if (!this.trigger) return;
        try {
            if (this.trigger.get("Active")) this.trigger.call("Stop");
        } catch (error) {
            throwIfAutomationDisconnected(error);
            this.warn(`停止本批 BLF 触发器失败，${errorMessage(error)}`);
        }
    }

    yieldToProject() {
        this.monitoring = false;
        this.stopOwnTrigger();
        task.info(`CANoe 第 ${this.project.Index} 批已有 BLF 录制，跳过后续补录`);
    }

    // 工程的条件触发器也可能在用例执行期间才开始记录。
    checkProjectRecording() {
        if (!this.monitoring) return;
        try {
            if (this.projectRecording()) this.yieldToProject();
        } catch (error) {
            throwIfAutomationDisconnected(error);
            this.monitoring = false;
            this.warn(`无法确认工程 BLF 录制状态，停止补录，${errorMessage(error)}`);
            this.stopOwnTrigger();
        }
    }

    owns(file) {
        const path = normalized(file);
        return path.slice(0, path.lastIndexOf("/") + 1) === this.directory && path.endsWith(".blf");
    }

    // 记录块顺序可能变化，移除前按专属目录重新定位，不能直接删除最后一个。
    removeBlock() {
        const count = blockCount(this.collection);
        let index = 0;
        for (let i = 1; i <= count; ++i) {
            const item = this.collection.item(i);
            try {
                if (!this.owns(item.get("FullName"))) continue;
                if (index) throw new Error("多个日志块使用同一录制目录");
                index = i;
            } finally {
                release(item);
            }
        }
        if (index) this.collection.call("Remove", index);
        else if (this.block) throw new Error("无法确认本批次的日志块");
    }

    close(stopped) {
        if (!this.collection) return;
        try {
            if (!stopped) this.stopOwnTrigger();
            if (this.root) this.removeBlock();
        } catch (error) {
            this.warn(`清理临时 BLF 日志块失败，请检查 CANoe 测量配置，${errorMessage(error)}`);
            throwIfAutomationDisconnected(error);
        } finally {
            for (const trigger of this.projectTriggers) release(trigger);
            this.projectTriggers = [];
            this.monitoring = false;
            release(this.trigger);
            release(this.block);
            release(this.collection);
            this.collection = this.block = this.trigger = null;
        }
    }
}
