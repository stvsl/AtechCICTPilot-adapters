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

// 停止测量后，末卷仍可能在写入。逐文件计数，超时后仍可收集已稳定的其他卷。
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

const archiveName = "BLF日志.zip";
const archiveUri = `artifact://canoe-test/reports/${archiveName}`;

function createArchive(directory) {
    try {
        return fs.createZip(directory, archiveUri, {compression: "deflate"});
    } catch (error) {
        // 旧客户端仅支持原样封装。仅对该选项校验错误兼容，磁盘、权限和取消错误原样上抛。
        if (!String(error.message || error).includes("createZip 仅支持 compression=store、")) throw error;
        task.warning("当前客户端只支持 ZIP 存储模式，BLF 将合并为一个 ZIP，升级客户端后可启用压缩");
        return fs.createZip(directory, archiveUri, {compression: "store"});
    }
}

// 每个执行节点独立暂存，防止后续配置覆盖同名工程日志。原始目录不参与整树打包。
export class BlfArchive {
    constructor() {
        this.root = "";
        this.finished = false;
    }

    stage(entry, path) {
        if (!this.root) {
            const key = task.sha256(JSON.stringify([task.id(), task.nodeId(), task.monotonicMs()])).slice(0, 16);
            const root = `temp://canoe-blf-${key}`;
            if (fs.exists(root)) throw new Error("BLF 暂存目录已存在");
            fs.mkdir(root);
            this.root = root;
        }
        // 校验通过后才移入归档目录，异常或未写完的文件不会混入 ZIP。
        const pending = `${this.root}/pending`;
        fs.copy(entry.uri, pending, true);
        if (state(fs.stat(entry.uri)) !== entry.state || fs.stat(pending).size !== entry.size) {
            throw new Error("BLF 在复制期间仍有变化");
        }
        const dest = `${this.root}/logs/${path}`;
        fs.mkdir(dest.slice(0, dest.lastIndexOf("/")));
        fs.move(pending, dest, false);
    }

    collect(root, baseline, project, recording = false) {
        const warn = message => {
            project.LogWarnings.push(message);
            task.warning(message);
        };
        try {
            const logs = settledLogs(root, baseline, warn, recording);
            const before = project.Logs.length;
            const kind = recording ? "recording" : "project";
            const folder = recording ? "主动录制" : "工程日志";
            for (const entry of logs) {
                task.checkpoint();
                const source = relativePath(root, entry.uri);
                const path = `批次${String(project.Index).padStart(3, "0")}/${folder}/${source}`;
                try {
                    this.stage(entry, path);
                    project.Logs.push({Origin: kind, Source: source, Entry: path, Size: entry.size});
                } catch (error) {
                    warn(`无法收集 BLF ${source}，${error.message || error}`);
                }
            }
            const count = project.Logs.length - before;
            if (recording && !count) warn("本批主动录制未取得可发布的 BLF，请检查 CANoe 日志设置和磁盘空间");
            task.info(`CANoe 第 ${project.Index} 批已收集 ${count} 份${folder} BLF 日志`);
        } catch (error) {
            warn(`收集 CANoe BLF 日志失败，${error.message || error}`);
        }
    }

    publish(projects) {
        if (this.finished || !this.root) return;
        this.finished = true;
        const included = projects.filter(project => project.Logs.length);
        try {
            if (!included.length) return;
            const logs = included.flatMap(project => project.Logs);
            const bytes = logs.reduce((sum, log) => sum + log.Size, 0);
            task.info(`正在打包 ${logs.length} 份 BLF 日志`);
            const zip = createArchive(`${this.root}/logs`);
            if (zip.bytes !== bytes || !zip.archiveBytes || fs.stat(archiveUri).size !== zip.archiveBytes) {
                throw new Error("BLF 归档大小校验失败");
            }
            task.publish("CANOE_REPORT", archiveUri, archiveName, "application/zip", "报告/BLF", "BLF");
            for (const project of included) {
                for (const log of project.Logs) log.Uri = archiveUri;
                project.Artifacts.push(archiveUri);
                project.Reports.push({Type: "BLF", Uri: archiveUri});
            }
            task.info(`已发布 ${archiveName}，共 ${logs.length} 份，${(zip.archiveBytes / 1048576).toFixed(1)} MiB`);
        } catch (error) {
            const warning = `无法打包或发布 ${archiveName}，${error.message || error}`;
            for (const project of included) project.LogWarnings.push(warning);
            task.warning(warning);
        } finally {
            try {
                fs.remove(this.root, true);
            } catch (error) {
                task.warning(`清理 BLF 暂存目录失败，${error.message || error}`);
            }
        }
    }
}
