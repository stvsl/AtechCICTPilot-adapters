"""刷写流程契约模拟：不解释工程、不执行 CAPL、不加载 DLL。状态按轮询推进。"""

import os
import re
import tempfile
from dataclasses import dataclass, field
from html import escape
from pathlib import Path
from uuid import uuid4

from user_files import UserFiles, require


FAULTS = ("compile", "case", "report", "destroy", "run-id", "drop-start")
FIELDS = {"cfgDriverHex": ".hex", "cfgDriverRsa": ".rsa", "cfgAppHex": ".hex", "cfgAppRsa": ".rsa"}


@dataclass
class Module:
    name: str
    id: str = field(default_factory=lambda: str(uuid4()))
    active: bool = False
    script: Path | None = None
    dlls: list[Path] = field(default_factory=list)
    cases: list = field(default_factory=list)
    bindings: dict = field(default_factory=dict)
    run: dict | None = None

    def node(self):
        return dict(Id=self.id, Name=self.name, Type="CaplTest", UsingXmlSetting=False,
                    IsActive=self.active, Children=[])


class Das:
    def __init__(self, root, fault=None, at=None):
        self.root = Path(root).resolve(strict=True)
        self.output = Path(tempfile.mkdtemp(prefix="sim-reports-", dir=self.root))
        self.fault, self.at = fault, at
        self.project = None
        self.env = str(uuid4())
        self.modules = {}
        self.files = UserFiles(self.resolve)
        # 测试可提供独立的预期绑定，用于检出“文件存在但串用另一控制器”。
        self.expected_sources = {}
        self.running = self.idle = self.closing = False
        self.destroy_pending = 0
        self.current = None
        self.started = False
        self.calls = {
            "ApplicationStatus": self.status, "OpenProject": self.open_project,
            "ExitApplication": self.exit, "Running": lambda: self.running,
            "TestSetupOpen": lambda: None, "TestSetupTree": self.tree,
            "TestSetupDelete": self.delete, "TestSetupInsertModule": self.insert,
            "TestModuleConfigure": self.configure, "BackgroundWaitIdle": self.wait_idle,
            "TestModuleCompile": self.compile, "TestModuleCases": lambda key: self.modules[key].cases,
            "TestModuleSetCaseActive": self.select_cases, "TestSetupSetActive": self.select,
            "Start": self.start, "Stop": self.stop, "DeviceExperimentDestroyStatus": self.destroy,
            "TestModuleControl": self.control, "TestModuleProgress": self.progress,
            "UserFileList": self.files.list, "UserFileAdd": self.files.add,
            "UserFileReload": lambda path: self.files.sync(path, force=True),
            "UserFileSync": self.files.sync, "UserFileSyncAll": self.files.sync_all,
            "UserFileCreateFolder": self.files.create, "UserFileRenameFolder": self.files.rename,
            "UserFileDelete": self.files.delete,
        }

    def call(self, method, args):
        require(not self.closing, "模拟器已退出")
        require(isinstance(method, str) and method in self.calls, "不支持的模拟方法")
        require(isinstance(args, list), "Parameters 必须是数组")
        if method not in ("ApplicationStatus", "Running", "OpenProject", "ExitApplication"):
            require(self.project, "尚未打开工程")
        if method in ("TestSetupDelete", "TestSetupInsertModule", "TestModuleConfigure",
                      "TestModuleCompile", "TestSetupSetActive", "TestModuleSetCaseActive",
                      "UserFileSync", "UserFileSyncAll", "OpenProject", "Start"):
            require(not self.running and not self.destroy_pending, "测量未停止或尚未确认实验销毁")
        return self.calls[method](*args)

    def inject(self, kind, name):
        return self.fault == kind and self.at in (None, name)

    def resolve(self, value, suffix=None):
        require(isinstance(value, str) and value.strip(), "文件路径无效")
        value = value.replace("\\", "/")
        require(not value.startswith("//"), "不允许网络路径")
        base = self.project.parent if self.project else self.root
        path = (base / value).resolve()
        require(path.is_relative_to(self.root), "路径越出模拟目录")
        require(path.is_file(), "找不到模拟文件：" + path.name)
        require(not suffix or path.suffix.lower() == suffix, "文件类型不符")
        return path

    def status(self):
        return dict(ProcessId=os.getpid(), Ready=True, FrameworkVersion="SIMULATED")

    def exit(self):
        require(not self.running, "退出前请停止测量")
        self.closing = True
        return dict(ProcessId=os.getpid(), Closing=True)

    def open_project(self, path):
        require(not self.project, "模拟器每次启动只接受一个任务工程")
        self.project = self.resolve(path, ".das")
        # 每次都带一个旧模块，避免仅测到空工程分支。
        self.insert(self.env, "Flash_Old")
        return True

    def tree(self):
        return [dict(Id=self.env, Name="Test Environment", Type="Folder", UsingXmlSetting=False,
                     IsActive=any(m.active for m in self.modules.values()),
                     Children=[m.node() for m in self.modules.values()])]

    def delete(self, key):
        require(key in self.modules, "仅支持按 ID 删除测试模块")
        del self.modules[key]

    def insert(self, parent, name, xml=False):
        require(parent == self.env and xml is False, "需要已有环境 ID 和普通 CAPL 模块")
        require(re.fullmatch(r"[A-Za-z0-9_-]+", name), "模拟模块名只接受英文、数字、下划线和连字符")
        require(all(m.name.casefold() != name.casefold() for m in self.modules.values()), "模块重名")
        module = Module(name)
        self.modules[module.id] = module
        return module.id

    def configure(self, key, script, dlls, create=False):
        module = self.modules[key]
        require(isinstance(dlls, list) and create is False, "需要 DLL 列表及现有脚本")
        components = [self.resolve(path, ".dll") for path in dlls]
        module.script = self.resolve(script, ".can")
        module.dlls = list(dict.fromkeys(module.dlls + components))
        module.cases.clear()
        self.idle = False

    def wait_idle(self, timeout):
        require(0 < timeout <= 900, "等待时限无效")
        self.idle = True
        return dict(Idle=True, RunningCount=0, PreparseCount=0)

    def compile(self, key):
        m = self.modules[key]
        require(self.idle and m.script and m.dlls, "请先配置脚本、DLL 并等待后台空闲")
        m.cases.clear()
        require(self.resolve(str(m.script)).stat().st_size <= 4 * 1024 * 1024, "模拟脚本超过 4 MiB")
        text = m.script.read_text(encoding="utf-8-sig")
        text = re.sub(r"/\*.*?\*/|//[^\n]*", "", text, flags=re.S)
        names = re.findall(r"(?m)^\s*testcase\s+(\w+)\s*\(", text)
        errors = []
        if not names or self.inject("compile", m.name):
            errors.append("模拟编译失败或没有可识别的用例")
        m.bindings.clear()
        for field_name, suffix in FIELDS.items():
            pattern = rf'\bchar\s+{field_name}\s*\[\s*\d*\s*\]\s*=\s*"([^"\n]+)"\s*;'
            values = re.findall(pattern, text)
            if len(values) != 1 or re.search(r"[/\\:]", values[0]) or not values[0].lower().endswith(suffix):
                errors.append(field_name + " 必须唯一且为纯文件名")
            else:
                m.bindings[field_name] = values[0]
        if errors:
            return dict(Success=False, NodeId=key, Diagnostics=errors, Artifact=None)
        artifact = self.output / (str(uuid4()) + ".simulated.txt")
        artifact.write_text("SIMULATION ONLY\n" + "\n".join(names), encoding="utf-8")
        m.cases = [dict(Path=str(i), Name=name, IsActive=False, IsEnable=True, Children=[])
                   for i, name in enumerate(names)]
        return dict(Success=True, NodeId=key, Diagnostics=[], Artifact=str(artifact))

    def select_cases(self, key, path, active):
        cases = [c for c in self.modules[key].cases if path in ("", c["Path"])]
        require(cases and type(active) is bool, "用例路径或勾选参数无效")
        for case in cases:
            case["IsActive"] = active

    def select(self, key, active):
        require(type(active) is bool, "勾选状态必须为布尔值")
        for m in self.modules.values() if key == self.env else [self.modules[key]]:
            m.active = active

    def start(self):
        selected = [m for m in self.modules.values() if m.active]
        require(len(selected) == 1, "刷写测量必须且只能选择一个模块")
        m = selected[0]
        require(m.cases and all(c["IsActive"] for c in m.cases), "必须编译并全选刷写用例")
        self.current, self.running, self.started = m, True, False

    def stop(self):
        if self.running:
            if self.started and not self.current.run["IsFinal"]:
                self.control(self.current.name, "stop", 20)
            self.running = False
            self.destroy_pending = 3

    def destroy(self):
        if self.running or (self.destroy_pending and self.current and self.inject("destroy", self.current.name)):
            return dict(State="Present", Detail="模拟实验未销毁")
        if self.destroy_pending:
            self.destroy_pending -= 1
        return dict(State="Present" if self.destroy_pending == 2 else "Destroyed", Detail="")

    def control(self, name, command, timeout=20):
        m = self.current
        require(self.running and name == m.name and 0 < timeout <= 300, "模块、测量或时限不符")
        if command == "start":
            require(not self.started, "同一测量不能重复启动刷写")
            for role, filename in m.bindings.items():
                item = self.files.entries.get(self.files.lookup(filename))
                require(item, "用户文件未登记：" + filename)
                if name in self.expected_sources:
                    require(item.source == self.expected_sources[name][role], name + " 文件绑定错误：" + role)
            self.started = True
            m.run = dict(RunId=str(uuid4()), State="Running", CurrentTestCase=m.cases[0]["Name"],
                         Executed=0, Total=len(m.cases), Passed=0, Failed=0, IsFinal=False,
                         Result=None, EndReason=None, ReportState="None", ReportPath=None)
            return
        run = m.run
        require(self.started and not run["IsFinal"], "模块未运行")
        if command == "stop":
            run.update(State="Stopped", Result="Stopped", IsFinal=True, EndReason="Stopped",
                       CurrentTestCase=None, ReportState="Unavailable")
        elif command == "pause" and run["State"] == "Running":
            run["State"] = "Paused"
        elif command == "resume" and run["State"] == "Paused":
            run["State"] = "Running"
        else:
            raise ValueError("不支持的模块状态转换")

    def progress(self, name):
        m = next((v for v in self.modules.values() if v.name == name), None)
        require(m, "找不到模块名称")
        run = m.run
        if not run:
            return None
        if run["State"] == "Running":
            if run["Executed"] == 1 and self.inject("run-id", name):
                run["RunId"] = str(uuid4())
            run["Executed"] += 1
            if run["Executed"] == run["Total"]:
                failed = int(self.inject("case", name))
                run.update(IsFinal=True, State="Stopped", Result="Failed" if failed else "Passed",
                           Failed=failed, EndReason="Completed", CurrentTestCase=None, ReportState="Generating")
            else:
                run["CurrentTestCase"] = m.cases[run["Executed"]]["Name"]
            run["Passed"] = run["Executed"] - run["Failed"]
        elif run["ReportState"] == "Generating":
            if self.inject("report", name):
                run["ReportState"] = "Failed"
            else:
                path = self.output / (run["RunId"] + ".html")
                path.write_text('<meta charset="utf-8"><title>模拟报告</title><h1>模拟执行 · 非实机刷写</h1>'
                                f'<p>{escape(name)} · {run["RunId"]}</p><p>{run["Result"]} · '
                                f'{run["Passed"]}/{run["Total"]}</p>', encoding="utf-8")
                run.update(ReportState="Ready", ReportPath=str(path))
        return run.copy()
