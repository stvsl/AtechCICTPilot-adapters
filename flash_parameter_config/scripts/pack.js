import * as fs from "@atech/fs";
import * as task from "@atech/task";
import {zipSync} from "../ui/vendor/portable-xlsx.mjs";

// 不再压缩已经归档的文件和大工程，避免重复压缩的额外开销。
export function pack(root, destination) {
    const parts = Object.create(null);
    let size = 0;
    for (const item of fs.list(root, true)) {
        task.checkCancelled();
        const name = item.uri.slice(root.length + 1);
        if (!item.uri.startsWith(root + "/") || !name) throw new Error("无法确定相对路径：" + item.uri);
        size += item.type === "file" ? item.size : 0;
        if (size > 64 * 1024 * 1024) throw new Error("工程内容超过宿主 64 MiB 单文件写入限制");
        if (item.type === "directory") parts[name + "/"] = new Uint8Array(0);
        else parts[name] = fs.readBytes(item.uri);
    }
    fs.writeBytes(destination, zipSync(parts, {level: 0}), true);
}
