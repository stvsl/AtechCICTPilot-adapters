export const scans = [];
export function scanProgress(update) { scans.push(update); }
/* `@atech/task` 的 Node 测试替身：只收集 info 文本，供进度上报断言。 */
const infos = [];

export function info(message) {
    infos.push(String(message));
}

export function infos_() {
    return infos;
}

export function reset() {
    scans.length = 0;
    infos.length = 0;
}

export function delay() {
    return Promise.resolve();
}

import {createHash} from "node:crypto";
export function sha256(value) {
    return createHash("sha256").update(value, "utf8").digest("hex");
}
