import { caseIndex } from "@atech/utils/cases.js";
import * as task from "@atech/task";

// 本地索引包含执行定位信息。跨平台传输时只暴露纯目录树。
export function projectIndex(configurations) {
    const index = caseIndex("cfg-v2");
    const occurrences = new Map();
    for (const cfg of configurations) {
        const root = index.directory(index.root, cfg.path);
        for (const item of cfg.cases) {
            let parent = root;
            const add = (kind, name, key = name) => {
                if (name) {
                    parent = index.directory(parent, name, [kind, key]);
                }
            };
            add("environment", item.environment, item.environmentPath);
            add("module", item.module, item.modulePath);
            add("configuration", item.testConfiguration);
            add("variant", item.variant || item.profile);
            if (!item.groups) {
                add("unit", item.unit);
            }
            for (const group of item.groups || []) {
                add("group", group.name, [group.ident, group.name, group.position]);
            }
            const key = [item.name, item.ident || "", item.revision || ""];
            const identity = JSON.stringify([parent.id, key]);
            const ordinal = occurrences.get(identity) || 0;
            occurrences.set(identity, ordinal + 1);
            index.leaf(parent, [...key, ordinal], { ...item, cfg, configId: root.id });
        }
    }
    return index;
}

export function moduleCases(file, environmentPath, parsed, source) {
    const stem = path => path.split("/").pop().replace(/\.[^.]+$/, "");
    const revision = task.sha256(source);
    return parsed.cases.map(item => ({
        ...item, revision,
        unit: item.groups.map(group => group.name).join(" / "),
        module: parsed.title || stem(file.relative),
        moduleIdent: parsed.moduleIdent,
        modulePath: file.relative,
        environment: stem(environmentPath), environmentPath
    }));
}
