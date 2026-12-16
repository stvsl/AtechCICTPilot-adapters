import assert from "node:assert/strict";
import test from "node:test";
import {MessageChannel} from "node:worker_threads";
import {cp, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {defaults, normalizeConfiguration} from "../src/configuration.mjs";
import {createEditor, createHostApi, mockRequested} from "../src/host-api.mjs";
import {createMockHost} from "../src/mock-host.mjs";
import {configurationArchive, readSelection, taskArchive} from "../src/task-archive.mjs";
import {createProtocolTransport, validateEnvelope} from "../src/protocol-transport.mjs";

const selected = (yaml, path = "参数/客户.YmL") => [{path, bytes: new TextEncoder().encode(yaml).buffer}];
function savedEntry(bytes) {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const length = header.getUint16(26, true);
    assert.ok(header.getUint16(6, true) & 0x800);
    return {path: new TextDecoder().decode(bytes.subarray(30, 30 + length)),
        bytes: bytes.slice(30 + length, 30 + length + header.getUint32(18, true)).buffer};
}

test("编辑时保留原成员名、隐藏参数和缺省语义", () => {
    const source = readSelection(selected("mode: can-download\nproject: A\ndriver: D\nfd-baud: 2000000\nforce: true\n"));
    assert.equal(source.form.baud, 500000);
    assert.equal(source.form.force, undefined);
    const edited = readSelection([savedEntry(configurationArchive({...source.form, project:"B"}, source))]);
    assert.equal(edited.member, source.member);
    assert.equal(edited.fields["fd-baud"], 2000000);
    assert.equal(edited.fields.verbose, undefined);
    assert.equal(edited.fields.force, true);
    assert.equal(edited.form.project, "B");
    const other = readSelection(selected("mode: doip-download\nproject: P\nentity: 192.0.2.2\nsource: '0001'\nversion: '02'\nverbose: true\n"));
    const same = readSelection([savedEntry(configurationArchive(other.form, other))]);
    assert.equal(same.fields.source, "0001");
    assert.equal(same.fields.version, "02");
    for (const [original, replacement] of [[source, other], [other, source]]) {
        const changed = readSelection([savedEntry(configurationArchive(replacement.form, original))]);
        assert.equal(changed.fields.force, original.fields.force);
        assert.equal(changed.fields.verbose, original.fields.verbose);
        for (const key of ["fd-baud","source","version"]) assert.equal(changed.fields[key], undefined);
    }
});

test("拒绝多成员、无效编码和不能按当前传输模式执行的参数", () => {
    const prefix = "mode: can-download\nproject: A\ndriver: D\n";
    for (const yaml of ["project: misplaced\n" + prefix, prefix + "project: duplicate",
        prefix + "---\n" + prefix, prefix + "extra: &loop [*loop]", prefix + "force: 1",
        prefix + "channel: -1", prefix + "timeout: 20", prefix + "fd-baud: .inf",
        "mode: doip-download\nproject: A\nentity: 192.0.2.1\nsource: 0xAA",
        "mode: doip-download\nproject: A\nentity: 192.0.2.1\nmulticast: 256.0.0.1",
        "mode: doip-download\nproject: A\nentity: 192.0.2.1\nfd: false"]) {
        assert.throws(() => readSelection(selected(yaml)));
    }
    assert.throws(() => readSelection([...selected(prefix), ...selected(prefix, "b.yml")]));
    assert.throws(() => readSelection(selected(prefix, "a.txt")));
    assert.throws(() => readSelection(selected(prefix, "../a.yml")), /路径/);
    assert.throws(() => readSelection([{path:"a.yml", bytes: Uint8Array.of(255).buffer}]));
});

test("发包界面与通过测试的源界面一致", () => {
    const build = fileURLToPath(new URL("../build.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [build, "--check"], {encoding: "utf8"});
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
});

test("发包校验拒绝额外页面且不改动文件", async (t) => {
    const fixture = await mkdtemp(join(tmpdir(), "bootload-assets-"));
    t.after(() => rm(fixture, {recursive: true, force: true}));
    const source = new URL("../", import.meta.url);
    await cp(source, join(fixture, "ui_src"), {recursive: true});
    await cp(new URL("../../ui/", import.meta.url), join(fixture, "ui"), {recursive: true});
    const extra = join(fixture, "ui", "src", "obsolete.html");
    await writeFile(extra, "fixture");
    const result = spawnSync(process.execPath, [join(fixture, "ui_src", "build.mjs"), "--check"],
        {encoding: "utf8"});
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes("非预期项目：src/obsolete.html"), result.stderr);
    assert.equal(await readFile(extra, "utf8"), "fixture");
});

test("清单入口存在，config_view 保留旧 CONFIG_PACKAGE 的 ZIP 输入及映射", async () => {
    const manifest = JSON.parse(await readFile(new URL("../../PackageInfo.json", import.meta.url), "utf8"));
    assert.deepEqual(manifest.PluginUIConfig, {Entry: "ui/index.html", Width: 840, Height: 480,
        Permissions: ["select_files", "read_selection", "save_archive"]});
    const ENGINEERING_PACKAGE_TYPE = "ATECH_FLASH_PARAMETERS_PACKAGE";
    const engineering = manifest.PlatformEngineeringInfo.find((item) => item.EngineeringPackageId === ENGINEERING_PACKAGE_TYPE);
    assert.equal(engineering.EnablePluginUI, true);
    const requirement = manifest.RequirementProperty.find((item) => item.id === "CONFIG_PACKAGE");
    assert.equal(requirement.type, "config_view");
    assert.equal(requirement.required, true);
    assert.equal(requirement.fileExtension, ".zip");
    assert.deepEqual(requirement.platform, {type: "EngineeringPackage", tags: [ENGINEERING_PACKAGE_TYPE]});
    const entry = await readFile(new URL(`../../${manifest.PluginUIConfig.Entry}`, import.meta.url), "utf8");
    assert.ok(entry.includes("./src/page.mjs"));
});

test("只允许显式本地模拟，真实宿主缺失不回退模拟", () => {
    assert.equal(mockRequested(new URL("http://127.0.0.1/?mock=1")), true);
    assert.equal(mockRequested(new URL("http://localhost/")), false);
    assert.equal(mockRequested(new URL("https://example.test/?mock=1")), false);
    assert.equal(mockRequested(new URL("file:///local/index.html?mock=1")), false);
    assert.throws(() => createHostApi(undefined), /未连接/);
});

const can = {mode: "can-download", project: "DemoCAN", driver: "DemoCANDriver",
    timeout: 1800, "stall-timeout": 60, channel: 0, baud: 500000, fd: false};
const doip = {mode: "doip-download", project: "DemoDoIP", entity: "192.0.2.10",
    timeout: 900, "stall-timeout": 45, "route-timeout": 2000};

test("单包模拟返回新 ZIP，不改写初始配置", async () => {
    const host = createHostApi(createMockHost());
    const draft = {...defaults, ...await host.initialize()};
    assert.equal(draft.mode, "can-download");
    assert.equal(draft.project, "");
    assert.equal(draft.driver, "");
    const {archive} = await host.stageConfiguration({...draft, project: "新项目", driver: "驱动"});
    assert.equal(readSelection([savedEntry(archive)]).form.project, "新项目");
    assert.deepEqual(await host.initialize(), {});
});

test("无包时使用表单默认值，非法宿主配置不能作为空表单保存", async () => {
    const host = init => createHostApi({...createMockHost(), initialize: () => init});
    for (const config of [undefined, null, {}]) {
        const api = host({packageId: "demo", config});
        assert.deepEqual(await api.initialize(), {});
        assert.ok((await api.stageConfiguration(can)).archive instanceof Uint8Array);
    }
    for (const config of [[], "", {mode: "broken"}, {...doip, force: 1}]) {
        const api = host({packageId: "demo", config});
        await assert.rejects(api.initialize());
        await assert.rejects(api.stageConfiguration(can), /未初始化/);
    }
    await assert.rejects(host({packageId: " "}).initialize(), /包标识/);
});

test("拒绝不合法的配置，不提交配置或混入另一模式字段", async () => {
    const host = createHostApi(createMockHost());
    await host.initialize();
    assert.throws(() => normalizeConfiguration({...can, fd: "false"}), /布尔值/);
    await assert.rejects(() => host.stageConfiguration({...can, project: "-flag"}), /刷写项目/);
    await assert.rejects(() => host.stageConfiguration({...can, timeout: 1}), /停滞超时/);
    await assert.rejects(() => host.stageConfiguration({...doip, entity: "256.0.0.1"}), /IPv4/);
    await assert.rejects(() => host.stageConfiguration({...doip, entity: "1x2x3x4"}), /IPv4/);
    assert.deepEqual(normalizeConfiguration({...doip, driver: "CAN-only"}), doip);
    assert.deepEqual(normalizeConfiguration({...can, entity: "DoIP-only"}), can);
    assert.throws(() => taskArchive("a".repeat(65537)), /大小/);
});

test("不把宿主拒绝当作已暂存", async () => {
    const mock = createMockHost();
    const host = createHostApi({...mock, async stageConfiguration() { return {accepted: false}; }});
    await host.initialize();
    await assert.rejects(() => host.stageConfiguration(can), /未确认/);
});

test("CAN / DoIP ZIP 均能被独立解码且只包含原脚本所需的 bootload.yaml", async () => {
    const host = createHostApi(createMockHost());
    await host.initialize();
    for (const configuration of [can, doip]) {
        const {archive} = await host.stageConfiguration({...configuration, project: "示例项目"});
        const python = [
            "import io, sys, zipfile",
            "with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:",
            "    assert archive.namelist() == ['bootload.yaml']",
            "    assert archive.testzip() is None",
            "    sys.stdout.buffer.write(archive.read('bootload.yaml'))",
        ].join(String.fromCharCode(10));
        const decoded = spawnSync(process.env.PYTHON || "python3", ["-c", python], {input: archive, encoding: "utf8"});
        assert.equal(decoded.status, 0, decoded.error?.message ?? decoded.stderr);
        assert.ok(decoded.stdout.startsWith(`mode: "${configuration.mode}"`));
        assert.match(decoded.stdout, /project: "示例项目"/);
    }
});

function connect(t, init) {
    const page = new EventTarget();
    const {port1, port2} = new MessageChannel();
    t.after(() => { port1.close(); port2.close(); });
    let seq = 0;
    let received = 0;
    const messages = [];
    const waiting = [];
    port1.on("message", (message) => {
        if (waiting.length) waiting.shift()(message);
        else messages.push(message);
    });
    async function next(kind, body, id) {
        const message = messages.shift() ?? await new Promise(resolve => waiting.push(resolve));
        validateEnvelope(message, "session");
        assert.equal(message.seq, ++received);
        assert.equal(message.kind, kind);
        if (body) assert.deepEqual(message.body, body);
        if (id) assert.equal(message.id, id);
        return message;
    }
    const envelope = (kind, id, body) => ({protocol: "atech.plugin-ui", version: 1,
        session: "session", seq: ++seq, kind, id, body});
    const send = (...args) => port1.postMessage(envelope(...args));
    const origin = "https://host.example";
    page.parent = {postMessage() {
        const data = envelope("host.init", "i", {packageId: "pkg", capabilities: ["save_archive", "read_selection"], ...init});
        queueMicrotask(() => page.dispatchEvent(Object.assign(new Event("message"),
            {data, origin, source: page.parent, ports: [port2]})));
    }};
    const transport = createProtocolTransport({windowRef: page, parentOrigin: origin});
    return {transport, next, send};
}

test("非法 selection 不降级到 config 或默认值，仍能取消并完成关闭握手", {timeout: 5000}, async t => {
    const {transport, next, send} = connect(t, {mode: "task", config: can, selection: []});
    let destroyed = false;
    const editor = createEditor(transport, {onLoad: assert.fail, destroy() { destroyed = true; }});
    await assert.rejects(editor.onInit(), /必须只包含/);
    await editor.onApply("confirm");
    editor.cancel();
    await next("ui.close", {reason: "cancel"});
    send("host.before_close", "check", {reason: "cancel"});
    await next("ui.before_close_result", {dirty: false, saving: false}, "check");
    send("host.closed", "closed", {});
    await next("ui.closed", {}, "closed");
    assert.equal(destroyed, true);
});

for (const mode of ["task", "project"]) {
    test(`${mode}：连续应用、失败重试、确定回执及关闭握手`, {timeout: 5000}, async (t) => {
        const init = mode === "task"
            ? {mode, config: doip, selection: selected("mode: can-download\nproject: Demo\ndriver: Driver\nforce: true\n")}
            : {mode, config: {force: true, ...can, project: "Demo"}};
        const {transport, next, send} = connect(t, init);
        let draft, destroyed = false, busy = false, applied = 0;
        const editor = createEditor(transport, {
            read: () => { assert.equal(busy, false); return draft; },
            onLoad: config => { draft = {...config, packageId: "forged"}; },
            busy: value => { busy = value; },
            applied: () => applied++,
            destroy: () => { destroyed = true; },
        });
        const state = (dirty, saving = false) => next("ui.state", {dirty, saving});
        await editor.onInit();
        await state(false);
        assert.equal(draft.project, "Demo");
        assert.equal(draft.mode, "can-download");
        draft.project = "";
        editor.onChange();
        await state(true);
        await assert.rejects(editor.onApply("confirm"), /刷写项目/);
        editor.cancel();
        await next("ui.close", {reason: "cancel"});
        send("host.before_close", "check", {reason: "cancel"});
        await next("ui.before_close_result", {dirty: true, saving: false}, "check");
        draft.project = "Demo";
        editor.onChange();
        await state(false);
        const status = mode === "task" ? "accepted_for_task" : "accepted_for_project_form";
        for (const [action, failure] of [["apply"], ["apply"], ["confirm", "error"], ["confirm", "mode"], ["confirm"]]) {
            draft.project += "x";
            editor.onChange();
            await state(true);
            const save = editor.onApply(action);
            await state(true, true);
            editor.cancel();
            await editor.onApply("apply");
            const {id, body} = await next("ui.config_archive");
            assert.equal(body.action, action);
            assert.equal(body.mode, mode);
            assert.equal(body.packageId, "pkg");
            assert.ok(body.archive instanceof ArrayBuffer);
            assert.equal(body.archive.byteLength, body.size);
            const saved = readSelection([savedEntry(new Uint8Array(body.archive))]);
            assert.equal(saved.form.project, draft.project);
            assert.equal(saved.member, mode === "task" ? "参数/客户.YmL" : "bootload.yaml");
            assert.equal(saved.fields.force, true);
            send("host.config_archive_result", "stale", {mode, status});
            send("host.before_close", "window", {reason: "window"});
            await next("ui.before_close_result", {dirty: true, saving: true}, "window");
            if (failure === "error") send("host.error", id, {message: "宿主拒绝"});
            else send("host.config_archive_result", id, {mode: failure ? "other" : mode, status});
            if (failure) await assert.rejects(save, /宿主拒绝|未确认/);
            else await save;
            await state(Boolean(failure));
        }
        assert.equal(applied, 3);
        await next("ui.close", {reason: "confirm"});
        send("host.before_close", "final", {reason: "confirm"});
        await next("ui.before_close_result", {dirty: false, saving: false}, "final");
        assert.equal(destroyed, false);
        send("host.closed", "closed", {});
        await next("ui.closed", {}, "closed");
        assert.equal(destroyed, true);
    });
}

test("protocol envelope rejects stale session and non-positive sequence", () => {
    assert.throws(() => validateEnvelope({protocol: "atech.plugin-ui", version: 1, session: "s", seq: 0, kind: "x", id: "i", body: {}}), /无效/);
    assert.throws(() => validateEnvelope({protocol: "atech.plugin-ui", version: 1, session: "other", seq: 1, kind: "x", id: "i", body: {}}, "s"), /失效/);
});
