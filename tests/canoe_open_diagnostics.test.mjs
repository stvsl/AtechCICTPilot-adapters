import assert from "node:assert/strict";
import test from "node:test";
import {matchingEvents, openFaultDiagnostic} from "../canoe_test_adapter/scripts/sdk/canoe/open_diagnostics.js";

const fault = {code: "COM_ERROR", details: {member: "Open", hresult: "0x80010105"}};
const guid = "00e546f2-f69e-4f72-bf33-15da77f3e4bc";
function record(provider, id, fields, processId) {
    return {provider, id, processId, time: "2026-12-10T11:00:03Z",
        data: Object.entries(fields).map(([name, value]) => ({name, value}))};
}

test("按出错实例的 PID 和报告 ID 关联故障、挂起及 WER 事件", () => {
    const crash = record("Application Error", "1000", {AppName:"CANoe64.exe", ProcessId:"0x12",
        ExceptionCode:"c0000005", ModuleName:"C:\\private\\test.dll", IntegratorReportId:guid});
    const other = record("Application Error", "1000", {AppName:"CANoe64.exe", ProcessId:"19", ModuleName:"other.dll"});
    const wer = record("Windows Error Reporting", "1001", {P1:"CANoe64.exe", EventName:"APPCRASH",
        P4:"test.dll", P7:"c0000005", ReportId:guid, AttachedFiles:"private files"});
    const foreignWer = record("Windows Error Reporting", "1001", {P1:"CANoe64.exe", EventName:"APPCRASH",P4:"other.dll"});
    const hang = record("Application Hang", "1002", {AppName:"CANoe64.exe", ProcessId:"18"});
    const net = record(".NET Runtime", "1026", {"":"Application: CANoe64.exe\nException Info: System.InvalidOperationException\n at private"}, "18");
    const rows = matchingEvents([foreignWer, wer, other, crash, hang, net], 18);
    assert.equal(rows.length, 4);
    assert.match(rows.join("\n"), /故障模块=test\.dll.*异常码=0xc0000005/);
    assert.match(rows.join("\n"), /System\.InvalidOperationException/);
    assert.doesNotMatch(rows.join("\n"), /other\.dll|private/);
});

test("原始 Open 故障触发一次查询，无匹配、无 PID、读取失败可以区分", async () => {
    let reads = 0;
    const cli = {readSystemEvents(channel, ms) {
        reads++;
        assert.equal(channel, "Application");
        assert.equal(ms, 3600);
        return {records:[], truncated:false};
    }};
    const task = {sleep(ms) { assert.equal(ms, 2000); }, monotonicMs() { return 2200; }};
    const query = (e, pid, channel = cli) => openFaultDiagnostic(e, "input://dir/A.cfg", "18", pid, 100, channel, task);
    assert.equal(await query({...fault, details:{...fault.details, member:"Start"}}, 12), "");
    assert.equal(await query({...fault, details:{member:"Open", hresult:"0x80070057"}}, 12), "");
    assert.match(await query(fault, null), /未取得实例 PID/);
    assert.equal(reads, 0);
    assert.match(await query(fault, 12), /A\.cfg.*0x80010105.*PID=12.*未查到/);
    assert.equal(reads, 1);
    assert.match(await query(fault, 12, {readSystemEvents() { throw new Error("access denied"); }}), /读取.*失败.*access denied/);
});
