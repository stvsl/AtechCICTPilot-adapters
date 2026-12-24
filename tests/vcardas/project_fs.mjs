// 只扩展本组需要的宿主行为：UTF-8 读取剥去首个 BOM、从输入复制到工作区时禁止覆盖。
import assert from "node:assert/strict";
import {fixture, readText as content} from "../support/local_project_stub.mjs";
export {exists, extractZip, list, mkdir, readBytes, stat, writeText} from "../support/local_project_stub.mjs";

export function readText(uri) {
    return content(uri).replace(/^\ufeff/, "");
}

export function copy(source, destination, overwrite) {
    assert.match(destination, /^workspace:\/\/stage\/[^/]+$/);
    assert.equal(overwrite, false);
    if (fixture.outputs.has(destination)) throw new Error("暂存文件已存在");
    const value = content(source);
    assert.notEqual(value, undefined);
    fixture.outputs.set(destination, value);
}
