/*
 * 回归夹具：报告发现只接受测试结束后 CANoe 写入工程报告目录的文件。
 * 现场工程把报告写在 07_Report（编号目录），旧规则只认 "/report"，
 * 这类 XML 报告会被整批漏掉；同时 CANoe 的 rpt<hex>.vtestreport 暂存文件
 * 不能被当成最终报告，配置/数据库目录里的 XML 也不能。
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
    ReportFileTracker,
    isNativeReportUri
} from "../canoe_test_adapter/scripts/canoe_test/report_files.js";

const ROOT = "workspace://canoe-test/project/加密診斷";

function entry(relative, size = 1024, modifiedAt = "2026-12-11T08:00:00Z") {
    return {uri: `${ROOT}/${relative}`, type: "file", size, modifiedAt};
}

function observeUntilStable(tracker, entries, observations = 3) {
    let output = [];
    for (let index = 0; index < observations; ++index) {
        output = tracker.observe(entries);
    }
    return output;
}

test("报告目录里的 vtestreport 与 XML 都能被识别", () => {
    assert.ok(isNativeReportUri(entry("07_Report/Diag_2026-12-11.vtestreport").uri));
    assert.ok(isNativeReportUri(entry("07_Report/Diag_2026-12-11.xml").uri));
    assert.ok(!isNativeReportUri(entry("02_Library/readme.md").uri));
});

test("07_Report 里的新报告在连续稳定快照后返回", () => {
    const baseline = [entry("07_Report/Diag_2026-12-10.vtestreport", 900)];
    const tracker = new ReportFileTracker(baseline, 3);
    const report = entry("07_Report/Diag_2026-12-11_16-54 0001.xml", 2048);
    const entries = [...baseline, report];
    assert.deepEqual(tracker.observe(entries), []);
    assert.deepEqual(tracker.observe(entries), []);
    const stable = tracker.observe(entries);
    assert.deepEqual(stable.map((item) => item.uri), [report.uri]);
});

test("CANoe 暂存报告与数据库目录的 XML 不会当成最终报告", () => {
    const tracker = new ReportFileTracker([], 2);
    const pending = [
        entry("01_ProjectCfg/rpt3fa9c1.vtestreport"),
        entry("03_DataBase/CDD/diag.xml")
    ];
    assert.deepEqual(tracker.observe(pending), []);
    assert.deepEqual(tracker.observe(pending), []);
    assert.deepEqual(tracker.observe(pending), []);
});

test("报告写入过程中大小变化不产生稳定结果", () => {
    const tracker = new ReportFileTracker([], 2);
    tracker.observe([entry("07_Report/growing.xml", 100)]);
    assert.deepEqual(tracker.observe([entry("07_Report/growing.xml", 200)]), []);
    assert.deepEqual(tracker.observe([entry("07_Report/growing.xml", 300)]), []);
    assert.deepEqual(
        tracker.observe([entry("07_Report/growing.xml", 300)]).map((item) => item.size),
        [300]);
});
