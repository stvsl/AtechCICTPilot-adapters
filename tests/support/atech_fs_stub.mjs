/*
 * `@atech/fs` 的 Node 测试替身：把 temp://<根名>/<包内相对路径> 映射到本机测试目录，
 * 只用 Node 标准库实现工程解析实际用到的接口（stat/readBytes/readText/list/extractZip）。
 *
 * 根名（temp:// 后第一段）分开登记：setFixtureRoot() 登记 root，extractZip() 把目标根
 * 登记到同一份已解压夹具，使 hello_world 的「自己解压」入口与 canoe 的「已解压计划」
 * 入口可以在同一份夹具上跑出可逐字节比较的结果。
 */
import fs from "node:fs";
import path from "node:path";

const roots = new Map();
/* 记录读取次数：解析缓存回归靠它证明“同一个文件只读一次”。 */
const reads = new Map();

export function setFixtureRoot(root) {
    roots.clear();
    roots.set("root", root);
    reads.clear();
}

export function readCount(relative) {
    return reads.get(relative) || 0;
}

function splitUri(uri) {
    const value = String(uri);
    if (!value.startsWith("temp://")) {
        throw new Error("fixture 只支持 temp:// URI: " + value);
    }
    const rest = value.substring("temp://".length);
    const separator = rest.indexOf("/");
    const rootName = separator < 0 ? rest : rest.substring(0, separator);
    const relative = separator < 0 ? "" : rest.substring(separator + 1);
    return { rootName, relative };
}

function localPath(uri) {
    const { rootName, relative } = splitUri(uri);
    const base = roots.get(rootName);
    if (base === undefined) {
        throw new Error("fixture 根未登记: " + uri);
    }
    return { rootName, relative, local: path.join(base, relative) };
}

/* 夹具里工程目录已经解压好：extractZip 只登记目标根，不做真实复制。 */
export function extractZip(sourceUri, targetUri) {
    const { rootName } = splitUri(targetUri);
    roots.set(rootName, roots.get("root"));
}

export function stat(uri) {
    try {
        const { local } = localPath(uri);
        const metadata = fs.statSync(local);
        return { size: metadata.size, type: metadata.isDirectory() ? "directory" : "file" };
    } catch (error) {
        return null;
    }
}

export function readBytes(uri, maximum) {
    const { relative, local } = localPath(uri);
    reads.set(relative, (reads.get(relative) || 0) + 1);
    const buffer = fs.readFileSync(local);
    if (typeof maximum === "number" && buffer.length > maximum) {
        return buffer.subarray(0, maximum);
    }
    return new Uint8Array(buffer);
}

export function readText(uri) {
    const { local } = localPath(uri);
    return fs.readFileSync(local, "utf8");
}

export function list(rootUri, recursive) {
    const { rootName, local } = localPath(rootUri);
    const entries = [];
    const walk = (directory, prefix) => {
        for (const name of fs.readdirSync(directory).sort()) {
            const child = path.join(directory, name);
            const relative = prefix === "" ? name : prefix + "/" + name;
            const info = fs.statSync(child);
            if (info.isDirectory()) {
                entries.push({ uri: "temp://" + rootName + "/" + relative, type: "directory" });
                if (recursive === true) {
                    walk(child, relative);
                }
            } else {
                entries.push({ uri: "temp://" + rootName + "/" + relative, type: "file" });
            }
        }
    };
    walk(local, "");
    return entries;
}

export function exists(uri) {
    const { rootName, relative } = splitUri(uri);
    const base = roots.get(rootName);
    if (base === undefined) {
        return false;
    }
    return fs.existsSync(path.join(base, relative));
}
