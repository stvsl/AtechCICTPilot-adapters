// 宿主文件视图只驻留内存。扫描阶段调用 nativePath 或把 input:// 当作目标时直接报错。
import assert from "node:assert/strict";
export { sha256 } from "./atech_task_stub.mjs";

export const fixture = {};
export function reset(root, entries, archive = false) {
    Object.assign(fixture, {base: root, failList: false, root, entries, archive, clock: 0, scanning: true,
        native: [], extractions: [], outputs: new Map(), published: []});
}

export function input(key) {
    if (key === "CANOE_PROJECT" || key === "VCAR_EA_PROJECT") return fixture.root;
    if (key === "VCAR_EA_REPORT_TYPE") return "pdf";
    if (key === "CANOE_REPORT_TYPE") return "XML";
    return null;
}
export const device = key => key === "CANOE_VERSION" ? "19" : "";
export const option = (key, fallback) => key === "ReportRenderTimeoutMs" ? 1000 : fallback;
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
    assert.equal(recursive, true);
    if (fixture.failList) throw new Error("基线读取失败");
    if (!fixture.archive) fixture.base = fixture.root;
    assert.ok(uri === fixture.base || uri.startsWith(fixture.base + "/"));
    return Array.from(fixture.entries.keys(), name => fixture.base + "/" + name)
        .filter(path => path.startsWith(uri + "/")).map(stat);
}

export function readText(uri) {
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
    return path.replace("C:/bench/prj", root);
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
