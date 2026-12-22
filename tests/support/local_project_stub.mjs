// 宿主文件视图只驻留内存。扫描阶段调用 nativePath 或把 input:// 当作目标时直接报错。
import assert from "node:assert/strict";
export { sha256 } from "./atech_task_stub.mjs";

export const fixture = {};
export function reset(root, entries, archive = false, manifest = {}) {
    Object.assign(fixture, {base: root, failList: false, root, entries, archive, clock: 0, scanning: true,
        manifest, listed: [],
        native: [], extractions: [], outputs: new Map(), published: []});
}

export function input(key) {
    if (key === "CANOE_PROJECT" || key === "VCAR_EA_PROJECT") return fixture.root;
    if (key === "VCAR_EA_REPORT_TYPE") return "pdf";
    if (key === "CANOE_REPORT_TYPE") return "XML";
    return null;
}
export const device = key => key === "CANOE_VERSION" ? "19" : "";
export const option = (key, fallback) => fallback;
export const id = () => "local-project";
export const monotonicMs = () => fixture.clock;
export const activeTimeMs = monotonicMs;
export function sleep(ms) { fixture.clock += ms; }
export function setPauseHandlers() {}
export function progress() {}
export function checkCancelled() {}
export function info() {}
export function warning() {}
export function scanProgress() {}
export function resetTimeout() {}
export function start() {}
export function finish() {}
export function reportResult(summary) { fixture.summary = summary; }
export function publish(...args) { fixture.published.push(args); }

export function stat(uri) {
    if (uri.startsWith("plugin://reports/")) return {type: "file", size: 12};
    if (uri === fixture.root) return {type: fixture.archive ? "file" : "directory"};
    const entry = fixture.entries.get(uri.substring(fixture.base.length + 1));
    if (entry === undefined) throw new Error("无对应工程文件 " + uri);
    return {type: "file", uri, name: uri.split("/").at(-1), size: entry.length,
        modifiedAt: new Date(1000 + entry.length)};
}

export function exists(uri) {
    if (uri.startsWith("plugin://reports/")) return true;
    return uri === fixture.root || fixture.outputs.has(uri)
        || (uri.startsWith(fixture.base + "/") && fixture.entries.has(uri.slice(fixture.base.length + 1)));
}

export function list(uri, recursive) {
    fixture.listed.push([uri, recursive]);
    if (fixture.failList === true) throw new Error("基线读取失败");
    if (fixture.failList === uri) throw new Error("目录含链接或特殊文件");
    if (!fixture.archive) fixture.base = fixture.root;
    assert.ok(uri === fixture.base || uri.startsWith(fixture.base + "/"));
    const entries = new Map();
    for (const name of fixture.entries.keys()) {
        const path = fixture.base + "/" + name;
        if (!path.startsWith(uri + "/")) continue;
        const parts = path.slice(uri.length + 1).split("/");
        let child = uri;
        for (const part of parts) {
            child += "/" + part;
            if (child === path) entries.set(child, stat(child));
            else entries.set(child, {type: "directory", uri: child, name: part});
            if (!recursive) break;
        }
    }
    return [...entries.values()];
}

export function readText(uri) {
    if (uri === "plugin://PackageInfo.json") return JSON.stringify(fixture.manifest);
    if (uri === "input://TEST_CASE_DURATION_MS") return "0";
    if (fixture.outputs.has(uri)) return fixture.outputs.get(uri);
    assert.ok(uri.startsWith(fixture.base + "/"));
    return fixture.entries.get(uri.slice(fixture.base.length + 1));
}
export function readBytes(uri) { return new TextEncoder().encode(readText(uri)); }

export function extractZip(uri, root) {
    assert.equal(uri, fixture.root);
    assert.ok(fixture.archive);
    assert.match(root, /^(workspace|temp):/);
    fixture.extractions.push(root);
    fixture.base = root;
}

export function nativePath(uri) {
    assert.ok(!fixture.scanning);
    fixture.native.push(uri);
    return uri.replace(fixture.base, "C:/bench/prj");
}

export function uriWithin(root, path) {
    assert.ok(!fixture.scanning);
    assert.equal(root, fixture.base);
    if (!path.startsWith("C:/bench/prj/") || path.includes("..")) throw new Error("越界");
    const uri = path.replace("C:/bench/prj", root);
    const relative = uri.slice(root.length + 1);
    if (!fixture.entries.has(relative)
            && ![...fixture.entries.keys()].some(name => name.startsWith(relative + "/"))) {
        throw Object.assign(new Error("文件尚未生成"), {code: "NOT_FOUND"});
    }
    return uri;
}

export function mkdir(uri) { assert.match(uri, /^workspace:/); }
export function writeText(uri, data) {
    assert.match(uri, /^(workspace|artifact):/);
    fixture.outputs.set(uri, data);
}
export function copy(source, destination) {
    assert.match(destination, /^artifact:/);
    fixture.outputs.set(destination, source);
}
