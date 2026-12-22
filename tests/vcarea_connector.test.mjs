import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 只替换原生边界；保留真实 SDK 包装器和 Connector 探测、释放流程。
const stub = "data:text/javascript," + encodeURIComponent(`
    export const fixture = {calls: [], failQuery: false, failures: 0, now: 0, cancelAt: Infinity, published: []};
    export const device = () => "";
    export const option = (key, value) => value;
    export function writeText() {}
    export function publish(...args) { fixture.published.push(args); }
    export const monotonicMs = () => fixture.now;
    export function sleep(ms) { fixture.now += ms; }
    export function checkCancelled() {
        if (fixture.now >= fixture.cancelAt) throw Object.assign(new Error("已取消"), {code: "CANCELLED"});
    }
    export function info() {}
    export function warning() {}
    export function load() {
        return {
            close() {},
            callObject(member, args, options) {
                fixture.calls.push({member, args, options});
                const rpcTimeout = args[0].RpcTimeoutMs;
                return {
                    call(member, args, options) {
                        fixture.calls.push({member, args, options});
                        if (member === "TryGetConnectionInfo") {
                            if (fixture.failQuery || fixture.failures-- > 0) {
                                fixture.now += rpcTimeout;
                                throw new Error("远程方法调用超时，方法：TryGetConnectorService");
                            }
                            return {ClientName: "VCarEA", Host: "127.0.0.1", Port: 12345,
                                TimeoutSeconds: 60, KeepAliveSeconds: 120};
                        }
                    },
                    close() { fixture.calls.push({member: "close"}); }
                };
            }
        };
    }
`);
const connectorUrl = new URL("../vcarea_test_adapter/scripts/vcarea/connector.js", import.meta.url).href;
registerHooks({
    resolve(specifier, context, next) {
        if (specifier.startsWith("@atech/utils/")) {
            return {url: new URL("../../runtime/language/javascript/src/client_utils/"
                + specifier.slice("@atech/utils/".length), import.meta.url).href,
                shortCircuit: true};
        }
        return specifier.startsWith("@atech/") ? {url: stub, shortCircuit: true} : next(specifier, context);
    },
    load(url, context, next) {
        const module = next(url, context);
        return url === connectorUrl ? {...module, source: module.source
            + "\nexport {connectClient, closeClient, probeConnectionServiceKey, waitForConnectionService};"} : module;
    }
});
const {fixture} = await import(stub);
const {connectClient, closeClient, probeConnectionServiceKey, waitForConnectionService,
    readConnectorMqttConfiguration} = await import(connectorUrl);
const RPC_TIMEOUT = 3000;
const HOST_TIMEOUT = 5000;

test.beforeEach(() => {
    Object.assign(fixture, {calls: [], failQuery: false, failures: 0, now: 0, cancelAt: Infinity, published: []});
});

test("Connector 单次只读探测可重试，SDK 内部先返回以免占住宿主调用", () => {
    fixture.calls.length = 0;
    const client = connectClient();
    const call = fixture.calls[0];
    assert.equal(call.member, "Connect");
    assert.equal(call.args[0]?.RpcTimeoutMs, RPC_TIMEOUT);
    assert.equal(call.args[0].TimeoutSeconds, RPC_TIMEOUT / 1000);
    assert.deepEqual(call.options, {timeoutMs: HOST_TIMEOUT});
    closeClient(client);
    const dispose = fixture.calls.find(call => call.member === "Dispose");
    assert.deepEqual(dispose?.options, {timeoutMs: HOST_TIMEOUT});
});

test("冷启动丢失多次查询应答后仍重新探测，不按总等待时长失败", () => {
    fixture.failures = 20;
    assert.equal(waitForConnectionService("VCarEA").ClientName, "VCarEA");
    assert.equal(fixture.calls.filter(call => call.member === "TryGetConnectionInfo").length, 21);
    assert.equal(fixture.calls.filter(call => call.member === "Dispose").length, 21);
    assert.ok(fixture.now >= 60000 && fixture.now < 90000);
});

test("服务尚未就绪时取消在下一轮探测前退出", () => {
    fixture.failQuery = true;
    fixture.cancelAt = 5000;
    assert.throws(() => waitForConnectionService("VCarEA"), {code: "CANCELLED"});
    assert.ok(fixture.now < 10000);
    assert.equal(fixture.calls.at(-1).member, "close");
});

test("查询失败后释放已连接的 SDK 客户端，再次探测能继续", () => {
    fixture.calls.length = 0;
    fixture.failQuery = true;
    try {
        assert.equal(probeConnectionServiceKey("VCarEA"), null);
        const dispose = fixture.calls.find(call => call.member === "Dispose");
        assert.deepEqual(dispose?.options, {timeoutMs: HOST_TIMEOUT});
        assert.equal(fixture.calls.at(-1).member, "close");
    } finally {
        fixture.failQuery = false;
    }
    assert.equal(probeConnectionServiceKey("VCarEA").ClientName, "VCarEA");
});

test("启动后获取配置遇到暂态 RPC 失败也重试，并发布实际返回的连接信息", () => {
    fixture.failures = 2;
    const config = readConnectorMqttConfiguration();
    assert.equal(config.ServerUri, "mqtt://127.0.0.1:12345");
    assert.equal(fixture.calls.filter(call => call.member === "TryGetConnectionInfo").length, 3);
    assert.equal(fixture.published[0][0], "MQTT_CONFIG");
});
