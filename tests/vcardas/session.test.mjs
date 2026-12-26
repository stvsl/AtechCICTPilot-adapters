import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 本组由各用例注入时钟、宿主及回包，不连接实际台架。
const stub = "data:text/javascript,export default {}";
registerHooks({resolve(specifier, context, next) {
    if (specifier.startsWith("@atech/")) return {url: stub, shortCircuit: true};
    return next(specifier, context);
}});
const {VcardasSession} = await import("../../vcardas_bootloader_adapter/scripts/vcardas/session.js");
const {RpcConnection} = await import("../../vcardas_bootloader_adapter/scripts/vcardas/rpc.js");

function session(call) {
    let now = 0;
    const taskApi = {monotonicMs: () => now, sleep(ms) { now += ms; }, info() {}, warning() {}, checkCancelled() {}};
    const client = new VcardasSession({checkGuard() {}}, {taskApi, pollMs: 5});
    client.identity = {pid: 1};
    client.rpc = {call};
    return client;
}

const mod = {id: "new", name: "Flash_FL", count: 1};
const env = children => [{Id: "root", Name: "Test Environment", Type: "Folder", Children: children}];
const moduleNode = {Id: mod.id, Name: mod.name, Type: "CaplTest", IsActive: false, Children: []};

const instance = {pid: 11, startedAt: "638998877665544332", path: "C:/Tool/VCarDAS2.exe"};

function startup({existing = [], authorized = true, states = ["listening"]} = {}) {
    const events = [];
    const native = {
        checkGuard() {}, find() { return existing; },
        start() { events.push("start"); return {pid: instance.pid, handle: 5}; },
        running() { return true; },
        inspect(pid, requireEmpty) { return {...instance, pid, emptyProject: requireEmpty}; },
        disclaimerAuthorized() { return authorized; },
        startup(target, allowAccept, invoked) {
            assert.equal(target.startedAt, instance.startedAt);
            events.push([allowAccept, invoked]);
            return states.shift() ?? "waiting";
        },
        finish(process) { events.push(["finish", process?.handle]); }
    };
    const rpc = {
        open() { events.push("open"); }, close() {},
        call(method) {
            events.push(method);
            if (method === "ApplicationStatus") return {ProcessId: instance.pid, Ready: true};
            assert.equal(method, "Running");
            return false;
        }
    };
    let clock = 0;
    const taskApi = {monotonicMs: () => clock, sleep(ms) { clock += ms; }, info() {}, checkCancelled() {}};
    const client = new VcardasSession(native, {taskApi, rpcFactory: () => rpc, pollMs: 50000});
    return {client, events, native, rpc};
}

test("冷启动只允许确认一次，端口开始监听才握手，随后仍核验空窗口", () => {
    const {client, events} = startup({states: ["waiting", "accepted", "waiting", "listening"]});
    client.connect(instance.path);
    assert.deepEqual(events, ["start", [true, false], [true, false], [false, true], [false, true],
        "open", "ApplicationStatus", "Running"]);
    assert.equal(client.identity.emptyProject, true);
    assert.equal(client.now(), 150000);
    assert.equal(client.claimed, true);
});

test("已有实例永远不接收确认授权，原生无人值守模式无需开关", () => {
    for (const existing of [[], [instance]]) {
        const {client, events} = startup({existing, authorized: existing.length > 0});
        client.connect(instance.path);
        assert.deepEqual(events, [...(existing.length ? [] : ["start"]),
            [false, false], "open", "ApplicationStatus", "Running"]);
    }
});

test("初始测量开启时先核验空窗口，只停一次并等待连续两次销毁确认", () => {
    const {client, native, rpc} = startup({existing: [instance]});
    const calls = [];
    const running = [true, true, false, false];
    const states = ["Destroyed", "Present", "Destroyed", "Destroyed"];
    native.inspect = (pid, requireEmpty) => {
        if (requireEmpty) calls.push("empty");
        return {...instance, pid, emptyProject: requireEmpty};
    };
    rpc.call = method => {
        calls.push(method);
        if (method === "ApplicationStatus") return {ProcessId: instance.pid, Ready: true};
        if (method === "Running") return running.shift();
        if (method === "DeviceExperimentDestroyStatus") return {State: states.shift()};
        assert.equal(method, "Stop");
    };
    client.connect(instance.path);
    assert.deepEqual(calls, ["ApplicationStatus", "empty", "Running", "Stop", "Running", "Running",
        ...Array(4).fill("DeviceExperimentDestroyStatus"), "Running"]);
    assert.equal(client.measurementRequested, false);
});

test("未取得空窗口时不停止用户测量，也不退出已有软件", () => {
    const {client, native, rpc} = startup({existing: [instance]});
    native.inspect = () => ({...instance, emptyProject: false});
    const calls = [];
    rpc.call = method => {
        calls.push(method);
        return method === "ApplicationStatus" ? {ProcessId: instance.pid, Ready: true} : true;
    };
    assert.throws(() => client.connect(instance.path), /旧工程/);
    client.cleanup();
    assert.deepEqual(calls, ["ApplicationStatus"]);
});

test("旧实例、错误路径、重复实例或启动时间变化均不能接管", () => {
    for (const existing of [[instance, instance], [{...instance, path: "D:/other.exe"}]]) {
        const {client, events} = startup({existing});
        assert.throws(() => client.connect(instance.path), /实例|不匹配/);
        assert.deepEqual(events, []);
    }
    for (const patch of [{startedAt: "other"}, {emptyProject: false}]) {
        const {client, native} = startup({existing: [instance]});
        native.inspect = () => ({...instance, ...patch});
        assert.throws(() => client.connect(instance.path), /不匹配|旧工程/);
        assert.equal(client.claimed, false);
    }
});

test("确认后仍未监听时不重发，主动取消仅回收本次启动的进程", () => {
    const {client, events} = startup({states: ["accepted"]});
    client.task.checkCancelled = () => { if (client.now() >= 200000) throw new Error("取消"); };
    assert.throws(() => client.connect(instance.path), /取消/);
    client.cleanup();
    assert.equal(events.includes("open"), false);
    assert.equal(events.filter(event => event[0] === true).length, 1);
    assert.deepEqual(events.at(-1), ["finish", 5]);
});

test("启动中取消不再握手，SDK 返回错误 PID 时不能发送控制命令", () => {
    const {client, native, events} = startup();
    native.startup = () => {
        client.task.checkCancelled = () => { throw new Error("取消"); };
        return "listening";
    };
    assert.throws(() => client.connect(instance.path), /取消/);
    assert.deepEqual(events, ["start"]);
    const second = startup();
    second.rpc.call = method => {
        assert.equal(method, "ApplicationStatus");
        return {ProcessId: 22, Ready: true};
    };
    assert.throws(() => second.client.connect(instance.path), /PID/);
    assert.equal(second.client.claimed, false);
});

test("SDK 缺失接口时指出缺少的方法并保留原始错误", () => {
    const message = "RPC invocation failed: Remote method 'TestSetupOpen' not found.";
    const rpc = new RpcConnection({taskApi: {monotonicMs: () => 0}, websocketApi: {
        connect: () => ({handle: 1}), sendText() {},
        receive: () => ({type: "text", text: JSON.stringify({Success: false, Error: message})})
    }});
    rpc.open();
    assert.throws(() => rpc.call("TestSetupOpen"), /缺少 TestSetupOpen.*RPC invocation failed/);
});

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

test("结果为通过但始终没有本轮报告时可取消且不重发启动", () => {
    let starts = 0;
    const client = session(method => {
        if (method === "TestModuleControl") { starts++; return; }
        return starts ? {RunId: "current", IsFinal: true, Total: 1, Passed: 1, Failed: 0, Executed: 1,
            Result: "Passed", EndReason: "Completed", ReportState: "Generating"} : null;
    });
    client.modules.set(mod.id, mod.name);
    client.measurementRequested = true;
    client.pollMs = 10000;
    client.task.checkCancelled = () => { if (client.now() > 120000) throw new Error("取消"); };
    assert.throws(() => client.run({moduleName: mod.name}, mod, () => {}, 1), /取消/);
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
    assert.throws(() => client.stopMeasurement(), /回包丢失/);
    client.stopMeasurement();
    assert.deepEqual(calls, ["Stop", "Running", "DeviceExperimentDestroyStatus", "DeviceExperimentDestroyStatus"]);
});

test("单次写入跨越 30 秒和 10 分钟后才有回包，始终在原连接等同一响应", () => {
    let now = 0, sends = 0, calls = 0;
    const logs = [];
    const taskApi = {monotonicMs: () => now, checkCancelled() {}, info: s => logs.push(s),
        sleep(ms) { assert.ok(ms > 0 && ms <= 500); now += 150000; }};
    const client = new RpcConnection({taskApi, websocketApi: {
        connect: () => ({handle: 1}), close() {}, sendText() { sends++; },
        receive(handle, timeout) {
            assert.equal(handle, 1);
            assert.equal(timeout, 0);
            if (++calls <= 5) return null;
            return {type: "text", text: JSON.stringify({Success: true})};
        }
    }});
    client.open();
    client.call("UserFileAdd", ["D:/file"]);
    assert.ok(logs.some(log => log.includes("UserFileAdd")));
    assert.deepEqual([sends, calls], [1, 6]);
    assert.throws(() => client.call("UserFileList"), /结构损坏/);
    assert.equal(client.handle, null);
});

test("等待回包期间取消或断线都关闭原句柄，不能重发写命令", () => {
    for (const cancel of [true, false]) {
        const calls = [];
        const rpc = new RpcConnection({taskApi: {monotonicMs: () => 0,
            checkCancelled() { if (cancel) throw new Error("取消"); }, sleep() {}},
        websocketApi: {
            connect: () => ({handle: 8}), close(handle) { calls.push(["close", handle]); },
            sendText(handle) { calls.push(["send", handle]); },
            receive() { if (!cancel) throw new Error("断线"); return null; }
        }});
        rpc.open();
        assert.throws(() => rpc.call("Start"), cancel ? /取消/ : /断线/);
        assert.equal(rpc.handle, null);
        assert.deepEqual(calls, [["send", 8], ["close", 8]]);
    }
});

test("退出命令发出后立刻接收最后一帧，断线仍上报错误且不重发", () => {
    for (const disconnected of [false, true]) {
        let sends = 0;
        const rpc = new RpcConnection({websocketApi: {
            connect: () => ({handle: 18}), close() {},
            sendText() { sends++; },
            receive(handle, timeout) {
                assert.equal(handle, 18);
                assert.ok(timeout > 0);
                if (disconnected) throw new Error("连接中断");
                return {type: "text", text: JSON.stringify({Success: true, Result: {ProcessId: 75}})};
            }
        }});
        rpc.open();
        if (disconnected) {
            assert.throws(() => rpc.call("ExitApplication"), /连接中断/);
            assert.equal(rpc.handle, null);
        } else {
            assert.equal(rpc.call("ExitApplication").ProcessId, 75);
        }
        assert.equal(sends, 1);
    }
});

test("后台持续忙超过 900 秒仍原地查询，直到两个计数清零才能打开配置树", () => {
    const seen = [];
    let busy = 0;
    const client = session((method, params) => {
        seen.push(method);
        if (method === "OpenProject") return true;
        if (method === "Running") return false;
        if (method === "TestSetupOpen") return;
        assert.equal(method, "BackgroundWaitIdle");
        assert.ok(params[0] > 0 && params[0] <= 900);
        if (++busy <= 3) return {Idle: false, RunningCount: 1, PreparseCount: 0};
        return {Idle: true, RunningCount: 0, PreparseCount: busy === 4 ? 1 : 0};
    });
    client.pollMs = 300000;
    client.claimed = true;
    client.openProject("Test.das");
    assert.equal(client.now(), 1200000);
    assert.deepEqual(seen, ["OpenProject", ...Array(5).fill("BackgroundWaitIdle"), "Running", "TestSetupOpen"]);
});

test("编译前状态无效时拒绝继续，停测后又被开启也不重复停止", () => {
    for (const states of [["false"], [true, false, true]]) {
        const calls = [];
        const running = [...states];
        const client = session(method => {
            calls.push(method);
            if (method === "Running") return running.shift();
            if (method === "DeviceExperimentDestroyStatus") return {State: "Destroyed"};
            if (method === "BackgroundWaitIdle") return {Idle: true};
            assert.equal(method, "Stop");
        });
        client.claimed = true;
        assert.throws(() => client.ensureStoppedForSetup("编译前"), /状态无效|测量尚未停止/);
        assert.equal(calls.filter(method => method === "Stop").length, states.length === 1 ? 0 : 1);
    }
});

test("编译前 Stop 断线只保留待核验状态，收尾补查不重发", () => {
    const calls = [];
    const client = session(method => {
        calls.push(method);
        if (method === "Running") return calls.length === 1;
        if (method === "Stop") throw new Error("回包丢失");
        return {State: "Destroyed"};
    });
    client.claimed = true;
    assert.throws(() => client.ensureStoppedForSetup("编译前"), /回包丢失/);
    assert.equal(client.measurementRequested, true);
    client.cleaning = true;
    client.stopMeasurement();
    assert.deepEqual(calls, ["Running", "Stop", "Running", "DeviceExperimentDestroyStatus",
        "DeviceExperimentDestroyStatus"]);
    assert.equal(client.measurementRequested, false);
});

test("无效后台状态、锁丢失及取消均阻止后续控制", () => {
    for (const reason of ["状态无效", "丢锁", "取消", "进程退出"]) {
        const client = session(method => {
            assert.equal(method, "BackgroundWaitIdle");
            if (reason === "状态无效") return {Idle: "true"};
            if (reason === "丢锁") client.native.checkGuard = () => { throw new Error("丢锁"); };
            if (reason === "取消") client.task.checkCancelled = () => { throw new Error("取消"); };
            if (reason === "进程退出") {
                client.process = {pid: 1};
                client.native.running = () => false;
            }
            return {Idle: false};
        });
        assert.throws(() => client.waitForBackground("测试"), reason === "进程退出" ? /已退出/ : new RegExp(reason));
    }
});

test("延迟的启动确认、新 RunId、长用例及异步报告只触发一次启动和一次报告收取", () => {
    let starts = 0, collected = 0, polls = 0;
    const client = session((method, params) => {
        if (method === "TestModuleControl") {
            assert.deepEqual(params, [mod.name, "start", 300]);
            assert.equal(++starts, 1);
            throw Object.assign(new Error("SDK 控制确认超时"), {
                sdkMessage: "Test module control timed out; an executed command was not retried or cancelled."
            });
        }
        assert.equal(method, "TestModuleProgress");
        if (!starts || ++polls === 1) return {State: "Stopped", RunId: "old"};
        const final = polls >= 5;
        return {RunId: "new", IsFinal: final, Total: 1, Passed: Number(final), Failed: 0,
            Executed: Number(final), Result: final ? "Passed" : null, EndReason: "Completed",
            ReportState: polls >= 8 ? "Ready" : "Generating", ReportPath: "report.html"};
    });
    client.modules.set(mod.id, mod.name);
    client.measurementRequested = true;
    client.pollMs = 1000000;
    client.native.collect = (_, path) => { assert.equal(path, "report.html"); collected++; };
    const result = client.run({moduleName: mod.name}, mod, () => {}, 1, () => {});
    assert.equal(result.RunId, "new");
    assert.deepEqual([starts, collected, polls], [1, 1, 8]);
    assert.ok(client.now() > 1800000);
});

test("慢测量启停及销毁无正常流程倒计时，销毁仍须连续两次确认", () => {
    const calls = [];
    const running = [false, false, true, true, false];
    const states = ["Present", "Destroyed", "Unknown", "Destroyed", "Destroyed"];
    const client = session(method => {
        calls.push(method);
        if (method === "Running") return running.shift();
        if (method === "DeviceExperimentDestroyStatus") return {State: states.shift()};
    });
    client.pollMs = 180000;
    client.startMeasurement();
    client.stopMeasurement();
    assert.equal(client.measurementRequested, false);
    assert.deepEqual(calls, ["Running", "Start", "Running", "Running", "Stop", "Running", "Running",
        ...Array(5).fill("DeviceExperimentDestroyStatus")]);
});
