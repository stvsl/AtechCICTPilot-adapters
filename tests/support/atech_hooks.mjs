/*
 * node --test 用的最小模块解析钩子：把插件脚本依赖的 @atech/* 基座模块
 * 映射到本目录下的测试替身，使 project_cases.js 可以在 Node 里直接跑。
 *
 * 主机（Boa/RustPython）提供真实实现；这里的替身只实现工程解析实际用到的
 * fs（stat/readBytes/readText/list）与 task（info）接口。
 *
 * 同时导出同步（registerHooks）与异步（register 加载器）两种形状：
 * Node 22.15+ 优先用同步版本，older 版本走异步加载器。
 */

const STUBS = {
    "@atech/fs": new URL("./atech_fs_stub.mjs", import.meta.url).href,
    "@atech/task": new URL("./atech_task_stub.mjs", import.meta.url).href
};
const CLIENT_UTILS = new URL("../../../runtime/language/javascript/src/client_utils/", import.meta.url);

function clientUtility(specifier) {
    if (!specifier.startsWith("@atech/utils/")) return undefined;
    return new URL(specifier.slice("@atech/utils/".length), CLIENT_UTILS).href;
}

export function resolveSync(specifier, context, nextResolve) {
    const utility = clientUtility(specifier);
    if (utility !== undefined) return {url: utility, shortCircuit: true};
    const stub = STUBS[specifier];
    if (stub !== undefined) {
        return { url: stub, shortCircuit: true };
    }
    return nextResolve(specifier, context);
}

export async function resolve(specifier, context, nextResolve) {
    const utility = clientUtility(specifier);
    if (utility !== undefined) return {url: utility, shortCircuit: true};
    const stub = STUBS[specifier];
    if (stub !== undefined) {
        return { url: stub, shortCircuit: true };
    }
    return nextResolve(specifier, context);
}
