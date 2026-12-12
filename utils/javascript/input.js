import * as fs from "@atech/fs";
import * as task from "@atech/task";

// 未绑定的可选项由宿主返回空值。已绑定但无法读取时应保留原始错误。
export function optionalRequirement(key) {
    const value = task.optionalRequirement(key);
    return value == null ? "" : String(value).trim();
}

export function optionalRequirementText(key) {
    const value = optionalRequirement(key);
    // 调试可以直接提供字面量。URI 始终走宿主文件系统，避免把坏输入当成用例或选项。
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? fs.readText(value) : value;
}

export function requiredChoices(key, allowed, normalize = value => value) {
    const choices = new Set();
    for (const entry of optionalRequirementText(key).split(",")) {
        if (!entry.trim()) continue;
        const value = normalize(entry.trim());
        if (!allowed.includes(value)) throw new Error(key + " 不支持选项 " + value);
        choices.add(value);
    }
    if (!choices.size) throw new Error(key + " 必须选择至少一项");
    return Array.from(choices);
}
