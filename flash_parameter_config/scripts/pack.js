import * as fs from "@atech/fs";
import * as task from "@atech/task";
import {zipSync} from "../ui/vendor/portable-xlsx.mjs";
import {checkPackSize} from "./project.mjs";

// 不再压缩已经归档的文件和大工程，避免重复压缩的额外开销。
export function pack(root, destination) {
    const entries = fs.list(root, true);
    const size = checkPackSize(entries);
    task.info(`正在打包完整工程：${entries.length} 项，共 ${size} MiB`);
    const parts = Object.create(null);
    for (const item of entries) {
        task.checkCancelled();
        const name = item.uri.slice(root.length + 1);
        if (!item.uri.startsWith(root + "/") || !name) throw new Error("无法确定相对路径：" + item.uri);
        if (item.type === "directory") parts[name + "/"] = new Uint8Array(0);
        else parts[name] = fs.readBytes(item.uri);
    }
    let checked = 0, next = 32;
    const bytes = zipSync(parts, {level: 0, onZipChunk(length) {
        task.checkCancelled();
        checked += length;
        if (checked >= next * 1024 * 1024) {
            task.info(`打包校验进度：${next} / ${size} MiB`);
            next += 32;
        }
    }});
    task.checkCancelled();
    fs.writeBytes(destination, bytes, true);
}
