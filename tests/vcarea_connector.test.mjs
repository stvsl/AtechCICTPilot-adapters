import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// 只替换原生边界；保留真实 SDK 包装器和 Connector 探测、释放流程。
const stub = "data:text/javascript," + encodeURIComponent(`
    export const fixture = {calls: [], failQuery: false};
    export const device = () => "";
    export function info() {}
    export function warning() {}
    export function load() {
        return {
            close() {},
            callObject(member, args, options) {
                fixture.calls.push({member, args, options});
                return {
                    call(member, args, options) {
                        fixture.calls.push({member, args, options});
                        if (member === "TryGetConnectionInfo") {
                            if (fixture.failQuery) throw new Error("RPC 尚未就绪");
                            return {ClientName: "VCarEA"};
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
            + "\nexport {connectClient, closeClient, probeConnectionServiceKey};"} : module;
    }
});
const {fixture} = await import(stub);
const {connectClient, closeClient, probeConnectionServiceKey} = await import(connectorUrl);
const HOST_TIMEOUT = 2147483647;

test("Connector SDK 调用统一使用协议上限，不设置业务超时", () => {
    fixture.calls.length = 0;
    const client = connectClient();
    const call = fixture.calls[0];
    assert.equal(call.member, "Connect");
    assert.equal(call.args[0]?.RpcTimeoutMs, HOST_TIMEOUT);
    assert.equal(call.args[0].TimeoutSeconds, Math.floor(HOST_TIMEOUT / 1000));
    assert.deepEqual(call.options, {timeoutMs: HOST_TIMEOUT});
    closeClient(client);
    const dispose = fixture.calls.find(call => call.member === "Dispose");
    assert.deepEqual(dispose?.options, {timeoutMs: HOST_TIMEOUT});
});

test("查询失败后释放已连接的 SDK 客户端，再次探测能继续", () => {
    fixture.calls.length = 0;
    fixture.failQuery = true;
    try {
        assert.equal(probeConnectionServiceKey("VCarEA"), false);
        const dispose = fixture.calls.find(call => call.member === "Dispose");
        assert.deepEqual(dispose?.options, {timeoutMs: HOST_TIMEOUT});
        assert.equal(fixture.calls.at(-1).member, "close");
    } finally {
        fixture.failQuery = false;
    }
    assert.equal(probeConnectionServiceKey("VCarEA"), true);
});