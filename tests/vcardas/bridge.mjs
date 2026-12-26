// 仅由 test_bridge.py 在隔离夹具目录启动。所有 WebSocket 操作经父进程，绝不转发 SDK 地址。
import assert from "node:assert/strict";
import * as fs from "node:fs";
import {registerHooks} from "node:module";
import path from "node:path";
import {createHash} from "node:crypto";

const root = process.cwd();
assert.match(path.basename(root), /^vcardas-bridge-[\w-]+-\d{8}$/);
const state = {stages: [], executed: [], published: {}, reports: [], started: [], finished: []};
const inputs = {CONFIG_PACKAGE: "input://CONFIG_PACKAGE/Demo.zip", SOFTWARE_PACKAGE: "input://SOFTWARE_PACKAGE"};

// 输入别名只读，解包后的工程、暂存文件和产物使用互不重叠的真实目录。
function local(uri, write = false) {
    const [, scheme, relative] = /^(input|workspace|artifact):\/\/(.+)$/.exec(uri) || [];
    assert.ok(scheme, `未授权 URI：${uri}`);
    const parts = relative.split("/");
    assert.ok(parts.every(p => p && p !== "." && p !== ".." && !/[\\:\0]/.test(p)), uri);
    if (scheme === "input") {
        assert.ok(!write, "输入只读");
        assert.equal(parts[0], "SOFTWARE_PACKAGE");
        parts[0] = "Software";
    }
    return path.join(root, scheme, ...parts);
}

function stat(uri) {
    const info = fs.lstatSync(local(uri));
    assert.ok(info.isFile() || info.isDirectory(), uri);
    return {uri, name: uri.split("/").at(-1), type: info.isFile() ? "file" : "directory", size: info.size};
}

function list(uri, recursive = false) {
    return fs.readdirSync(local(uri)).flatMap(name => {
        const entry = stat(`${uri}/${name}`);
        return recursive && entry.type === "directory" ? [entry, ...list(entry.uri, true)] : [entry];
    });
}

const files = {
    list, stat, exists: uri => fs.existsSync(local(uri)),
    nativePath: uri => local(uri, true),
    mkdir(uri) { fs.mkdirSync(local(uri, true), {recursive: true}); },
    remove(uri) { fs.unlinkSync(local(uri, true)); },
    readBytes(uri, length) { return fs.readFileSync(local(uri)).subarray(0, length); },
    readText(uri) { return new TextDecoder("utf-8", {fatal: true}).decode(fs.readFileSync(local(uri))); },
    writeText(uri, text, overwrite = true) {
        const destination = local(uri, true);
        fs.mkdirSync(path.dirname(destination), {recursive: true});
        fs.writeFileSync(destination, text, {flag: overwrite ? "w" : "wx"});
    },
    copy(source, destination, overwrite = false) {
        fs.copyFileSync(local(source), local(destination, true), overwrite ? 0 : fs.constants.COPYFILE_EXCL);
    },
    extractArchive(source, destination) {
        assert.equal(source, inputs.CONFIG_PACKAGE);
        assert.equal(destination, "workspace://project");
        const project = local(destination, true);
        fs.mkdirSync(project, {recursive: true});
        for (const name of ["Demo.das", "Flash", "System"]) {
            if (name === "System" && !fs.existsSync(path.join(root, "input", name))) continue;
            fs.cpSync(path.join(root, "input", name), path.join(project, name), {recursive: true});
        }
    }
};

// 每次只允许一条在途消息；父进程回传 ASCII 转义的单行 JSON。
function exchange(operation, value) {
    const request = Buffer.from(JSON.stringify([operation, value]) + "\n");
    let offset = 0;
    while (offset < request.length) offset += fs.writeSync(1, request, offset);
    const buffer = Buffer.alloc(4096);
    let line = "";
    while (!line.endsWith("\n")) {
        const n = fs.readSync(0, buffer);
        assert.ok(n, "模拟器桥接进程提前退出");
        line += buffer.toString("ascii", 0, n);
    }
    const reply = JSON.parse(line);
    if (reply.error) throw Object.assign(new Error(reply.error), {code: "IO_ERROR"});
    return reply.value;
}

const websocket = {
    connect() { return {handle: exchange("connect")}; },
    sendText(handle, text) { exchange("send", {handle, text}); },
    receive(handle, timeoutMs) {
        const text = exchange("receive", {handle, timeoutMs});
        return text === null ? null : {type: "text", text};
    },
    close(handle) { exchange("close", {handle}); }
};

const executable = "SIMULATED";
class NativeTools {
    acquire() { this.held = true; }
    checkGuard() { assert.equal(this.held, true); }
    release() { this.checkGuard(); this.held = false; state.released = true; }
    find(path) { assert.equal(path, executable); return [this.inspect(process.ppid)]; }
    startup(identity, allowAccept) {
        assert.equal(identity.pid, process.ppid);
        assert.equal(allowAccept, false);
        return "listening";
    }
    compareFiles(pairs) {
        return pairs.map(({source, copy}) => {
            for (const file of [source, copy]) assert.ok(file.startsWith(path.join(root, "workspace") + path.sep));
            const bytes = fs.readFileSync(source);
            if (!bytes.equals(fs.readFileSync(copy))) throw new Error("用户文件内容不一致");
            return createHash("sha256").update(bytes).digest("hex");
        });
    }
    inspect(pid) {
        assert.equal(pid, process.ppid);
        return {pid, path: executable, startedAt: "simulation", emptyProject: true};
    }
    finish(child) { assert.equal(child, null); }
    waitExited(identity) { assert.equal(identity.pid, process.ppid); }
    collect({name, moduleName}, reportPath, number) {
        const folder = path.dirname(reportPath);
        assert.equal(path.dirname(folder), root);
        assert.match(path.basename(folder), /^sim-reports-/);
        state.reports.push({name, moduleName, number, reportPath, html: fs.readFileSync(reportPath, "utf8")});
    }
}

let clock = 0;
let cancelled = false;
const task = {
    sha256(text) { return createHash("sha256").update(text).digest("hex"); },
    input(key) { assert.ok(Object.hasOwn(inputs, key)); return inputs[key]; },
    info(message) {
        if (process.argv.includes("cancel-destroy") && message.includes("实验连续两次销毁确认")
                && clock > 150000) cancelled = true;
        if (message.includes("正在等待 VCarDAS 返回 BackgroundWaitIdle")) state.waitMessage = message;
    },
    warning() {}, progress() {}, checkpoint() {},
    checkCancelled() { if (cancelled) throw new Error("等待销毁时取消"); },
    monotonicMs: () => clock, activeTimeMs: () => clock,
    sleep(ms) { assert.ok(ms > 0); clock += ms; },
    addStage(stage) { state.stages.push(structuredClone(stage)); },
    reportResult(result) { state.result = structuredClone(result); },
    publish(slot, uri) {
        assert.equal(stat(uri).type, "file");
        state.published[slot] = uri;
    }
};

// 时间工具沿用正式 JS；仅模拟其原生时钟服务，让销毁超时无需真实等待。
const time = {
    deadline(ms, now) { return {end: now() + ms, now}; },
    remaining({end, now}, limit = Infinity) { return Math.max(0, Math.min(limit, end - now())); }
};
globalThis.bridgeHost = {
    "@atech/fs": files, "@atech/task": task, "@atech/websocket": websocket,
    "@atech/task/case": {
        publish(tree) { state.caseIds = tree.nodes.map(node => node.nodeId); },
        start(id) { state.started.push(id); },
        finish(id, {result}) { state.finished.push([id, result]); }
    },
    "@atech/cli": {resolveExecutable(key) { assert.equal(key, "VCARDAS_EXECUTABLE"); return executable; }},
    "@atech/utils/__native": time, "./vcardas/native.js": {NativeTools}
};
// 正式脚本只能引用本地业务模块或上述宿主，不得改走 Node 网络或进程接口。
globalThis.WebSocket = globalThis.fetch = undefined;
registerHooks({
    resolve(specifier, context, next) {
        if (specifier === "@atech/utils/time.js") {
            const url = new URL("../../../runtime/language/javascript/src/client_utils/time.js", import.meta.url);
            return {url: url.href, shortCircuit: true};
        }
        if (!Object.hasOwn(bridgeHost, specifier)) {
            assert.match(specifier, /^\.{1,2}\//);
            return next(specifier, context);
        }
        const binding = `globalThis.bridgeHost[${JSON.stringify(specifier)}]`;
        const source = specifier === "@atech/utils/__native" ? `export default ${binding}`
            : `export const {${Object.keys(bridgeHost[specifier])}} = ${binding};`;
        return {url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true};
    }
});

const entry = await import("../../vcardas_bootloader_adapter/scripts/entry.js");
try {
    entry.prepare();
    entry.openTool();
    entry.beginExecution();
    for (const stage of state.stages) {
        state.executed.push(stage.stageId);
        entry[stage.exportName](...stage.arguments);
    }
    entry.collectResults();
} catch (error) {
    state.error = error.stack;
} finally {
    try { entry.cleanup(); } catch (error) { state.cleanupError = error.stack; }
}
exchange("done", state);
