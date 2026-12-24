"""只使用生成的夹具和临时监听端口，不接触真实工程与设备。"""

import json
import tempfile
import unittest
from pathlib import Path

from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect

from demo import configure, demo, fixture, rpc, sample_bindings, scratch
from model import Das, FAULTS
from server import isolated, listen


class SimulatorTest(unittest.TestCase):
    def setUp(self):
        work = self.enterContext(tempfile.TemporaryDirectory(dir=scratch()))
        self.root = Path(work).resolve()

    def open(self, fault=None):
        self.plans = fixture(self.root)
        self.das = Das(self.root, fault)
        self.url = self.enterContext(isolated(self.das))
        self.ws = self.enterContext(connect(self.url, proxy=None))
        self.call = lambda method, *args: rpc(self.ws, method, *args)
        self.assertTrue(self.call("OpenProject", "Demo.das"))
        self.env = self.call("TestSetupTree")[0]["Id"]

    def test_two_ecus_distinct_reports(self):
        result = demo(self.root)
        self.assertEqual(result, json.loads((self.root / "execution.json").read_text(encoding="utf-8")))
        self.assertEqual(result["Registered"], 8)
        first, second = result["Stages"]
        self.assertNotEqual(first["RunId"], second["RunId"])
        self.assertNotEqual(first["ReportPath"], second["ReportPath"])
        for row, name in zip([first, second], ["Flash_FL", "Flash_FR"]):
            self.assertEqual((row["Status"], row["Passed"], row["Total"]), ("Passed", 21, 21))
            html = Path(row["ReportPath"]).read_text(encoding="utf-8")
            self.assertIn(name, html)
            self.assertIn(row["RunId"], html)
            self.assertIn("非实机", html)

    def test_failures_block_next_stage(self):
        for fault in FAULTS:
            with self.subTest(fault=fault):
                root = self.root / fault
                root.mkdir()
                first, second = demo(root, fault, "Flash_FL")["Stages"]
                self.assertEqual((first["Status"], second["Status"]), ("Failed", "NotRun"))
                if fault == "destroy":
                    self.assertEqual(first["Result"], "Passed")
                    self.assertIn("销毁", first["CleanupError"])
                if fault == "report":
                    self.assertEqual(first["ReportState"], "Failed")
                if fault == "run-id":
                    self.assertIn("RunId", first["Error"])

    def test_second_failure_keeps_both_reports(self):
        first, second = demo(self.root, "case", "Flash_FR")["Stages"]
        self.assertEqual((first["Status"], second["Status"]), ("Passed", "Failed"))
        self.assertEqual(second["Passed"], 20)
        for row in (first, second):
            self.assertTrue(Path(row["ReportPath"]).is_file())

    def test_invalid_requests_are_rejected_without_losing_connection(self):
        das = Das(self.root)
        with self.assertRaises(ValueError):
            listen(das, 8777)
        with isolated(das) as url, connect(url, proxy=None) as ws:
            for msg in ["{", "[]", '{"MethodName":"call","Parameters":[]}']:
                ws.send(msg)
                self.assertFalse(json.loads(ws.recv(timeout=3))["Success"])
            with self.assertRaisesRegex(ValueError, "尚未打开"):
                rpc(ws, "UserFileList")
            self.assertEqual(rpc(ws, "ApplicationStatus")["FrameworkVersion"], "SIMULATED")

    def test_file_table_overwrite_sync_rename_delete(self):
        self.open()
        call = self.call
        for bad in ("../x", "/x", "a//b", "C:\\x", "absent/x"):
            with self.assertRaises(ValueError):
                call("UserFileCreateFolder", bad)
        with self.assertRaisesRegex(ValueError, "越出"):
            call("UserFileAdd", "../other.hex")
        call("UserFileCreateFolder", "inputs")
        call("UserFileCreateFolder", "inputs/nested")
        call("UserFileAdd", "Flash/FL/CAPL/Flash.can", "inputs/nested")
        call("UserFileAdd", "Flash/FR/CAPL/Flash.can", "inputs/nested")
        call("UserFileRenameFolder", "inputs", "batch")
        rows = call("UserFileList")
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[-1]["SourcePath"], str(self.plans[1][1]))
        self.assertIsNone(rows[0]["SourcePath"])
        call("UserFileReload", "batch/nested/Flash.can")
        call("UserFileSync", "batch\\nested\\Flash.can")
        call("UserFileSyncAll")
        call("UserFileDelete", "batch")
        self.assertEqual(call("UserFileList"), [])
        self.assertTrue(self.plans[1][1].is_file())

    def test_same_name_replacement_must_not_mix_controllers(self):
        self.open()
        self.das.expected_sources = sample_bindings(self.root)
        call = self.call
        configure(call, self.env, self.plans[0])
        configure(call, self.env, self.plans[1])
        # 以另一份同名文件覆盖 FR 的登记，列表依然有八项。
        other = self.root / "FR_App.hex"
        other.write_text("wrong controller", encoding="utf-8")
        call("UserFileAdd", str(other))
        self.assertEqual(len(call("UserFileList")), 8)
        call("Start")
        with self.assertRaisesRegex(ValueError, "文件绑定错误：cfgAppHex"):
            call("TestModuleControl", "Flash_FR", "start", 20)

    def test_report_not_ready_at_final_and_dynamic_case_count(self):
        self.open()
        call = self.call
        script = self.plans[0][1]
        source = script.read_text(encoding="utf-8").split("testcase")[0]
        script.write_text(source + "testcase OnlyOne() {}", encoding="utf-8")
        self.assertEqual(configure(call, self.env, self.plans[0]), 1)
        call("Start")
        call("TestModuleControl", "Flash_FL", "start", 20)
        interim = call("TestModuleProgress", "Flash_FL")
        self.assertTrue(interim["IsFinal"])
        self.assertEqual(interim["ReportState"], "Generating")
        self.assertIsNone(interim["ReportPath"])
        final = call("TestModuleProgress", "Flash_FL")
        self.assertEqual(final["ReportState"], "Ready")
        self.assertEqual(final["RunId"], interim["RunId"])

    def test_compile_and_measurement_guards(self):
        self.open()
        call = self.call
        name, script, dll, _ = self.plans[0]
        key = call("TestSetupInsertModule", self.env, name, False)
        with self.assertRaisesRegex(ValueError, "重名"):
            call("TestSetupInsertModule", self.env, name.lower(), False)
        call("TestModuleConfigure", key, str(script), [str(dll)], False)
        with self.assertRaisesRegex(ValueError, "后台空闲"):
            call("TestModuleCompile", key)
        script.write_text('char cfgAppHex[256] = "FL/app.hex";\ntestcase Example() {}', encoding="utf-8")
        call("BackgroundWaitIdle", 120)
        compiled = call("TestModuleCompile", key)
        self.assertFalse(compiled["Success"])
        self.assertIsNone(compiled["Artifact"])
        self.assertTrue(any("cfgAppHex" in msg for msg in compiled["Diagnostics"]))
        configure(call, self.env, self.plans[1])
        call("TestSetupSetActive", key, True)
        with self.assertRaisesRegex(ValueError, "一个模块"):
            call("Start")
        call("TestSetupSetActive", key, False)
        call("UserFileDelete", "FR_Driver.hex")
        call("Start")
        for method, args in [("UserFileSyncAll", []), ("TestModuleCompile", [key]), ("TestSetupDelete", [key])]:
            with self.assertRaisesRegex(ValueError, "测量未停止"):
                call(method, *args)
        with self.assertRaisesRegex(ValueError, "未登记"):
            call("TestModuleControl", "Flash_FR", "start", 20)

    def test_stop_and_two_destroy_confirmations(self):
        self.open()
        call = self.call
        configure(call, self.env, self.plans[0])
        call("Start")
        for command in ["start", "pause", "resume", "stop"]:
            call("TestModuleControl", "Flash_FL", command, 20)
        self.assertEqual(call("TestModuleProgress", "Flash_FL")["Result"], "Stopped")
        call("Stop")
        for state in ["Present", "Destroyed", "Destroyed"]:
            with self.assertRaisesRegex(ValueError, "销毁"):
                call("Start")
            self.assertEqual(call("DeviceExperimentDestroyStatus")["State"], state)
        call("Start")
        self.assertTrue(call("Running"))

    def test_lost_start_ack_keeps_one_run(self):
        self.open("drop-start")
        configure(self.call, self.env, self.plans[0])
        self.call("Start")
        with self.assertRaises(ConnectionClosed):
            self.call("TestModuleControl", "Flash_FL", "start", 20)
        with connect(self.url, proxy=None) as ws:
            first = rpc(ws, "TestModuleProgress", "Flash_FL")
            self.assertEqual(first["State"], "Running")
            with self.assertRaisesRegex(ValueError, "重复启动"):
                rpc(ws, "TestModuleControl", "Flash_FL", "start", 20)
            self.assertEqual(first["RunId"], rpc(ws, "TestModuleProgress", "Flash_FL")["RunId"])


if __name__ == "__main__":
    unittest.main()
