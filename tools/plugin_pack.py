#!/usr/bin/env python3
"""插件仓库内置的纯标准库打包器。

设计要点：
1. 只依赖 Python 标准库：不调 Qt 的 C++ json_tool，也不依赖 Rust 工具链，
   插件仓库单独 checkout 后即可直接出包。
2. 确定性优先：同一份输入必须得到逐字节相同的 .cictplugin，
   否则版本号与内容摘要的对应关系不成立。
3. 版本身份沿用「基础版本_四位轮次」：账本记录每个轮次的内容摘要，
   内容变化才消耗新轮次；产物名是 <PackageId>-<基础版本_轮次>.cictplugin。
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import shutil
from pathlib import Path
import re
import sys
import tempfile
import time
import zipfile


class PackError(Exception):
    """打包失败的闭合分类；调用方按 category 映射退出码。"""

    def __init__(self, category: str, message: str, line: int | None = None):
        self.category = category
        self.message = message
        self.line = line
        super().__init__(f"line {line}: {message}" if line else message)


def syntax(line: int, message: str) -> PackError:
    return PackError("syntax", message, line)


def contract(message: str) -> PackError:
    return PackError("contract", message)


MANIFEST_ENTRY = "PackageInfo.json"
WORKFLOW_ENTRY = "workflow.json"
CHANGELOG_ENTRY = "CHANGELOG.md"
DSL_ENTRY = "StepConfig.groovy"
LEDGER_ENTRY = "plugin_version_status.md"
ARCHIVE_BYTES_LIMIT = 256 * 1024 * 1024
DSL_BYTES_LIMIT = 1024 * 1024

# 只在本地产出、不分发到包内的名字（按末级文件名判定，与 Rust 实现一致）。
SOURCE_ONLY = {".cict-debug.json", DSL_ENTRY, "debug-map.json", WORKFLOW_ENTRY}
# 构建产物与本地调试配置：不参与内容摘要，重跑不应推进轮次。
GENERATED_ONLY = {".cict-debug.json", "debug-map.json", WORKFLOW_ENTRY}

SAFE_COMPONENT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
BASE_VERSION = re.compile(r"^[0-9]+[.][0-9]+[.][0-9]+(?:-[0-9A-Za-z.-]+)?$")


def checksum(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def is_identifier(value: str, script: bool = False) -> bool:
    """脚本标识符与路径组件共用一套字符规则，与 Rust 侧 identifier() 对齐。"""
    if not isinstance(value, str) or not value or len(value) > 128:
        return False
    head = value[0]
    if script:
        if not (head.isascii() and (head.isalpha() or head == "_")):
            return False
        return all(c.isascii() and (c.isalnum() or c == "_") for c in value)
    if not (head.isascii() and head.isalnum()):
        return False
    return all(c.isascii() and (c.isalnum() or c in "_.-") for c in value)


def is_safe_path(value: str) -> bool:
    """拒绝上级目录、反斜杠、盘符、控制字符与 Windows 保留名。"""
    if not isinstance(value, str) or not value:
        return False
    if any(c in value for c in ("\\", ":", chr(0))):
        return False
    for part in value.split("/"):
        if not part or part in (".", ".."):
            return False
        if part.endswith((".", " ")):
            return False
        if any(ord(c) < 32 or c in '<>"|?*' for c in part):
            return False
        stem = part.split(".")[0].upper()
        if stem in ("CON", "PRN", "AUX", "NUL"):
            return False
        if len(stem) == 4 and stem[:3] in ("COM", "LPT") and stem[3] in "123456789":
            return False
    return True


def snake_case(value: str) -> str:
    out: list[str] = []
    for ch in value:
        if ch.isupper():
            if out and out[-1] != "_":
                out.append("_")
            out.append(ch.lower())
        else:
            out.append(ch)
    return "".join(out)

# ---------------------------------------------------------------------------
# 受限 DSL：只认 stage/steps/timeout/post always 与 runjs/runpy 调用。
# 不执行 Groovy，不支持任意表达式；未知语法显式报错，不建立空工作流。
# ---------------------------------------------------------------------------


class Token:
    __slots__ = ("kind", "value", "line")

    def __init__(self, kind: str, value, line: int):
        self.kind = kind
        self.value = value
        self.line = line

    def __repr__(self) -> str:
        return f"Token({self.kind}, {self.value!r}, {self.line})"


def tokenize(source: str) -> list[Token]:
    tokens: list[Token] = []
    index = 0
    line = 1
    size = len(source)
    escapes = {"n": chr(10), "t": chr(9), "r": chr(13), '"': '"', "\\": "\\"}
    while index < size:
        ch = source[index]
        index += 1
        if ch == chr(10):
            line += 1
        elif ch in (" ", chr(9), chr(13)):
            continue
        elif ch == "/":
            if index < size and source[index] == "/":
                index += 1
                while index < size and source[index] != chr(10):
                    index += 1
            elif index < size and source[index] == "*":
                index += 1
                previous = ""
                closed = False
                while index < size:
                    c = source[index]
                    index += 1
                    if c == chr(10):
                        line += 1
                    if previous == "*" and c == "/":
                        closed = True
                        break
                    previous = c
                if not closed:
                    raise syntax(line, "unterminated block comment")
            else:
                raise syntax(line, "unexpected character /")
        elif ch == '"':
            value = []
            closed = False
            while index < size:
                c = source[index]
                index += 1
                if c == '"':
                    closed = True
                    break
                if c == chr(10):
                    raise syntax(line, "unterminated string")
                if c == "\\":
                    if index >= size:
                        raise syntax(line, "unterminated string")
                    escaped = source[index]
                    index += 1
                    if escaped not in escapes:
                        raise syntax(line, "invalid string escape")
                    value.append(escapes[escaped])
                    continue
                value.append(c)
            if not closed:
                raise syntax(line, "unterminated string")
            tokens.append(Token("string", "".join(value), line))
        elif "0" <= ch <= "9":
            digits = [ch]
            while index < size and "0" <= source[index] <= "9":
                digits.append(source[index])
                index += 1
            tokens.append(Token("number", int("".join(digits)), line))
        elif ch.isalpha() or ch == "_":
            word = [ch]
            while index < size and (source[index].isalnum() or source[index] == "_"):
                word.append(source[index])
                index += 1
            tokens.append(Token("ident", "".join(word), line))
        elif ch in "{}()[],.":
            tokens.append(Token("symbol", ch, line))
        else:
            raise syntax(line, f"unexpected character {ch!r}")
        if len(tokens) > 262144:
            raise PackError("limit", "dsl_tokens")
    return tokens

class Parser:
    def __init__(self, tokens: list[Token]):
        self.tokens = tokens
        self.position = 0

    def take(self) -> Token:
        if self.position >= len(self.tokens):
            last = self.tokens[-1].line if self.tokens else 1
            raise syntax(last, "unexpected end of file")
        token = self.tokens[self.position]
        self.position += 1
        return token

    def at(self, ch: str) -> bool:
        return (
            self.position < len(self.tokens)
            and self.tokens[self.position].kind == "symbol"
            and self.tokens[self.position].value == ch
        )

    def symbol(self, ch: str) -> None:
        token = self.take()
        if token.kind != "symbol" or token.value != ch:
            raise syntax(token.line, f"expected {ch!r}")

    def ident(self) -> tuple[str, int]:
        token = self.take()
        if token.kind != "ident":
            raise syntax(token.line, "expected identifier")
        return token.value, token.line

    def text(self) -> str:
        token = self.take()
        if token.kind != "string":
            raise syntax(token.line, "expected string")
        return token.value

    def call(self) -> dict:
        runner, line = self.ident()
        if runner not in ("runjs", "runpy"):
            raise syntax(line, f"unsupported step {runner}")
        self.symbol("(")
        module = self.text()
        self.symbol(",")
        export = self.text()
        arguments = []
        while self.at(","):
            self.symbol(",")
            token = self.take()
            if token.kind in ("string", "number"):
                arguments.append({"Source": "literal", "Value": token.value})
            elif token.kind == "ident" and token.value == "env":
                self.symbol(".")
                key, key_line = self.ident()
                if not is_identifier(key, script=False):
                    raise syntax(key_line, "invalid env name")
                arguments.append({"Source": "requirement", "Key": key})
            else:
                raise syntax(token.line, "unsupported argument")
        self.symbol(")")
        return {"runner": runner, "module": module, "export": export,
                "arguments": arguments, "line": line}

    def stage(self) -> dict:
        word, line = self.ident()
        if word != "stage":
            raise syntax(line, "expected stage")
        self.symbol("(")
        name = self.text()
        self.symbol(")")
        if not name.strip():
            raise syntax(line, "stage name must not be empty")
        self.symbol("{")
        timeout = None
        calls = []
        while not self.at("}"):
            word, line = self.ident()
            if word == "timeout":
                if timeout is not None:
                    raise syntax(line, "duplicate timeout")
                self.symbol("(")
                token = self.take()
                if token.kind != "number":
                    raise syntax(token.line, "expected nonnegative integer timeout")
                if token.value == 0 or token.value > 2147483647:
                    raise syntax(token.line, "timeout must be positive int32")
                timeout = token.value
                self.symbol(")")
            elif word == "steps":
                self.symbol("{")
                while not self.at("}"):
                    calls.append(self.call())
                    if len(calls) > 1:
                        raise syntax(line, "stage must contain exactly one step")
                self.symbol("}")
            else:
                raise syntax(line, f"unsupported statement {word}")
        self.symbol("}")
        if timeout is None:
            raise syntax(line, "stage requires timeout(...)")
        if len(calls) != 1:
            raise syntax(line, "stage must contain exactly one step")
        return {"name": name, "timeout": timeout, "call": calls[0]}

    def parse(self) -> tuple[list[dict], list[dict]]:
        stages = None
        cleanup = None
        while self.position < len(self.tokens):
            word, line = self.ident()
            if word == "stages":
                if stages is not None:
                    raise syntax(line, "duplicate stages block")
                self.symbol("{")
                values = []
                while not self.at("}"):
                    values.append(self.stage())
                    if len(values) > 1000:
                        raise PackError("limit", "stages")
                self.symbol("}")
                stages = values
            elif word == "post":
                if cleanup is not None:
                    raise syntax(line, "duplicate post block")
                self.symbol("{")
                values = []
                while not self.at("}"):
                    word, line = self.ident()
                    if word != "always":
                        raise syntax(line, "post only supports always blocks")
                    self.symbol("{")
                    while not self.at("}"):
                        named = (self.position < len(self.tokens)
                                 and self.tokens[self.position].kind == "ident"
                                 and self.tokens[self.position].value == "stage")
                        if named:
                            values.append(self.stage())
                        else:
                            values.append({"name": "清理", "timeout": 60000,
                                           "call": self.call()})
                        if len(values) > 100:
                            raise PackError("limit", "cleanup")
                    self.symbol("}")
                self.symbol("}")
                cleanup = values
            else:
                raise syntax(line, f"unsupported statement {word}")
        if stages is None:
            raise syntax(1, "workflow requires a stages block")
        return stages, cleanup or []

def compile_workflow(source: str, language: str) -> dict:
    """把受限 DSL 编译成 workflow.json 的 Python 字典（键序与 Rust 实现一致）。"""
    if len(source.encode("utf-8")) > DSL_BYTES_LIMIT:
        raise PackError("limit", "dsl_bytes")
    stages, cleanup = Parser(tokenize(source)).parse()
    if not stages:
        raise contract("Stages requires at least one stage")
    if language not in ("javascript", "python"):
        raise contract(f"unsupported runtime language: {language}")
    runner, suffix = ("runjs", ".js") if language == "javascript" else ("runpy", ".py")
    normal_count = len(stages)
    ordered = stages + cleanup
    ids: set[str] = set()
    entry = None
    compiled = []
    for stage in ordered:
        call = stage["call"]
        if call["runner"] != runner:
            raise syntax(call["line"], f"Runtime.Language requires {runner}")
        module = call["module"]
        if not is_safe_path(module) or not module.lower().endswith(suffix):
            raise syntax(call["line"], "unsafe module or invalid language suffix")
        if entry is not None and entry != module:
            raise syntax(call["line"], "entry module mismatch")
        entry = module
        export = call["export"]
        if not is_identifier(export, script=True):
            raise syntax(call["line"], "export is not a script identifier")
        base = snake_case(export)
        stage_id = base
        number = 2
        while stage_id in ids:
            stage_id = f"{base}_{number}"
            number += 1
        ids.add(stage_id)
        value = {"StageId": stage_id, "Name": stage["name"],
                 "Export": export, "TimeoutMs": stage["timeout"]}
        if call["arguments"]:
            value["Arguments"] = call["arguments"]
        compiled.append(value)
    cleanup_values = compiled[normal_count:]
    del compiled[normal_count:]
    value = {"SchemaVersion": "1.0", "EntryModule": entry, "Stages": compiled}
    if cleanup_values:
        value["Cleanup"] = cleanup_values
    return value


def json_bytes(value) -> bytes:
    """生成与既有包一致的 JSON 文本：4 空格缩进、保留中文、末尾换行。"""
    return (json.dumps(value, ensure_ascii=False, indent=4) + chr(10)).encode("utf-8")


def parse_manifest(raw: bytes) -> dict:
    try:
        manifest = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise contract(f"PackageInfo.json is not valid UTF-8 JSON: {error}") from error
    if not isinstance(manifest, dict):
        raise contract("PackageInfo.json must be a JSON object")
    if manifest.get("ManifestVersion") != 2:
        raise contract("ManifestVersion must be 2")
    package_id = manifest.get("PackageId")
    if not isinstance(package_id, str) or not SAFE_COMPONENT.fullmatch(package_id):
        raise contract("PackageId must be a safe package component")
    package_version = manifest.get("PackageVersion")
    if not isinstance(package_version, str) or not BASE_VERSION.fullmatch(package_version):
        raise contract("PackageVersion must be a base version such as 1.0.0")
    runtime = manifest.get("Runtime")
    if not isinstance(runtime, dict):
        raise contract("Runtime must be an object")
    language = runtime.get("Language")
    if language not in ("javascript", "python"):
        raise contract("Runtime.Language must be javascript or python")
    if runtime.get("ApiVersion") != "1.0":
        raise contract("Runtime.ApiVersion must be 1.0")
    permissions = manifest.get("Permissions")
    if not isinstance(permissions, dict):
        raise contract("Permissions must be an object")
    return manifest

def distributed(name: str) -> bool:
    """判断条目是否进入分发包；生成物与调试专用文件只在源目录保留。"""
    parts = name.split("/")
    return (parts[0] != ".git"
            and "__pycache__" not in parts
            and not name.lower().endswith(".pyc")
            and parts[-1] not in SOURCE_ONLY)


def snapshot(source: Path) -> dict[str, bytes]:
    """有界源码快照：拒绝符号链接、非普通文件与不安全路径。"""
    root = source.resolve()
    if not root.is_dir():
        raise PackError("io", f"plugin source is not a directory: {root}")
    files: dict[str, bytes] = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise contract(f"plugin input must not be a symbolic link: {path}")
        if not path.is_file():
            continue
        relative = path.relative_to(root).as_posix()
        parts = relative.split("/")
        # 本地调试配置与已生成的产物既不进包，也不参与内容摘要：它们变化不消耗轮次。
        # DSL 源文件不在此列——它是构建输入，但要由 distributed() 挡在分发包之外。
        if (parts[0] == ".git" or "__pycache__" in parts
                or relative.lower().endswith(".pyc")
                or parts[-1] in GENERATED_ONLY):
            continue
        files[relative] = path.read_bytes()
    return files


def content_fingerprint(files: dict[str, bytes]) -> str:
    """内容摘要：既有插件文件，也有编译器与契约快照。

    与 Qt 版 tools/plugin_package_version.py 一致：编译器或 schema 变化同样要推进轮次，
    否则同一个轮次会对应两份不同的构建结果。这里用本脚本自己的源码代替 Qt 那三个
    Python 工具，并以"adapter/"、"tools/" 前缀区分两类输入。
    """
    digest = hashlib.sha256()
    entries: list[tuple[str, bytes]] = [("adapter/" + name, data)
                                        for name, data in files.items()]
    tools = Path(__file__).resolve().parent
    for name in ("plugin_pack.py",):
        path = tools / name
        if path.is_file():
            entries.append(("tools/" + name, path.read_bytes()))
    for name, data in sorted(entries):
        digest.update(name.encode("utf-8") + b"\0")
        digest.update(hashlib.sha256(data).digest())
    return digest.hexdigest()


def archive_bytes(files: dict[str, bytes]) -> bytes:
    """确定性 ZIP：Stored、固定时间戳、0644、Unix 系统标记。"""
    import io

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as bundle:
        for name in sorted(files):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_STORED
            info.create_system = 3
            info.external_attr = 0o644 << 16
            bundle.writestr(info, files[name])
    data = buffer.getvalue()
    if len(data) > ARCHIVE_BYTES_LIMIT:
        raise PackError("limit", "archive_bytes")
    return data


def changelog_check(text: str, package_version: str) -> None:
    """CHANGELOG.md 必须存在，且至少记录当前基础版本。"""
    if not text.strip():
        raise contract("CHANGELOG.md is empty")
    if not text.lstrip().startswith("#"):
        raise contract("CHANGELOG.md must start with a Markdown heading")
    if package_version not in text:
        raise contract(f"CHANGELOG.md has no entry for version {package_version}")



# 与 Qt 版 tools/plugin_package_version.py 完全一致的跨进程锁：
# 同一账本被 CMake、适配器工作台和本脚本同时使用时必须互斥。
@contextlib.contextmanager
def status_lock(path: Path, timeout: float = 60.0):
    """锁由内核持有，进程退出自动释放；稳定锁文件不保存任何版本状态。"""
    path = path.absolute()
    if not path.parent.is_dir():
        raise PackError("version", f"version status parent directory does not exist: {path.parent}")
    key = os.path.normcase(str(path.resolve())).encode("utf-8")
    lock_path = Path(tempfile.gettempdir()) / (
        "atech-plugin-version-" + hashlib.sha256(key).hexdigest() + ".lock")
    deadline = time.monotonic() + timeout
    with lock_path.open("a+b") as stream:
        if os.name == "nt":
            import msvcrt

            def acquire():
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)

            def release():
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            def acquire():
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

            def release():
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
        while True:
            try:
                acquire()
                break
            except OSError as error:
                if time.monotonic() >= deadline:
                    raise PackError("version", f"timed out locking version status: {path}") from error
                time.sleep(0.05)
        try:
            yield
        finally:
            release()
LEDGER_PREFIX = """# 插件构建版本状态

本文件是插件构建轮次的唯一持久状态，请与插件源码一起审查和保存。
完整版本为 `基础版本_四位轮次`；每个 PackageId + 基础版本从 0001 独立递增，
最大 9999。仅成功打包后更新状态；无变化构建保持版本及本文件字节不变。
不要删除历史或手工重置轮次；损坏状态会使构建明确失败。
以下 JSON 由 `tools/plugin_pack.py` 在跨进程锁内原子更新。

```json
"""
LEDGER_SUFFIX = chr(10) + "```" + chr(10)
MAX_BUILD_NUMBER = 9999


def format_version(base_version: str, build_number: int) -> str:
    return f"{base_version}_{build_number:04d}"


def parse_build_version(value: str) -> tuple[str, int]:
    """把 `base_0001` 拆成基础版本与轮次；格式不符直接拒绝。"""
    base, _, number = value.rpartition("_")
    if not base or len(number) != 4 or not number.isdigit():
        raise PackError("version", f"invalid build version: {value}")
    return base, int(number)


def load_ledger(path: Path) -> dict:
    if not path.is_file():
        raise PackError("version", f"version ledger is missing: {path}")
    text = path.read_text(encoding="utf-8")
    if not text.strip():
        # 与 Qt 版一致：空账本按空历史开始，首次构建写第 0001 轮。
        return {"schema_version": 1, "builds": []}
    if text.count("```") != 2:
        raise PackError("version", "version ledger requires exactly one fenced JSON block")
    start = text.find("```json\n")
    if start < 0:
        raise PackError("version", "version ledger is missing its JSON fence")
    body = text[start + len("```json") + 1:]
    end = body.find(chr(10) + "```")
    if end < 0:
        raise PackError("version", "version ledger is missing its closing fence")
    try:
        data = json.loads(body[:end])
    except json.JSONDecodeError as error:
        raise PackError("version", f"version ledger JSON is invalid: {error}") from error
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise PackError("version", "version ledger requires schema_version=1")
    if set(data) != {"schema_version", "builds"} or not isinstance(data["builds"], list):
        raise PackError("version", "version ledger requires schema_version=1 and builds array")
    latest: dict[tuple[str, str], tuple[int, str]] = {}
    fields = {"package_id", "base_version", "build_number", "content_sha256"}
    for record in data["builds"]:
        if not isinstance(record, dict) or set(record) != fields:
            raise PackError("version", "invalid build record fields in version ledger")
        package_id = record["package_id"]
        if not isinstance(package_id, str) or not SAFE_COMPONENT.fullmatch(package_id):
            raise PackError("version", "invalid package_id in version ledger")
        base_version = record["base_version"]
        if not isinstance(base_version, str) or not BASE_VERSION.fullmatch(base_version):
            raise PackError("version", "invalid base_version in version ledger")
        number = record["build_number"]
        if not isinstance(number, int) or not 1 <= number <= MAX_BUILD_NUMBER:
            raise PackError("version", "build_number must be in 0001..9999")
        digest = record["content_sha256"]
        if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise PackError("version", "content_sha256 must be 64 lowercase hex characters")
        key = (package_id, base_version)
        previous = latest.get(key)
        expected = 1 if previous is None else previous[0] + 1
        if number != expected:
            raise PackError("version", "build numbers must be consecutive from 0001")
        if previous is not None and previous[1] == digest:
            raise PackError("version", "unchanged content must not consume a build number")
        latest[key] = (number, digest)
    return data


def save_ledger(path: Path, data: dict) -> None:
    body = json.dumps(data, ensure_ascii=False, indent=2)
    text = LEDGER_PREFIX + body + LEDGER_SUFFIX
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8")
    temporary.replace(path)


def ledger_records(data: dict, package_id: str, base_version: str) -> list[dict]:
    return [record for record in data["builds"]
            if record["package_id"] == package_id and record["base_version"] == base_version]


def resolve_version(source: Path, ledger: dict, policy: str, expected: str | None) -> dict:
    """按内容摘要与轮次策略决定本次完整版本；不写盘。

    advance：内容变化才消耗新轮次；keep：沿用当前轮次并改写其摘要。
    """
    files = snapshot(source)
    manifest_raw = files.get(MANIFEST_ENTRY)
    if manifest_raw is None:
        raise contract(f"plugin source is missing {MANIFEST_ENTRY}")
    manifest = parse_manifest(manifest_raw)
    package_id = manifest["PackageId"]
    base_version = manifest["PackageVersion"]
    fingerprint = content_fingerprint(files)
    records = ledger_records(ledger, package_id, base_version)
    previous = records[-1] if records else None
    changed = previous is None or previous["content_sha256"] != fingerprint
    prior = 0 if previous is None else previous["build_number"]
    if not changed or policy == "keep":
        number = prior if prior else 1
    else:
        number = prior + 1
    if number > MAX_BUILD_NUMBER:
        raise PackError("version", f"build number must be in 0001..{MAX_BUILD_NUMBER}")
    version = format_version(base_version, number)
    if expected and expected != version:
        raise PackError("version", f"version preview is stale: current {version}, expected {expected}")
    return {"package_id": package_id, "base_version": base_version,
            "build_number": number, "package_version": version,
            "language": manifest["Runtime"]["Language"],
            "content_sha256": fingerprint, "changed": changed,
            "files": files, "manifest": manifest, "previous": previous}


def changelog_text(files: dict[str, bytes], base_version: str) -> str:
    raw = files.get(CHANGELOG_ENTRY)
    if raw is None:
        raise contract("plugin is missing CHANGELOG.md")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        raise contract(f"CHANGELOG.md is not valid UTF-8: {error}") from error
    changelog_check(text, base_version)
    return text



def receipt_document(package_id: str, package_version: str, archive: Path) -> dict:
    """与 Qt 版 tools/compile_plugin.py 相同的回执字段与绝对归档路径。"""
    return {"package_id": package_id, "package_version": package_version,
            "archive": str(archive.resolve())}




def prune_stale_outputs(output_root: Path, package_id: str, keep_version: str) -> None:
    """删除同插件旧识别码的压缩包；展开目录由本次打包直接替换。"""
    plugins_root = output_root / "plugins"
    if plugins_root.is_symlink() or (plugins_root.exists() and not plugins_root.is_dir()):
        raise contract("compiler plugins output must be a regular directory")
    keep_archive = f"{package_id}-{keep_version}.cictplugin"
    if plugins_root.is_dir():
        for entry in sorted(plugins_root.iterdir()):
            name = entry.name
            if (name.startswith(f"{package_id}-") and name.endswith(".cictplugin")
                    and name != keep_archive and entry.is_file()):
                entry.unlink()
def write_receipt(path: Path, document: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2) + chr(10),
                    encoding="utf-8")


def outputs_current(report: dict, files: dict[str, bytes], payload: dict[str, bytes],
                    data: bytes) -> bool:
    """--if-needed 判定：归档与展开目录都已完整且与当前内容一致才复用。"""
    archive = Path(report["archive"])
    if not archive.is_file() or checksum(archive.read_bytes()) != checksum(data):
        return False
    # 展开的 workflow.json 与归档同样属于分发产物，缺失时要按同轮次补回。
    workflow = Path(report["workflow_path"])
    if not workflow.is_file() or workflow.read_bytes() != payload[WORKFLOW_ENTRY]:
        return False
    expanded = archive.parent / report["package_id"] / MANIFEST_ENTRY
    if not expanded.is_file() or expanded.read_bytes() != payload[MANIFEST_ENTRY]:
        return False
    # 回执缺失或指向别处时按同轮次重建：安装步骤只认当前成功构建的回执。
    receipt = Path(report["archive_receipt"])
    if not receipt.is_file():
        return False
    try:
        recorded = json.loads(receipt.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    return (recorded.get("package_id") == report["package_id"]
            and recorded.get("package_version") == report["package_version"]
            and Path(str(recorded.get("archive"))) == archive.resolve())


def build(source: Path, output_root: Path, ledger_path: Path, *, dry_run: bool = False,
          force: bool = False, policy: str = "advance", expected: str | None = None,
          if_needed: bool = False) -> dict:
    """打包一次：与 Qt 版相同的目录布局与回执，账本在成功后才推进。"""
    source = source.resolve()
    output_root = output_root.resolve()
    ledger_path = ledger_path.resolve()
    if output_root.is_relative_to(source) or ledger_path.is_relative_to(source):
        raise contract("build output and version ledger must stay outside the plugin source")
    with status_lock(ledger_path):
        ledger = load_ledger(ledger_path)
        current = resolve_version(source, ledger, policy, expected)
        package_id = current["package_id"]
        base_version = current["base_version"]
        package_version = current["package_version"]
        files = current["files"]
        changelog_text(files, base_version)
        dsl_raw = files.get(DSL_ENTRY)
        if dsl_raw is None:
            raise contract(f"plugin source is missing {DSL_ENTRY}")
        try:
            dsl_text = dsl_raw.decode("utf-8")
        except UnicodeDecodeError as error:
            raise contract(f"{DSL_ENTRY} is not valid UTF-8: {error}") from error
        workflow = compile_workflow(dsl_text, current["language"])
        payload = {name: data for name, data in files.items() if distributed(name)}
        payload[WORKFLOW_ENTRY] = json_bytes(workflow)
        # 与 Qt 版一致：包内清单写完整版本，宿主按 基础版本_轮次 读取。
        payload[MANIFEST_ENTRY] = json_bytes({**current["manifest"],
                                              "PackageVersion": package_version})
        data = archive_bytes(payload)
        generated = output_root / "generated" / package_id
        plugins = output_root / "plugins"
        report = {"package_id": package_id, "base_version": base_version,
                  "build_number": current["build_number"],
                  "package_version": package_version,
                  "language": current["language"],
                  "content_sha256": current["content_sha256"],
                  "changed": current["changed"],
                  "workflow_path": str(generated / WORKFLOW_ENTRY),
                  "package_dir": str(plugins / package_id),
                  "archive": str(plugins / f"{package_id}-{package_version}.cictplugin"),
                  "archive_receipt": str(generated / "archive.json"),
                  "files": sorted(payload), "skipped": False, "warnings": []}
        if dry_run:
            report.update({"dry_run": True, "archive_bytes": len(data),
                           "archive_sha256": checksum(data)})
            return report
        if if_needed and not current["changed"] and outputs_current(report, files, payload, data):
            report["skipped"] = True
            return report
        # 产物缺失或损坏、回执缺失时按原轮次重建，不消耗新轮次。
        # 归档字节相同则保留原文件（不改 mtime），与旧版"无变化不动产物"一致。
        archive_path = Path(report["archive"])
        archive_current = (archive_path.is_file()
                           and checksum(archive_path.read_bytes()) == checksum(data))
        plugins.mkdir(parents=True, exist_ok=True)
        generated.mkdir(parents=True, exist_ok=True)
        # 先全部写进临时目录，再逐项替换，失败不会留下半包。
        staging = Path(tempfile.mkdtemp(prefix="plugin-pack-", dir=output_root))
        try:
            staged_package = staging / "package"
            staged_package.mkdir()
            for name, blob in payload.items():
                destination = staged_package / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(blob)
            staged_workflow = staging / WORKFLOW_ENTRY
            staged_workflow.write_bytes(payload[WORKFLOW_ENTRY])
            staged_archive = staging / "archive"
            staged_archive.write_bytes(data)
            expanded = plugins / package_id
            if expanded.exists():
                shutil.rmtree(expanded)
            shutil.copytree(staged_package, expanded)
            if (generated / WORKFLOW_ENTRY).is_file():
                if (generated / WORKFLOW_ENTRY).read_bytes() != payload[WORKFLOW_ENTRY]:
                    shutil.copyfile(staged_workflow, generated / WORKFLOW_ENTRY)
            else:
                shutil.copyfile(staged_workflow, generated / WORKFLOW_ENTRY)
            if not archive_current:
                shutil.copyfile(staged_archive, archive_path)
        finally:
            shutil.rmtree(staging, ignore_errors=True)
        operation = "added" if current["previous"] is None else "modified"
        if force and not current["changed"]:
            operation = "forced"
        record = {"package_id": package_id, "base_version": base_version,
                  "build_number": current["build_number"],
                  "content_sha256": current["content_sha256"]}
        previous = current["previous"]
        if previous is None:
            ledger["builds"].append(record)
        elif policy == "keep" or not current["changed"]:
            if current["changed"]:
                ledger["builds"][ledger["builds"].index(previous)] = record
                operation = "modified"
            else:
                operation = "unchanged" if not force else "forced"
        else:
            ledger["builds"].append(record)
        if operation in ("added", "modified", "forced"):
            save_ledger(ledger_path, ledger)
        # 账本提交后再清理旧归档：配置或打包失败时保留上一可用包。
        try:
            prune_stale_outputs(output_root, package_id, package_version)
        except (PackError, OSError) as error:
            report["warnings"].append(f"unable to prune stale plugin outputs: {error}")
        if operation == "modified" and policy == "keep":
            report["warnings"].append(
                f"{package_id}: 保持轮次 {package_version}，已改写该轮次的内容摘要")
        receipt_path = Path(report["archive_receipt"])
        document = receipt_document(package_id, package_version, archive_path)
        # 回执内容未变时不重写：安装步骤依赖回执 mtime 判断"确实构建过"。
        if not (receipt_path.is_file()
                and receipt_path.read_text(encoding="utf-8").strip()
                == (json.dumps(document, ensure_ascii=False, indent=2)).strip()):
            write_receipt(receipt_path, document)
        report.update({"operation": operation, "archive_sha256": checksum(data),
                       "archive_bytes": len(data)})
        return report


def resolve_receipt(path: Path, package_id: str) -> Path:
    """按 Qt 版 tools/plugin_package_version.py 的规则解析构建回执。"""
    path = path.absolute()
    if path.is_symlink() or path.parent.name != package_id or path.name != "archive.json":
        raise PackError("version", "invalid plugin archive receipt location")
    root = path.parent.parent.parent
    if path.parent.parent.name != "generated":
        raise PackError("version", "plugin receipt must be under build/generated/<id>")
    try:
        receipt = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise PackError("version", f"unable to read plugin archive receipt {path}: {error}") from error
    if not isinstance(receipt, dict) or set(receipt) != {"package_id", "package_version", "archive"}:
        raise PackError("version", "invalid plugin archive receipt fields")
    if receipt["package_id"] != package_id:
        raise PackError("version", "plugin archive receipt PackageId mismatch")
    version = receipt["package_version"]
    if not isinstance(version, str):
        raise PackError("version", "plugin archive receipt requires a complete build version")
    base_version, _ = parse_build_version(version)
    if not BASE_VERSION.fullmatch(base_version):
        raise PackError("version", "invalid build version in plugin archive receipt")
    archive = receipt["archive"]
    expected = root / "plugins" / f"{package_id}-{version}.cictplugin"
    if not isinstance(archive, str) or Path(archive) != expected.absolute():
        raise PackError("version", "plugin archive receipt points outside its build plugins directory")
    expanded = root / "plugins" / package_id / MANIFEST_ENTRY
    if not expected.is_file() or not expanded.is_file():
        raise PackError("version", "plugin archive receipt is stale: archive or expanded tree is missing")
    try:
        with zipfile.ZipFile(expected) as package:
            manifest = json.loads(package.read(MANIFEST_ENTRY))
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        raise PackError("version", f"unable to read plugin archive {expected}: {error}") from error
    if (not isinstance(manifest, dict) or manifest.get("PackageId") != package_id
            or manifest.get("PackageVersion") != version
            or json.loads(expanded.read_bytes()) != manifest):
        raise PackError("version", "plugin archive receipt is stale or has mismatched manifest")
    return expected


def verify(repo: Path, output_root: Path, ledger_path: Path) -> dict:
    """校验账本、源码与已提交产物三者一致；不一致即视为需要重新打包。"""
    ledger = load_ledger(ledger_path)
    rows = []
    drifted = []
    for source in collect_sources(repo):
        current = resolve_version(source, ledger, "advance", None)
        package_id = current["package_id"]
        base_version = current["base_version"]
        records = ledger_records(ledger, package_id, base_version)
        previous = records[-1] if records else None
        committed = (format_version(base_version, previous["build_number"])
                     if previous is not None else current["package_version"])
        archive = output_root / "plugins" / f"{package_id}-{committed}.cictplugin"
        problems = []
        if previous is None:
            problems.append("账本没有该插件条目")
        elif current["changed"]:
            problems.append(
                f"源码内容摘要与账本不一致，需要重新打包为 {current['package_version']}")
        if not archive.is_file():
            problems.append("缺少已提交的插件包")
        else:
            try:
                changelog_text(current["files"], base_version)
                workflow = compile_workflow(
                    current["files"][DSL_ENTRY].decode("utf-8"), current["language"])
                payload = {name: data for name, data in current["files"].items()
                           if distributed(name)}
                payload[WORKFLOW_ENTRY] = json_bytes(workflow)
                payload[MANIFEST_ENTRY] = json_bytes({**current["manifest"],
                                                      "PackageVersion": committed})
                if checksum(archive_bytes(payload)) != checksum(archive.read_bytes()):
                    problems.append("已提交的插件包与当前源码构建结果不一致")
            except PackError as error:
                problems.append(str(error))
        if problems:
            drifted.append({"package_id": package_id, "problems": problems})
        rows.append({"package_id": package_id, "package_version": committed,
                     "changed": current["changed"], "problems": problems})
    return {"status": "drift" if drifted else "ok", "packages": rows,
            "drifted": drifted}
def collect_sources(root: Path) -> list[Path]:
    return sorted(path for path in root.iterdir()
                  if path.is_dir() and (path / MANIFEST_ENTRY).is_file())


def render(result) -> str:
    if isinstance(result, list):
        return chr(10).join(render(item) for item in result)
    if "operation" in result:
        return (f"{result['package_id']} {result['package_version']}: "
                f"{result['operation']} {result['archive']}")
    return json.dumps(result, ensure_ascii=False, indent=2)


EXIT_CODES = {"syntax": 3, "contract": 3, "limit": 3, "version": 4, "io": 5}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="plugin_pack.py",
        description="插件仓库内置的确定性打包器（纯标准库）。")
    sub = parser.add_subparsers(dest="action", required=True)

    build_parser = sub.add_parser("build", help="编译并打包一个或多个插件")
    build_parser.add_argument("--source", type=Path, help="插件源目录")
    build_parser.add_argument("--all", action="store_true", help="打包仓库内全部插件")
    build_parser.add_argument("--repo", type=Path,
                              default=Path(__file__).resolve().parents[1])
    build_parser.add_argument("--out", type=Path, help="构建根目录，默认 <repo>/build")
    build_parser.add_argument("--ledger", type=Path)
    build_parser.add_argument("--dry-run", action="store_true", help="只预览，不写任何文件")
    build_parser.add_argument("--if-needed", action="store_true",
                              help="产物完整且内容未变时复用，不改写任何文件")
    build_parser.add_argument("--force", action="store_true", help="内容未变化也重写产物")
    build_parser.add_argument("--policy", choices=("advance", "keep"), default="advance",
                              help="advance 内容变化才加轮次；keep 覆盖当前轮次内容")
    build_parser.add_argument("--expected-version", default="",
                              help="与预览版本不符时报错，防止发布过期归档")
    build_parser.add_argument("--json", action="store_true")

    plan_parser = sub.add_parser("plan", help="只读预览下一次完整版本与变更标记")
    plan_parser.add_argument("--source", type=Path)
    plan_parser.add_argument("--all", action="store_true", help="预览仓库内全部插件")
    plan_parser.add_argument("--repo", type=Path,
                             default=Path(__file__).resolve().parents[1])
    plan_parser.add_argument("--ledger", type=Path)
    plan_parser.add_argument("--json", action="store_true")

    verify_parser = sub.add_parser("verify", help="校验账本与已提交产物是否一致")
    verify_parser.add_argument("--repo", type=Path,
                               default=Path(__file__).resolve().parents[1])
    verify_parser.add_argument("--out", type=Path)
    verify_parser.add_argument("--ledger", type=Path)
    verify_parser.add_argument("--json", action="store_true")

    receipt_parser = sub.add_parser(
        "archive-receipt", help="按构建回执解析可安装的插件归档（供 CMake install 使用）")
    receipt_parser.add_argument("--archive-receipt", type=Path, required=True)
    receipt_parser.add_argument("--package-id", required=True)

    args = parser.parse_args(argv)
    if args.action == "archive-receipt":
        try:
            print(resolve_receipt(args.archive_receipt, args.package_id))
            return 0
        except PackError as error:
            print(str(error), file=sys.stderr)
            return EXIT_CODES.get(error.category, 1)
    repo = args.repo.resolve()
    ledger_path = (args.ledger or (repo / LEDGER_ENTRY)).resolve()
    # 与 CMake 的 ${CMAKE_BINARY_DIR} 保持一致：plugins/ 与 generated/ 都在这个根下。
    output_root = (getattr(args, "out", None) or repo / "build").resolve()
    try:
        if args.action == "verify":
            result = verify(repo, output_root, ledger_path)
        else:
            if getattr(args, "all", False):
                sources = collect_sources(repo)
            elif args.source is not None:
                sources = [args.source]
            else:
                raise contract("需要 --source 或 --all")
            if not sources:
                raise contract("插件仓库内没有找到含 PackageInfo.json 的目录")
            ledger = load_ledger(ledger_path)
            results = []
            for source in sources:
                if args.action == "plan":
                    current = resolve_version(source, ledger, "advance", None)
                    results.append({"package_id": current["package_id"],
                                    "base_version": current["base_version"],
                                    "package_version": current["package_version"],
                                    "content_sha256": current["content_sha256"],
                                    "changed": current["changed"]})
                else:
                    results.append(build(source, output_root, ledger_path,
                                         dry_run=args.dry_run, force=args.force,
                                         policy=args.policy,
                                         expected=args.expected_version or None,
                                         if_needed=args.if_needed))
            ledger = load_ledger(ledger_path) if args.action == "build" else ledger
            result = results[0] if len(results) == 1 else results
        print(json.dumps(result, ensure_ascii=False, indent=2) if args.json else render(result))
        return 0
    except PackError as error:
        if args.json:
            print(json.dumps({"status": "rejected", "category": error.category,
                              "error": str(error)}, ensure_ascii=False))
        else:
            print(str(error), file=sys.stderr)
        return EXIT_CODES.get(error.category, 1)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
