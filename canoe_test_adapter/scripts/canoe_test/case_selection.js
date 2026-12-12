import { projectIndex } from "./project_index.js";
import { executionNodes } from "../case_tree.js";
export { parseCaseSelectionText } from "../case_tree.js";

export function planSelectedCases(configurations, selection) {
    if (!selection.length) {
        return { plans: configurations.map(({configuration, path}) =>
            ({configuration, path, testCaseNames: [], targets: []})), unmatched: new Set() };
    }
    const index = projectIndex(configurations);
    const batches = new Map();
    for (const target of index.resolve(selection)) {
        const {cfg, environmentPath, modulePath, variant, testConfiguration, profile} = target;
        const key = JSON.stringify([cfg.path, environmentPath, modulePath, variant, testConfiguration, profile]);
        if (!batches.has(key)) {
            batches.set(key, {configuration: cfg.configuration, path: cfg.path,
                targets: [], testCaseNames: [], rootId: target.configId});
        }
        const batch = batches.get(key);
        batch.targets.push(target);
        batch.testCaseNames.push(target.name);
    }
    const plans = Array.from(batches.values());
    const roots = new Map(index.tree.nodes.map(root => [root.id, root]));
    plans.forEach((plan, i) => {
        plan.nodes = executionNodes(roots.get(plan.rootId).children,
            new Set(plan.targets.map(item => item.caseId)), "batch_" + i + "_");
    });
    return {plans, unmatched: new Set()};
}
