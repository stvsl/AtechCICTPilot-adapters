import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { resolveSync } from "./support/atech_hooks.mjs";

const entry = new URL("../canoe_test_adapter/scripts/canoe_test.js", import.meta.url).href;
const stub = "data:text/javascript," + encodeURIComponent(`
    export const data = {};
    export function info() {}
    export function progress() {}
    export function writeText(uri, value) { data.summary = JSON.parse(value); }
    export function warning(text) { data.warnings.push(text); }
    export function device() { return "16"; }
    export function setPauseHandlers() {}
    export function checkCancelled() {}
    export function isCancelled() { return false; }
    export function checkpoint() {}
    export function id() { return "task"; }
    export function input(key) {
        if (key === "CANOE_REPORT_TYPE") return data.reportTypes;
        if (key !== "CANOE_ENABLE_RECORDING") throw Error("未声明的输入");
        return data.recording;
    }
    export function nodeId() { return "node"; }
    export function sha256(text) { return String(data.ids.indexOf(text) + 1 || data.ids.push(text)); }
    export function monotonicMs() { return data.now; }
    export function activeTimeMs() { return data.now; }
    export function sleep(ms) { data.now += ms; data.tick?.(); }
    export function exists(uri) { return data.privateRoot === uri || data.files.has(uri); }
    export function mkdir(uri) { if (uri.startsWith("temp://blf-")) data.privateRoot = uri; }
    export function nativePath(uri) { return "C:/temp/" + uri.slice(7); }
    export function list(root, recursive) {
        if (data.listError) throw Error("目录不可读");
        if (![data.root, data.privateRoot].includes(root) || !recursive) throw Error("扫描越界");
        return [...data.files.values()].filter(item => item.uri.startsWith(root + "/"));
    }
    export function copy(src, dest) {
        if ((!data.stopped && src.toLowerCase().endsWith(".blf")) || data.broken === src) throw Error("不能复制");
        data.copies.set(dest, {...data.files.get(src)});
        data.onCopy?.(src);
    }
    export function stat(uri) { return data.files.get(uri) || data.copies.get(uri); }
    export function move(src, dest) {
        if (!data.copies.has(src) || data.copies.has(dest)) throw Error("暂存路径冲突");
        data.copies.set(dest, data.copies.get(src));
        data.copies.delete(src);
    }
    export function createZip(root, dest, options) {
        data.methods.push(options.compression);
        if (data.legacy && options.compression === "deflate")
            throw Error("createZip 仅支持 compression=store、布尔值 overwrite 和非负整数 maxBytes");
        if (data.zipError) throw Error(data.zipError);
        let bytes = 0;
        for (const [uri, file] of data.copies) {
            if (!uri.startsWith(root + "/")) continue;
            data.archived.set(uri.slice(root.length + 1), file.size);
            bytes += file.size;
        }
        data.copies.set(dest, {size: bytes});
        return {bytes, archiveBytes: bytes};
    }
    export function remove(uri, recursive) {
        for (const key of data.copies.keys()) {
            if (key === uri || (recursive && key.startsWith(uri + "/"))) data.copies.delete(key);
        }
    }
    export function publish(...args) { data.published.push(args); }
`);
registerHooks({
    resolve(name, context, next) {
        if (name.startsWith("@atech/utils/")) return resolveSync(name, context, next);
        if (name.startsWith("@atech/")) return {url: stub, shortCircuit: true};
        return next(name, context);
    },
    load(url, context, next) {
        const loaded = next(url, context);
        if (url !== entry) return loaded;
        return {...loaded, source: loaded.source + `
            export async function simulate(root, index, stop, state) {
                if (!state.resume) run = createRunState();
                run.reportTypes = requiredChoices("CANOE_REPORT_TYPE", SUPPORTED_REPORT_TYPES);
                run.projectRootUri = root;
                run.configurationPlans[index] = {configuration: "test.cfg", reportPrefix: "test", testCaseNames: []};
                prepareProjectExecution(index);
                canoe.configurationUri = batch.configurationUri;
                canoe.closeConfiguration = stop;
                canoe.ensureMeasurementStarted = async () => {
                    state.events.push("测量启动");
                    if (state.startFailure) throw Error("测量启动失败");
                    state.onMeasurement?.();
                    return false;
                };
                try {
                    if (state.configuration) {
                        openConfiguration = async () => { canoe.configuration = state.configuration; };
                        configureProjectTests = async () => {
                            if (nativeReportRequested()) {
                                batch.testConfigurationReport = {set: (...args) => state.nativeOptions.push(args)};
                            }
                        };
                        await configure();
                    } else {
                        reportFileSnapshot(null, true);
                    }
                    await startMeasurement();
                    state.duringTest?.();
                    batch.recorder?.checkProjectRecording();
                    batch.recorder?.checkProjectRecording();
                    if (state.completed) {
                        batch.testStarted = batch.executionCompleted = true;
                        if (state.reportTypes.includes("XML")) {
                            batch.testConfigurationReport = null;
                        }
                        await collectCurrentProjectArtifacts();
                    }
                } finally {
                    if (state.postOnly) {
                        await collectArtifacts();
                        await collectArtifacts();
                    } else {
                        await closeProjectResources();
                    }
                }
                updateProjectOutcome();
                if (!state.defer && !state.postOnly) run.blfArchive.publish(run.projectOutcomes);
                return batch.activeProject;
            }
        `};
    }
});
const {data} = await import(stub);
const {simulate} = await import(entry);
test.beforeEach(() => Object.assign(data, {
    root: "input://project", now: 0, files: new Map(), copies: new Map(), ids: [], warnings: [], published: [],
    events: [], configuration: null, privateRoot: null, startFailure: false,
    reportTypes: "BLF", nativeOptions: [], completed: false,
    oldActive: false, onMeasurement: null, duringTest: null, recording: true, postOnly: false,
    tick: null, onCopy: null, broken: "", listError: false, stopped: false,
    archived: new Map(), methods: [], zipError: "", legacy: false, resume: false, defer: false, summary: null
}));
function log(file, size = 30, ms = 100) {
    const uri = data.root + "/" + file;
    data.files.set(uri, {uri, type: "file", size, modifiedAt: new Date(ms)});
    return uri;
}
function run(stop, index = 0) {
    data.stopped = false;
    return simulate(data.root, index, async () => {
        stop();
        data.events.push("测量停止");
        data.stopped = true;
    }, data);
}

const zipUri = "artifact://canoe-test/reports/BLF日志.zip";

test("多批次只发布一个 ZIP，同名分卷按来源和原相对路径隔离", async () => {
    data.defer = true;
    log("old.blf");
    log("08_TestLog/fixed.blf");
    const first = await run(() => {
        log("08_TestLog/fixed.blf", 30, 200);
        log("a/part.BLF");
        log("b/part.BLF");
        log("unused.blf.tmp");
        log("report.xml");
    });
    assert.deepEqual(data.published, []);
    data.resume = true;
    data.defer = false;
    const second = await run(() => log("a/part.BLF", 31), 1);
    assert.deepEqual(first.Logs.map(item => item.Source), ["08_TestLog/fixed.blf", "a/part.BLF", "b/part.BLF"]);
    assert.equal(second.Logs.length, 1);
    assert.deepEqual(first.Artifacts, [zipUri]);
    assert.deepEqual(second.Artifacts, [zipUri]);
    assert.deepEqual([...data.archived], [
        ["批次001/工程日志/08_TestLog/fixed.blf", 30],
        ["批次001/工程日志/a/part.BLF", 30],
        ["批次001/工程日志/b/part.BLF", 30],
        ["批次002/工程日志/a/part.BLF", 31]
    ]);
    assert.deepEqual(data.methods, ["deflate"]);
    assert.deepEqual(data.published, [["CANOE_REPORT", zipUri, "BLF日志.zip", "application/zip", "报告/BLF", "BLF"]]);
    assert.deepEqual([...data.copies.keys()], [zipUri]);
    assert.deepEqual(data.warnings, []);
});

test("末卷延迟出现且持续写入，等待连续三次稳定后再复制", async () => {
    data.tick = () => log("rolling.blf", Math.min(data.now, 2000));
    const project = await run(() => log("part1.blf"));
    assert.equal(data.now, 3000);
    assert.deepEqual(project.Logs.map(log => log.Size), [30, 2000]);
});

test("空文件、未写完、复制失败和复制中变化不会阻挡剩余文件", async () => {
    data.tick = () => log("writing.blf", data.now);
    data.onCopy = src => { if (src.endsWith("moving.blf")) log("moving.blf", 44); };
    const project = await run(() => {
        log("empty.blf", 0);
        data.broken = log("denied.blf");
        log("moving.blf");
        log("good.blf");
    });
    assert.equal(data.now, 10000);
    assert.equal(data.published.length, 1);
    assert.equal(project.Logs[0].Source, "good.blf");
    assert.deepEqual([...data.archived.keys()], ["批次001/工程日志/good.blf"]);
    assert.equal(project.LogWarnings.length, 4);
    assert.deepEqual(project.ReportErrors, []);
    assert.equal(project.ExecutionError, "");
});

test("未启用记录时无产物，停止测量未确认时不采集", async () => {
    const result = await run(() => {});
    assert.deepEqual(result.Logs, []);
    assert.match(result.LogWarnings[0], /未取得所选的 BLF/);
    assert.deepEqual(data.methods, []);
    assert.deepEqual(result.ReportErrors, []);
    await assert.rejects(run(() => { log("open.blf"); throw Error("停止失败"); }), /停止失败/);
    assert.deepEqual(data.published, []);
});

test("ZIP 工程枚举基线失败时不把存量文件当作新日志", async () => {
    data.root = "workspace://canoe-test/project";
    log("history.blf");
    data.listError = true;
    const project = await run(() => { data.listError = false; });
    assert.equal(project.LogWarnings.length, 1);
    assert.deepEqual(data.published, []);
});

function recordLogFile(file, size = 125) {
    const uri = `${data.privateRoot}/${file}`;
    data.files.set(uri, {uri, type: "file", size, modifiedAt: new Date(50)});
}

function setupRecorder({active = false, unsupported = false, noTrigger = false, withOld = false,
        failStart = false, failOptions = false} = {}) {
    const events = [];
    const existing = {get(key) {
        if (key === "FullName") return "C:/project/CANoe.blf";
        assert.equal(key, "Trigger");
        return {get: name => name === "Active" ? data.oldActive : undefined};
    }};
    const items = withOld ? [existing] : [];
    const trigger = {
        get: key => key === "Active" && active,
        call(method) {
            events.push(method);
            if (failStart) throw Error("触发失败");
            active = method === "Start";
        }
    };
    const options = {set(key, value) {
        if (failOptions) throw Error("不支持分卷");
        events.push([key, value]);
    }};
    const collection = {
        get: name => name === "Count" ? items.length : undefined,
        item: index => items[index - 1],
        call(method, arg) {
            events.push(method);
            if (method === "Remove") return items.splice(arg - 1, 1);
            assert.equal(method, "Add");
            assert.equal(arg, "C:/temp/" + data.privateRoot.slice(7) + "/CANoe.blf");
            const block = {get(key) {
                if (key === "FullName") return arg;
                if (key === "Trigger" && noTrigger) throw Error("触发器不可用");
                return {Trigger: trigger, FileNameOptions: options}[key];
            }};
            items.push(block);
            return block;
        }
    };
    data.configuration = {get(key) {
        if (unsupported) throw Error("缺少接口");
        assert.equal(key, "OnlineSetup");
        return {get: name => name === "LoggingCollection" ? collection : null};
    }};
    data.events = events;
    return {items, existing, events};
}

test("工程无日志块时，在测量前创建、测量启动后触发，停止后移除并回传多个分卷", async () => {
    const {items, events} = setupRecorder();
    const result = await run(() => {
        recordLogFile("CANoe_0001.blf");
        recordLogFile("CANoe_0002.blf");
    });
    assert.deepEqual(events, ["Add", ["IncrementAfterGrowth", true], ["IncrementationSize", 102400],
        "测量启动", "Start", "测量停止", "Remove"]);
    assert.deepEqual(items, []);
    assert.deepEqual(result.LogWarnings, []);
    assert.deepEqual(result.Logs.map(l => l.Origin), ["recording", "recording"]);
    assert.equal(data.published.length, 1);
    assert.equal(data.archived.size, 2);
});

test("自动开始的触发器不重复启动，日志块重排后保留工程块和同名文件", async () => {
    const {items, existing, events} = setupRecorder({active: true, withOld: true});
    const result = await run(() => {
        items.reverse();
        recordLogFile("CANoe.blf");
        log("CANoe.blf");
    });
    assert.equal(events.includes("Start"), false);
    assert.deepEqual(items, [existing]);
    assert.deepEqual(result.Logs.map(l => l.Origin), ["recording", "project"]);
    assert.deepEqual([...data.archived.keys()], ["批次001/主动录制/CANoe.blf", "批次001/工程日志/CANoe.blf"]);
    assert.equal(data.published.length, 1);
    assert.deepEqual(result.LogWarnings, []);
});

test("缺少自动化接口时告警并继续收取工程日志", async () => {
    setupRecorder({unsupported: true});
    const result = await run(() => log("old-setup.blf"));
    assert.match(result.LogWarnings[0], /缺少接口/);
    assert.deepEqual(result.Logs.map(l => l.Origin), ["project"]);
    assert.equal(result.ExecutionError, "");
});

test("获取触发器失败、分卷属性不支持时也回收已创建的块", async () => {
    for (const opts of [{noTrigger: true}, {failOptions: true}]) {
        const {items, existing} = setupRecorder({...opts, withOld: true});
        const result = await run(() => recordLogFile("default.blf"));
        assert.deepEqual(items, [existing]);
        assert.equal(result.Logs.length, 1);
        assert.equal(result.LogWarnings.length, 1);
    }
});

test("触发失败且没有录制文件时给出警告，不影响测试结果", async () => {
    const {items} = setupRecorder({failStart: true});
    const result = await run(() => {});
    assert.deepEqual(items, []);
    assert.match(result.LogWarnings[0], /触发失败/);
    assert.match(result.LogWarnings[1], /未取得/);
    assert.equal(result.ExecutionError, "");
    assert.deepEqual(result.Logs, []);
});

test("测量启动失败仍移除已添加的临时块，不误传本批日志", async () => {
    const {items, events} = setupRecorder();
    data.startFailure = true;
    await assert.rejects(run(() => recordLogFile("partial.blf")), /测量启动失败/);
    assert.deepEqual(items, []);
    assert.equal(events.at(-1), "Remove");
    assert.deepEqual(data.published, []);
});

test("停止测量失败时只关闭自己的触发器，不读写入中的日志", async () => {
    const {events, items, existing} = setupRecorder({withOld: true});
    await assert.rejects(run(() => { throw Error("停止失败"); }), /停止失败/);
    assert.deepEqual(events.slice(-2), ["Stop", "Remove"]);
    assert.deepEqual(items, [existing]);
    assert.deepEqual(data.published, []);
});

test("录制开关省略或关闭时不访问日志块，工程日志仍回传", async () => {
    for (const [index, value] of [undefined, null, "", false, "false", "0"].entries()) {
        const {events} = setupRecorder({unsupported: true});
        data.recording = value;
        const result = await run(() => log(`existing${index}.blf`), index);
        assert.deepEqual(events, ["测量启动", "测量停止"]);
        assert.deepEqual(result.LogWarnings, []);
        assert.deepEqual(result.Logs.map(item => item.Origin), ["project"]);
        assert.equal(data.privateRoot, null);
    }
});

test("开关关闭且工程阶段被中断时补收一次原有 BLF", async () => {
    const {events} = setupRecorder({unsupported: true});
    data.recording = false;
    data.postOnly = true;
    const result = await run(() => log("partial.blf"));
    assert.deepEqual(events, ["测量启动", "测量停止"]);
    assert.deepEqual(result.Logs.map(item => item.Origin), ["project"]);
    assert.equal(data.published.filter(args => args[0] === "CANOE_REPORT").length, 1);
    assert.deepEqual(data.methods, ["deflate"]);
    assert.deepEqual(data.summary.Projects[0].Reports, [{Type: "BLF", Uri: zipUri}]);
    assert.equal(data.summary.Projects[0].Logs[0].Entry, "批次001/工程日志/partial.blf");
});

test("工程随测量自动启动 BLF 时沿用现有块，不创建和移除临时块", async () => {
    const {items, events, existing} = setupRecorder({withOld: true});
    data.recording = "true";
    data.onMeasurement = () => { data.oldActive = true; };
    const result = await run(() => log("CANoe.blf"));
    assert.deepEqual(events, ["测量启动", "测量停止"]);
    assert.deepEqual(items, [existing]);
    assert.deepEqual(result.LogWarnings, []);
    assert.deepEqual(result.Logs.map(item => item.Origin), ["project"]);
    assert.equal(data.privateRoot, null);
});

test("多个既有 BLF 中任意一个处于活动状态都跳过补录", async () => {
    const {items, events} = setupRecorder({withOld: true});
    items.push({get: key => key === "FullName" ? "D:/other/continuous.BLF" : {get: () => true}});
    const result = await run(() => log("02_TestcaseLog/conti.BLF"));
    assert.deepEqual(events, ["测量启动", "测量停止"]);
    assert.equal(data.privateRoot, null);
    assert.equal(result.Logs.length, 1);
    assert.deepEqual(result.LogWarnings, []);
});

test("工程仅有 ASC 录制时仍允许插件补录 BLF", async () => {
    const {items, events} = setupRecorder();
    items.push({get: key => key === "FullName" ? "C:/other/data.asc" : {get: () => true}});
    const result = await run(() => recordLogFile("test.blf"));
    assert.equal(events[0], "Add");
    assert.deepEqual(result.LogWarnings, []);
    assert.equal(result.Logs[0].Origin, "recording");
    assert.equal(items.length, 1);
});

test("已有 BLF 都未启动时允许补录，工程稍后开始时只停补录", async () => {
    const {items, existing, events} = setupRecorder({withOld: true});
    data.duringTest = () => {
        recordLogFile("before.blf");
        data.oldActive = true;
    };
    const result = await run(() => log("after.blf"));
    assert.deepEqual(events.filter(e => typeof e === "string"),
        ["测量启动", "Add", "Start", "Stop", "测量停止", "Remove"]);
    assert.deepEqual(items, [existing]);
    assert.deepEqual(result.Logs.map(l => l.Origin), ["recording", "project"]);
    assert.deepEqual(result.LogWarnings, []);
});

test("读取已有录制状态失败时跳过补录，仍收集工程文件", async () => {
    const {events} = setupRecorder({withOld: true});
    data.oldActive = undefined;
    const result = await run(() => log("project.blf"));
    assert.deepEqual(events, ["测量启动", "测量停止"]);
    assert.match(result.LogWarnings[0], /跳过主动录制/);
    assert.equal(result.Logs[0].Origin, "project");
});

test("单选 BLF 无需配置原生报告，也不等待 XML 或 VTEST 报告", async () => {
    setupRecorder();
    data.completed = true;
    const project = await run(() => recordLogFile("only.blf"));
    assert.deepEqual(project.ReportErrors, []);
    assert.deepEqual(data.nativeOptions, []);
    assert.deepEqual(project.Reports, [{Type: "BLF", Uri: project.Logs[0].Uri}]);
    assert.equal(data.published.length, 1);
    assert.equal(data.published[0][0], "CANOE_REPORT");
    assert.equal(data.published[0][4], "报告/BLF");
    assert.equal(data.now, 2000);
});

for (const postOnly of [false, true]) {
    test(`未选 BLF 时即使打开录制也不复制、不发布两种来源（补收=${postOnly}）`, async () => {
        const {events, items} = setupRecorder();
        data.reportTypes = "XML";
        data.postOnly = postOnly;
        const result = await run(() => {
            recordLogFile("temp.blf");
            log("project.blf");
        });
        assert.equal(events.includes("Start"), true);
        assert.deepEqual(items, []);
        assert.equal(data.now, 0);
        assert.equal(data.copies.size, 0);
        assert.deepEqual(result.Logs, []);
        assert.deepEqual(result.Reports, []);
        assert.deepEqual(result.LogWarnings, []);
        assert.ok(data.published.every(args => args[0] === "CANOE_EXECUTION_RESULT"));
    });
}

test("只选 XML 且主动录制关闭时只发布 XML，跳过工程自带的 BLF", async () => {
    setupRecorder({unsupported: true});
    data.reportTypes = "XML";
    data.recording = false;
    data.completed = true;
    data.duringTest = () => { log("report.xml"); log("capture.blf"); };
    const result = await run(() => {});
    assert.deepEqual(result.Logs, []);
    assert.deepEqual(result.LogWarnings, []);
    assert.deepEqual(result.Reports.map(report => report.Type), ["XML"]);
    assert.deepEqual(data.published.map(entry => entry[3]), ["application/xml"]);
});

test("多选 XML 和 BLF 时保留 XML 报告格式，两类报告各发布一次", async () => {
    setupRecorder();
    data.reportTypes = "XML,BLF";
    data.recording = false;
    data.completed = true;
    data.duringTest = () => { log("report.xml"); log("capture.blf"); };
    const result = await run(() => {});
    assert.deepEqual(data.nativeOptions, [["UseJointReport", true], ["ReportFormat", 2]]);
    assert.deepEqual(result.ReportErrors, []);
    assert.deepEqual(result.Reports.map(report => report.Type), ["XML", "BLF"]);
    assert.deepEqual(data.published.map(entry => entry[3]), ["application/xml", "application/zip"]);
});

test("归档失败不回传散件或虚假 ZIP，保留诊断并清理暂存文件", async () => {
    data.zipError = "磁盘空间不足";
    const result = await run(() => log("partial.blf"));
    assert.deepEqual(data.methods, ["deflate"]);
    assert.deepEqual(data.published, []);
    assert.deepEqual(result.Reports, []);
    assert.deepEqual(result.Artifacts, []);
    assert.equal(data.copies.size, 0);
    assert.equal(result.Logs[0].Uri, undefined);
    assert.match(result.LogWarnings[0], /BLF日志.zip.*磁盘空间不足/);
});

test("仅旧版存储模式限制可改用 ZIP 原样封装，并明确告警", async () => {
    data.legacy = true;
    await run(() => log("capture.blf"));
    assert.deepEqual(data.methods, ["deflate", "store"]);
    assert.match(data.warnings[0], /存储模式/);
    assert.equal(data.published.length, 1);
    assert.equal(data.published[0][1], zipUri);
});
