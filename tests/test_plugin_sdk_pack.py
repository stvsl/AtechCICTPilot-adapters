"""独立打包器只使用插件目录内的 SDK。"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import plugin_pack as pack


class PluginSDK(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "plugin"
        self.sdk = self.source / "scripts/sdk"
        self.sdk.mkdir(parents=True)
        self.entry = self.source / "scripts/main.js"

    def test_only_runtime_api_1_0_is_supported(self):
        manifest = {"ManifestVersion": 2, "PackageId": "demo", "PackageVersion": "1.0.0",
                    "Author": "测试作者", "NodeType": "Custom",
                    "Runtime": {"ApiVersion": "1.0", "Language": "javascript"}, "Permissions": {}}
        self.assertEqual(pack.parse_manifest(pack.json_bytes(manifest)), manifest)
        for version in ("1.1", 1.0, None):
            manifest["Runtime"]["ApiVersion"] = version
            with self.assertRaisesRegex(pack.PackError, "Runtime.ApiVersion"):
                pack.parse_manifest(pack.json_bytes(manifest))

    def test_isolated_source_and_fingerprint(self):
        self.entry.write_text("import { api } from './sdk/api.js';", encoding="utf-8")
        api = self.sdk / "api.js"
        api.write_text("export function api() {}", encoding="utf-8")
        first = pack.snapshot(self.source)
        self.assertEqual(set(first), {"scripts/main.js", "scripts/sdk/api.js"})
        neighbor = self.root / "neighbor"
        neighbor.mkdir()
        (neighbor / "api.js").write_text("export function api() { return 2; }", encoding="utf-8")
        self.assertEqual(first, pack.snapshot(self.source))
        api.write_text("export function api() { return 1; }", encoding="utf-8")
        self.assertNotEqual(pack.content_fingerprint(first),
                            pack.content_fingerprint(pack.snapshot(self.source)))

    def test_editor_metadata_does_not_change_release(self):
        self.entry.write_text("export function run() {}", encoding="utf-8")
        files = pack.snapshot(self.source)
        for name in (".atech-dev/atech/task.pyi", ".atech-dev/atech.d.ts",
                     "jsconfig.json", "pyrightconfig.json"):
            path = self.source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("editor", encoding="utf-8")
            self.assertFalse(pack.distributed(name))
        self.assertEqual(pack.snapshot(self.source), files)

    def test_old_alias_can_only_resolve_to_the_current_package(self):
        neighbor = self.root / "sdk/demo"
        neighbor.mkdir(parents=True)
        (neighbor / "api.js").write_text("export const api = 1;", encoding="utf-8")
        self.entry.write_text("import { api } from '@sdk/demo/api.js';", encoding="utf-8")
        with self.assertRaisesRegex(pack.PackError, "must be packaged locally"):
            pack.snapshot(self.source)
        local = self.source / "@sdk/demo"
        local.mkdir(parents=True)
        (local / "api.js").write_text("export const api = 2;", encoding="utf-8")
        self.assertEqual(pack.snapshot(self.source)["@sdk/demo/api.js"], b"export const api = 2;")

    def test_client_utility_modules_cannot_be_packaged(self):
        for relative in ("scripts/sdk/utils/time.js", "@atech/utils/time.js",
                         "atech/utils/time.py"):
            with self.subTest(relative=relative):
                path = self.source / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("client utility copy", encoding="utf-8")
                with self.assertRaisesRegex(pack.PackError, "provided by the client runtime"):
                    pack.snapshot(self.source)
                path.unlink()


if __name__ == "__main__":
    unittest.main()
