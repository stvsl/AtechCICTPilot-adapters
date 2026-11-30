/*
 * 平台用例选择（case_selection）写回的 JSON 文本解析与校验。
 *
 * 只接受平台用例列表结构：[{"caseName": "...", "variant": null | "..."}]。
 * caseName 是工程包中的用例名；variant 目前只保留给平台扩展，不参与匹配。
 * 旧 .json/.txt 自定义用例格式、ids/testPlanIds/plans 等字段都不再兼容。
 */

const MAXIMUM_CASE_NAME_LENGTH = 4096;
const MAXIMUM_SELECTED_CASES = 4096;

function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value) {
    return value === undefined || value === null ? "" : String(value).trim();
}

/*
 * 解析平台用例列表 JSON。空字符串/空数组表示未选择，返回空数组；
 * 结构非法时抛出明确错误，不静默忽略选择。
 */
export function parseCaseSelectionText(source) {
    const body = text(source);
    if (body === "") {
        return [];
    }
    let parsed;
    try {
        parsed = JSON.parse(body);
    } catch (error) {
        throw new Error("TEST_CASE_IDS 不是有效 JSON: " + error.message);
    }
    if (!Array.isArray(parsed)) {
        throw new Error("TEST_CASE_IDS 必须是平台用例列表 JSON 数组");
    }
    if (parsed.length > MAXIMUM_SELECTED_CASES) {
        throw new Error("TEST_CASE_IDS 超过 " + MAXIMUM_SELECTED_CASES + " 项");
    }
    const seen = new Set();
    const selection = [];
    parsed.forEach((item, index) => {
        const position = index + 1;
        if (!isObject(item)) {
            throw new Error("TEST_CASE_IDS 第 " + position + " 项必须是对象");
        }
        for (const key of Object.keys(item)) {
            if (key !== "caseName" && key !== "variant") {
                throw new Error("TEST_CASE_IDS 第 " + position
                                + " 项包含未声明字段 " + key);
            }
        }
        const caseName = text(item.caseName);
        if (caseName === "") {
            throw new Error("TEST_CASE_IDS 第 " + position + " 项缺少非空 caseName");
        }
        if (caseName.length > MAXIMUM_CASE_NAME_LENGTH) {
            throw new Error("TEST_CASE_IDS 第 " + position + " 项 caseName 过长");
        }
        if (seen.has(caseName)) {
            throw new Error("TEST_CASE_IDS 中 caseName 重复: " + caseName);
        }
        if (item.variant !== undefined && item.variant !== null
                && typeof item.variant !== "string") {
            throw new Error("TEST_CASE_IDS 第 " + position
                            + " 项 variant 必须是字符串或 null");
        }
        seen.add(caseName);
        selection.push({
            caseName,
            variant: item.variant === undefined ? null : item.variant
        });
    });
    return selection;
}
