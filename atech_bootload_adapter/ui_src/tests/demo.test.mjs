import assert from "node:assert/strict";
import test from "node:test";
import {MessageChannel} from "node:worker_threads";
import {cp, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {ENGINEERING_PACKAGE_TYPE, normalizeConfiguration} from "../src/configuration.mjs";
import {createHostApi, mockRequested} from "../src/host-api.mjs";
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

test("只显示指定工程包类型，暂存只更新当前模拟包", async () => {
    const mock = createMockHost();
    assert.deepEqual(await mock.listEngineeringPackages("OTHER"), []);
    const host = createHostApi(mock);
    const [can, doip] = await host.listEngineeringPackages();
    const {configuration, archive} = await host.stageConfiguration(can.id, {...can.configuration, project: "新项目"});
    assert.equal(configuration.project, "新项目");
    assert.ok(archive instanceof Uint8Array);
    const [saved, unchanged] = await host.listEngineeringPackages();
    assert.equal(saved.configuration.project, "新项目");
    assert.deepEqual(unchanged, doip);
    assert.equal((await createHostApi(createMockHost()).listEngineeringPackages())[0].configuration.project, "DemoCAN");
    await assert.rejects(() => host.stageConfiguration("unknown", can.configuration), /未找到/);
});

test("拒绝不合法的配置，不提交配置或混入另一模式字段", async () => {
    const host = createHostApi(createMockHost());
    const [can, doip] = await host.listEngineeringPackages();
    assert.throws(() => normalizeConfiguration({...can.configuration, fd: "false"}), /布尔值/);
    await assert.rejects(() => host.stageConfiguration(can.id, {...can.configuration, project: "-flag"}), /刷写项目/);
    await assert.rejects(() => host.stageConfiguration(can.id, {...can.configuration, timeout: 1}), /停滞超时/);
    await assert.rejects(() => host.stageConfiguration(doip.id, {...doip.configuration, entity: "256.0.0.1"}), /IPv4/);
    await assert.rejects(() => host.stageConfiguration(doip.id, {...doip.configuration, entity: "1x2x3x4"}), /IPv4/);
    assert.deepEqual(normalizeConfiguration({...doip.configuration, driver: "CAN-only"}), doip.configuration);
    assert.deepEqual(normalizeConfiguration({...can.configuration, entity: "DoIP-only"}), can.configuration);
    assert.throws(() => taskArchive("a".repeat(65537)), /大小/);
});

test("不把宿主拒绝当作已暂存", async () => {
    const mock = createMockHost();
    const host = createHostApi({...mock, async stageConfiguration() { return {accepted: false}; }});
    const [can] = await host.listEngineeringPackages();
    await assert.rejects(() => host.stageConfiguration(can.id, can.configuration), /未确认/);
});

test("CAN / DoIP ZIP 均能被独立解码且只包含原脚本所需的 bootload.yaml", async () => {
    const host = createHostApi(createMockHost());
    for (const {id, configuration} of await host.listEngineeringPackages()) {
        const {archive} = await host.stageConfiguration(id, {...configuration, project: "示例项目"});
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

test("protocol-v1 使用 window 握手后专用 MessagePort，并在 task 回执时不提供伪下载", async () => {
    class Port extends EventTarget {
        constructor() { super(); this.sent = []; }
        postMessage(message) {
            this.sent.push(message);
            if (message.kind === "ui.config_archive") {
                queueMicrotask(() => {
                    const event = new Event("message");
                    event.data = {protocol: "atech.plugin-ui", version: 1, session: "s_test", seq: 2,
                        kind: "host.config_archive_result", id: message.id, body: {status: "accepted_for_task"}};
                    this.dispatchEvent(event);
                });
            }
        }
        start() {}
        close() { this.closed = true; }
    }
    const page = new EventTarget();
    const parent = {postMessage(message) {
        assert.equal(message.kind, "ui.ready");
        const port = new Port();
        queueMicrotask(() => {
            const event = new Event("message");
            Object.assign(event, {data: {protocol: "atech.plugin-ui", version: 1, session: "s_test", seq: 1,
            kind: "host.init", id: "i1", body: {mode: "task", capabilities: ["select_files", "read_selection", "save_archive"], configRevision: 4,
                    source: {packageId: "p1", packageName: "Demo", configFileName: "input.zip"},
                    config: {mode: "can-download", project: "Demo", timeout: 60, "stall-timeout": 5,
                        driver: "Driver", channel: 0, baud: 500000, fd: false},
                }}, origin: "https://host.example", source: parent, ports: [port]});
            page.dispatchEvent(event);
        });
    }};
    const host = createProtocolTransport({windowRef: Object.assign(page, {parent}), parentOrigin: "https://host.example"});
    const api = createHostApi(host);
    const [entry] = await api.listEngineeringPackages();
    const result = await api.stageConfiguration(entry.id, entry.configuration);
    assert.ok(result.archive instanceof Uint8Array);
    assert.equal(result.archive.byteLength, result.archive.buffer.byteLength);
    assert.equal(host.close instanceof Function, true);
});

test("project/task use real MessageChannel for one typed archive message", async () => {
    for (const mode of ["project", "task"]) {
        const page = new EventTarget();
        const parent = {postMessage(message) {
            const channel = new MessageChannel();
            channel.port1.on("message", (request) => {
                assert.equal(request.kind, "ui.config_archive");
                assert.ok(request.body.archive instanceof ArrayBuffer);
                assert.equal(request.body.archive.byteLength, request.body.size);
                channel.port1.postMessage({protocol: "atech.plugin-ui", version: 1, session: "real", seq: 2,
                    kind: "host.config_archive_result", id: request.id, body: {status: mode === "project" ? "accepted_for_project_form" : "accepted_for_task"}});
                channel.port1.close();
            });
            queueMicrotask(() => {
                const event = new Event("message");
                Object.assign(event, {data: {protocol: "atech.plugin-ui", version: 1, session: "real", seq: 1, kind: "host.init", id: "init",
                    body: {mode, capabilities: ["save_archive"], configRevision: 1, source: {packageId: "pkg"},
                        config: {mode: "can-download", project: "Demo", timeout: 60, "stall-timeout": 5, driver: "Driver", channel: 0, baud: 500000, fd: false}}},
                    origin: "https://host.example", source: parent, ports: [channel.port2]});
                page.dispatchEvent(event);
            });
        }};
        const transport = createProtocolTransport({windowRef: Object.assign(page, {parent}), parentOrigin: "https://host.example"});
        const api = createHostApi(transport);
        const [entry] = await api.listEngineeringPackages();
        const result = await api.stageConfiguration(entry.id, entry.configuration);
        assert.ok(result.archive instanceof Uint8Array);
        transport.close();
    }
});

test("protocol envelope rejects stale session and non-positive sequence", () => {
    assert.throws(() => validateEnvelope({protocol: "atech.plugin-ui", version: 1, session: "s", seq: 0, kind: "x", id: "i", body: {}}), /无效/);
    assert.throws(() => validateEnvelope({protocol: "atech.plugin-ui", version: 1, session: "other", seq: 1, kind: "x", id: "i", body: {}}, "s"), /失效/);
});
