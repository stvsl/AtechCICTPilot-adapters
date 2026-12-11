const MAX_CASE_NAME_LENGTH = 4096;

// GUI 和平台均写回 {caseName, variant}。CANoe 按 caseName 匹配；
// variant 是离线用例树里叶子所属 .cfg 的路径，执行计划据此只派发该工程。
export function parseCaseSelectionText(source) {
    const body = source.trim();
    if (body === "") {
        return [];
    }
    let items;
    try {
        items = JSON.parse(body);
    } catch (error) {
        throw new Error("TEST_CASE_IDS 不是有效 JSON: " + error.message);
    }
    if (!Array.isArray(items)) {
        throw new Error("TEST_CASE_IDS 必须为用例数组");
    }
    const names = new Set();
    const selection = [];
    for (const [index, item] of items.entries()) {
        const field = `TEST_CASE_IDS 第 ${index + 1} 项`;
        if (item === null || typeof item !== "object" || Array.isArray(item)
                || Object.keys(item).some((key) => key !== "caseName" && key !== "variant")) {
            throw new Error(field + " 必须为仅含 caseName 和可选 variant 的对象");
        }
        if (typeof item.caseName !== "string" || item.caseName.trim() === ""
                || item.caseName.trim().length > MAX_CASE_NAME_LENGTH) {
            throw new Error(field + " 的 caseName 缺失或长度无效");
        }
        if (item.variant != null && typeof item.variant !== "string") {
            throw new Error(field + " 的 variant 必须为字符串或 null");
        }
        const caseName = item.caseName.trim();
        if (names.has(caseName)) {
            throw new Error("TEST_CASE_IDS 中 caseName 重复: " + caseName);
        }
        names.add(caseName);
        selection.push({
            caseName,
            variant: item.variant == null ? null : item.variant
        });
    }
    return selection;
}

// 配置身份按“不区分大小写、/ 分隔”比较：用例树的 variant 与工程计划来自同一份
// 解析结果，只在这里容忍大小写和分隔符差异。
function configurationKey(value) {
    return typeof value === "string"
        ? value.replace(/\\/g, "/").toLowerCase() : "";
}

/*
 * 把平台选择派发到各 .cfg：
 * - 带 variant：只派给该配置，不再展开到其它列出同名用例的工程；
 * - 不带 variant（旧列表）：按工程顺序派给第一个列出该名字的配置；
 * - 完全没有选择：执行每个配置现有的启用用例。
 * 名字无法归属时沿用旧口径：枚举完整即失败，枚举不完整落到唯一的候选配置上告警执行。
 */
export function planSelectedCases(configurations, selection) {
    const matches = configurations.map(({ configuration, path, cases, complete, associated }) => ({
        configuration,
        path,
        cases,
        complete,
        associated,
        requiredTestCaseNames: []
    }));
    const byVariant = new Map();
    for (const match of matches) {
        for (const candidate of [match.path, match.configuration]) {
            const key = configurationKey(candidate);
            if (key !== "" && !byVariant.has(key)) {
                byVariant.set(key, match);
            }
        }
    }
    const selected = new Map();
    for (const item of selection) {
        selected.set(item.caseName, item.variant == null ? null : item.variant);
    }
    const unmatched = new Set();
    for (const [caseName, variant] of selected) {
        if (variant !== null) {
            const owner = byVariant.get(configurationKey(variant));
            if (owner === undefined) {
                throw new Error("TEST_CASE_IDS 中的用例 variant 不属于当前工程计划: "
                    + caseName + " (" + variant + ")");
            }
            if (owner.associated) {
                owner.requiredTestCaseNames.push(caseName);
            } else {
                unmatched.add(caseName);
            }
            continue;
        }
        const owner = matches.find((match) => match.associated
            && match.cases.some((item) => item.name === caseName));
        if (owner === undefined) {
            unmatched.add(caseName);
        } else {
            owner.requiredTestCaseNames.push(caseName);
        }
    }
    if (unmatched.size > 0 && matches.every((match) => match.complete)) {
        throw new Error("TEST_CASE_IDS 中的用例不在当前工程计划内: "
            + Array.from(unmatched).join(", "));
    }
    if (unmatched.size > 0) {
        const uncertain = matches.filter((match) => !match.complete);
        const associated = uncertain.filter((match) => match.associated);
        const candidates = associated.length > 0 ? associated : uncertain;
        if (candidates.length > 1) {
            throw new Error("TEST_CASE_IDS contains names that cannot be assigned to a single CANoe configuration: "
                + Array.from(unmatched).join(", "));
        }
        if (candidates.length === 0) {
            throw new Error("TEST_CASE_IDS contains names that cannot be confirmed in the CANoe project: "
                + Array.from(unmatched).join(", "));
        }
        candidates[0].requiredTestCaseNames.push(...unmatched);
    }

    const plans = [];
    for (const match of matches) {
        const testCaseNames = Array.from(new Set(match.requiredTestCaseNames));
        if (selected.size === 0 || testCaseNames.length > 0) {
            plans.push({ configuration: match.configuration, path: match.path, testCaseNames });
        }
    }
    return { plans, unmatched };
}
