import * as fs from "@atech/fs";
import * as task from "@atech/task";
import { relativePath } from "../sdk/canoe/project_plan.js";

// 每批独立记录基线。时间转成数值，避免两次枚举得到的 Date 对象按引用比较。
function state(entry) {
    const time = entry.modifiedAt;
    return String(entry.size) + "/" + (time instanceof Date ? time.getTime() : time);
}

export function blfSnapshot(entries) {
    const files = new Map();
    for (const entry of entries) {
        if (entry.type === "file" && /\.blf$/i.test(entry.uri)) {
            files.set(entry.uri.toLowerCase(), {uri: entry.uri, size: entry.size, state: state(entry)});
        }
    }
    return files;
}

// 停止测量后，末卷仍可能在写入。逐文件计数，超时后仍可发布已稳定的其他卷。
function settledLogs(root, baseline, warn, recording) {
    const start = task.monotonicMs();
    let previous = new Map();
    for (;;) {
        const changed = blfSnapshot(fs.list(root, true));
        for (const [key, entry] of changed) {
            if (entry.state === baseline.get(key)?.state) {
                changed.delete(key);
                continue;
            }
            const last = previous.get(key);
            entry.samples = last?.state === entry.state ? last.samples + 1 : 1;
        }
        const elapsed = task.monotonicMs() - start;
        const stable = [], pending = [];
        for (const entry of changed.values()) {
            if (entry.size > 0 && entry.samples >= 3) stable.push(entry);
            else pending.push(entry);
        }
        const ready = !pending.length && (!recording || stable.length > 0);
        if (elapsed >= 10000 || (elapsed >= 1000 && ready)) {
            for (const entry of pending) warn(`跳过空文件或尚未写完的 BLF ${relativePath(root, entry.uri)}`);
            return stable;
        }
        previous = changed;
        task.sleep(500);
    }
}

export function collectBlfLogs(root, baseline, project, recording = false) {
    const warn = message => {
        project.LogWarnings.push(message);
        task.warning(message);
    };
    try {
        const logs = settledLogs(root, baseline, warn, recording);
        const before = project.Logs.length;
        for (const entry of logs) {
            task.checkpoint();
            const source = relativePath(root, entry.uri);
            // 平台按本次结果和文件名去重。实例及文件名需区分节点、配置批次和同名分卷。
            const kind = recording ? "recording" : "project";
            const key = task.sha256(JSON.stringify([task.nodeId(), project.Index, kind, source])).slice(0, 16);
            const instance = `blf_${project.Index}_${key}`;
            const stem = source.split("/").pop().slice(0, -4);
            const name = `${instance}_${Array.from(stem).slice(-80).join("")}.blf`;
            const uri = `artifact://canoe-test/reports/blf/${name}`;
            try {
                fs.copy(entry.uri, uri, true);
                if (state(fs.stat(entry.uri)) !== entry.state || fs.stat(uri).size !== entry.size) {
                    fs.remove(uri);
                    warn(`BLF 在复制期间仍有变化，已跳过 ${source}`);
                    continue;
                }
                task.publish("CANOE_REPORT", uri, name, "application/octet-stream", "报告/BLF", instance);
                project.Logs.push({Origin: kind, Source: source, Uri: uri, Size: entry.size});
                project.Artifacts.push(uri);
            } catch (error) {
                warn(`无法发布 BLF ${source}，${error.message || error}`);
            }
        }
        const count = project.Logs.length - before;
        if (recording && !count) warn("本批主动录制未取得可发布的 BLF，请检查 CANoe 日志设置和磁盘空间");
        task.info(`CANoe 第 ${project.Index} 批已发布 ${count} 份${recording ? "主动录制" : "工程"} BLF 日志`);
    } catch (error) {
        warn(`收集 CANoe BLF 日志失败，${error.message || error}`);
    }
}
