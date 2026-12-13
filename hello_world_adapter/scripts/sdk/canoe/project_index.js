import { caseIndex } from "@atech/utils/cases.js";
import * as task from "@atech/task";

// 本地索引包含执行定位信息。跨平台传输时只暴露纯目录树。
export function projectIndex(configurations) {
    const index = caseIndex("canoe");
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
                add("group", group.name, [group.name, group.position]);
            }
            const caseData = { ...item, cfg,
                configId: "cfg_" + task.sha256(cfg.path) };
            delete caseData.ident;
            delete caseData.moduleIdent;
            delete caseData.revision;
            if (caseData.groups) {
                caseData.groups = caseData.groups.map(({name}) => ({name}));
            }
            index.leaf(parent, caseData);
        }
    }
    return index;
}

export function moduleCases(file, environmentPath, parsed) {
    const stem = path => path.split("/").pop().replace(/\.[^.]+$/, "");
    return parsed.cases.map(item => {
        const {groups = [], ...caseData} = item;
        delete caseData.ident;
        return {
            ...caseData,
            groups: groups.map(({name}) => ({name})),
            unit: groups.map(group => group.name).join(" / "),
            module: parsed.title || stem(file.relative),
            modulePath: file.relative,
            environment: stem(environmentPath), environmentPath
        };
    });
}
