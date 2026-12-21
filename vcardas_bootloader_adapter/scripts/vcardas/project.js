import * as fs from "@atech/fs";

function fileName(uri) {
    return uri.substring(uri.lastIndexOf("/") + 1);
}

function parentUri(uri) {
    return uri.substring(0, uri.lastIndexOf("/"));
}

const DRIVER_DIR = "01_DriverOrSBL";
const APP_DIR = "03_TestVersion_APP";

// 平台按目录传输协议下发 ZIP，离线任务提供只读目录。不能剥掉仅有的一层 ECU 名。
export function softwareRoot(source) {
    const type = fs.stat(source).type;
    if (type === "directory") return source;
    if (type !== "file") throw new Error("刷写软件包必须是目录或平台下发的 ZIP");
    const root = "workspace://software";
    fs.extractZip(source, root);
    return root;
}

function folders(uri) {
    return new Map(fs.list(uri, false)
        .filter(item => item.type === "directory" && item.name !== "__MACOSX")
        .map(item => [item.name, item.uri]));
}

function readRole(dirs, ecu, role, extensions) {
    const label = `${ecu}/${role}`;
    if (!dirs.has(role)) throw new Error(`缺少刷写软件目录：${label}`);
    const children = folders(dirs.get(role));
    function readOne(folder, allowed) {
        const path = `${label}/${folder}`;
        if (!children.has(folder)) throw new Error(`缺少刷写软件目录：${path}`);
        const entries = fs.list(children.get(folder), false)
            .filter(item => item.name !== ".DS_Store" && item.name !== "Thumbs.db");
        const {name, uri, type, size} = requireSingle(entries, `${path} 中的文件`);
        const dot = name.lastIndexOf(".");
        const extension = name.substring(dot).toLowerCase();
        if (type !== "file" || dot <= 0 || !allowed.includes(extension)) {
            throw new Error(`${path} 只接受 ${allowed.join(" 或 ")} 文件：${name}`);
        }
        if (!size) throw new Error(`${path}/${name} 为空`);
        if (/[\x00-\x1f'"&|^%!<>\\/:]/.test(name)) {
            throw new Error(`文件名不能安全传给工程 CMD：${path}/${name}`);
        }
        return {uri, name, extension};
    }
    return {image: readOne("FlashFile", extensions), signature: readOne("RSA", [".rsa"])};
}

// ECU 归属只由目录确定，文件名仅用于格式及 CMD 安全校验。
function bindSoftware(root, targets) {
    const dirs = folders(root);
    const direct = dirs.has(DRIVER_DIR) || dirs.has(APP_DIR);
    const byName = new Map(targets.map(target => [target.name, target]));
    const selection = [];
    function bind(target, contents) {
        for (const name of contents.keys()) {
            if (![DRIVER_DIR, APP_DIR, "05_TestVersion_CAL"].includes(name)) {
                throw new Error(`${target.name} 软件目录不能混合 01、03 布局和其他目录：${name}`);
            }
        }
        selection.push({
            ...target,
            driver: readRole(contents, target.name, DRIVER_DIR, [".hex"]),
            app: readRole(contents, target.name, APP_DIR, [".hex", ".cbf"])
        });
    }
    if (direct) {
        if (targets.length !== 1) {
            throw new Error("工程包含多个刷写目标，请在 01、03 外增加 ECU 目录，即使只刷一个目标");
        }
        bind(targets[0], dirs);
    } else {
        for (const [name, uri] of dirs) {
            const target = byName.get(name);
            if (!target) throw new Error(`软件包中的 ECU 目录与工程目标不匹配：${name}`);
            bind(target, folders(uri));
        }
    }
    if (!selection.length) throw new Error("刷写软件包中没有 ECU 目录或 01、03 目录");
    return selection.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

function inspectProject(rootUri) {
    const entries = fs.list(rootUri, true);
    const byUri = new Map(entries.map((entry) => [entry.uri, entry]));
    const targets = [];

    // 依据工程内的实际目录识别目标，不限定 FL、FR 等名称或目标数量。
    for (const entry of entries) {
        if (entry.type !== "directory" || entry.name !== "APP") {
            continue;
        }
        const uri = parentUri(entry.uri);
        const driverDirectory = byUri.get(`${uri}/Flashdriver`);
        if (!driverDirectory || driverDirectory.type !== "directory") {
            continue;
        }
        const name = fileName(uri);
        const scripts = entries.filter((item) => item.type === "file"
            && parentUri(item.uri) === `${uri}/capl`
            && item.name.startsWith(name)
            && item.name.toLowerCase().endsWith(".can"));
        const dlls = entries.filter((item) => item.type === "file"
            && parentUri(item.uri) === `${uri}/DLL`
            && item.name.includes(name)
            && item.name.toLowerCase().endsWith(".dll"));
        const command = byUri.get(`${uri}/put_pkg.cmd`);
        targets.push({
            name,
            uri,
            appDirectoryUri: entry.uri,
            driverDirectoryUri: driverDirectory.uri,
            scriptUris: scripts.map((item) => item.uri).sort(),
            dllUris: dlls.map((item) => item.uri).sort(),
            commandUri: command && command.type === "file" ? command.uri : null
        });
    }

    return {
        projectUris: entries.filter((entry) => entry.type === "file"
            && entry.name.toLowerCase().endsWith(".das"))
            .map((entry) => entry.uri),
        targets
    };
}

function requireSingle(values, description) {
    if (values.length !== 1) {
        throw new Error(`${description} 必须唯一，实际找到 ${values.length} 项`);
    }
    return values[0];
}

export function prepareTestSetupLayout(projectUri) {
    const projectDirectoryUri = projectUri.substring(0, projectUri.lastIndexOf("/"));
    const layoutUri = `${projectDirectoryUri}/Layout.json`;
    const dockLayoutsUri = `${projectDirectoryUri}/DockLayouts`;
    const hasDockLayouts = fs.exists(dockLayoutsUri);

    if (hasDockLayouts) {
        if (fs.stat(dockLayoutsUri).type !== "directory") {
            throw new Error(`工程停靠布局路径不是目录：${dockLayoutsUri}`);
        }
    }

    const emptyId = "00000000-0000-0000-0000-000000000000";
    fs.writeText(layoutUri, JSON.stringify({
        LayoutVersion: 1,
        ActiveTabPersistentId: emptyId,
        Documents: [{
            Order: 0,
            Name: "测试配置",
            MDIWindowInfos: [],
            MDIStyle: 2,
            IsActive: true,
            PersistentId: emptyId
        }]
    }, null, 2));

    if (hasDockLayouts) {
        fs.remove(dockLayoutsUri, true);
    }
}

export function createExecutionPlan(rootUri, softwareUri) {
    const inventory = inspectProject(rootUri);
    const projectUri = requireSingle(inventory.projectUris, "工程包中的 .das 文件");
    if (!inventory.targets.length) throw new Error("工程中没有包含 APP 和 Flashdriver 的刷写目标");
    const names = new Set();
    for (const target of inventory.targets) {
        if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(target.name)
                || target.name.length > 128) {
            throw new Error(`目标名称不符合 SDK 模块及 CMD 路径规则：${target.name}`);
        }
        if (names.has(target.name.toLowerCase())) {
            throw new Error(`工程内存在同名目标目录：${target.name}`);
        }
        names.add(target.name.toLowerCase());
        if (!target.uri.startsWith(`${parentUri(projectUri)}/`)) {
            throw new Error(`目标目录不属于 .das 所在的工程目录：${target.uri}`);
        }
    }
    const targets = bindSoftware(softwareUri, inventory.targets).map((target) => {
        if (!target.commandUri) {
            throw new Error(`${target.name} 缺少 put_pkg.cmd`);
        }
        const profileUri = `${target.uri}/profile.ini`;
        if (!fs.exists(profileUri) || fs.stat(profileUri).type !== "file") {
            throw new Error(`${target.name} 缺少 profile.ini`);
        }
        // 工程脚本按相对位置调用这些工具，必须在改动固定目录前完整检查。
        const toolsUri = `${parentUri(target.uri)}/tools`;
        const command = fs.readText(target.commandUri);
        const dependencies = [...command.matchAll(/\.\.[\\/]tools[\\/]([A-Za-z0-9_.-]+)/gi)]
            .map((match) => match[1]);
        for (const name of new Set(dependencies)) {
            const uri = `${toolsUri}/${name}`;
            if (!fs.exists(uri) || fs.stat(uri).type !== "file") {
                throw new Error(`${target.name} 打包依赖不存在：${uri}`);
            }
        }
        return {
            name: target.name,
            uri: target.uri,
            appDirectoryUri: target.appDirectoryUri,
            driverDirectoryUri: target.driverDirectoryUri,
            app: target.app,
            driver: target.driver,
            profileUri,
            toolsUri: fs.exists(toolsUri) ? toolsUri : null,
            scriptUri: requireSingle(target.scriptUris, `${target.name} 的 CAPL 脚本`),
            dllUri: requireSingle(target.dllUris, `${target.name} 的 DLL`),
            commandUri: target.commandUri
        };
    });
    return {projectUri, targets};
}
