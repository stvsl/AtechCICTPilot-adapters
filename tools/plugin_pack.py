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
import subprocess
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
# 只规范化已知的文本输入，未知资源即使恰好能解码为 UTF-8 也按原字节分发。
TEXT_SUFFIXES = {
    ".cjs", ".cs", ".css", ".groovy", ".html", ".js", ".json", ".license", ".md", ".mjs",
    ".ps1", ".py", ".svg", ".ts", ".txt", ".xml", ".yaml", ".yml",
}

SAFE_COMPONENT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
BASE_VERSION = re.compile(r"^[0-9]+[.][0-9]+[.][0-9]+(?:-[0-9A-Za-z.-]+)?$")
# 图标契约：与清单 schema、平台和 Rust 客户端保持同一口径。
MAX_ICON_BYTES = 512 * 1024
MAX_ICON_EDGE = 512
ICON_EXTENSIONS = ("svg", "png", "ico")
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DEFAULT_FAIL_ACTIONS = ("stop", "continue", "pause")
DEFAULT_TIMEOUT_MIN = 1000
DEFAULT_TIMEOUT_MAX = 86_400_000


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
                 "Export": export}
        if stage["timeout"] is not None:
            value["TimeoutMs"] = stage["timeout"]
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


# 目录的大小写比较、分段上限与宿主发现器一致，不按系统区域设置折叠非 ASCII 字符。
DISCOVERY_ASCII_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")


def _discovery_name(name: str) -> bool:
    return (len(name.encode("utf-8")) <= 255 and name.strip() == name
            and not any(c in "/[]{}" or 0x7F <= ord(c) <= 0x9F for c in name)
            and is_safe_path(name))


def _valid_discovery_rule(rule: str, marker: bool) -> bool:
    if not isinstance(rule, str) or len(rule) > 1024:
        return False
    try:
        if len(rule.encode("utf-8")) > 1024:
            return False
    except UnicodeEncodeError:
        return False
    if not marker:
        return _discovery_name(rule)
    *parts, file = rule.split("/")
    if len(parts) > 4 or not all(_discovery_name(part) for part in parts):
        return False
    if file.startswith("*."):
        suffix = file[2:]
        return (len(file.encode("utf-8")) <= 255 and all(suffix.split("."))
                and not any(c.isspace() for c in suffix) and _discovery_name(file[1:]))
    return _discovery_name(file)


def validate_local_project_discovery(rules: dict) -> None:
    """只允许固定层级与已知文件名或后缀，拒绝重复及被忽略目录覆盖的标记。"""
    if not isinstance(rules, dict) or set(rules) - {"markers", "ignoreDirectories"}:
        raise contract("LocalProjectDiscovery: expected an object with markers and optional ignoreDirectories")

    def names(field: str) -> set[str]:
        entries = rules.get(field, [])
        if not isinstance(entries, list) or len(entries) > 32:
            raise contract(f"LocalProjectDiscovery.{field}: expected an array of at most 32 entries")
        seen = set()
        for index, item in enumerate(entries):
            if not _valid_discovery_rule(item, field == "markers"):
                raise contract(f"LocalProjectDiscovery.{field}[{index}]: invalid relative name or pattern")
            folded = item.translate(DISCOVERY_ASCII_LOWER)
            if folded in seen:
                raise contract(f"LocalProjectDiscovery.{field}[{index}]: duplicate entry")
            seen.add(folded)
        return seen

    markers = names("markers")
    if not markers:
        raise contract("LocalProjectDiscovery.markers: expected at least one file rule")
    ignored = names("ignoreDirectories")
    if any(marker.split("/", 1)[0] in ignored for marker in markers):
        raise contract("LocalProjectDiscovery: marker conflicts with ignoreDirectories")


def validate_local_project(manifest: dict) -> None:
    """独立打包器与宿主都必须拒绝错误的本机工程授权。"""
    devices = manifest.get("OnDeviceProperty", [])
    if isinstance(devices, list) and any(isinstance(d, dict) and d.get("type") == "project" for d in devices):
        raise contract("project is only valid in RequirementProperty")
    fields = manifest.get("RequirementProperty", [])
    if not isinstance(fields, list) or not all(isinstance(d, dict) for d in fields):
        raise contract("LocalScanDirProperty requires RequirementProperty")
    projects = [d for d in fields if d.get("type") == "project"]
    if projects or "LocalScanDirProperty" in manifest:
        engineering = [d for d in fields if isinstance(d.get("platform"), dict)
                       and d["platform"].get("type") == "EngineeringPackage"]
        # 用例和扫描根绑定唯一工程。普通任务可同时带配置等附属工程包。
        bound = "LocalScanDirProperty" in manifest or any(
            isinstance(d.get("platform"), dict) and d["platform"].get("type") == "CaseSelection" for d in fields)
        if (len(projects) != 1 or projects[0] not in engineering or (bound and projects != engineering)
                or not is_identifier(projects[0].get("id"))
                or sum(d.get("id") == projects[0]["id"] for d in fields) != 1):
            raise contract("project / LocalScanDirProperty requires one EngineeringPackage input of type project")
    if "LocalScanDirProperty" not in manifest:
        if "LocalProjectDiscovery" in manifest:
            raise contract("LocalProjectDiscovery requires LocalScanDirProperty")
        return
    root = manifest["LocalScanDirProperty"]
    if not is_identifier(root):
        raise contract("LocalScanDirProperty must be an OnDeviceProperty id")
    provider = manifest.get("OfflineCaseProvider")
    if (manifest.get("NodeType") != "Test" or not isinstance(provider, dict)
            or not all(isinstance(provider.get(k), str) and provider[k].strip()
                       for k in ("Script", "Function"))):
        raise contract("LocalScanDirProperty requires Test and OfflineCaseProvider")
    if not isinstance(devices, list) or not all(isinstance(d, dict) for d in devices):
        raise contract("LocalScanDirProperty requires OnDeviceProperty")
    matches = [d for d in devices if d.get("id") == root]
    if len(matches) != 1 or matches[0].get("type") != "directory":
        raise contract("LocalScanDirProperty must reference one OnDeviceProperty directory")
    cases = [d for d in fields if isinstance(d.get("platform"), dict)
             and d["platform"].get("type") == "CaseSelection"]
    if (len(cases) != 1 or cases[0].get("type") != "case_selection"
            or not is_identifier(cases[0].get("id"))
            or sum(d.get("id") == cases[0]["id"] for d in fields) != 1):
        raise contract("LocalScanDirProperty requires one CaseSelection input of type case_selection")
    if "LocalProjectDiscovery" in manifest:
        validate_local_project_discovery(manifest["LocalProjectDiscovery"])


def parse_manifest(raw: bytes) -> dict:
    try:
        manifest = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise contract(f"PackageInfo.json is not valid UTF-8 JSON: {error}") from error
    if not isinstance(manifest, dict):
        raise contract("PackageInfo.json must be a JSON object")
    if manifest.get("ManifestVersion") != 2:
        raise contract("ManifestVersion must be 2")
    for key in ("Author", "NodeType"):
        value = manifest.get(key)
        if not isinstance(value, str) or not value.strip():
            raise contract(f"{key} must be a non-blank string")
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
    validate_local_project(manifest)
    return manifest


def _icon_svg_length(value):
    """SVG 长度只接受无单位或 px；百分比等无法确定像素尺寸时返回 None。"""
    text = value.strip()
    if text.lower().endswith("px"):
        text = text[:-2].strip()
    try:
        parsed = float(text)
    except ValueError:
        return None
    if parsed <= 0 or parsed != parsed or parsed == float("inf"):
        return None
    return parsed


def _icon_svg_attribute(root, name):
    match = re.search(
        r"(?:^|\s)" + re.escape(name)
        + r"\s*=\s*(?:\"([^\"]*)\"|\'([^\']*)\'|([^\s>]+))",
        root)
    if match is None:
        return None
    return next(group for group in match.groups() if group is not None)


def _icon_svg_dimensions(name, data):
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise contract(f"PackageIcon SVG is not valid UTF-8: {name}") from error
    lower = text.lower()
    start = lower.find("<svg")
    if start < 0:
        raise contract(f"PackageIcon is not a valid SVG: {name}")
    end = lower.find(">", start)
    if end < 0:
        raise contract(f"PackageIcon SVG root is not closed: {name}")
    root = lower[start:end]
    view_box = None
    view_box_text = _icon_svg_attribute(root, "viewbox")
    if view_box_text is not None:
        parts = [part for part in re.split(r"[,\s]+", view_box_text.strip()) if part]
        if len(parts) != 4:
            raise contract(f"PackageIcon SVG viewBox is invalid: {name}")
        try:
            view_width = float(parts[2])
            view_height = float(parts[3])
        except ValueError as error:
            raise contract(f"PackageIcon SVG viewBox is invalid: {name}") from error
        if view_width <= 0 or view_height <= 0:
            raise contract(f"PackageIcon SVG viewBox is invalid: {name}")
        view_box = (view_width, view_height)
    width_text = _icon_svg_attribute(root, "width")
    height_text = _icon_svg_attribute(root, "height")
    width = _icon_svg_length(width_text) if width_text is not None else None
    height = _icon_svg_length(height_text) if height_text is not None else None
    if width is not None and height is not None:
        return width, height
    if width is None and height is None and view_box is not None:
        return view_box
    if (width is not None or height is not None) and view_box is not None:
        declared = width if width is not None else height
        ratio = (view_box[1] / view_box[0]) if width is not None else (view_box[0] / view_box[1])
        other = declared * ratio
        return (declared, other) if width is not None else (other, declared)
    raise contract(
        f"PackageIcon SVG declares no width/height or viewBox: {name}")


def _icon_png_dimensions(name, data):
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b"IHDR":
        raise contract(f"PackageIcon is not a valid PNG: {name}")
    width = int.from_bytes(data[16:20], "big")
    height = int.from_bytes(data[20:24], "big")
    if width <= 0 or height <= 0:
        raise contract(f"PackageIcon PNG has invalid dimensions: {name}")
    return width, height


def _icon_ico_dimensions(name, data):
    if len(data) < 6:
        raise contract(f"PackageIcon ICO is truncated: {name}")
    reserved = int.from_bytes(data[0:2], "little")
    image_type = int.from_bytes(data[2:4], "little")
    count = int.from_bytes(data[4:6], "little")
    if reserved != 0 or image_type != 1 or count == 0:
        raise contract(f"PackageIcon is not a valid ICO: {name}")
    if len(data) < 6 + 16 * count:
        raise contract(f"PackageIcon ICO directory is truncated: {name}")
    width = 0
    height = 0
    for index in range(count):
        entry = 6 + 16 * index
        entry_width = data[entry] or 256
        entry_height = data[entry + 1] or 256
        width = max(width, entry_width)
        height = max(height, entry_height)
    return width, height


def validate_package_icon(files: dict[str, bytes], manifest: dict) -> None:
    """校验清单 PackageIcon 指向的图标文件；未声明时跳过。"""
    relative = manifest.get("PackageIcon")
    if relative is None:
        return
    if not isinstance(relative, str) or not relative:
        raise contract("PackageIcon must be a non-empty string")
    if not is_safe_path(relative):
        raise contract("PackageIcon must be a safe package path")
    suffix = relative.rsplit(".", 1)[-1].lower() if "." in relative else ""
    if suffix not in ICON_EXTENSIONS:
        raise contract("PackageIcon only supports svg, png or ico files")
    data = files.get(relative)
    if data is None:
        raise contract(f"PackageIcon is not a package file: {relative}")
    if len(data) > MAX_ICON_BYTES:
        raise contract(f"PackageIcon file is larger than {MAX_ICON_BYTES} bytes: {relative}")
    if suffix == "png":
        width, height = _icon_png_dimensions(relative, data)
    elif suffix == "ico":
        width, height = _icon_ico_dimensions(relative, data)
    else:
        width, height = _icon_svg_dimensions(relative, data)
    if width > MAX_ICON_EDGE or height > MAX_ICON_EDGE:
        raise contract(
            f"PackageIcon size {width:g}x{height:g} exceeds {MAX_ICON_EDGE}x{MAX_ICON_EDGE}: {relative}")


def validate_node_defaults(manifest: dict) -> None:
    """校验节点默认超时与默认失败行为；未声明时由宿主回落到内置默认。"""
    timeout = manifest.get("DefaultTimeOut")
    if timeout is not None:
        if (not isinstance(timeout, int) or isinstance(timeout, bool)
                or not DEFAULT_TIMEOUT_MIN <= timeout <= DEFAULT_TIMEOUT_MAX):
            raise contract("DefaultTimeOut must be 1000-86400000 milliseconds")
    action = manifest.get("DefaultFailAction")
    if action is not None and action not in DEFAULT_FAIL_ACTIONS:
        raise contract("DefaultFailAction must be stop, continue or pause")


def validate_manifest_metadata(files: dict[str, bytes], manifest: dict) -> None:
    """打包前复核节点默认值、图标与两个独立页面，避免产出宿主会拒绝的包。"""
    validate_node_defaults(manifest)
    validate_package_icon(files, manifest)
    for field in ("PluginUIConfig", "PluginSettingsUI"):
        if field not in manifest:
            continue
        ui_config = manifest[field]
        keys = {"Entry", "Width", "Height"}
        if field == "PluginUIConfig":
            keys.add("Permissions")
        if not isinstance(ui_config, dict) or set(ui_config) != keys:
            raise contract(f"{field} must contain exactly {', '.join(sorted(keys))}")
        entry = ui_config["Entry"]
        if (not is_safe_path(entry) or len(entry.encode("utf-8")) > 1024 or not entry.endswith(".html")
                or not distributed(entry)):
            raise contract(f"{field}.Entry must be a safe packaged .html path")
        if field == "PluginSettingsUI" and (not entry.startswith("ui/") or entry.endswith("/.html")):
            raise contract("PluginSettingsUI.Entry must be a safe ui/*.html path")
        width, height = ui_config["Width"], ui_config["Height"]
        if (not isinstance(width, int) or isinstance(width, bool) or not 320 <= width <= 3840
                or not isinstance(height, int) or isinstance(height, bool) or not 240 <= height <= 2160):
            raise contract(f"{field} dimensions are outside the supported range")
        if entry not in files:
            raise contract(f"{field}.Entry is not a package file: {entry}")
        if field == "PluginSettingsUI":
            continue
        permissions = ui_config["Permissions"]
        allowed_permissions = {"select_files", "read_selection", "save_archive", "read_settings"}
        if (not isinstance(permissions, list) or len(permissions) > 16
                or any(not isinstance(value, str) or value not in allowed_permissions for value in permissions)
                or len(set(permissions)) != len(permissions)):
            raise contract("PluginUIConfig.Permissions contains an invalid or duplicate permission")


def distributed(name: str) -> bool:
    """判断条目是否进入分发包；生成物与调试专用文件只在源目录保留。"""
    parts = name.split("/")
    return (parts[0] not in (".git", ".atech-dev")
            and name not in ("jsconfig.json", "pyrightconfig.json")
            and "ui_src" not in parts
            and "__pycache__" not in parts
            and not name.lower().endswith(".pyc")
            and parts[-1] not in SOURCE_ONLY)


def local_alias_imports(data: bytes) -> set[str]:
    """识别旧别名的静态导入，供本包文件校验。"""
    if b"@utils/" not in data and b"@sdk/" not in data:
        return set()
    try:
        source = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise contract(f"invalid UTF-8 package import: {error}") from error
    found = set()
    # 独立打包器仅依赖 Python 标准库。按项目约定识别静态声明，跳过注释与字符串。
    token = re.compile(
        r"//[^\r\n]*|/\*[\s\S]*?\*/|"
        r"""(?:\b(?:import|export)\s*(?:(?:[\w$]+\s*,?\s*)?(?:\{[^{};]*\}|\*\s*(?:as\s+[\w$]+)?)?\s*from\s*)?"""
        r"""(?P<q>["'])(?P<name>@(?:utils|sdk)/[^"'\r\n]*)(?P=q))|"""
        r"""(?P<s>["'\x60])(?:\\[\s\S]|(?!(?P=s))[^\\])*(?P=s)""")
    for match in token.finditer(source):
        name = match["name"]
        if name is None:
            continue
        if (not is_safe_path(name)
                or not re.fullmatch(r"@(?:utils|sdk/[a-z0-9_-]+)/[a-z0-9_-]+\.js", name)):
            raise contract(f"invalid package module: {name}")
        found.add(name)
    return found


def checked_source(source: Path) -> Path:
    source = source.absolute()
    for path in (*reversed(source.parents), source):
        if path.is_symlink() or getattr(path, "is_junction", lambda: False)():
            raise contract(f"plugin source must not traverse a link: {path}")
    root = source.resolve()
    if root != source:
        raise contract(f"plugin source must not traverse a link: {source}")
    return root


def input_bytes(path: Path) -> bytes:
    """已有工作树和独立源码目录可能仍有 CRLF；摘要和归档必须使用同一份字节。"""
    data = path.read_bytes()
    if path.suffix.lower() not in TEXT_SUFFIXES or b"\r\n" not in data or b"\0" in data:
        return data
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return data
    return data.replace(b"\r\n", b"\n")


def snapshot(source: Path) -> dict[str, bytes]:
    """源码快照只读取插件目录内的普通文件。"""
    root = checked_source(source)
    if not root.is_dir():
        raise PackError("io", f"plugin source is not a directory: {root}")
    files: dict[str, bytes] = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink() or getattr(path, "is_junction", lambda: False)():
            raise contract(f"plugin input must not be a link: {path}")
        if not path.is_file():
            continue
        resolved = path.resolve()
        if resolved != path or not resolved.is_relative_to(root):
            raise contract(f"plugin input escapes its source root: {path}")
        relative = path.relative_to(root).as_posix()
        parts = relative.split("/")
        if (relative.startswith("scripts/sdk/utils/")
                or relative.startswith("@atech/utils/")
                or relative.startswith("atech/utils/")):
            raise contract(f"{relative}: generic utilities are provided by the client runtime")
        # 本地调试配置与已生成的产物既不进包，也不参与内容摘要：它们变化不消耗轮次。
        # DSL 源文件不在此列——它是构建输入，但要由 distributed() 挡在分发包之外。
        if (parts[0] in (".git", ".atech-dev") or "ui_src" in parts or "__pycache__" in parts
                or relative in ("jsconfig.json", "pyrightconfig.json")
                or relative.lower().endswith(".pyc")
                or parts[-1] in GENERATED_ONLY):
            continue
        # 随包的原始报告是测试素材，不改写其中的 HTML 或 XML。
        files[relative] = path.read_bytes() if parts[0] == "reports" else input_bytes(path)
    for path, data in files.items():
        if distributed(path) and path.endswith((".js", ".mjs")):
            for name in local_alias_imports(data):
                if not distributed(name) or name not in files:
                    raise contract(f"{path}: module must be packaged locally: {name}")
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
    entries.append(("tools/plugin_pack.py", input_bytes(Path(__file__))))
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
完整版本为 `基础版本_四位轮次`；每个 PackageId 从 0001 独立递增，最大 9999。
只保留每个插件的最新一条记录，不保存历史轮次；换基础版本时该条从 0001 重新计数。
仅成功打包后更新状态；无变化构建保持版本及本文件字节不变。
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
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as error:
        raise PackError("version", f"version ledger is not valid UTF-8: {path}: {error}") from error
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
    fields = {"package_id", "base_version", "build_number", "content_sha256"}
    latest: dict[str, dict] = {}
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
        # 旧账本会保留全部历史轮次；这里只保留每个插件的最后一条，
        # 下一次成功构建按新形状重写文件，之后文件里就只有一条。
        latest[package_id] = record
    data["builds"] = list(latest.values())
    return data


def save_ledger(path: Path, data: dict) -> None:
    body = json.dumps(data, ensure_ascii=False, indent=2)
    text = LEDGER_PREFIX + body + LEDGER_SUFFIX
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(text.encode("utf-8"))
    temporary.replace(path)


def ledger_record(data: dict, package_id: str) -> dict | None:
    """账本只保留每个插件的最新一条记录；没有条目时返回 None。"""
    for record in data["builds"]:
        if record["package_id"] == package_id:
            return record
    return None


def resolve_version(source: Path, ledger: dict, policy: str, expected: str | None) -> dict:
    """按内容摘要与轮次策略决定本次完整版本；不写盘。

    advance：内容变化才消耗新轮次；keep：沿用当前轮次并改写其摘要。
    """
    files = snapshot(source)
    manifest_raw = files.get(MANIFEST_ENTRY)
    if manifest_raw is None:
        raise contract(f"plugin source is missing {MANIFEST_ENTRY}")
    manifest = parse_manifest(manifest_raw)
    validate_manifest_metadata(files, manifest)
    package_id = manifest["PackageId"]
    base_version = manifest["PackageVersion"]
    fingerprint = content_fingerprint(files)
    previous = ledger_record(ledger, package_id)
    # 基础版本变了就从 0001 重新计数；内容摘要变了才消费新轮次。
    if previous is not None and previous["base_version"] != base_version:
        previous = None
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
    """删除同插件旧识别码的压缩包，保证每个插件只留一个最新版本。"""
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


def outputs_current(archive: Path, data: bytes) -> bool:
    """账本不保存归档摘要，复用前须比对完整的确定性归档，不能只看文件名。"""
    return (archive.is_file() and archive.stat().st_size == len(data)
            and archive.read_bytes() == data)


def validate_with_host(executable: Path, data: bytes) -> None:
    """将确定的归档字节交给 Rust 安装宿主，不重扫源码、不留中间包。"""
    try:
        result = subprocess.run([str(executable.absolute()), "plugin", "validate-archive"],
                                input=data, capture_output=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise PackError("host_validator", f"unable to run host validator: {error}") from error
    try:
        receipt = json.loads(result.stdout)
    except ValueError:
        receipt = None
    if isinstance(receipt, dict):
        if result.returncode == 0 and receipt.get("ok") is True:
            return
        error = receipt.get("error")
        if (result.returncode == 3 and receipt.get("ok") is False and isinstance(error, dict)
                and isinstance(error.get("message"), str)):
            raise HostValidationError(error)
    message = result.stderr.decode("utf-8", errors="replace").strip()
    raise PackError("host_validator",
                    f"invalid host validator receipt (exit {result.returncode}): {message}")


class HostValidationError(PackError):
    def __init__(self, host_error: dict):
        self.host_error = host_error
        super().__init__("host_validation", host_error.get("host_message", host_error["message"]))


def prepare_archive(source: Path, ledger: dict, policy: str, expected: str | None,
                    host_validator: Path | None) -> tuple[dict, dict, bytes]:
    current = resolve_version(source, ledger, policy, expected)
    files = current["files"]
    changelog_text(files, current["base_version"])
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
    # 宿主看到与最终产物相同的完整版本和 ZIP 字节。
    payload[MANIFEST_ENTRY] = json_bytes({**current["manifest"],
                                         "PackageVersion": current["package_version"]})
    data = archive_bytes(payload)
    if host_validator is not None:
        validate_with_host(host_validator, data)
    report = {key: current[key] for key in ("package_id", "base_version", "build_number",
                                           "package_version", "language", "content_sha256",
                                           "changed")}
    report["files"] = sorted(payload)
    return current, report, data


def build(source: Path, output_root: Path, ledger_path: Path, *, dry_run: bool = False,
          force: bool = False, policy: str = "advance", expected: str | None = None,
          if_needed: bool = False, host_validator: Path | None = None) -> dict:
    """打包一次：与 Qt 版相同的目录布局与回执，账本在成功后才推进。"""
    source = checked_source(source)
    output_root = output_root.resolve()
    ledger_path = ledger_path.resolve()
    if output_root.is_relative_to(source) or ledger_path.is_relative_to(source):
        raise contract("build output and version ledger must stay outside the plugin source")
    # 预览只读取账本的原子快照，不创建版本锁文件。
    with contextlib.nullcontext() if dry_run else status_lock(ledger_path):
        ledger = load_ledger(ledger_path)
        current, report, data = prepare_archive(source, ledger, policy, expected, host_validator)
        package_id = current["package_id"]
        base_version = current["base_version"]
        package_version = current["package_version"]
        # 产物布局由用户确定：build/ 下只允许出现编译好的插件包，
        # 不再保留展开目录、workflow.json、回执或构建期临时目录。
        # 中间物一律写入系统临时目录，随本次构建结束一起清理。
        plugins = output_root / "plugins"
        archive_path = plugins / f"{package_id}-{package_version}.cictplugin"
        if not dry_run and snapshot(source) != current["files"]:
            raise contract("plugin sources changed during build")
        # 按需预览也要报告是否会跳过；强制构建始终优先。
        archive_current = not force and (not dry_run or if_needed) and outputs_current(archive_path, data)
        skipped = if_needed and not current["changed"] and archive_current
        report.update({"archive": str(archive_path), "skipped": skipped, "warnings": [],
                       "archive_bytes": len(data), "archive_sha256": checksum(data)})
        if dry_run:
            report["dry_run"] = True
            return report
        if skipped:
            report["operation"] = "skipped"
            return report
        if not archive_current:
            plugins.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(prefix="plugin-pack-") as staging:
                staged_archive = Path(staging) / "archive"
                staged_archive.write_bytes(data)
                shutil.copyfile(staged_archive, archive_path)
        # 归档缺失、损坏或显式重建不改变源码身份，只在内容变化时更新账本。
        if current["changed"]:
            record = {"package_id": package_id, "base_version": base_version,
                      "build_number": current["build_number"],
                      "content_sha256": current["content_sha256"]}
            saved = ledger_record(ledger, package_id)
            if saved is None:
                ledger["builds"].append(record)
                operation = "added"
            else:
                ledger["builds"][ledger["builds"].index(saved)] = record
                operation = "modified"
            save_ledger(ledger_path, ledger)
        elif force:
            operation = "forced"
        else:
            operation = "unchanged" if archive_current else "restored"
        # 账本提交后再清理旧归档：配置或打包失败时保留上一可用包。
        try:
            prune_stale_outputs(output_root, package_id, package_version)
            # 旧布局留下的展开目录、回执目录与构建期临时目录一并清掉；
            # 只删除本插件自己的路径，不会影响同目录下其他插件的产物。
            for leftover in (output_root / "generated" / package_id,
                             output_root / "plugins" / package_id):
                if leftover.is_dir():
                    shutil.rmtree(leftover)
            for stale in output_root.glob("plugin-pack-*"):
                if stale.is_dir():
                    shutil.rmtree(stale)
        except (PackError, OSError) as error:
            report["warnings"].append(f"unable to prune stale plugin outputs: {error}")
        if operation == "modified" and policy == "keep":
            report["warnings"].append(
                f"{package_id}: 保持轮次 {package_version}，已改写该轮次的内容摘要")
        report["operation"] = operation
        return report


def resolve_receipt(path: Path, package_id: str) -> Path:
    """按 Qt 版 tools/plugin_package_version.py 的规则解析构建回执。"""
    path = path.absolute()
    if path.is_symlink() or path.parent.name != package_id or path.name != "archive.json":
        raise PackError("version", "invalid plugin archive receipt location")
    root = path.parent.parent.parent
    if path.parent.parent.name != "generated":
        raise PackError("version", "plugin receipt must be under build/generated/<id>")
    # 回执是构建期临时凭据：build/ 下只保留归档，回执目录不落地。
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
    if not expected.is_file():
        raise PackError("version", "plugin archive receipt is stale: archive is missing")
    try:
        with zipfile.ZipFile(expected) as package:
            manifest = json.loads(package.read(MANIFEST_ENTRY))
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        raise PackError("version", f"unable to read plugin archive {expected}: {error}") from error
    if (not isinstance(manifest, dict) or manifest.get("PackageId") != package_id
            or manifest.get("PackageVersion") != version):
        raise PackError("version", "plugin archive receipt has mismatched manifest")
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
        previous = ledger_record(ledger, package_id)
        committed = (format_version(previous["base_version"], previous["build_number"])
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


EXIT_CODES = {"syntax": 3, "contract": 3, "limit": 3, "host_validation": 3,
              "version": 4, "io": 5, "host_validator": 5}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="plugin_pack.py",
        description="插件仓库内置的确定性打包器（纯标准库）。")
    sub = parser.add_subparsers(dest="action", required=True)

    build_parser = sub.add_parser("build", help="编译并打包一个或多个插件")
    build_parser.add_argument("--source", type=Path, help="插件源目录")
    build_parser.add_argument("--all", action="store_true", help="检查全部插件，自动跳过内容未变且归档完整的插件")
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
    build_parser.add_argument("--host-validator", type=Path, help=argparse.SUPPRESS)
    build_parser.add_argument("--json", action="store_true")

    validate_parser = sub.add_parser("validate", help="通过客户端宿主只读验证插件候选包")
    validate_parser.add_argument("--source", type=Path, required=True)
    validate_parser.add_argument("--ledger", type=Path)
    validate_parser.add_argument("--host-validator", type=Path, required=True,
                                 help="AtechCICTPilot 可执行文件")
    validate_parser.add_argument("--json", action="store_true")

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
    repo = getattr(args, "repo", Path(__file__).resolve().parents[1]).resolve()
    ledger_path = (args.ledger or (repo / LEDGER_ENTRY)).resolve()
    # 与 CMake 的 ${CMAKE_BINARY_DIR} 保持一致：plugins/ 与 generated/ 都在这个根下。
    output_root = (getattr(args, "out", None) or repo / "build").resolve()
    try:
        if args.action == "verify":
            result = verify(repo, output_root, ledger_path)
        elif args.action == "validate":
            ledger = load_ledger(ledger_path) if args.ledger is not None else {"builds": []}
            _, result, data = prepare_archive(args.source, ledger, "advance", None,
                                              args.host_validator)
            result.update({"ok": True, "status": "valid", "archive_bytes": len(data),
                           "archive_sha256": checksum(data)})
        else:
            if getattr(args, "all", False):
                sources = collect_sources(repo)
            elif args.source is not None:
                sources = [args.source]
            else:
                raise contract("需要 --source 或 --all")
            if not sources:
                raise contract("插件仓库内没有找到含 PackageInfo.json 的目录")
            if args.action == "plan":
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
                                         if_needed=args.all or args.if_needed,
                                         host_validator=args.host_validator))
            result = results[0] if len(results) == 1 else results
        # 机器回执走 ASCII 转义，避免 Windows 管道的本地代码页损坏路径或错误文本。
        print(json.dumps(result, indent=2) if args.json else render(result))
        return 0
    except (PackError, OSError) as error:
        if isinstance(error, OSError):
            error = PackError("io", str(error))
        if args.json:
            receipt = {"status": "rejected", "category": error.category, "error": str(error)}
            if error.line is not None:
                receipt["line"] = error.line
            if isinstance(error, HostValidationError):
                receipt["host_error"] = error.host_error
            print(json.dumps(receipt))
        else:
            print(str(error), file=sys.stderr)
        return EXIT_CODES.get(error.category, 1)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
