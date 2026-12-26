import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 只替代宿主和 PowerShell 进程；请求、锁状态与产物发布均走真实 NativeTools。
const stub = "data:text/javascript," + encodeURIComponent(`
    export const host = {};
    export function device(key) {
        if (key !== "VCARDAS_ACCEPT_DISCLAIMER") throw new Error("设备项错误");
        if (host.setting instanceof Error) throw host.setting;
        return host.setting;
    }
    export const monotonicMs = () => host.now;
    export function sleep(ms) { host.now += ms; }
    export function deadline(ms, now) {
        const end = now() + ms;
        return {remainingMs: () => end - now()};
    }
    export const nativePath = uri => uri;
    export const exists = uri => host.files.has(uri);
    export const remove = uri => host.files.delete(uri);
    export const writeText = (uri, text) => host.files.set(uri, text);
    export function mkdir(uri) { host.output = uri; }
    export function list(uri, recursive) {
        if (!recursive || uri !== host.output) throw new Error("没有遍历完整产物目录");
        return host.entries.map(entry => ({...entry, uri: uri + "/" + entry.name}));
    }
    export function publish(...args) {
        host.published.push(args);
        if (host.published.length === host.failAt) throw new Error("登记失败");
    }
    export const resolveExecutable = id => id;
    export const decodeText = text => text;
    function request({arguments: args}) {
        const action = args[args.indexOf("-Action") + 1];
        const payload = JSON.parse(host.files.get(args[args.indexOf("-RequestFile") + 1]));
        host.calls.push([action, payload]);
        return payload;
    }
    export function run(options) {
        request(options);
        return {exitCode: 0, standardOutput: JSON.stringify(host.receipt)};
    }
    export function start(options) {
        const {readyPath} = request(options);
        if (host.signal) host.files.set(readyPath, "ready");
        return {handle: 12};
    }
    export const isRunning = handle => handle === 12 && host.alive;
    export function terminate(handle) { host.stopped.push(handle); }
    export function release(handle) { host.released.push(handle); }
`);
registerHooks({
    resolve(specifier, context, next) {
        return specifier.startsWith("@atech/")
            ? {url: stub, shortCircuit: true} : next(specifier, context);
    }
});
const {host} = await import(stub);
const {NativeTools} = await import("../../vcardas_bootloader_adapter/scripts/vcardas/native.js");
const target = {name: "FL", moduleName: "Flash_FL"};
const path = "C:/DAS/Flash_FL.html";
const ready = "temp://vcardas-guard-ready.json";

test.beforeEach(() => {
    Object.assign(host, {files: new Map(), now: 0, signal: true, alive: true, stopped: [], released: [],
        calls: [], published: [], failAt: null, receipt: {files: 2, bytes: 15}, entries: [
            {type: "directory", name: "assets"},
            {type: "file", name: "Flash_FL.html", size: 10},
            {type: "file", name: "assets/图.png", size: 5}
        ]});
});

test("本机控制端口只加锁一次，释放时只结束本次守护进程", () => {
    const native = new NativeTools();
    assert.throws(() => native.checkGuard(), /8777/);
    native.acquire();
    assert.throws(() => native.acquire(), /重复/);
    assert.deepEqual(host.calls, [["guard", {readyPath: ready}]]);
    native.release();
    native.release();
    assert.deepEqual(host.stopped, [12]);
    assert.deepEqual(host.released, [12]);
    assert.throws(() => native.checkGuard(), /8777/);
});

test("仅明确启用设备开关时允许确认，拒绝字符串 false 及未配置的开关", () => {
    const native = new NativeTools();
    for (const value of [true, "true", false, "false", "yes", 1, "", null, undefined]) {
        host.setting = value;
        assert.equal(native.disclaimerAuthorized(), value === true || value === "true");
    }
    host.setting = Object.assign(new Error("设备项未绑定"), {code: "NOT_FOUND"});
    assert.equal(native.disclaimerAuthorized(), false);
    host.setting = new Error("读取设备项失败");
    assert.throws(() => native.disclaimerAuthorized(), /读取设备项失败/);
});

test("过期信号或守护进程退出都不能绕过独占检查", () => {
    const native = new NativeTools();
    host.files.set(ready, "stale");
    host.signal = false;
    assert.throws(() => native.acquire(), /8777.*超时/);
    assert.equal(host.now, 15000);
    assert.throws(() => native.checkGuard(), /8777/);
    native.release();
    host.signal = true;
    host.alive = false;
    assert.throws(() => native.acquire(), /8777.*退出/);
    native.release();
    assert.deepEqual(host.stopped, [12]);
    assert.deepEqual(host.released, [12, 12]);
});

test("报告和资源按 ECU 发布，正常阶段与收尾只复制和发布一次", () => {
    const native = new NativeTools();
    native.collect(target, path, 1);
    native.collect({...target}, path, 1);
    assert.throws(() => native.collect(target, "C:/DAS/old.html", 1), /路径.*变化/);
    const root = "artifact://reports/FL";
    assert.deepEqual(host.calls, [["collect", {source: path, output: root}]]);
    assert.deepEqual(host.published, [
        ["report", root + "/Flash_FL.html", "FL Flash_FL.html", "text/html", "VCarDAS/FL/报告", "t1-f1"],
        ["report", root + "/assets/图.png", "FL assets/图.png", "application/octet-stream", "VCarDAS/FL/报告", "t1-f2"]
    ]);
    host.entries[1].name = "Flash_FR.html";
    native.collect({name: "FR", moduleName: "Flash_FR"}, "C:/DAS/Flash_FR.html", 2);
    assert.equal(host.published[2][5], "t2-f1");
});

test("空路径、无文件、零字节和复制不完整均不能发布报告", () => {
    const native = new NativeTools();
    assert.throws(() => native.collect(target, "  ", 1), /报告路径/);
    assert.equal(host.calls.length, 0);
    const entries = host.entries;
    for (const [receipt, output] of [
        [{files: 0, bytes: 0}, [entries[0]]],
        [{files: 1, bytes: 0}, [{...entries[1], size: 0}]],
        [{files: 2, bytes: 15}, []],
        [{files: 0, bytes: 0}, entries],
        [{files: 2, bytes: 16}, entries],
        [{files: 3, bytes: 15}, entries]
    ]) {
        host.receipt = receipt;
        host.entries = output;
        assert.throws(() => native.collect(target, path, 1), /报告为空或复制结果/);
    }
    assert.deepEqual(host.published, []);
});

test("报告发布中断时保留原错误，收尾不重发已登记的实例", () => {
    const native = new NativeTools();
    host.failAt = 2;
    assert.throws(() => native.collect(target, path, 1), /登记失败/);
    assert.throws(() => native.collect(target, path, 1), /发布中断/);
    assert.equal(host.calls.length, 1);
    assert.equal(host.published.length, 2);
});
