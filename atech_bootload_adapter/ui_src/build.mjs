import {mkdir, readFile, readdir, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

// 只交付页面资产；说明、构建脚本和测试保留在 ui_src。
const assets = [
    "index.html", "lib/auto-ui.js", "lib/panel.css", "lib/panel.mjs", "src/page.css",
    "lib/select.css", "lib/select.mjs",
    "lib/components.css", "lib/components.mjs", "lib/spin.mjs",
    "src/projects.mjs",
    "src/page.mjs", "src/host-api.mjs", "src/protocol-transport.mjs", "src/configuration.mjs", "src/task-archive.mjs",
];
const shared = ["scripts/bootload/fields.js", "scripts/vendor/js-yaml.js", "scripts/vendor/js-yaml.LICENSE"];
assets.push(...shared);
const flags = process.argv.slice(2);
const check = flags.length === 1 && flags[0] === "--check";
if (flags.length && !check) throw new Error("用法：node ui_src/build.mjs [--check]");
const expected = new Set(assets);
async function checkInventory(directory, prefix = "") {
    for (const entry of await readdir(directory, {withFileTypes: true})) {
        const relative = prefix + entry.name;
        if (entry.isDirectory() && assets.some((path) => path.startsWith(`${relative}/`))) {
            await checkInventory(join(directory, entry.name), `${relative}/`);
        } else if (!entry.isFile() || !expected.has(relative)) {
            throw new Error(`发包目录包含非预期项目：${relative}`);
        }
    }
}
if (check) await checkInventory(fileURLToPath(new URL("../ui/", import.meta.url)));
for (const path of assets) {
    let source = await readFile(new URL(shared.includes(path) ? "../" + path : path, import.meta.url));
    if (path === "src/task-archive.mjs") {
        source = Buffer.from(source.toString("utf8").replace("../../scripts/bootload/", "../scripts/bootload/"));
    }
    const destination = new URL(`../ui/${path}`, import.meta.url);
    if (check) {
        if (!source.equals(await readFile(destination))) throw new Error(`静态产物已过期：${path}`);
    } else {
        await mkdir(new URL(".", destination), {recursive: true});
        await writeFile(destination, source);
    }
}
process.stdout.write(`${check ? "校验" : "构建"} ${assets.length} 个 UI 资产完成。\n`);
