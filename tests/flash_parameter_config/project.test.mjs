import assert from "node:assert/strict";
import test from "node:test";
import {isProjectCandidate, projectZipOptions, projectTargets} from "../../flash_parameter_config/scripts/project.mjs";
import {unzipSync, zipSync} from "../../flash_parameter_config/ui/vendor/portable-xlsx.mjs";

const root = "temp://flash-project";
const standard = "05_Parameter/03_Excel/BootloaderTest.xlsx";

function targets(...paths) {
    const entries = paths.map(path => {
        const dir = path.endsWith("/");
        const uri = root + "/" + (dir ? path.slice(0, -1) : path);
        return {uri, name: uri.slice(uri.lastIndexOf("/") + 1), type: dir ? "directory" : "file"};
    });
    return projectTargets(root, entries.filter(isProjectCandidate));
}

test("平台通信工程缺表时保留外层目录，参数表与素材落在同一工程下", () => {
    assert.deepEqual(targets("EXXX_NM/project/E22H_Test.cfg", "EXXX_NM/test_Environment/Communication_Test.vxt"), {
        book: `${root}/EXXX_NM/${standard}`, flash: `${root}/EXXX_NM/09_FlashFiles`, created: true,
    });
});

test("根目录及配置子目录中的多份 cfg 共享同一个根，不把 cfg.ini 当作工程", () => {
    assert.deepEqual(targets("a.CFG", "01_ProjectCfg/b.cfg", "project/c.cfg", "other/file.cfg.ini"), {
        book: `${root}/${standard}`, flash: `${root}/09_FlashFiles`, created: true,
    });
    assert.equal(targets("outer/bench/a.cfg").book, `${root}/outer/bench/${standard}`);
});

test("标准目录决定工程根，保留备份表且不把素材放进备份目录", () => {
    assert.deepEqual(targets("A/" + standard, "A/a.cfg", "B/b.cfg", "资料/BootloaderTest.xlsx"), {
        book: `${root}/A/${standard}`, flash: `${root}/A/09_FlashFiles`, created: false,
    });
    assert.deepEqual(targets("资料/BOOTLOADERTEST.XLSX", "A/project/test.cfg"), {
        book: `${root}/A/${standard}`, flash: `${root}/A/09_FlashFiles`, created: true,
    });
    assert.throws(() => targets("资料/BOOTLOADERTEST.XLSX"), /找到 0 个工程根目录/);
});

test("复用已有目录的大小写，避免在 Linux 输出 Windows 同名路径", () => {
    assert.deepEqual(targets("cfg/a.cfg", "05_parameter/", "05_parameter/03_EXCEL/", "09_flashfiles/"), {
        book: `${root}/05_parameter/03_EXCEL/BootloaderTest.xlsx`, flash: `${root}/09_flashfiles`, created: true,
    });
});

test("多份表、无配置或多个工程根时不猜测写入位置", () => {
    assert.throws(() => targets(standard, "B/" + standard.toUpperCase(), "a.cfg"), /实际找到 2 项/);
    assert.throws(() => targets("readme", "fakecfg", "folder.cfg/"), /找到 0 个工程根目录/);
    assert.throws(() => targets("A/project/a.cfg", "B/project/b.cfg"), /找到 2 个工程根目录/);
});

test("文件占位、同名目录和大小写歧义必须在写入前拒绝", () => {
    assert.throws(() => targets("a.cfg", "05_Parameter"), /目录名称冲突/);
    assert.throws(() => targets("a.cfg", "05_Parameter/03_excel"), /目录名称冲突/);
    assert.throws(() => targets("a.cfg", standard + "/"), /参数表名称冲突/);
    assert.throws(() => targets("a.cfg", "09_FlashFiles/", "09_flashfiles/"), /目录名称冲突/);
    assert.throws(() => targets(standard, "09_FlashFiles"), /目录名称冲突/);
});

test("工程以原生存储模式覆盖本次产物，不设置内容大小上限", () => {
    assert.deepEqual(projectZipOptions, {compression: "store", overwrite: true});
    assert.ok(Object.isFrozen(projectZipOptions));
});

test("小样本校验 ZIP 两处 CRC 和取消处理", () => {
    const data = Uint8Array.from("123456789", c => c.charCodeAt(0));
    const chunks = [];
    const zip = zipSync({"test.cbf": data}, {level: 0, onZipChunk: n => chunks.push(n)});
    assert.deepEqual(chunks, [data.length]);
    // 用标准 CRC32 校验向量分别核对本地文件头和中央目录。
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    assert.equal(view.getUint32(14, true), 0xcbf43926);
    assert.equal(view.getUint32(30 + "test.cbf".length + data.length + 16, true), 0xcbf43926);
    assert.deepEqual(unzipSync(zip)["test.cbf"], data);
    assert.throws(() => zipSync({"test.cbf": data}, {level: 0, onZipChunk() { throw new Error("取消"); }}), /取消/);
});
