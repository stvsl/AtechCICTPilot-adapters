/*
 * 平台用例选择（case_selection）写回的 JSON 文本解析。
 *
 * 只接受平台用例列表结构：[{"caseName": "...", "variant": null | "..."}]；
 * 每个 caseName 是 VCarEA 计划相对路径。旧 .json/.txt 自定义用例格式以及
 * ids/testPlanIds/TestPlanIds/plans 字段都不再兼容。
 */

const MAXIMUM_CASE_NAME_LENGTH = 4096;
const MAXIMUM_SELECTED_CASES = 4096;

function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/*
 * 解析平台用例列表，返回按选择顺序排列的计划选择器（caseName 数组）。
 * 空文本或空数组表示未选择，由调用方保持“执行工程内全部 Plan”的默认行为。
 */
export function parseSelectedPlanNames(text) {
    const source = String(text === undefined || text === null ? "" : text).trim();
    if (source === "") {
        return [];
    }
    let parsed;
    try {
        parsed = JSON.parse(source);
    } catch (error) {
        throw new Error(`TEST_PLAN_IDS 不是有效 JSON：${error.message}`);
    }
    if (!Array.isArray(parsed)) {
        throw new Error("TEST_PLAN_IDS 必须是平台用例列表 JSON 数组");
    }
    if (parsed.length > MAXIMUM_SELECTED_CASES) {
        throw new Error(`TEST_PLAN_IDS 超过 ${MAXIMUM_SELECTED_CASES} 项`);
    }
    const seen = new Set();
    const names = [];
    parsed.forEach((item, index) => {
        const position = index + 1;
        if (!isObject(item)) {
            throw new Error(`TEST_PLAN_IDS 第 ${position} 项必须是对象`);
        }
        for (const key of Object.keys(item)) {
            if (key !== "caseName" && key !== "variant") {
                throw new Error(`TEST_PLAN_IDS 第 ${position} 项包含未声明字段 ${key}`);
            }
        }
        if (typeof item.caseName !== "string" || item.caseName.trim() === "") {
            throw new Error(`TEST_PLAN_IDS 第 ${position} 项缺少非空 caseName`);
        }
        const caseName = item.caseName.trim();
        if (caseName.length > MAXIMUM_CASE_NAME_LENGTH) {
            throw new Error(`TEST_PLAN_IDS 第 ${position} 项 caseName 过长`);
        }
        if (seen.has(caseName)) {
            throw new Error(`TEST_PLAN_IDS 中计划 [${caseName}] 重复`);
        }
        if (item.variant !== undefined && item.variant !== null
                && typeof item.variant !== "string") {
            throw new Error(`TEST_PLAN_IDS 第 ${position} 项 variant 必须是字符串或 null`);
        }
        seen.add(caseName);
        names.push(caseName);
    });
    return names;
}
