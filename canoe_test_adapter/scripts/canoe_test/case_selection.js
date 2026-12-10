const MAX_CASE_NAME_LENGTH = 4096;

// GUI 和平台均写回 {caseName, variant}。CANoe 按 caseName 匹配。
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
        const name = item.caseName.trim();
        if (names.has(name)) {
            throw new Error("TEST_CASE_IDS 中 caseName 重复: " + name);
        }
        names.add(name);
    }
    return Array.from(names);
}

// 平台列表本身按 caseName 唯一；执行时按归属展开到各个工程（树不再跨配置去重）。
export function planSelectedCases(configurations, selectedNames) {
    const selected = new Set(selectedNames);
    const unmatched = new Set(selected);
    const matches = configurations.map(({ configuration, cases, complete, associated }) => {
        const requiredTestCaseNames = Array.from(new Set(cases
            .filter((item) => associated && selected.has(item.name))
            .map((item) => item.name)));
        for (const name of requiredTestCaseNames) {
            unmatched.delete(name);
        }
        return { configuration, cases, complete, associated, requiredTestCaseNames };
    });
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
    for (const { configuration, requiredTestCaseNames } of matches) {
        if (selected.size === 0 || requiredTestCaseNames.length > 0) {
            plans.push({ configuration, testCaseNames: requiredTestCaseNames });
        }
    }
    return { plans, unmatched };
}
