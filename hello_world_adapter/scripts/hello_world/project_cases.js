import { executionCaseNodeIds, executionNodes } from "@atech/utils/cases.js";
import { projectIndex } from "../sdk/canoe/project_index.js";
import * as fs from "@atech/fs";
import { readProjectCases } from "../sdk/canoe/project_cases.js";
import { loadProjectPlan } from "../sdk/canoe/project_plan.js";

const MAX_CASE_NAME_LENGTH = 4096;
const MAX_GROUP_NAME_LENGTH = 256;

function fail(message) {
    throw new Error(message);
}

function limitProject(configurations) {
    // 工程统计按叶子计数，同名用例独立保留。
    const names = [];
    for (const configuration of configurations) {
        for (const item of configuration.cases) {
            if (item.unit.length > MAX_GROUP_NAME_LENGTH) {
                fail("测试单元名过长: " + item.unit);
            }
            if (item.name.length > MAX_CASE_NAME_LENGTH) {
                fail("用例名过长: " + item.name);
            }
            names.push(item.name);
        }
    }
    return names;
}

/*
 * 解析工程包并返回配置与用例结构。
 *
 * options.extractionRoot：可选解压目标（必须不存在）；默认使用唯一 temp:// 目录。
 * options.versionHint：可选的版本提示（调用方给出，不来自设备绑定）；未给出时取最高版本组。
 */
export function loadProjectCases(projectUri, options) {
    const settings = options || {};
    const extractionRoot = settings.extractionRoot
        || ("temp://hello-project-" + Date.now() + "-"
            + Math.floor(Math.random() * 1000000000));
    if (fs.exists(extractionRoot)) {
        fail("工程解压目标已存在: " + extractionRoot);
    }
    fs.extractZip(projectUri, extractionRoot);
    const plan = loadProjectPlan(extractionRoot, settings.versionHint);
    const configurations = readProjectCases(plan, settings);
    const source = Array.from(new Set(configurations.flatMap(cfg => cfg.sources))).join("+");
    const caseNames = limitProject(configurations);
    return {
        configurations,
        caseNames,
        version: plan.version,
        source,
        complete: configurations.every(cfg => cfg.complete),
        extractionRoot
    };
}

export function projectCaseTree(project) {
    return projectIndex(project.configurations).tree;
}

export function buildExecutionCases(project, selection) {
    const index = projectIndex(project.configurations);
    const targets = index.resolve(selection);
    const cases = [];
    const configurations = [];
    for (const root of index.tree.nodes) {
        const selected = targets.filter(item => item.cfg.path === root.name);
        if (!selected.length) continue;
        const paths = new Set(selected.map(item => JSON.stringify(item.casePath.slice(1))));
        const nodes = executionNodes(root.children, paths, selected[0].configId + "_");
        const nodeIds = executionCaseNodeIds(nodes);
        if (nodeIds.length !== selected.length) {
            throw new Error("用例名称路径无法对应执行列表");
        }
        configurations.push({configId: selected[0].configId, name: root.name, nodes});
        selected.forEach((item, index) => cases.push({
            nodeId: nodeIds[index], casePath: item.casePath, name: item.name, configId: item.configId,
            configName: item.cfg.path, unit: item.unit
        }));
    }
    return { configurations, cases, unenumerated: [], warnings: [] };
}

export function publishExecutionTrees(taskCase, execution) {
    for (const configuration of execution.configurations) {
        taskCase.publish(configuration);
    }
}
