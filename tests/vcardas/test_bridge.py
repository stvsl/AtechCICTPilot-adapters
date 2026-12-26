"""运行正式 JS 刷写工作流：python3 -B src/adapter/tests/vcardas/test_bridge.py -v。"""

import json
import subprocess
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from threading import Timer

from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect

HERE = Path(__file__).resolve().parent
TARGET = HERE.parents[3] / "target"
sys.path.insert(0, str(HERE / "simulator"))
from demo import fixture, sample_bindings
from model import Das
from server import isolated


class WorkflowTest(unittest.TestCase):
    def bridge(self, delayed_polls=0):
        # 只连接本次服务的随机回环端口。子进程不能传入 URL，连接也不经代理。
        args = ["node", HERE / "bridge.mjs"]
        if self.das.fault == "destroy":
            args.append("cancel-destroy")
        with isolated(self.das) as url, subprocess.Popen(
                args, cwd=self.root, stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, encoding="utf-8") as node:
            timer = Timer(20, node.kill)
            timer.start()
            ws = result = None
            handle = 0
            self.calls = []
            try:
                self.assertRegex(url, r"^ws://127\.0\.0\.1:(?!8777/)\d+/$")
                for line in node.stdout:
                    operation, value = json.loads(line)
                    reply = {}
                    if operation == "done":
                        result = value
                    elif operation == "connect":
                        self.assertIsNone(ws)
                        ws = connect(url, proxy=None, open_timeout=3, close_timeout=2)
                        handle += 1
                        reply["value"] = handle
                    else:
                        self.assertIsNotNone(ws)
                        self.assertEqual(value["handle"], handle)
                        if operation == "send":
                            # 在收到响应之前登记，断线丢回包时同样能检出重发。
                            self.calls.append(json.loads(value["text"]))
                            ws.send(value["text"])
                        elif operation == "receive":
                            try:
                                # 暂不取走队列里的原回包，让插件的虚拟时钟跨过宿主 30 秒上限。
                                if (delayed_polls and self.calls[-1]["MethodName"] == "BackgroundWaitIdle"
                                        and len(self.requests("UserFileAdd")) == 4):
                                    self.assertEqual(value["timeoutMs"], 0)
                                    delayed_polls -= 1
                                    reply["value"] = None
                                else:
                                    text = ws.recv(timeout=min(3, value["timeoutMs"] / 1000))
                                    self.calls[-1]["reply"] = json.loads(text)
                                    reply["value"] = text
                            except TimeoutError:
                                self.assertEqual(value["timeoutMs"], 0)
                                reply["value"] = None
                            except ConnectionClosed as exc:
                                reply["error"] = str(exc)
                        elif operation == "close":
                            ws.close()
                            ws = None
                        else:
                            self.fail(operation)
                    print(json.dumps(reply), file=node.stdin, flush=True)
                self.assertEqual(node.wait(), 0)
                self.assertIsNotNone(result)
                self.assertIsNone(ws, "插件没有关闭最后一条连接")
                return result
            finally:
                timer.cancel()
                if node.poll() is None:
                    node.kill()
                if ws is not None:
                    ws.close()

    def requests(self, method):
        return [call for call in self.calls if call["MethodName"] == method]

    def prepare_fixture(self, fault=None, at="Flash_FL"):
        TARGET.mkdir(exist_ok=True)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(
            dir=TARGET, prefix="vcardas-bridge-", suffix=f"-{date.today():%Y%m%d}")))
        source = self.root / "input"
        source.mkdir()
        workspace = self.root / "workspace"
        self.project = workspace / "project"
        self.scripts = {}
        for module, script, _, aliases in fixture(source):
            # 夹具原本已写好四个别名，必须先改掉，且禁止把已生成的 stage 复制到工作区。
            original = script.read_text(encoding="utf-8")
            if module == "Flash_FR":
                original = "\ufeff" + original
            changed = original
            for alias in aliases:
                changed = changed.replace(f'"{alias.name}"', f'"old_{alias.name}"')
            self.assertEqual(changed.count("old_"), 4)
            script.write_text(changed, encoding="utf-8")
            self.scripts[script] = (changed, original)
        self.das = Das(self.root, fault, at)
        self.das.expected_sources = sample_bindings(workspace)

    def check_artifacts(self, state, fault):
        def read_output(slot, name):
            self.assertEqual(state["published"]["vcardas-" + slot], "artifact://" + name)
            return (self.root / "artifact" / name).read_text(encoding="utf-8")

        cleanup = json.loads(read_output("cleanup", "cleanup.json"))
        self.assertEqual(cleanup["success"], fault != "destroy")
        if fault == "destroy":
            self.assertIn("销毁", state["cleanupError"])
            self.assertIn("销毁", " ".join(cleanup["errors"]))
        else:
            self.assertNotIn("cleanupError", state)
        saved = json.loads(read_output("results", "module-results.json"))
        self.assertEqual(saved["targets"], state["result"]["cases"])
        self.rows = saved["snapshots"]
        self.assertEqual([r["name"] for r in self.rows], state["started"])
        self.assertEqual([r["name"] for r in self.rows if r["reportCollected"]],
                         [r["name"] for r in state["reports"]])
        html = read_output("summary", "execution-report.html")
        for ecu in ("FL", "FR"):
            self.assertIn("Flash_" + ecu, html)
        for row in self.rows:
            snap = row.get("snapshot") or row.get("cleanupSnapshot")
            if snap:
                self.assertIn(snap["RunId"], html)

    def exercise(self, fault=None, at="Flash_FL"):
        self.prepare_fixture(fault, at)
        state = self.bridge()
        if fault:
            self.assertIn("error", state)
        else:
            self.assertNotIn("error", state)
        self.check_artifacts(state, fault)
        self.assertTrue(state["released"])
        self.assertEqual(self.das.project, self.project / "Demo.das")
        self.assertFalse(self.das.running)
        self.assertTrue(self.das.closing)
        self.assertEqual(state["caseIds"], ["FL", "FR"])
        expected = ["passed", "passed"] if not fault else (
            ["failed", "none"] if at == "Flash_FL" else ["passed", "failed"])
        result = state["result"]
        self.assertEqual([c["caseId"] for c in result["cases"]], ["FL", "FR"])
        self.assertEqual([c["result"] for c in result["cases"]], expected, result)
        self.assertEqual((result["total"], result["passed"], result["failed"]),
                         (2, expected.count("passed"), expected.count("failed")))
        ecus = ["FL", "FR"][:2 - expected.count("none")]
        self.assertEqual(state["started"], ecus)
        self.assertEqual(state["finished"], [[ecu, status] for ecu, status in zip(ecus, expected)])
        self.assertEqual([(s["stageId"], s["exportName"], s["arguments"]) for s in state["stages"]],
                         [("flash_1", "runTarget", [0]), ("flash_2", "runTarget", [1])][:len(ecus)])
        self.assertEqual(state["executed"], [s["stageId"] for s in state["stages"]])
        starts = [c for c in self.requests("TestModuleControl") if c["Parameters"][1] == "start"]
        modules = [] if fault == "compile" else ["Flash_" + ecu for ecu in ecus]
        self.assertEqual([c["Parameters"][0] for c in starts], modules)
        self.assertEqual(len(self.requests("Start")), len(modules))
        self.assertEqual(len(self.requests("Stop")), len(modules))
        self.assertEqual(len(self.requests("UserFileAdd")), len(ecus) * 4)
        self.assertEqual(len(self.requests("TestSetupInsertModule")), len(ecus))
        self.check_reports(state["reports"], modules, fault)
        return state

    def check_reports(self, reports, modules, fault):
        self.progress = [c["reply"]["Result"] for c in self.requests("TestModuleProgress")
                         if c["reply"]["Result"]]
        ready = [p for p in self.progress if p["ReportState"] == "Ready"]
        self.assertEqual(len(reports), len(modules) if fault in (None, "destroy", "case") else 0)
        self.assertEqual(len({p["RunId"] for p in ready}), len(reports))
        for i, report in enumerate(reports):
            snap = ready[i]
            self.assertEqual(self.rows[i]["snapshot"], snap)
            self.assertEqual((report["name"], report["moduleName"], report["number"]),
                             (self.rows[i]["name"], modules[i], i + 1))
            self.assertEqual(report["reportPath"], snap["ReportPath"])
            html = Path(snap["ReportPath"]).read_text(encoding="utf-8")
            self.assertEqual(report["html"], html)
            for token in ("非实机", modules[i], snap["RunId"], snap["Result"], f"{snap['Passed']}/21"):
                self.assertIn(token, html)

    def test_two_ecus_from_real_entry(self):
        self.exercise()
        expected = {p.name: p for files in self.das.expected_sources.values() for p in files.values()}
        self.assertEqual({k: item.source for k, item in self.das.files.entries.items()}, expected)
        for name, path in expected.items():
            self.assertEqual(path.read_bytes(), (self.root / "input" / "stage" / name).read_bytes())
        for script, (before, after) in self.scripts.items():
            self.assertEqual(script.read_text(encoding="utf-8"), before)
            copy = self.project / script.relative_to(self.root / "input")
            self.assertEqual(copy.read_text(encoding="utf-8"), after)
        self.assertEqual(self.das.destroy_pending, 0)
        self.assertEqual([p["Passed"] for p in self.progress if p["ReportState"] == "Ready"], [21, 21])

    def test_open_project_with_measurement_on_stops_before_setup(self):
        self.prepare_fixture()

        def open_running(path):
            result = self.das.open_project(path)
            self.das.running = True
            return result

        self.das.calls["OpenProject"] = open_running
        state = self.bridge()
        self.assertNotIn("error", state)
        self.assertEqual(state["result"]["passed"], 2)
        methods = [c["MethodName"] for c in self.calls]
        self.assertLess(methods.index("Stop"), methods.index("TestSetupOpen"))
        self.assertEqual(methods.count("Stop"), 3)
        self.assertEqual(methods.count("Start"), 2)

    def turn_on_while_waiting_to_compile(self):
        # 文件登记后后台任务才结束。模拟这段时间内测量自动开启，两个 ECU 各触发一次。
        pending = {4, 8}

        def wait_idle(seconds):
            result = self.das.wait_idle(seconds)
            count = len(self.das.files.entries)
            if count in pending:
                pending.remove(count)
                self.das.running = True
            return result

        self.das.calls["BackgroundWaitIdle"] = wait_idle

    def test_measurement_starts_before_each_compile(self):
        self.prepare_fixture()
        self.turn_on_while_waiting_to_compile()
        state = self.bridge()
        self.assertNotIn("error", state)
        self.assertEqual(state["result"]["passed"], 2)
        methods = [c["MethodName"] for c in self.calls]
        self.assertEqual(methods.count("Stop"), 4)
        self.assertEqual(methods.count("TestModuleCompile"), 2)
        self.assertEqual(methods.count("Start"), 2)
        for index, method in enumerate(methods):
            if method == "TestModuleCompile":
                self.assertEqual(methods[index - 8:index], [
                    "Running", "Stop", "Running", "DeviceExperimentDestroyStatus",
                    "DeviceExperimentDestroyStatus", "DeviceExperimentDestroyStatus",
                    "BackgroundWaitIdle", "Running"])
                self.assertIs(self.calls[index - 8]["reply"]["Result"], True)
                self.assertIs(self.calls[index - 1]["reply"]["Result"], False)
        self.assertTrue(self.das.closing and state["released"])

    def test_stop_rejected_before_compile_never_starts_flashing(self):
        self.prepare_fixture()
        self.turn_on_while_waiting_to_compile()

        def stop_rejected():
            self.das.stop()
            return False

        self.das.calls["Stop"] = stop_rejected
        state = self.bridge()
        self.assertIn("拒绝停止测量", state["error"])
        self.assertEqual(len(self.requests("Stop")), 1)
        self.assertFalse(self.requests("TestModuleCompile"))
        self.assertFalse(self.requests("Start"))
        self.assertFalse(self.requests("TestModuleControl"))
        self.assertTrue(self.das.closing and state["released"])

    def test_background_busy_after_open_and_file_import_only_repeats_idle_queries(self):
        self.prepare_fixture()
        waits = {0: 2, 4: 14, 8: 2}

        def busy(seconds):
            count = len(self.das.files.entries)
            if count in waits and waits[count]:
                waits[count] -= 1
                prefix = "RPC invocation failed: " if waits[count] % 2 else ""
                raise ValueError(prefix + "Background tasks are still running: running=1, preparse=1")
            return self.das.wait_idle(seconds)

        self.das.calls["BackgroundWaitIdle"] = busy
        state = self.bridge()
        self.assertNotIn("error", state)
        self.assertEqual(state["result"]["passed"], 2)
        self.assertFalse(any(waits.values()))
        self.assertEqual(len(self.requests("UserFileAdd")), 8)
        self.assertEqual(len(self.requests("TestModuleCompile")), 2)
        self.assertEqual(len(self.requests("TestModuleControl")), 2)
        for i, request in enumerate(self.calls):
            if request["MethodName"] == "BackgroundWaitIdle" and not request["reply"]["Success"]:
                self.assertEqual(self.calls[i + 1]["MethodName"], "BackgroundWaitIdle")

    def test_single_background_rpc_response_can_cross_the_host_30_second_receive_limit(self):
        self.prepare_fixture()
        state = self.bridge(delayed_polls=72)
        self.assertNotIn("error", state)
        self.assertEqual(state["result"]["passed"], 2)
        self.assertIn("已等待 30 秒", state["waitMessage"])
        self.assertEqual(len(self.requests("Start")), 2)
        self.assertEqual(len(self.requests("UserFileAdd")), 8)
        self.assertTrue(all("reply" in c for c in self.requests("BackgroundWaitIdle")))

    def test_background_error_stops_before_configuration(self):
        self.prepare_fixture()

        def failed(_seconds):
            raise ValueError("数据库预解析失败")

        self.das.calls["BackgroundWaitIdle"] = failed
        state = self.bridge()
        self.assertIn("数据库预解析失败", state["error"])
        self.assertEqual(len(self.requests("BackgroundWaitIdle")), 1)
        self.assertFalse(self.requests("TestSetupOpen"))
        self.assertFalse(self.requests("Start"))
        self.assertTrue(self.das.closing and state["released"])

    def prepare_legacy(self, error="RPC invocation failed: Remote method 'UserFileList' not found."):
        self.prepare_fixture()
        source = self.root / "input"
        (source / "Demo.das").write_text(json.dumps({
            "Modules": [{"ModuleName": "Flushfiles", "ModulePath": "Flushfiles"}]
        }), encoding="utf-8")
        original = source / "System" / "Flushfiles"
        original.mkdir(parents=True)
        (original / "flushfiles.data").write_text("[]", encoding="utf-8-sig")
        (original / "user.zip").write_bytes(b"stale")
        self.registry = self.project / "System" / "Flushfiles" / "flushfiles.data"

        def missing():
            raise ValueError(error)

        def start():
            # 模拟旧 SDK 在初始化实验时从工程副本读表，检查实际挂载文件和来源。
            rows = json.loads(self.registry.read_text(encoding="utf-8-sig"))
            for row in rows:
                file = self.registry.parent / "Files" / row["FileName"]
                expected = self.root / "workspace" / "stage" / row["FileName"]
                if (row["IsFolder"] or Path(row["FilePath"]) != expected
                        or file.read_bytes() != expected.read_bytes()):
                    raise ValueError("挂载文件与暂存区不一致")
                self.das.files.add(str(expected))
            self.das.start()

        self.das.calls.update(UserFileList=missing, Start=start)
        return original

    def test_legacy_registration_is_confined_and_verified(self):
        original = self.prepare_legacy()
        state = self.bridge()
        self.assertNotIn("error", state)
        self.assertEqual(state["result"]["passed"], 2)
        self.assertEqual(len(self.requests("UserFileList")), 1)
        self.assertFalse(self.requests("UserFileAdd"))
        self.assertEqual(len(self.das.files.entries), 8)
        self.assertEqual((original / "flushfiles.data").read_text(encoding="utf-8-sig"), "[]")
        self.assertEqual((original / "user.zip").read_bytes(), b"stale")
        self.assertFalse((self.registry.parent / "user.zip").exists())
        self.assertTrue(self.das.closing and state["released"])

    def test_legacy_name_collision_stops_whole_batch(self):
        original = self.prepare_legacy()
        (original / "flushfiles.data").write_text(
            '[{"FileName":"fr_app.HEX","IsFolder":false}]', encoding="utf-8-sig")
        state = self.bridge()
        self.assertIn("FR_App.hex", state["error"])
        self.assertFalse((self.registry.parent / "Files").exists())
        self.assertFalse(self.requests("TestSetupDelete"))
        self.assertFalse(self.requests("Start"))

    def test_legacy_modified_copy_after_compile_stops_measurement(self):
        self.prepare_legacy()

        def compile_and_change(key):
            result = self.das.compile(key)
            (self.registry.parent / "Files" / "FL_App.hex").write_bytes(b"changed")
            return result

        self.das.calls["TestModuleCompile"] = compile_and_change
        state = self.bridge()
        self.assertIn("用户文件内容不一致", state["error"])
        self.assertFalse(self.requests("Start"))
        self.assertTrue(self.das.closing and state["released"])

    def test_sdk_read_failure_never_switches_to_project_registration(self):
        self.prepare_legacy("读取失败")
        state = self.bridge()
        self.assertIn("读取失败", state["error"])
        self.assertFalse((self.registry.parent / "Files").exists())
        self.assertFalse(self.requests("Start"))

    def test_second_ecu_name_collision_blocks_before_first_measurement(self):
        self.prepare_fixture()
        occupied = self.root / "input" / "stage" / "FR_App.hex"
        self.das.files.add(str(occupied))
        state = self.bridge()
        self.assertIn(occupied.name, state["error"])
        self.assertEqual(state["stages"], [])
        self.assertEqual([c["result"] for c in state["result"]["cases"]], ["none", "none"])
        for method in ("UserFileAdd", "TestSetupDelete", "Start", "TestModuleControl"):
            self.assertFalse(self.requests(method))
        self.assertEqual(self.das.files.entries[occupied.name].source, occupied)
        self.assertTrue(self.das.closing and state["released"])
        self.check_artifacts(state, None)

    def test_first_failure_blocks_next_ecu(self):
        for fault in ("compile", "report", "destroy", "run-id", "drop-start"):
            with self.subTest(fault=fault):
                state = self.exercise(fault)
                if fault == "compile":
                    self.assertIn("编译", state["error"])
                elif fault == "report":
                    self.assertEqual(self.progress[-1]["ReportState"], "Failed")
                    self.assertEqual(self.rows[0]["snapshot"], self.progress[-1])
                    self.assertIn("报告", state["error"])
                elif fault == "destroy":
                    self.assertIn("等待销毁时取消", state["error"])
                    self.assertIn("销毁确认超时", state["cleanupError"])
                    self.assertFalse(self.rows[0]["measurementStopped"])
                    self.assertEqual(self.progress[-1]["Result"], "Passed")
                elif fault == "run-id":
                    self.assertNotEqual(self.progress[0]["RunId"], self.progress[1]["RunId"])
                    self.assertEqual(self.rows[0]["snapshot"], self.progress[0])
                    self.assertNotIn("cleanupSnapshot", self.rows[0])
                    self.assertIn("RunId", state["error"])
                else:
                    self.assertNotIn("reply", self.requests("TestModuleControl")[0])
                    self.assertEqual(self.rows[0]["cleanupSnapshot"], self.progress[-1])
                    self.assertEqual(self.das.current.run["Result"], "Stopped")

    def test_second_case_failure_keeps_first_result_and_both_reports(self):
        self.exercise("case", "Flash_FR")
        self.assertEqual(self.progress[-1]["Passed"], 20)


if __name__ == "__main__":
    unittest.main()
