import assert from "node:assert/strict";
import test from "node:test";
import {checkPackSize, projectTargets} from "../../flash_parameter_config/scripts/project.mjs";
import {unzipSync, zipSync} from "../../flash_parameter_config/ui/vendor/portable-xlsx.mjs";

const root = "temp://flash-project";
const standard = "05_Parameter/03_Excel/BootloaderTest.xlsx";

function targets(...paths) {
    const entries = paths.map(path => {
        const dir = path.endsWith("/");
        const uri = root + "/" + (dir ? path.slice(0, -1) : path);
        return {uri, name: uri.slice(uri.lastIndexOf("/") + 1), type: dir ? "directory" : "file"};
    });
    return projectTargets(root, entries);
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

test("工程容量按所有文件展开后合计，不再拒绝超过 64 MiB 的编译文件", () => {
    const file = size => ({type: "file", size});
    const limit = 256 * 1024 * 1024;
    assert.equal(checkPackSize([file(79592826), file(79592694), file(17441920), {type: "directory"}]), "168.4");
    assert.equal(checkPackSize([file(limit)]), "256.0");
    assert.throws(() => checkPackSize([file(limit), file(1)]), /超过插件内存打包上限/);
    assert.throws(() => checkPackSize(new Array(65535)), /ZIP64/);
});

test("超千万字节的单文件分块校验，CRC 与独立 ZIP 实现一致", () => {
    const block = 1024 * 1024;
    const data = new Uint8Array(11 * block + 37);
    data[0] = 7;
    data[block] = 9;
    data[data.length - 1] = 43;
    const chunks = [];
    const zip = zipSync({"test.cbf": data}, {level: 0, onZipChunk: n => chunks.push(n)});
    assert.deepEqual(chunks, [...Array(11).fill(block), 37]);
    // Python zipfile 写入相同样本的 CRC32，分别核对本地文件头和中央目录。
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    assert.equal(view.getUint32(14, true), 0x99c85744);
    assert.equal(view.getUint32(30 + "test.cbf".length + data.length + 16, true), 0x99c85744);
    assert.deepEqual(unzipSync(zip)["test.cbf"], data);
    assert.throws(() => zipSync({"test.cbf": data}, {level: 0, onZipChunk() { throw new Error("取消"); }}), /取消/);
});
