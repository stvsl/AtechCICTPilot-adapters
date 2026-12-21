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

test("Connector 的内部 RPC 超时始终早于宿主调用预算", () => {
    for (const timeoutMs of [15000, 20000, 30000]) {
        fixture.calls.length = 0;
        const client = connectClient(timeoutMs);
        const call = fixture.calls[0];
        assert.equal(call.member, "Connect");
        assert.ok(call.args[0]?.RpcTimeoutMs > 0);
        assert.ok(call.args[0].RpcTimeoutMs < timeoutMs);
        assert.ok(call.args[0].TimeoutSeconds * 1000 < timeoutMs);
        assert.deepEqual(call.options, {timeoutMs});
        closeClient(client);
    }
});

test("查询失败后释放已连接的 SDK 客户端，再次探测能继续", () => {
    fixture.calls.length = 0;
    fixture.failQuery = true;
    try {
        assert.equal(probeConnectionServiceKey("VCarEA", 30000), false);
        const dispose = fixture.calls.find(call => call.member === "Dispose");
        assert.deepEqual(dispose?.options, {timeoutMs: 5000});
        assert.equal(fixture.calls.at(-1).member, "close");
    } finally {
        fixture.failQuery = false;
    }
    assert.equal(probeConnectionServiceKey("VCarEA", 30000), true);
});
