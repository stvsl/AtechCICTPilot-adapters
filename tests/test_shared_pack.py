"""独立打包器只装入静态依赖及其传递依赖。"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import plugin_pack as pack


class SharedModules(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.source = root / "plugin"
        self.utils = root / "utils/javascript"
        self.sdk = root / "sdk/demo"
        for directory in [self.source, self.utils, self.sdk]:
            directory.mkdir(parents=True)
        self.entry = self.source / "entry.js"
        self.entry.write_text("import {\n api\n} from '@sdk/demo/api.js';\n"
                              "/* import '@utils/not_used.js'; */\n"
                              "const s = \"import '@utils/not_used.js';\";", encoding="utf8")

    def test_dependencies(self):
        with self.assertRaises(pack.PackError):
            pack.snapshot(self.source)
        (self.sdk / "api.js").write_text("export { api } from '@utils/input.js';")
        used = self.utils / "input.js"
        used.write_text("export function api() {}")
        first = pack.snapshot(self.source)
        self.assertEqual(set(first), {"entry.js", "@utils/input.js", "@sdk/demo/api.js"})
        (self.utils / "extra.js").write_text("")
        self.assertEqual(first, pack.snapshot(self.source))
        used.write_text("export function api() { return 1; }")
        self.assertNotEqual(pack.content_fingerprint(first),
                            pack.content_fingerprint(pack.snapshot(self.source)))

    def test_unsafe(self):
        for name in ["@sdk/../mod.js", "@utils/nul.js", "@utils/Mixed.js", "@utils/../bad.js"]:
            with self.subTest(name=name), self.assertRaises(pack.PackError):
                self.entry.write_text(f"import '{name}';")
                pack.snapshot(self.source)
        self.entry.write_text("")
        (self.source / "@utils").mkdir()
        with self.assertRaises(pack.PackError):
            pack.snapshot(self.source)


if __name__ == "__main__":
    unittest.main()
