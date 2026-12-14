import { caseIndex } from "@atech/utils/cases.js";
import * as fs from "@atech/fs";

// 目录由宿主以只读 input:// 授权。仅 ZIP 文件需要在节点私有目录内展开。
export function openProjectRoot(source, extractionRoot) {
    const {type} = fs.stat(source);
    if (type === "directory") return source;
    if (type !== "file") throw new Error("VCAR_EA_PROJECT 必须指向 ZIP 文件或工程目录");
    fs.extractZip(source, extractionRoot);
    return extractionRoot;
}

function normalizedProjectPath(path) {
    const source = String(path).replace(/\\/g, "/");
    if (source.startsWith("/") || /^[A-Za-z]:\//.test(source)) {
        throw new Error("VCarEA Plan 路径必须是工程相对路径");
    }
    const parts = [];
    for (const part of source.split("/")) {
        if (part === "" || part === ".") continue;
        if (part === "..") {
            if (parts.length === 0) throw new Error("VCarEA Plan 路径越出工程目录");
            parts.pop();
        } else {
            parts.push(part);
        }
    }
    if (parts.length === 0) throw new Error("VCarEA Plan 路径为空");
    return parts.join("/");
}

export function planIndex(paths) {
    const index = caseIndex("vcarea");
    for (const path of paths.slice().sort()) {
        const normalizedPath = normalizedProjectPath(path);
        const parts = normalizedPath.split("/");
        const name = parts.pop();
        let parent = index.root;
        for (const directory of parts) {
            parent = index.directory(parent, directory);
        }
        index.leaf(parent, { path, name });
    }
    return index;
}
