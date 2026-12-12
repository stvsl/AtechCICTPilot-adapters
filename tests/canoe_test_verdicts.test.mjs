/*
 * 回归夹具：CANoe 的 Verdict 是枚举，0 = NotAvailable（用例还没执行）。
 * 现场日志里 39 条未执行用例全部读出 0，旧实现把 0 当成“通过”，导致
 * 测试刚开始就把所有用例标成通过；这里锁定 0/1/其余数值与名称两种口径。
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
    VERDICT_FAILED,
    VERDICT_PASSED,
    VERDICT_UNAVAILABLE,
    verdictState
} from "../canoe_test_adapter/scripts/canoe_test/verdicts.js";

test("数值判定按 CANoe 枚举解释：0 未执行、1 通过、其余失败", () => {
    assert.equal(verdictState(0), VERDICT_UNAVAILABLE);
    assert.equal(verdictState("0"), VERDICT_UNAVAILABLE);
    assert.equal(verdictState(undefined), VERDICT_UNAVAILABLE);
    assert.equal(verdictState(null), VERDICT_UNAVAILABLE);
    assert.equal(verdictState(1), VERDICT_PASSED);
    assert.equal(verdictState("1"), VERDICT_PASSED);
    assert.equal(verdictState(2), VERDICT_FAILED);
    assert.equal(verdictState(3), VERDICT_FAILED);
});

test("名称判定保持与旧版本兼容", () => {
    assert.equal(verdictState("notavailable"), VERDICT_UNAVAILABLE);
    assert.equal(verdictState(" Not Available "), VERDICT_UNAVAILABLE);
    assert.equal(verdictState("CVERDICTNOTAVAILABLE"), VERDICT_UNAVAILABLE);
    assert.equal(verdictState("passed"), VERDICT_PASSED);
    assert.equal(verdictState("PASS"), VERDICT_PASSED);
    assert.equal(verdictState("CVERDICTPASSED"), VERDICT_PASSED);
    assert.equal(verdictState("failed"), VERDICT_FAILED);
    assert.equal(verdictState("inconclusive"), VERDICT_FAILED);
});
