/*
 * CANoe 的 Verdict 是枚举：0 = NotAvailable（用例尚未执行），1 = Pass，
 * 2 及以上为失败类判定。宿主把 COM 枚举按 VT_I4 交给脚本，所以数值 0
 * 必须视为“还没有判定”；把它当成通过会让未执行的用例提前变成“通过”。
 * 部分版本与测试替身直接返回判定名称，这里同时识别数值和名称。
 */
export const VERDICT_UNAVAILABLE = "unavailable";
export const VERDICT_PASSED = "passed";
export const VERDICT_FAILED = "failed";

const UNAVAILABLE_VALUES = ["", "0", "notavailable", "not available",
    "cverdictnotavailable"];
const PASSED_VALUES = ["1", "pass", "passed", "cverdictpassed"];

export function verdictState(verdict) {
    const value = String(verdict === undefined || verdict === null
        ? "" : verdict).trim().toLowerCase();
    if (UNAVAILABLE_VALUES.includes(value)) {
        return VERDICT_UNAVAILABLE;
    }
    if (PASSED_VALUES.includes(value)) {
        return VERDICT_PASSED;
    }
    return VERDICT_FAILED;
}
