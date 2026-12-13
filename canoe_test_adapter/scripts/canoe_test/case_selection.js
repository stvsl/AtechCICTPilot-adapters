import { projectIndex } from "../sdk/canoe/project_index.js";
import { executionCaseNodeIds, executionNodes } from "@atech/utils/cases.js";

export function planSelectedCases(configurations, selection) {
    if (!selection.length) {
        return { plans: configurations.map(({configuration, path}) =>
            ({configuration, path, testCaseNames: [], targets: []})) };
    }
    const index = projectIndex(configurations);
    const batches = new Map();
    for (const target of index.resolve(selection)) {
        const {cfg, environmentPath, modulePath, variant, testConfiguration, profile} = target;
        const key = JSON.stringify([cfg.path, environmentPath, modulePath, variant, testConfiguration, profile]);
        if (!batches.has(key)) {
            batches.set(key, {configuration: cfg.configuration, path: cfg.path,
                targets: [], testCaseNames: [], configId: target.configId, rootName: cfg.path});
        }
        const batch = batches.get(key);
        batch.targets.push(target);
        batch.testCaseNames.push(target.name);
    }
    const plans = Array.from(batches.values());
    const roots = new Map(index.tree.nodes.map(root => [root.name, root]));
    plans.forEach((plan, i) => {
        const paths = new Set(plan.targets.map(item => JSON.stringify(item.casePath.slice(1))));
        plan.nodes = executionNodes(roots.get(plan.rootName).children, paths, "batch_" + i + "_");
        const nodeIds = executionCaseNodeIds(plan.nodes);
        if (nodeIds.length !== plan.targets.length) {
            throw new Error("用例名称路径无法对应执行列表");
        }
        plan.targets.forEach((target, index) => { target.executionNodeId = nodeIds[index]; });
    });
    return {plans};
}
