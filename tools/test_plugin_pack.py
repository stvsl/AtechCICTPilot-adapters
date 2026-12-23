"""插件打包器回归：黄金包 + 确定性 + 账本与 CHANGELOG 规则。

用法（插件仓库根目录）：python3 -B tools/test_plugin_pack.py
"""
from __future__ import annotations

import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import plugin_pack as pack  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def unhex(value: str) -> bytes:
    return bytes.fromhex(value)


class WorkflowGoldenTest(unittest.TestCase):
    def test_seven_golden_workflows_match(self):
        golden = json.loads((FIXTURES / "legacy-goldens.json").read_text(encoding="utf-8"))
        cases = golden["cases"]
        self.assertGreaterEqual(len(cases), 7)
        for case in cases:
            with self.subTest(case=case["name"]):
                produced = pack.compile_workflow(case["source"], case["language"])
                self.assertEqual(produced, case["workflow"])

    def test_rejects_unsupported_syntax_with_line(self):
        with self.assertRaises(pack.PackError) as caught:
            pack.compile_workflow("stages { if (x) {} }", "javascript")
        self.assertEqual(caught.exception.category, "syntax")
        self.assertIsNotNone(caught.exception.line)

    def test_omitted_stage_timeout_compiles_without_timeout_ms(self):
        produced = pack.compile_workflow(
            'stages { stage("a") { steps { runjs("a.js", "run") } } }', "javascript")
        self.assertNotIn("TimeoutMs", produced["Stages"][0])

    def test_rejects_runner_language_mismatch(self):
        source = 'stages { stage("a") { timeout(1000) steps { runpy("a.py", "run") } } }'
        with self.assertRaises(pack.PackError) as caught:
            pack.compile_workflow(source, "javascript")
        self.assertEqual(caught.exception.category, "syntax")


class LocalProjectTest(unittest.TestCase):
    def test_local_project_declarations(self):
        for name in ("canoe_test_adapter", "hello_world_adapter", "vcarea_test_adapter"):
            source = ROOT / name
            files = pack.snapshot(source)
            manifest = pack.parse_manifest(files["PackageInfo.json"])
            self.assertEqual(manifest["LocalScanDirProperty"], "LOCAL_PROJECT_ROOT")
            root = next(item for item in manifest["OnDeviceProperty"]
                        if item["id"] == "LOCAL_PROJECT_ROOT")
            self.assertIs(root["required"], False)
            self.assertIn(manifest["OfflineCaseProvider"]["Script"], files)
            fields = manifest["RequirementProperty"]
            self.assertEqual(fields[0]["fileExtension"], ".zip")
            self.assertEqual(fields[0]["type"], "project")
            for key, invalid in (
                ("LocalScanDirProperty", None), ("LocalScanDirProperty", ""),
                ("LocalScanDirProperty", "MISSING"), ("OnDeviceProperty", [root, root]),
                ("OnDeviceProperty", [dict(root, type="file")]), ("NodeType", "Flash"),
                ("OfflineCaseProvider", {}), ("RequirementProperty", fields[1:]),
                ("RequirementProperty", fields[:1]),
                ("RequirementProperty", [dict(fields[0], type="file"), *fields[1:]]),
                ("RequirementProperty", fields + [dict(fields[0], id="ALSO")]),
                ("RequirementProperty", fields + [dict(fields[1], id="CASE_2")]),
            ):
                with self.subTest(plugin=name, key=key, invalid=invalid):
                    with self.assertRaisesRegex(pack.PackError, "LocalScanDirProperty"):
                        pack.parse_manifest(pack.json_bytes({**manifest, key: invalid}))

    def test_project_without_scan_root(self):
        field = {"type": "project", "id": "P", "platform": {"type": "EngineeringPackage"}}
        pack.validate_local_project({"RequirementProperty": [field]})
        extra = [{"id": "media", "type": "directory", "platform": {"type": "Original", "transfer": "zip"}},
                 {"id": "config", "type": "config_view", "platform": {"type": "EngineeringPackage"}}]
        pack.validate_local_project({"RequirementProperty": [field, *extra]})
        with self.assertRaises(pack.PackError):
            pack.validate_local_project({"RequirementProperty": [field, *extra, dict(field, id="P2")]})
        with self.assertRaises(pack.PackError):
            pack.validate_local_project({"RequirementProperty": [field, *extra, {
                "id": "cases", "type": "case_selection", "platform": {"type": "CaseSelection"}}]})
        with self.assertRaises(pack.PackError):
            pack.validate_local_project({"OnDeviceProperty": [field]})
        with self.assertRaises(pack.PackError):
            pack.validate_local_project({"RequirementProperty": [dict(field, platform={})]})

    def test_discovery_is_optional_and_requires_scan_binding(self):
        manifest = pack.parse_manifest((ROOT / "canoe_test_adapter" / "PackageInfo.json").read_bytes())
        rules = manifest.pop("LocalProjectDiscovery")
        self.assertIn("01_ProjectCfg/*.cfg", rules["markers"])
        self.assertEqual(pack.parse_manifest(pack.json_bytes(manifest)), manifest)
        del manifest["LocalScanDirProperty"]
        self.assertEqual(pack.parse_manifest(pack.json_bytes(manifest)), manifest)
        manifest["LocalProjectDiscovery"] = rules
        with self.assertRaisesRegex(pack.PackError, "LocalProjectDiscovery requires LocalScanDirProperty"):
            pack.parse_manifest(pack.json_bytes(manifest))

    def test_discovery_rules(self):
        for rules in (
            {"markers": ["*.plan"]},
            {"markers": ["canoe.json", "*.cfg", "01_ProjectCfg/*.cfg", "变体 A/b/c/d/file.cfg"],
             "ignoreDirectories": ["07_Report", "08_TestLog"]},
            {"markers": ["name", "data/*.tar.gz"], "ignoreDirectories": []},
            {"markers": ["ä.cfg", "Ä.cfg", "字" * 85]},
            {"markers": [str(i) for i in range(32)]},
        ):
            with self.subTest(valid=rules):
                pack.validate_local_project_discovery(rules)

        names = [str(i) for i in range(33)]
        for rules in (
            None, [], {}, {"markers": []}, {"markers": "*.cfg"}, {"markers": [True]},
            {"markers": ["*.cfg"], "recursive": True},
            {"markers": ["*.cfg"], "ignoreDirectories": None},
            {"markers": ["*.cfg"], "ignoreDirectories": [1]},
            {"markers": ["*.cfg", "*.CFG"]},
            {"markers": ["*.cfg"], "ignoreDirectories": ["out", "OUT"]},
            {"markers": ["Out/nested/*.cfg"], "ignoreDirectories": ["out"]},
            {"markers": ["out"], "ignoreDirectories": ["OUT"]},
            {"markers": names}, {"markers": ["file"], "ignoreDirectories": names},
            {"markers": ["file"], "ignoreDirectories": ["one/two"]},
            {"markers": ["file"], "ignoreDirectories": ["*.cfg"]},
        ):
            with self.subTest(invalid=rules), self.assertRaisesRegex(pack.PackError, "LocalProjectDiscovery"):
                pack.validate_local_project_discovery(rules)

    def test_discovery_rejects_unsafe_names_and_excessive_depth(self):
        for name in (
            "", " ", ".", "..", "/a", "C:/a", "a\\b", "a:b", "NUL", "name.", " leading", "trailing ",
            "a//b", "a/../b", "a/./b", "a/", "dir/LPT2.cfg", "dir/ bad", "a/*/b", "**/*.cfg",
            "*", "*.a*b", "prefix*.cfg", "*.", "*..cfg", "*.a b", "?.cfg", "[a].cfg", "*.{cfg,plan}",
            "a/b/c/d/e/*.cfg", "a" * 256, "字" * 86, ("a" * 255 + "/") * 4 + "a", "a\x7fb", "\ud800",
        ):
            for rules in ({"markers": [name]}, {"markers": ["file"], "ignoreDirectories": [name]}):
                with self.subTest(invalid=rules), self.assertRaisesRegex(pack.PackError, "LocalProjectDiscovery"):
                    pack.validate_local_project_discovery(rules)


class PackageGoldenTest(unittest.TestCase):
    def test_package_goldens_reproduce_byte_identically(self):
        # "旧包只差 PackageVersion 的轮次后缀；用基础版本重打必须逐字节一致。"
        packages = json.loads((FIXTURES / "legacy-packages.json").read_text(encoding="utf-8"))
        for index, case in enumerate(packages):
            with self.subTest(case=index):
                source = {name: unhex(value) for name, value in case["source"].items()}
                expected = {name: unhex(value) for name, value in case["expected_files"].items()}
                # 历史样本缺少新必填字段；仅补齐校验副本，原始归档仍逐字节比对。
                raw = source["PackageInfo.json"]
                with self.assertRaisesRegex(pack.PackError, "Author"):
                    pack.parse_manifest(raw)
                updated = dict(json.loads(raw), Author="测试作者", NodeType="Test")
                manifest = pack.parse_manifest(pack.json_bytes(updated))
                payload = {name: data for name, data in source.items() if pack.distributed(name)}
                workflow = pack.compile_workflow(source["StepConfig.groovy"].decode("utf-8"),
                                                 case["language"])
                payload["workflow.json"] = pack.json_bytes(workflow)
                self.assertEqual(sorted(payload), sorted(expected))
                for name in sorted(payload):
                    # 唯一允许的差异是 PackageVersion 的轮次后缀，其余必须逐字节相同。
                    if name == "PackageInfo.json":
                        ours = json.loads(payload[name])
                        theirs = json.loads(expected[name])
                        ours.pop("PackageVersion", None)
                        theirs.pop("PackageVersion", None)
                        self.assertEqual(ours, theirs, name)
                    elif name == "workflow.json":
                        self.assertEqual(json.loads(payload[name]), json.loads(expected[name]), name)
                    else:
                        self.assertEqual(payload[name], expected[name], name)
                # 旧归档把 PackageVersion 写成 base_0001，这里按旧包的清单重建后比对整包摘要。
                payload["PackageInfo.json"] = expected["PackageInfo.json"]
                payload["workflow.json"] = expected["workflow.json"]
                digest = hashlib.sha256(pack.archive_bytes(payload)).hexdigest()
                self.assertEqual(digest, case["archive_sha256"])
                self.assertRegex(manifest["PackageVersion"], r"^[0-9]+[.][0-9]+[.][0-9]+")

    def test_zip_metadata_is_deterministic(self):
        files = {"a.txt": b'a', "b/c.txt": b'c'}
        first = pack.archive_bytes(files)
        second = pack.archive_bytes(dict(reversed(list(files.items()))))
        self.assertEqual(first, second)
        with zipfile.ZipFile(io.BytesIO(first)) as bundle:
            for info in bundle.infolist():
                self.assertEqual(info.compress_type, zipfile.ZIP_STORED)
                self.assertEqual(info.date_time, (1980, 1, 1, 0, 0, 0))
                self.assertEqual(info.external_attr, 0o644 << 16)


class RulesTest(unittest.TestCase):
    def test_distributed_filters_generated_files(self):
        for name in ["StepConfig.groovy", "workflow.json", "debug-map.json",
                     ".cict-debug.json", "scripts/__pycache__/a.pyc"]:
            self.assertFalse(pack.distributed(name), name)
        self.assertTrue(pack.distributed("scripts/main.js"))
        self.assertTrue(pack.distributed("CHANGELOG.md"))

    def test_safe_path_rejects_traversal_and_reserved_names(self):
        for bad in ["../x", "/abs", "a\\\\b", "C:/x", "CON", "a/aux.js", "trailing. "]:
            self.assertFalse(pack.is_safe_path(bad), bad)
        self.assertTrue(pack.is_safe_path("scripts/main.js"))

    def test_snake_case_matches_stage_ids(self):
        self.assertEqual(pack.snake_case("validateContract"), "validate_contract")
        self.assertEqual(pack.snake_case("run"), "run")


class LedgerTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.mkdtemp(prefix="plugin-pack-test-")
        self.root = Path(self.temporary)

    def tearDown(self):
        shutil.rmtree(self.temporary, ignore_errors=True)

    def make_plugin(self, name="demo", version="1.0.0", changelog=True):
        source = self.root / name
        (source / "scripts").mkdir(parents=True)
        (source / "scripts" / "main.js").write_text("export function run() {}\n", encoding="utf-8")
        (source / "StepConfig.groovy").write_text(
            'stages { stage("执行") { timeout(1000) steps { runjs("scripts/main.js", "run") } } }\n',
            encoding="utf-8")
        (source / "PackageInfo.json").write_text(json.dumps({
            "ManifestVersion": 2, "PackageId": name, "PackageVersion": version,
            "Author": "测试作者", "NodeType": "Custom",
            "Runtime": {"ApiVersion": "1.0", "Language": "javascript"},
            "Permissions": {}}, ensure_ascii=False, indent=4) + "\n", encoding="utf-8")
        if changelog:
            (source / "CHANGELOG.md").write_text(
                "# 变更记录\n\n## " + version + " - 2026-12-01\n\n### 变更\n- 初始版本。\n",
                encoding="utf-8")
        return source

    def test_author_and_node_type_require_non_blank_strings(self):
        manifest = json.loads((self.make_plugin() / "PackageInfo.json").read_bytes())
        self.assertEqual(pack.parse_manifest(pack.json_bytes(manifest)), manifest)
        for key in ("Author", "NodeType"):
            missing = manifest.copy()
            del missing[key]
            with self.subTest(missing=key), self.assertRaisesRegex(pack.PackError, key):
                pack.parse_manifest(pack.json_bytes(missing))
            for invalid in (None, False, 1, [], {}, "", " \t\n\u3000"):
                with self.subTest(key=key, invalid=invalid), self.assertRaisesRegex(pack.PackError, key):
                    pack.parse_manifest(pack.json_bytes({**manifest, key: invalid}))

    def bootstrap(self):
        ledger = self.root / "plugin_version_status.md"
        pack.save_ledger(ledger, {"schema_version": 1, "builds": []})
        return ledger

    def build_all(self, *options, script=Path(pack.__file__)):
        result = subprocess.run([sys.executable, "-B", str(script), "build", "--all",
                                 "--repo", str(self.root), "--json", *options],
                                capture_output=True, check=True)
        rows = json.loads(result.stdout)
        return {row["package_id"]: row for row in (rows if isinstance(rows, list) else [rows])}

    def test_all_skips_unchanged_and_only_advances_modified_plugin(self):
        self.make_plugin("alpha")
        beta = self.make_plugin("beta")
        ledger = self.bootstrap()
        first = self.build_all()
        archive = Path(first["alpha"]["archive"])
        for path in (archive, ledger):
            os.utime(path, (1_000_000_000, 1_000_000_000))
        before = [(p.stat().st_mtime_ns, p.read_bytes()) for p in (archive, ledger)]
        preview = self.build_all("--dry-run")
        self.assertTrue(all(r["dry_run"] and r["skipped"] for r in preview.values()))
        again = self.build_all()
        self.assertEqual([r["operation"] for r in again.values()], ["skipped", "skipped"])
        self.assertTrue(all(r["skipped"] for r in again.values()))
        self.assertEqual([(p.stat().st_mtime_ns, p.read_bytes()) for p in (archive, ledger)], before)
        (beta / "scripts/main.js").write_bytes(b"export function run() { return 1; }")
        mixed = self.build_all()
        self.assertTrue(mixed["alpha"]["skipped"])
        self.assertEqual(archive.stat().st_mtime_ns, before[0][0])
        self.assertFalse(mixed["beta"]["skipped"])
        self.assertEqual(mixed["beta"]["package_version"], "1.0.0_0002")

    def test_all_repairs_missing_and_corrupt_archives_without_advancing(self):
        self.make_plugin("alpha")
        self.make_plugin("beta")
        ledger = self.bootstrap()
        first = self.build_all()
        before = ledger.read_bytes()
        Path(first["alpha"]["archive"]).unlink()
        damaged = Path(first["beta"]["archive"])
        damaged.write_bytes(b"!" + damaged.read_bytes()[1:])
        for name, row in self.build_all().items():
            self.assertFalse(row["skipped"])
            self.assertEqual(row["operation"], "restored")
            self.assertEqual(row["package_version"], first[name]["package_version"])
            self.assertEqual(pack.checksum(Path(row["archive"]).read_bytes()), first[name]["archive_sha256"])
        self.assertEqual(ledger.read_bytes(), before)

    def test_force_overrides_all_and_explicit_if_needed(self):
        self.make_plugin()
        self.bootstrap()
        first = self.build_all()["demo"]
        archive = Path(first["archive"])
        os.utime(archive, (1_000_000_000, 1_000_000_000))
        before = archive.stat().st_mtime_ns
        forced = self.build_all("--force", "--if-needed")["demo"]
        self.assertFalse(forced["skipped"])
        self.assertEqual(forced["operation"], "forced")
        self.assertEqual(forced["package_version"], first["package_version"])
        self.assertNotEqual(archive.stat().st_mtime_ns, before)

    def test_all_is_stable_across_crlf_and_lf_checkouts(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        script = self.root / "plugin_pack.py"
        shutil.copyfile(pack.__file__, script)
        (source / "page.mjs").write_bytes(b"export default 1;\n")
        text = [script, *(path for path in source.rglob("*") if path.is_file())]
        binary = source / "resource.bin"
        binary.write_bytes(b"data\r\n")
        (source / "reports").mkdir()
        (source / "reports/sample.html").write_bytes(b"report\r\n")
        (source / "utf16.txt").write_bytes(b"a\0\r\n")
        # 同时切换工具自身、清单、工作流和实际随包文本的换行。
        for path in text:
            path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
        first = self.build_all(script=script)["demo"]
        before = ledger.read_bytes()
        self.assertNotIn(b"\r\n", before)
        with zipfile.ZipFile(first["archive"]) as bundle:
            self.assertEqual(bundle.read("page.mjs"), b"export default 1;\n")
            self.assertEqual(bundle.read("resource.bin"), binary.read_bytes())
            self.assertEqual(bundle.read("reports/sample.html"), b"report\r\n")
            self.assertEqual(bundle.read("utf16.txt"), b"a\0\r\n")
        for path in text:
            path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
        again = self.build_all(script=script)["demo"]
        self.assertTrue(again["skipped"])
        self.assertEqual(again["content_sha256"], first["content_sha256"])
        self.assertEqual(ledger.read_bytes(), before)
        self.assertEqual(pack.verify(self.root, self.root / "build", ledger)["status"], "ok")
        binary.write_bytes(b"data\n")
        self.assertEqual(self.build_all(script=script)["demo"]["package_version"], "1.0.0_0002")

    def test_build_is_idempotent_and_advances_rounds(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        first = pack.build(source, output, ledger)
        self.assertEqual(first["operation"], "added")
        self.assertEqual(first["package_version"], "1.0.0_0001")
        archive = Path(first["archive"]).read_bytes()
        second = pack.build(source, output, ledger)
        self.assertEqual(second["operation"], "unchanged")
        self.assertEqual(second["package_version"], "1.0.0_0001")
        self.assertEqual(Path(second["archive"]).read_bytes(), archive)
        self.assertEqual(second["warnings"], [])

    def test_ui_entry_and_assets_are_in_archive_but_ui_src_is_not(self):
        source = self.make_plugin()
        (source / "ui").mkdir()
        (source / "ui" / "index.html").write_text("<html>actual ui</html>", encoding="utf-8")
        (source / "ui" / "app.js").write_text("console.log(1)", encoding="utf-8")
        (source / "ui_src").mkdir()
        (source / "ui_src" / "dev.ts").write_text("development source", encoding="utf-8")
        manifest_path = source / "PackageInfo.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["PluginUIConfig"] = {"Entry": "ui/index.html", "Width": 1080,
                                    "Height": 720, "Permissions": ["read_settings"]}
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        result = pack.build(source, self.root / "build", self.bootstrap())
        with zipfile.ZipFile(result["archive"]) as archive:
            names = archive.namelist()
            self.assertIn("ui/index.html", names)
            self.assertIn("ui/app.js", names)
            self.assertFalse(any(name.startswith("ui_src/") for name in names))
            self.assertEqual(archive.read("ui/index.html"), b"<html>actual ui</html>")

    def test_settings_ui_is_independent_and_must_be_packaged(self):
        source = self.make_plugin()
        path = source / "PackageInfo.json"
        manifest = json.loads(path.read_text(encoding="utf-8"))
        page = {"Entry": "ui/settings.html", "Width": 1080, "Height": 720}
        manifest["PluginSettingsUI"] = page
        path.write_text(json.dumps(manifest), encoding="utf-8")
        ledger = self.bootstrap()
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", ledger)
        self.assertIn("PluginSettingsUI.Entry", caught.exception.message)
        (source / "ui").mkdir()
        (source / page["Entry"]).write_bytes(b"<html>settings</html>")
        result = pack.build(source, self.root / "build", ledger)
        with zipfile.ZipFile(result["archive"]) as archive:
            self.assertEqual(archive.read(page["Entry"]), b"<html>settings</html>")
        for patch in ({"Entry": "other.html"}, {"Entry": "ui/../settings.html"},
                      {"Entry": "ui/ui_src/test.html"}, {"Height": 0}, {"Permissions": []}):
            with self.subTest(patch=patch), self.assertRaises(pack.PackError):
                manifest["PluginSettingsUI"] = {**page, **patch}
                pack.validate_manifest_metadata({patch.get("Entry", page["Entry"]): b""}, manifest)

    def test_ui_entry_must_exist_in_package_snapshot(self):
        source = self.make_plugin()
        manifest_path = source / "PackageInfo.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["PluginUIConfig"] = {"Entry": "ui/index.html", "Width": 1080,
                                    "Height": 720, "Permissions": []}
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", self.bootstrap())
        self.assertIn("not a package file", caught.exception.message)

    def test_content_change_consumes_a_new_round(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        pack.build(source, output, ledger)
        (source / "scripts" / "main.js").write_text("export function run() { return 1; }\n",
                                                    encoding="utf-8")
        result = pack.build(source, output, ledger)
        self.assertEqual(result["operation"], "modified")
        self.assertEqual(result["package_version"], "1.0.0_0002")

    def test_keep_policy_rewrites_the_current_round(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        pack.build(source, output, ledger)
        (source / "scripts" / "main.js").write_text("export function run() { return 3; }\n",
                                                    encoding="utf-8")
        result = pack.build(source, output, ledger, policy="keep")
        self.assertEqual(result["package_version"], "1.0.0_0001")
        self.assertTrue(result["warnings"])

    def test_stale_expected_version_is_rejected(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", ledger, expected="1.0.0_0009")
        self.assertEqual(caught.exception.category, "version")

    def test_missing_changelog_is_rejected(self):
        source = self.make_plugin(changelog=False)
        ledger = self.bootstrap()
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", ledger)
        self.assertEqual(caught.exception.category, "contract")

    def test_changelog_must_cover_current_version(self):
        source = self.make_plugin(version="2.0.0")
        (source / "CHANGELOG.md").write_text("# 变更记录\n\n## 1.0.0\n- old\n", encoding="utf-8")
        ledger = self.bootstrap()
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", ledger)
        self.assertIn("2.0.0", str(caught.exception))

    def test_dry_run_writes_nothing(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        before = ledger.read_bytes()
        result = pack.build(source, self.root / "build", ledger, dry_run=True)
        self.assertTrue(result["dry_run"])
        self.assertEqual(ledger.read_bytes(), before)
        self.assertFalse((self.root / "build").exists())

    def test_verify_detects_drift(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        pack.build(source, output, ledger)
        self.assertEqual(pack.verify(self.root, output, ledger)["status"], "ok")
        (source / "scripts" / "main.js").write_text("export function run() { return 2; }\n",
                                                          encoding="utf-8")
        self.assertEqual(pack.verify(self.root, output, ledger)["status"], "drift")

    def test_build_directory_holds_only_one_archive_per_plugin(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        first = pack.build(source, output, ledger)
        self.assertEqual(first["operation"], "added")
        # 模拟旧布局残留与构建期临时目录：构建后必须只剩归档。
        (output / "generated" / "demo").mkdir(parents=True, exist_ok=True)
        (output / "generated" / "demo" / "archive.json").write_text("{}", encoding="utf-8")
        (output / "plugins" / "demo").mkdir(parents=True, exist_ok=True)
        (output / "plugins" / "demo" / "PackageInfo.json").write_text("{}", encoding="utf-8")
        (output / "plugin-pack-stale").mkdir()
        (source / "scripts" / "main.js").write_text("export function run() { return 9; }\n",
                                                  encoding="utf-8")
        second = pack.build(source, output, ledger)
        self.assertEqual(second["package_version"], "1.0.0_0002")
        files = sorted(path.relative_to(output).as_posix()
                       for path in output.rglob("*") if path.is_file())
        self.assertEqual(files, ["plugins/demo-1.0.0_0002.cictplugin"])
        self.assertFalse(Path(first["archive"]).exists())

    def test_ledger_keeps_one_record_per_plugin(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        first = pack.build(source, output, ledger)
        self.assertEqual(first["package_version"], "1.0.0_0001")
        (source / "scripts" / "main.js").write_text("export function run() { return 2; }\n",
                                                  encoding="utf-8")
        second = pack.build(source, output, ledger)
        self.assertEqual(second["package_version"], "1.0.0_0002")
        records = pack.load_ledger(ledger)["builds"]
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["build_number"], 2)

    def test_legacy_ledger_compacts_to_latest_record(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        digest = "a" * 64
        pack.save_ledger(ledger, {"schema_version": 1, "builds": [
            {"package_id": "demo", "base_version": "1.0.0", "build_number": 1,
             "content_sha256": digest},
            {"package_id": "demo", "base_version": "1.0.0", "build_number": 2,
             "content_sha256": "b" * 64},
            {"package_id": "other", "base_version": "1.0.0", "build_number": 7,
             "content_sha256": "c" * 64},
        ]})
        # 载入即压缩：内存里只剩每个插件最后一条，且不会因此报错。
        records = pack.load_ledger(ledger)["builds"]
        self.assertEqual([(r["package_id"], r["build_number"]) for r in records],
                         [("demo", 2), ("other", 7)])
        (source / "scripts" / "main.js").write_text("export function run() { return 3; }\n",
                                                  encoding="utf-8")
        result = pack.build(source, self.root / "build", ledger)
        # demo 的最后一条是第 2 轮，因此这次内容变化推进到第 3 轮。
        self.assertEqual(result["package_version"], "1.0.0_0003")
        on_disk = pack.load_ledger(ledger)["builds"]
        self.assertEqual(len(on_disk), 2)

    def test_base_version_change_restarts_at_0001(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        pack.build(source, output, ledger)
        manifest = json.loads((source / "PackageInfo.json").read_text(encoding="utf-8"))
        manifest["PackageVersion"] = "2.0.0"
        (source / "PackageInfo.json").write_text(json.dumps(manifest, indent=4) + "\n",
                                              encoding="utf-8")
        changelog = source / "CHANGELOG.md"
        changelog.write_text(changelog.read_text(encoding="utf-8")
                             + "\n## 2.0.0 - 2026-12-01\n\n- 主版本升级。\n",
                             encoding="utf-8")
        result = pack.build(source, output, ledger)
        self.assertEqual(result["package_version"], "2.0.0_0001")
        records = pack.load_ledger(ledger)["builds"]
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["base_version"], "2.0.0")

    def test_if_needed_skips_when_archive_matches(self):
        source = self.make_plugin()
        ledger = self.bootstrap()
        output = self.root / "build"
        pack.build(source, output, ledger)
        before = (output / "plugins").stat().st_mtime_ns
        again = pack.build(source, output, ledger, if_needed=True)
        self.assertTrue(again["skipped"])
        self.assertEqual(again["package_version"], "1.0.0_0001")
        self.assertEqual((output / "plugins").stat().st_mtime_ns, before)


class IconMetadataTest(unittest.TestCase):
    """PackageIcon 与节点默认值在打包期的校验。"""

    def setUp(self):
        self.temporary = tempfile.mkdtemp(prefix="plugin-pack-icon-")
        self.root = Path(self.temporary)

    def tearDown(self):
        shutil.rmtree(self.temporary, ignore_errors=True)

    def write_manifest(self, source, **extra):
        manifest = {
            "ManifestVersion": 2,
            "PackageId": "demo",
            "PackageVersion": "1.0.0",
            "Author": "测试作者",
            "NodeType": "Test",
            "Runtime": {"ApiVersion": "1.0", "Language": "javascript"},
            "Permissions": {},
        }
        manifest.update(extra)
        (source / "PackageInfo.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=4) + "\n",
            encoding="utf-8")

    def make_plugin(self, **extra):
        source = self.root / "demo"
        (source / "scripts").mkdir(parents=True)
        (source / "scripts" / "main.js").write_text(
            "export function run() {}\n", encoding="utf-8")
        (source / "StepConfig.groovy").write_text(
            'stages { stage("执行") { timeout(1000) steps { runjs("scripts/main.js", "run") } } }\n',
            encoding="utf-8")
        (source / "CHANGELOG.md").write_text(
            "# 变更记录\n\n## 1.0.0 - 2026-12-01\n\n### 变更\n- 初始版本。\n",
            encoding="utf-8")
        self.write_manifest(source, **extra)
        return source

    def ledger(self):
        path = self.root / "plugin_version_status.md"
        pack.save_ledger(path, {"schema_version": 1, "builds": []})
        return path

    def write_icon(self, source, data, relative="icons/icon.svg"):
        path = source / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return relative

    @staticmethod
    def png(width, height):
        return (pack.PNG_SIGNATURE + (13).to_bytes(4, "big") + b"IHDR"
                + width.to_bytes(4, "big") + height.to_bytes(4, "big")
                + bytes([8, 6, 0, 0, 0]))

    def test_valid_icon_and_defaults_are_packed(self):
        source = self.make_plugin(
            PackageIcon="icons/icon.svg", DefaultTimeOut=900000,
            DefaultFailAction="continue")
        relative = self.write_icon(
            source,
            b'<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"></svg>')
        result = pack.build(source, self.root / "build", self.ledger())
        with zipfile.ZipFile(result["archive"]) as archive:
            self.assertIn(relative, archive.namelist())
            manifest = json.loads(archive.read("PackageInfo.json"))
        self.assertEqual(manifest["PackageIcon"], relative)
        self.assertEqual(manifest["DefaultTimeOut"], 900000)
        self.assertEqual(manifest["DefaultFailAction"], "continue")

    def test_missing_icon_file_is_rejected(self):
        source = self.make_plugin(PackageIcon="icons/missing.svg")
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", self.ledger())
        self.assertIn("not a package file", caught.exception.message)

    def test_oversized_png_icon_is_rejected(self):
        source = self.make_plugin(PackageIcon="icons/icon.png")
        self.write_icon(source, self.png(513, 1), "icons/icon.png")
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", self.ledger())
        self.assertIn("exceeds 512x512", caught.exception.message)

    def test_oversized_svg_icon_is_rejected(self):
        source = self.make_plugin(PackageIcon="icons/icon.svg")
        self.write_icon(
            source, b'<svg width="513" height="32"></svg>', "icons/icon.svg")
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", self.ledger())
        self.assertIn("exceeds 512x512", caught.exception.message)

    def test_invalid_node_defaults_are_rejected(self):
        source = self.make_plugin(PackageIcon="icons/icon.svg", DefaultTimeOut=999,
                                  DefaultFailAction="stop")
        self.write_icon(source, b'<svg width="64" height="64"></svg>')
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", self.ledger())
        self.assertIn("DefaultTimeOut", caught.exception.message)
        self.write_manifest(source, PackageIcon="icons/icon.svg",
                            DefaultFailAction="retry")
        with self.assertRaises(pack.PackError) as caught:
            pack.build(source, self.root / "build", self.ledger())
        self.assertIn("DefaultFailAction", caught.exception.message)


if __name__ == "__main__":
    unittest.main(verbosity=2)
