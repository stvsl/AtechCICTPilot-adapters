import { resolveSync } from "./support/atech_hooks.mjs";
/* 使用真实报告转换入口，覆盖命令参数、长耗时转换与取消。 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const entryUrl = new URL("../canoe_test_adapter/scripts/canoe_test.js", import.meta.url).href;
const runtimeStub = "data:text/javascript," + encodeURIComponent(`
    export const fixture = {};
    export function device() { return "19"; }
    export function activeTimeMs() { return 0; }
    export function monotonicMs() { return fixture.now; }
    export function setPauseHandlers() {}
    export function info() {}
    export function checkCancelled() { if (isCancelled()) throw new Error("任务已取消"); }
    export function isCancelled() { return fixture.cancelled; }
    export function sleep(ms) {
        fixture.delays.push(ms);
        fixture.now += ms;
        if (fixture.cancelOnDelay) fixture.cancelled = true;
    }
    export function warning(message) { fixture.warnings.push(message); }
    export function exists(uri) { return fixture.files.has(uri); }
    export function mkdir(uri) { fixture.created = uri; fixture.files.add(uri); }
    export function readText(uri) { fixture.resource = uri; return "# 测试步骤"; }
    export function writeText(uri, text) { fixture.script = [uri, text]; fixture.files.add(uri); }
    export function copy(src, dest) {
        if (src.endsWith("/complete.html") && !exists(src)) throw new Error("缺少合并结果");
        fixture.copies.push([src, dest]);
        fixture.files.add(dest);
    }
    export function remove(uri) {
        fixture.removed.push(uri);
        fixture.files.delete(uri);
    }
    export function nativePath(uri) {
        if (uri.startsWith("plugin://")) throw new Error("包资源没有本机路径");
        return fixture.nativePaths.get(uri) || uri.replace("temp://", "C:/temp/");
    }
    export function resolveExecutable(id) {
        return fixture.executables[id];
    }
    export function run(request) {
        fixture.requests.push(request);
        fixture.onRun?.(request);
        if (request.executable === "powershell") {
            if (request.arguments.includes("-Merge")) {
                if (fixture.complete) fixture.files.add(request.workingDirectoryUri + "/complete.html");
                return fixture.mergeResult;
            }
            if (fixture.stream) fixture.files.add(request.workingDirectoryUri + "/token");
            if (fixture.steps) fixture.files.add(request.workingDirectoryUri + "/steps.xml");
            return fixture.helperResult;
        }
        if (fixture.createOutput) {
            const layout = request.arguments[2]?.endsWith("/layout.html");
            fixture.files.add(layout ? request.arguments[2].replace("file:///C:/temp/", "temp://") : fixture.outputUri);
        }
        return fixture.result;
    }
`);

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (["@atech/fs", "@atech/cli", "@atech/task", "@atech/task/case", "@atech/com"]
                .includes(specifier)) {
            return { url: runtimeStub, shortCircuit: true };
        }
        return resolveSync(specifier, context, nextResolve);
    },
    load(url, context, nextLoad) {
        const loaded = nextLoad(url, context);
        if (url !== entryUrl) {
            return loaded;
        }
        // 仅测试装载暴露内部入口，生产脚本的导出契约保持原状。
        return { ...loaded, source: loaded.source + `
            export { nativeFileUri, nativeReportFormat, convertNativeReports, runReportViewer, convertHtml };
            export function convertHtmlFixture(root, prefix, inputs, sources = []) {
                run.projectRootUri = root;
                batch.currentReportPrefix = prefix;
                run.reportTypes = [REPORT_TYPE_HTML];
                batch.generatedReports = [];
                batch.reportErrors = [];
                convertXmlReportsToHtml(inputs, sources);
                return { reports: batch.generatedReports.slice(), errors: batch.reportErrors.slice() };
            }
        ` };
    }
});

const { fixture } = await import(runtimeStub);
const { nativeFileUri, nativeReportFormat, convertHtmlFixture, convertNativeReports, runReportViewer, convertHtml } = await import(entryUrl);

for (const [name, input, expected] of [
    ["普通盘符路径", String.raw`C:\Program Files\Vector CANoe 19\Report\onepage.xslt`,
        "file:///C:/Program Files/Vector CANoe 19/Report/onepage.xslt"],
    ["扩展盘符路径", String.raw`\\?\C:\Program Files\Vector CANoe 19\Report\onepage.xslt`,
        "file:///C:/Program Files/Vector CANoe 19/Report/onepage.xslt"],
    ["扩展路径的正斜杠形式", "//?/C:/报告 (15.0)#100%.xml",
        "file:///C:/报告 (15.0)#100%.xml"],
    ["普通 UNC 路径", String.raw`\\server\share\报告.xml`,
        "file://server/share/报告.xml"],
    ["扩展 UNC 路径", String.raw`\\?\UNC\server\share\报告.xml`,
        "file://server/share/报告.xml"],
    ["小写 UNC 前缀", "//?/unc/server/share/report.xml",
        "file://server/share/report.xml"],
    ["POSIX 路径", "/reports/report.xml", "file:///reports/report.xml"]
]) {
    test(`sabcmd 文件 URI 正确处理${name}`, () => {
        assert.equal(nativeFileUri(input), expected);
    });
}

const root = "workspace://canoe-test/project";
const prefix = "报告 (15.0)#100%";
const xmlUri = `${root}/reports/${prefix}-report.xml`;
const outputUri = `${root}/reports/${prefix}-report.html`;

function resetFixture() {
    Object.assign(fixture, {
        executables: {
            CANOE_REPORT_VIEWER: String.raw`\\?\C:\Vector 19\ReportViewerCli.exe`,
            CANOE_REPORT_STEPS: "powershell",
            CANOE_EXECUTABLE: String.raw`\\?\C:\Program Files\Vector CANoe 19\Exec64\CANoe64.exe`,
            CANOE_SABCMD: String.raw`\\?\C:\Program Files\Vector CANoe 19\Exec64\sabcmd.exe`
        },
        nativePaths: new Map([
            [xmlUri, String.raw`\\?\C:\工作区\报告 (15.0)#100%-report.xml`],
            [outputUri, String.raw`\\?\C:\工作区\报告 (15.0)#100%-report.html`]
        ]),
        files: new Set([xmlUri]),
        outputUri,
        now: 0,
        delays: [],
        cancelled: false,
        cancelOnDelay: false,
        onRun: undefined,
        requests: [],
        copies: [],
        steps: true,
        stream: false,
        complete: true,
        mergeResult: { crashed: false, exitCode: 0 },
        helperResult: { crashed: false, exitCode: 0 },
        removed: [],
        warnings: [],
        createOutput: true,
        result: { crashed: false, exitCode: 0 }
    });
}

test("HTML 转换清除样式表和输入输出路径的扩展前缀后登记报告", () => {
    resetFixture();
    fixture.files.add(outputUri);
    const result = convertHtmlFixture(root, prefix, [xmlUri]);
    assert.deepEqual(fixture.requests, [{
        executable: fixture.executables.CANOE_SABCMD,
        arguments: [
            "file:///C:/Program Files/Vector CANoe 19/Exec64/Report/onepage.xslt",
            "file:///C:/工作区/报告 (15.0)#100%-report.xml",
            "file:///C:/工作区/报告 (15.0)#100%-report.html"
        ],
        workingDirectoryUri: root,
        timeoutMs: 0
    }]);
    assert.deepEqual(fixture.removed, [outputUri]);
    assert.deepEqual(result, { reports: [{ type: "HTML", uri: outputUri }], errors: [] });
});

test("本机工程只读，HTML 转换和同名旧输出清理都在工作区", () => {
    resetFixture();
    const local = "input://CANOE_PROJECT/nested";
    const source = local + "/reports/result.xml";
    const prior = local + "/reports/" + prefix + "-report.html";
    const output = "workspace://canoe-test/reports/" + prefix + "-report.html";
    fixture.outputUri = output;
    fixture.files = new Set([source, prior, output]);
    fixture.nativePaths.set(source, "C:/bench/reports/result.xml");
    fixture.nativePaths.set(output, "C:/task/reports/new.html");
    const result = convertHtmlFixture(local, prefix, [source]);
    assert.equal(fixture.requests[0].workingDirectoryUri, "workspace://canoe-test");
    assert.equal(fixture.created, "workspace://canoe-test/reports");
    assert.deepEqual(fixture.removed, [output]);
    assert.ok(fixture.files.has(prior));
    assert.deepEqual(result, {reports: [{type: "HTML", uri: output}], errors: []});
});

test("sabcmd 失败时保留诊断且不登记 HTML 报告", () => {
    resetFixture();
    fixture.createOutput = false;
    fixture.result = {
        crashed: false,
        exitCode: 4,
        standardErrorLocalText: "cannot open stylesheet"
    };
    const result = convertHtmlFixture(root, prefix, [xmlUri]);
    assert.deepEqual(result.reports, []);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /退出码 4.*cannot open stylesheet/);
    assert.deepEqual(fixture.warnings, result.errors);
});

test("sabcmd 成功但没有产物时转换失败", () => {
    resetFixture();
    fixture.createOutput = false;
    const result = convertHtmlFixture(root, prefix, [xmlUri]);
    assert.deepEqual(result.reports, []);
    assert.deepEqual(result.errors, ["CANoe sabcmd 未生成所需的 HTML 报告"]);
});

test("HTML 源报告缺失时停止转换并记录失败", () => {
    resetFixture();
    fixture.files.clear();
    const result = convertHtmlFixture(root, prefix, [xmlUri]);
    assert.deepEqual(fixture.requests, []);
    assert.deepEqual(result.reports, []);
    assert.match(result.errors[0], /找不到生成 CANoe HTML 报告所需的源文件/);
});

test("HTML 请求保留原生步骤，单独 XML 不依赖查看器", () => {
    assert.equal(nativeReportFormat(["HTML"]), 1);
    assert.equal(nativeReportFormat(["XML", "HTML"]), 1);
    assert.equal(nativeReportFormat(["XML"]), 2);
});

const original = "input://project/native.vtestreport";
const sources = [original];

test("XML 导出和 HTML 补步骤复用同一份已迁移副本，转换后才清理", async () => {
    resetFixture();
    convertHtmlFixture(root, prefix, []);
    fixture.outputUri = xmlUri;
    fixture.onRun = request => {
        if (request.executable === fixture.executables.CANOE_SABCMD) fixture.outputUri = outputUri;
    };
    const result = await convertNativeReports([original], "XML", "-e", true, convertHtml);
    assert.deepEqual(result, [xmlUri]);
    const dir = fixture.requests[1].workingDirectoryUri;
    assert.deepEqual(fixture.copies, [[original, dir + "/source.vtestreport"], [xmlUri, dir + "/source.xml"]]);
    assert.deepEqual(fixture.removed, [xmlUri, dir]);
    assert.ok(fixture.files.has(xmlUri) && fixture.files.has(outputUri));
    assert.equal(fixture.requests[0].timeoutMs, 0);
    assert.match(fixture.requests[0].arguments[0], /^-r=C:\/temp\/.+\/source.vtestreport$/);
});

test("单选 HTML 直接导出临时 XML，不重复复制或留下中间产物", async () => {
    resetFixture();
    convertHtmlFixture(root, prefix, []);
    fixture.onRun = request => {
        fixture.outputUri = request.executable === fixture.executables.CANOE_REPORT_VIEWER
            ? request.arguments[1].replace("-e=C:/temp/", "temp://") : outputUri;
    };
    const outputs = await convertNativeReports([original], "XML", "-e", false, convertHtml);
    const dir = fixture.requests[1].workingDirectoryUri;
    assert.deepEqual(outputs, []);
    assert.deepEqual(fixture.copies, [[original, dir + "/source.vtestreport"]]);
    assert.equal(fixture.requests[0].arguments[1], dir.replace("temp://", "-e=C:/temp/") + "/source.xml");
    assert.deepEqual(fixture.removed, [dir]);
    assert.ok(fixture.files.has(outputUri));
});

function exportPdf() {
    fixture.outputUri = `${root}/reports/result.pdf`;
    return runReportViewer(xmlUri, "-p", fixture.outputUri, "PDF", fixture.executables.CANOE_REPORT_VIEWER);
}

test("PDF 转换超过原 120 秒仍可在查看器就绪后重试成功", async () => {
    resetFixture();
    fixture.onRun = () => {
        fixture.now += 180000;
        fixture.result = { exitCode: fixture.requests.length === 1 ? 104 : 0 };
    };
    await exportPdf();
    assert.deepEqual(fixture.requests.map(request => request.timeoutMs), [0, 0]);
    assert.deepEqual(fixture.delays, [1000]);
    assert.deepEqual(fixture.removed, [fixture.outputUri]);
    assert.ok(fixture.files.has(fixture.outputUri));
});

test("查看器重试间收到取消后不再启动转换", async () => {
    resetFixture();
    fixture.cancelOnDelay = true;
    fixture.result = { exitCode: 104 };
    await assert.rejects(exportPdf(), /任务已取消/);
    assert.equal(fixture.requests.length, 1);
    assert.ok(!fixture.files.has(fixture.outputUri));
});

test("查看器明确失败时立即返回诊断并清除残留 PDF", async () => {
    resetFixture();
    fixture.result = { exitCode: 5, standardErrorLocalText: "permission denied" };
    await assert.rejects(exportPdf(), /退出码 5.*permission denied/);
    assert.equal(fixture.requests.length, 1);
    assert.deepEqual(fixture.delays, []);
    assert.ok(!fixture.files.has(fixture.outputUri));
});

test("只用临时步骤 XML 生成 HTML，保留原始 XML 和原生文件", () => {
    resetFixture();
    const result = convertHtmlFixture(root, prefix, [xmlUri], sources);
    const [helper, transform] = fixture.requests;
    assert.equal(helper.timeoutMs, 0);
    assert.equal(transform.timeoutMs, 0);
    const dir = helper.workingDirectoryUri;
    assert.equal(fixture.resource, "plugin://scripts/canoe_test/report_steps.ps1");
    assert.deepEqual(fixture.script, [dir + "/report_steps.ps1", "\uFEFF# 测试步骤"]);
    assert.deepEqual(fixture.copies, [
        [original, dir + "/0.vtestreport"], [xmlUri, dir + "/source.xml"]
    ]);
    assert.deepEqual(helper.arguments.slice(-3), [
        dir.replace("temp://", "C:/temp/") + "/report_steps.ps1", "-Viewer", "C:/Vector 19/ReportViewerCli.exe"
    ]);
    assert.equal(transform.arguments[1], dir.replace("temp://", "file:///C:/temp/") + "/steps.xml");
    assert.deepEqual(fixture.removed, [dir]);
    assert.deepEqual(result.reports, [{ type: "HTML", uri: outputUri }]);
});

test("大报告只对临时模板调用 sabcmd，合并后才登记最终文件", () => {
    resetFixture();
    fixture.stream = true;
    const result = convertHtmlFixture(root, prefix, [xmlUri], sources);
    const [helper, transform, merge] = fixture.requests;
    const dir = helper.workingDirectoryUri;
    assert.equal(transform.arguments[2], dir.replace("temp://", "file:///C:/temp/") + "/layout.html");
    assert.equal(merge.workingDirectoryUri, dir);
    assert.equal(merge.arguments.at(-1), "-Merge");
    assert.equal(merge.timeoutMs, 0);
    assert.deepEqual(fixture.copies.at(-1), [dir + "/complete.html", outputUri]);
    assert.deepEqual(result, {reports: [{ type: "HTML", uri: outputUri }], errors: []});
    assert.deepEqual(fixture.removed, [dir]);
});

test("合并失败或缺少产物不发布模板、残留文件或旧报告", () => {
    for (const failed of [true, false]) {
        resetFixture();
        fixture.stream = true;
        fixture.files.add(outputUri);
        fixture.complete = failed;
        if (failed) fixture.mergeResult = {exitCode: 1, standardErrorLocalText: "Invalid CANoe row"};
        const result = convertHtmlFixture(root, prefix, [xmlUri], sources);
        assert.deepEqual(result.reports, []);
        assert.match(result.errors[0], failed ? /Invalid CANoe row/ : /缺少合并结果/);
        assert.equal(fixture.copies.some(([, dest]) => dest === outputUri), false);
        assert.deepEqual(fixture.removed, [fixture.requests[0].workingDirectoryUri]);
    }
});

test("渲染后收到取消不再合并，清理本次临时目录", () => {
    resetFixture();
    fixture.stream = true;
    fixture.onRun = request => {
        if (request.executable === fixture.executables.CANOE_SABCMD) fixture.cancelled = true;
    };
    assert.throws(() => convertHtmlFixture(root, prefix, [xmlUri], sources), /任务已取消/);
    assert.equal(fixture.requests.length, 2);
    assert.deepEqual(fixture.removed, [fixture.requests[0].workingDirectoryUri]);
});

test("原 XML 已有步骤时不重复补写；提取失败时不采用残留输出并告警", () => {
    for (const failed of [false, true]) {
        resetFixture();
        fixture.steps = failed;
        if (failed) fixture.helperResult = { exitCode: 1, standardErrorLocalText: "identity mismatch" };
        const result = convertHtmlFixture(root, prefix, [xmlUri], sources);
        assert.equal(fixture.requests[1].arguments[1], nativeFileUri(fixture.nativePaths.get(xmlUri)));
        assert.equal(fixture.warnings.length, failed ? 1 : 0);
        if (failed) assert.match(fixture.warnings[0], /identity mismatch/);
        assert.equal(result.reports.length, 1);
        assert.deepEqual(fixture.removed, [fixture.requests[0].workingDirectoryUri]);
    }
});
