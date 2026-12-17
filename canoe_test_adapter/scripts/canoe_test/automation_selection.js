import * as task from "@atech/task";
import { optionalProperty, propertyOr, throwIfAutomationDisconnected } from "../sdk/canoe/session.js";

// CANoe 集合从 1 开始。执行前定位不能忽略中途失败的项，否则会漏掉仍被勾选的用例。
export function selectionItems(collection) {
    if (Array.isArray(collection)) return collection;
    if (!collection) throw new Error("无法读取 CANoe 测试集合");
    const count = collection.get("Count");
    if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error("CANoe 测试集合数量无效");
    }
    const items = [];
    for (let i = 1; i <= count; ++i) {
        if (i % 32 === 0) task.checkpoint();
        items.push(collection.item(i));
    }
    return items;
}

function isCase(type, xml) {
    // ITestSequenceItemEx 与 ITestTreeElement1 的枚举值不同。
    const value = String(type).toLowerCase().replace(/_/g, "");
    if (value === (xml ? "1" : "5") || value === "testcase") return true;
    if ((xml ? ["2"] : ["1", "2", "3", "4", "6", "7", "8"]).includes(value)
            || ["testgroup", "testsequence", "testunit", "testfixture"].includes(value)) return false;
    throw new Error("无法识别 CANoe 测试元素类型 " + type);
}

function childrenOf(object, xml) {
    return xml ? propertyOr(object, ["SequenceEx", "Elements", "Sequence"])
        : object.get("Elements");
}

function groupLabels(object, xml) {
    if (!xml) return [propertyOr(object, ["Caption", "Name"], "")];
    return [optionalProperty(object, "Name"), optionalProperty(object, "Title")].filter(Boolean);
}

function matchesGroup(group, labels) {
    return labels.some(label => label && label === group.name);
}

function matchesLocation(target, candidate) {
    if (target.unit && !target.module && target.unit !== candidate.testUnit) return false;
    const groups = target.groups || [];
    if (!groups.length) return true;
    return groups.length === candidate.parents.length && groups.every((group, i) =>
        !group.name || matchesGroup(group, candidate.parents[i].labels));
}

// 分组位置只用于扫描标识。运行时不能凭顺序猜测两个同名对象的身份。
function bindTargets(targets, cases) {
    const byName = new Map();
    const byTitle = new Map();
    for (const item of cases) {
        // 有 Name 的用例只按名称定位，避免写错的标题指向另一条具名用例。
        const index = item.name ? byName : byTitle;
        const label = item.name || item.title;
        if (!label) continue;
        if (!index.has(label)) index.set(label, []);
        index.get(label).push(item);
    }
    const groups = new Map();
    for (const target of targets) {
        const key = JSON.stringify(target.casePath);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(target);
    }
    for (const group of groups.values()) {
        const target = group[0];
        const inScope = item => matchesLocation(target, item);
        let found = (byName.get(target.name) || []).filter(inScope);
        if (!found.length) {
            const labels = new Set([target.name, target.title]);
            found = Array.from(labels).flatMap(label => byTitle.get(label) || []).filter(inScope);
        }
        const reused = found.some(item => item.nodeId);
        if (found.length !== group.length || reused) {
            throw new Error("CANoe 用例无法唯一定位：" + target.casePath.join(" / ")
                + `（预期 ${group.length} 项，匹配 ${found.length} 项`
                + (reused ? "，存在已绑定到其他路径的用例" : "") + "）");
        }
        found.forEach((item, index) => {
            item.nodeId = group[index].executionNodeId;
            item.casePath = group[index].casePath;
        });
        for (const item of found) {
            for (const parent of item.parents) parent.selected = true;
        }
    }
}

function stateOf(object, explicit) {
    const state = explicit ? object.get("Enabled") : optionalProperty(object, "Enabled");
    if (explicit && typeof state !== "boolean") {
        throw new Error("无法确认 CANoe 测试元素的勾选状态");
    }
    return state !== false;
}

function writeState(object, enabled) {
    try {
        object.set("Enabled", enabled);
    } catch (error) {
        throwIfAutomationDisconnected(error);
        task.checkCancelled();
        // 部分父级只读，能否继续取决于下级操作和最终回读。
    }
}

function caseInfo(object, xml, explicit) {
    const name = String(propertyOr(object, xml ? ["Name"] : ["Caption", "Name"], "") || "");
    const title = xml && explicit && !name ? String(optionalProperty(object, "Title") || "") : "";
    return { name, title };
}

function readTree(units, xml, targets, verify, tick) {
    const explicit = targets.length > 0;
    const cases = [];
    // 仅 VXT 提供了完整的 XML 分组路径。无路径的目标保留全树匹配。
    const prune = xml && explicit && targets.every(item => item.groups?.length);
    function walk(collection, owner, testUnit, parents, enabled, paths) {
        return selectionItems(collection).map(object => {
            tick();
            const leaf = isCase(object.get("Type"), xml);
            const checked = stateOf(object, explicit);
            const node = { object, checked, selected: false };
            if (leaf) {
                const objectName = caseInfo(object, xml, explicit);
                const item = { ...objectName, object, owner, testUnit,
                    parents, enabled: enabled && checked,
                    location: JSON.stringify([testUnit, cases.length, objectName.name]) };
                node.item = item;
                cases.push(item);
            } else {
                node.labels = groupLabels(object, xml);
                const nested = prune ? paths.filter(item => {
                    const group = item.groups[parents.length];
                    return group && (!group.name || matchesGroup(group, node.labels));
                }) : paths;
                // 首次只记录无关组；复核时若组仍启用，则逐项核实其下的用例。
                if (!prune || nested.length || (verify && enabled && checked)) {
                    node.children = walk(childrenOf(object, xml), owner, testUnit,
                        [...parents, node], enabled && checked, nested);
                }
            }
            return node;
        });
    }
    const roots = units.map(unit => {
        const checked = stateOf(unit, explicit);
        const name = String(optionalProperty(unit, "Name") || "");
        const start = cases.length;
        const children = walk(childrenOf(unit, xml), unit, name, [], checked, targets);
        return { object: unit, checked, children, start, end: cases.length };
    });
    bindTargets(targets, cases);
    for (const item of cases) {
        if (!item.name) item.name = item.title;
        delete item.parents;
    }
    for (const root of roots) {
        root.selected = cases.slice(root.start, root.end).some(item => item.nodeId);
    }
    return { roots, cases };
}

// 仅在无法整组取消时进入原本跳过的分支。全部叶子的实际状态由第二次枚举确认。
function disableChildren(object, xml, tick) {
    for (const child of selectionItems(childrenOf(object, xml))) {
        tick();
        if (!stateOf(child, true)) continue;
        writeState(child, false);
        if (stateOf(child, true) && !isCase(child.get("Type"), xml)) {
            disableChildren(child, xml, tick);
        }
    }
}

function applySelection(nodes, xml, tick, parentChanged = false) {
    for (const node of nodes) {
        tick();
        const selected = node.item ? Boolean(node.item.nodeId) : node.selected;
        // 写入父级会连带改变后代，不能继续使用写入前缓存的勾选值。
        const checked = parentChanged ? stateOf(node.object, true) : node.checked;
        const changed = checked !== selected;
        if (changed) writeState(node.object, selected);
        if (node.item) continue;
        if (!selected && (!checked || optionalProperty(node.object, "Enabled") === false)) continue;
        if (!node.children) {
            disableChildren(node.object, xml, tick);
        } else {
            if (!selected && !node.children.length) {
                throw new Error("CANoe 无法禁用不可枚举的测试单元");
            }
            applySelection(node.children, xml, tick, parentChanged || changed);
        }
    }
}

export function selectedCases(units, mode, targets, configure = false) {
    const xml = mode === "communication";
    let nextLog = task.monotonicMs() + 5000;
    let visited = 0;
    const tick = () => {
        if (++visited % 16 !== 0) return;
        task.checkpoint();
        if (configure && task.monotonicMs() >= nextLog) {
            task.info("正在选择用例，累计检查了 " + visited + " 个节点（含回读）");
            nextLog = task.monotonicMs() + 5000;
        }
    };
    task.checkCancelled();
    const roots = selectionItems(units);
    if (configure && targets.length) {
        const tree = readTree(roots, xml, targets, false, tick);
        applySelection(tree.roots, xml, tick);
    }
    const { cases } = readTree(roots, xml, targets, true, tick);
    if (targets.length) {
        for (const item of cases) {
            if (item.enabled && !item.nodeId) throw new Error("无法取消勾选未选中的 CANoe 用例 " + item.name);
            if (!item.enabled && item.nodeId) throw new Error("无法启用所选 CANoe 用例 " + item.name);
        }
    }
    task.checkCancelled();
    return cases.filter(item => item.enabled);
}
