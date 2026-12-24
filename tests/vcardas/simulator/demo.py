"""生成脱敏夹具并通过真实回环 WebSocket 逐个演示 FL、FR。没有远程地址参数。"""

import argparse
import json
import tempfile
from datetime import date
from pathlib import Path

from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect

from model import Das, FAULTS
from server import isolated
from user_files import require


def scratch():
    path = Path("target") / f"vcardas-sim-{date.today():%Y%m%d}"
    path.mkdir(parents=True, exist_ok=True)
    return path


def sample_bindings(root):
    return {"Flash_" + ecu: {
        "cfgDriverHex": root / "stage" / f"{ecu}_Driver.hex",
        "cfgDriverRsa": root / "stage" / f"{ecu}_Driver.rsa",
        "cfgAppHex": root / "stage" / f"{ecu}_App.hex",
        "cfgAppRsa": root / "stage" / f"{ecu}_App.rsa",
    } for ecu in ("FL", "FR")}


def fixture(root):
    """只生成占位文本。刻意使用跨控制器重名、各角色原名不同的输入。"""
    (root / "Demo.das").write_text("SIMULATION ONLY", encoding="utf-8")
    (root / "stage").mkdir()
    plans = []
    for ecu in ("FL", "FR"):
        flash = root / "Flash" / ecu
        script = flash / "CAPL" / "Flash.can"
        dll = flash / "DLL" / "Mock.dll"
        script.parent.mkdir(parents=True)
        dll.parent.mkdir()
        dll.write_text("NOT A DLL", encoding="utf-8")
        bindings, staged = [], []
        for role, folder in [("Driver", "01_DriverOrSBL"), ("App", "03_TestVersion_APP")]:
            for kind, child, name in [("Hex", "FlashFile", "payload.hex"), ("Rsa", "RSA", "sidecar.rsa")]:
                source = root / "Software" / ecu / folder / child / name
                source.parent.mkdir(parents=True)
                source.write_text(f"SIMULATION ONLY: {ecu} {role} {kind}", encoding="utf-8")
                alias = root / "stage" / f"{ecu}_{role}{source.suffix}"
                alias.write_bytes(source.read_bytes())
                staged.append(alias)
                bindings.append(f'char cfg{role}{kind}[256] = "{alias.name}";')
        cases = [f"testcase TC{i:02}_Simulated() {{}}" for i in range(21)]
        script.write_text("\n".join(["variables {", *bindings, "}", *cases]), encoding="utf-8")
        plans.append(("Flash_" + ecu, script, dll, staged))
    return plans


def rpc(ws, method, *args):
    request = dict(MethodName=method, Parameters=args)
    if method == "OpenProject":
        request["Options"] = dict(IgnoreWarningDialogs=True)
    ws.send(json.dumps(request))
    reply = json.loads(ws.recv(timeout=3))
    require(reply["Success"], method + ": " + reply.get("Error", ""))
    if "Options" in request:
        require(isinstance(reply["Warnings"], list), "缺少警告列表")
    return reply["Result"]


def configure(call, env, plan):
    name, script, dll, paths = plan
    key = call("TestSetupInsertModule", env, name, False)
    call("TestModuleConfigure", key, str(script), [str(dll)], False)
    occupied = {row["RelativePath"].casefold() for row in call("UserFileList")}
    for path in paths:
        require(path.name.casefold() not in occupied, "与其他模块的登记重名")
        call("UserFileAdd", str(path))
    items = {item["RelativePath"]: item for item in call("UserFileList")}
    for path in paths:
        item = items[path.name]
        require(not item["IsFolder"] and item["SourceExists"] and item["SourcePath"] == str(path),
                "用户文件登记与计划不符")
    require(call("BackgroundWaitIdle", 120)["Idle"], "后台忙")
    result = call("TestModuleCompile", key)
    require(result["Success"] and result["NodeId"] == key, str(result["Diagnostics"]))
    call("TestModuleSetCaseActive", key, "", True)
    cases = call("TestModuleCases", key)
    require(cases and all(c["IsActive"] for c in cases), "用例未全选")
    for node in call("TestSetupTree")[0]["Children"]:
        call("TestSetupSetActive", node["Id"], node["Id"] == key)
    active = [n["Id"] for n in call("TestSetupTree")[0]["Children"] if n["IsActive"]]
    require(active == [key], "选择范围不符")
    return len(cases)


def execute(call, row, count):
    name = row["Module"]
    previous = call("TestModuleProgress", name)
    call("Start")
    require(call("Running"), "测量未启动")
    call("TestModuleControl", name, "start", 20)
    for _ in range(count + 4):
        snap = call("TestModuleProgress", name)
        run_id = row.setdefault("RunId", snap["RunId"])
        require(run_id and run_id == snap["RunId"] and (not previous or run_id != previous["RunId"]),
                "RunId 不属于本轮，停止继续执行")
        if not snap["IsFinal"]:
            continue
        row.update(Result=snap["Result"], Passed=snap["Passed"], Total=snap["Total"],
                   ReportState=snap["ReportState"])
        if snap["ReportState"] in ("Failed", "Unavailable"):
            raise ValueError("本轮未取得报告")
        if snap["ReportState"] == "Ready":
            require(Path(snap["ReportPath"]).is_file(), "缺少报告文件")
            row["ReportPath"] = snap["ReportPath"]
            require(snap["Result"] == "Passed" and snap["EndReason"] == "Completed"
                    and snap["Passed"] == snap["Executed"] == snap["Total"] == count
                    and snap["Failed"] == 0, "刷写模拟用例未通过")
            return
    raise ValueError("等待模拟报告超时")


def settle(call):
    if call("Running"):
        call("Stop")
        require(not call("Running"), "测量停止失败")
    consecutive = 0
    for _ in range(5):
        status = call("DeviceExperimentDestroyStatus")
        consecutive = consecutive + 1 if status["State"] == "Destroyed" else 0
        if consecutive == 2:
            return
    raise ValueError("未确认实验销毁")


def demo(root, fault=None, at=None):
    plans = fixture(root)
    rows = [dict(Module=plan[0], Status="NotRun") for plan in plans]
    das = Das(root, fault, at)
    das.expected_sources = sample_bindings(root)
    with isolated(das) as url, connect(url, proxy=None) as ws:
        def call(method, *args):
            return rpc(ws, method, *args)

        require(call("ApplicationStatus")["FrameworkVersion"] == "SIMULATED", "不是模拟端")
        require(call("OpenProject", "Demo.das"), "打开工程失败")
        call("TestSetupOpen")
        env, = call("TestSetupTree")
        for node in env["Children"]:
            if node["Type"] == "CaplTest":
                call("TestSetupDelete", node["Id"])
        require(not call("TestSetupTree")[0]["Children"], "旧模块仍存在")
        for row, plan in zip(rows, plans):
            try:
                count = configure(call, env["Id"], plan)
                execute(call, row, count)
            except (ConnectionClosed, TimeoutError, ValueError, OSError) as exc:
                row["Error"] = str(exc)
            try:
                # 即使启动回包丢失也不重发，只重新连接同一模拟端查询、停止。
                with connect(url, proxy=None) as cleanup:
                    settle(lambda method: rpc(cleanup, method))
            except (ConnectionClosed, TimeoutError, ValueError, OSError) as exc:
                row["CleanupError"] = str(exc)
            if "Error" in row or "CleanupError" in row:
                row["Status"] = "Failed"
                break
            row["Status"] = "Passed"
        with connect(url, proxy=None) as final:
            rpc(final, "ExitApplication")
    summary = dict(Simulated=True, Stages=rows, Registered=len(das.files.entries))
    (root / "execution.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fault", choices=FAULTS)
    parser.add_argument("--at", choices=("Flash_FL", "Flash_FR"))
    args = parser.parse_args()
    directory = Path(tempfile.mkdtemp(dir=scratch(), prefix="demo-")).resolve()
    summary = demo(directory, args.fault, args.at)
    print("[模拟]", directory / "execution.json")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    raise SystemExit(int(any(row["Status"] != "Passed" for row in summary["Stages"])))
