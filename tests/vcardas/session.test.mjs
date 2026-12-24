import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 不创建套接字。仅替代宿主原生时钟，预算计算走正式 time.js。
const stub = "data:text/javascript," + encodeURIComponent([
    "export default {",
    "    deadline(ms, now) { return {end: now() + ms, now}; },",
    "    remaining({end, now}) { return Math.max(0, end - now()); }",
    "}"
].join("\n"));
registerHooks({resolve(specifier, context, next) {
    if (specifier === "@atech/utils/time.js") {
        const url = new URL("../../../runtime/language/javascript/src/client_utils/time.js", import.meta.url);
        return {url: url.href, shortCircuit: true};
    }
    if (specifier.startsWith("@atech/")) return {url: stub, shortCircuit: true};
    return next(specifier, context);
}});
const {VcardasSession} = await import("../../vcardas_bootloader_adapter/scripts/vcardas/session.js");
const {RpcConnection} = await import("../../vcardas_bootloader_adapter/scripts/vcardas/rpc.js");

function session(call) {
    let now = 0;
    const taskApi = {monotonicMs: () => now, sleep(ms) { now += ms; }, info() {}, checkCancelled() {}};
    const client = new VcardasSession({checkGuard() {}}, {taskApi, reportTimeoutMs: 10, pollMs: 5});
    client.identity = {pid: 1};
    client.rpc = {call};
    return client;
}

const mod = {id: "new", name: "Flash_FL", count: 1};
const env = children => [{Id: "root", Name: "Test Environment", Type: "Folder", Children: children}];
const moduleNode = {Id: mod.id, Name: mod.name, Type: "CaplTest", IsActive: false, Children: []};

test("清空嵌套旧模块时保留目录；未知节点使删除前整批拒绝", () => {
    const removed = [];
    const folder = {...env([])[0], Id: "group", Name: "Group", IsActive: null};
    const children = [moduleNode, {...moduleNode, Id: "xml", Name: "xml", UsingXmlSetting: true}];
    const client = session((method, params) => {
        if (method === "Running") return false;
        if (method === "UserFileList") return [];
        if (method === "TestSetupTree") return env([{...folder, Children: children.filter(n => !removed.includes(n.Id))}]);
        assert.equal(method, "TestSetupDelete");
        removed.push(params[0]);
    });
    children.push({...moduleNode, Id: "unknown", Type: "Unknown"});
    assert.throws(() => client.prepareModules([]), /未知/);
    assert.deepEqual(removed, []);
    children.pop();
    client.prepareModules([]);
    assert.deepEqual(removed, ["new", "xml"]);
});

test("登记回读拒绝同名异源、目录和缺失源文件，容许 Windows 路径写法差异", () => {
    const file = {name: "FL_App.hex", path: "D:/stage/FL_App.hex"};
    const valid = {RelativePath: file.name, IsFolder: false, SourcePath: "d:\\stage\\FL_App.hex", SourceExists: true};
    let row = valid;
    const client = session(() => [row]);
    assert.equal(client.verifyFiles([file])[0].name, file.name);
    for (const patch of [{IsFolder: true}, {SourcePath: "D:/old/FL_App.hex"}, {SourceExists: false}]) {
        row = {...valid, ...patch};
        assert.throws(() => client.verifyFiles([file]), /来源不一致/);
    }
});

test("激活请求成功但回读未选中时禁止启动", () => {
    const client = session(method => method === "TestSetupTree" ? env([moduleNode]) : true);
    client.modules.set(mod.id, mod.name);
    client.environmentId = "root";
    assert.throws(() => client.selectModule(mod.id), /勾选范围/);
});

test("结果为通过但始终没有本轮报告时失败且不重发启动", () => {
    let starts = 0;
    const client = session(method => {
        if (method === "TestModuleControl") { starts++; return; }
        return starts ? {RunId: "current", IsFinal: true, Total: 1, Passed: 1, Failed: 0, Executed: 1,
            Result: "Passed", EndReason: "Completed", ReportState: "Generating"} : null;
    });
    client.modules.set(mod.id, mod.name);
    client.measurementRequested = true;
    assert.throws(() => client.run({moduleName: mod.name}, mod, () => {}, 1), /等待报告超时/);
    assert.equal(starts, 1);
});

test("停止前取消时由清理发出 Stop；停止回包丢失不再重发", () => {
    const calls = [];
    const client = session(method => {
        calls.push(method);
        if (method === "Stop") throw new Error("回包丢失");
        return method === "Running" ? false : {State: "Destroyed"};
    });
    client.measurementRequested = true;
    client.task.checkCancelled = () => { throw new Error("取消"); };
    assert.throws(() => client.stopMeasurement(), /取消/);
    assert.deepEqual(calls, []);
    client.cleaning = true;
    assert.throws(() => client.stopMeasurement(true), /回包丢失/);
    client.stopMeasurement(true);
    assert.deepEqual(calls, ["Stop", "Running", "DeviceExperimentDestroyStatus", "DeviceExperimentDestroyStatus"]);
});

test("仅 UserFileAdd 接受无 Result 的成功响应，超时关闭连接且不重发", () => {
    let now = 0, sends = 0, calls = 0;
    const client = new RpcConnection({taskApi: {monotonicMs: () => now}, websocketApi: {
        connect: () => ({handle: 1}), close() {}, sendText() { now += 35; sends++; },
        receive(_, left) {
            calls++;
            assert.equal(left, 15);
            return {type: "text", text: JSON.stringify({Success: true})};
        }
    }});
    client.open();
    client.call("UserFileAdd", ["D:/file"], 50);
    assert.throws(() => client.call("UserFileList", [], 50), /结构损坏/);
    assert.equal(client.handle, null);
    client.open();
    assert.throws(() => client.call("UserFileAdd", ["D:/file"], 35), /超时/);
    assert.equal(client.handle, null);
    assert.deepEqual([sends, calls], [3, 2]);
});
