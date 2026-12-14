import { resolveSync } from "./support/atech_hooks.mjs";
/* 使用真实脚本的 HTML 转换入口，覆盖宿主返回 Win32 扩展路径时的命令参数。 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const entryUrl = new URL("../canoe_test_adapter/scripts/canoe_test.js", import.meta.url).href;
const runtimeStub = "data:text/javascript," + encodeURIComponent(`
    export const fixture = {};
    export function device() { return "19"; }
    export function activeTimeMs() { return 0; }
    export const monotonicMs = activeTimeMs;
    export function setPauseHandlers() {}
    export function info() {}
    export function checkCancelled() {}
    export function isCancelled() { return false; }
    export function warning(message) { fixture.warnings.push(message); }
    export function exists(uri) { return fixture.files.has(uri); }
    export function mkdir(uri) { fixture.created = uri; }
    export function remove(uri) {
        fixture.removed.push(uri);
        fixture.files.delete(uri);
    }
    export function nativePath(uri) { return fixture.nativePaths.get(uri); }
    export function resolveExecutable(id) {
        return fixture.executables[id];
    }
    export function run(request) {
        fixture.requests.push(request);
        if (fixture.createOutput) {
            fixture.files.add(fixture.outputUri);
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
            export { nativeFileUri };
            export function convertHtmlFixture(root, prefix, inputs) {
                run.projectRootUri = root;
                batch.currentReportPrefix = prefix;
                run.reportTypes = [REPORT_TYPE_HTML];
                batch.generatedReports = [];
                batch.reportErrors = [];
                convertXmlReportsToHtml(inputs);
                return { reports: batch.generatedReports.slice(), errors: batch.reportErrors.slice() };
            }
        ` };
    }
});

const { fixture } = await import(runtimeStub);
const { nativeFileUri, convertHtmlFixture } = await import(entryUrl);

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
            CANOE_EXECUTABLE: String.raw`\\?\C:\Program Files\Vector CANoe 19\Exec64\CANoe64.exe`,
            CANOE_SABCMD: String.raw`\\?\C:\Program Files\Vector CANoe 19\Exec64\sabcmd.exe`
        },
        nativePaths: new Map([
            [xmlUri, String.raw`\\?\C:\工作区\报告 (15.0)#100%-report.xml`],
            [outputUri, String.raw`\\?\C:\工作区\报告 (15.0)#100%-report.html`]
        ]),
        files: new Set([xmlUri]),
        outputUri,
        requests: [],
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
        timeoutMs: 120000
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
