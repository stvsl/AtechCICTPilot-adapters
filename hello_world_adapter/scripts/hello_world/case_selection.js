/*
 * 平台用例选择（case_selection）写回的 JSON 文本解析与校验。
 *
 * 只接受平台用例列表结构：[{"caseName": "...", "variant": null | "..."}]。
 * caseName 是工程包中的用例名；variant 是叶子所属配置路径，执行阶段据此把同名
 * 用例只派给该配置（不带 variant 的旧列表按工程顺序落到第一个列出该名字的配置）。
 * 旧 .json/.txt 自定义用例格式、ids/testPlanIds/plans 等字段都不再兼容。
 */

const MAXIMUM_CASE_NAME_LENGTH = 4096;

// 选择条数不设上限（内部系统全量接受）：30 万条用例一次提交也允许，只校验结构。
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
