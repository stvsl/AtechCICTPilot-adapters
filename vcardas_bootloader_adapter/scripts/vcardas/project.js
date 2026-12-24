import * as fs from "@atech/fs";

const STAGE = "workspace://stage";
const ROLES = [["01_DriverOrSBL", "Driver"], ["03_TestVersion_APP", "App"]];
const PARTS = [["FlashFile", "Hex", ".hex"], ["RSA", "Rsa", ".rsa"]];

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
    const dirs = new Map();
    const seen = new Set();
    for (const item of fs.list(uri, false)) {
        if (item.type !== "directory" || item.name === "__MACOSX") continue;
        const key = item.name.toLowerCase();
        if (seen.has(key)) throw new Error(`Windows 下目录重名：${uri}/${item.name}`);
        seen.add(key);
        dirs.set(item.name, item.uri);
    }
    return dirs;
}

function directory(dirs, name, parent) {
    if (!dirs.has(name)) throw new Error(`缺少目录：${parent}/${name}`);
    return dirs.get(name);
}

// 工程目录可包含其他资源；固件和签名目录则不能混入其他文件或子目录。
function oneFile(entries, extension, path, exclusive = false) {
    const matches = item => item.type === "file" && item.name.length > extension.length
        && item.name.toLowerCase().endsWith(extension);
    const files = exclusive ? entries.filter(item => ![".DS_Store", "Thumbs.db"].includes(item.name))
        : entries.filter(matches);
    if (files.length !== 1) {
        throw new Error(`${path} 中的 ${extension} 文件必须唯一，实际找到 ${files.length} 项`);
    }
    const item = files[0];
    if (!matches(item)) throw new Error(`${path} 只接受 ${extension} 文件：${item.name}`);
    if (!(item.size > 0)) throw new Error(`${path}/${item.name} 为空`);
    return item.uri;
}

function projectDirectory(projectUri) {
    if (!projectUri.startsWith("workspace://")) throw new Error("必须使用任务工作区内的工程副本");
    return projectUri.substring(0, projectUri.lastIndexOf("/"));
}

function inspectProject(rootUri) {
    const projectUri = oneFile(fs.list(rootUri, true), ".das", "工程包");
    const parent = projectDirectory(projectUri);
    const flash = directory(folders(parent), "Flash", parent);
    const targets = new Map();
    for (const [name, uri] of folders(flash)) {
        if (!/^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/.test(name)
                || /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i.test(name)) {
            throw new Error(`ECU 名称不符合模块及 Windows 路径规则：${name}`);
        }
        const dirs = folders(uri);
        const resource = (folder, extension) => oneFile(
            fs.list(directory(dirs, folder, name), false), extension, `${name}/${folder}`);
        targets.set(name, {name, moduleName: `Flash_${name}`,
            scriptUri: resource("CAPL", ".can"), dllUri: resource("DLL", ".dll")});
    }
    if (!targets.size) throw new Error("工程 Flash 下没有 ECU 目录");
    return {projectUri, targets};
}

function bindSoftware(ecu, uri, prefix) {
    const dirs = folders(uri);
    for (const folder of dirs.keys()) {
        if (folder !== "05_TestVersion_CAL" && !ROLES.some(([name]) => name === folder)) {
            throw new Error(`ECU 软件目录中混入未知目录：${ecu}/${folder}`);
        }
    }
    const files = [];
    for (const [dir, role] of ROLES) {
        const children = folders(directory(dirs, dir, ecu));
        for (const [folder, kind, extension] of PARTS) {
            const src = directory(children, folder, `${ecu}/${dir}`);
            const sourceUri = oneFile(fs.list(src, false), extension, `${ecu}/${dir}/${folder}`, true);
            const name = `${prefix}_${role}${extension}`;
            files.push({key: `cfg${role}${kind}`, name, uri: `${STAGE}/${name}`, sourceUri});
        }
    }
    return files;
}

export function createExecutionPlan(rootUri, softwareUri) {
    const {projectUri, targets: project} = inspectProject(rootUri);
    const selected = folders(softwareUri);
    if (!selected.size) throw new Error("刷写软件包中没有 ECU 目录");
    // 参考 CAPL 的文件名缓存仅拷贝 60 字节；短别名保留终止符并避让所有原名。
    const reserved = new Set([...project.keys()].map(name => name.toLowerCase()));
    let next = 1;
    const targets = [...selected.keys()].sort().map(name => {
        if (!project.has(name)) throw new Error(`软件包根目录必须按工程 ECU 名精确分组：${name}`);
        let prefix = name;
        if (name.length > 48) {
            do { prefix = `ECU${next++}`; } while (reserved.has(prefix.toLowerCase()));
        }
        return {...project.get(name), files: bindSoftware(name, selected.get(name), prefix)};
    });
    return {projectUri, targets};
}

// 保持 UTF-16 下标不变。注释等同空白，字面量只保留引号，二者都不能提供声明或分隔符。
function maskCapl(source) {
    const encoding = /^\s*\/\*@!Encoding:\s*(\d+)/i.exec(source);
    if ((encoding && encoding[1] !== "65001") || /[\x00-\x08\x0b\x0e-\x1f\ufffd]/.test(source)) {
        throw new Error("CAPL 必须是有效的 UTF-8 文本");
    }
    const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'|\/\*|["']/g;
    const code = source.replace(tokens, token => {
        if (token === "/*" || token.length === 1) throw new Error("CAPL 注释或字面量未闭合");
        if (token.startsWith("//") && /\\[ \t]*$/.test(token)) throw new Error("CAPL 行注释不能续行");
        if (token[0] === "/") return " ".repeat(token.length);
        return token[0] + "~".repeat(token.length - 2) + token[0];
    });
    if (/\\[ \t]*[\r\n]|#\s*(?:if\w*|else|elif|endif|define|undef)\b/.test(code)) {
        throw new Error("不支持含续行、条件编译或宏定义的 CAPL");
    }
    return code;
}

function rewriteCapl({scriptUri, files}) {
    const pending = new Map(files.map(file => [file.key, file.name]));
    if (files.length !== 4 || pending.size !== 4 || files.some(file =>
        file.uri !== `${STAGE}/${file.name}` || !/^[A-Za-z0-9_-]{1,48}_(Driver|App)\.(hex|rsa)$/.test(file.name))) {
        throw new Error("四个用户文件必须使用任务暂存区内的安全短别名");
    }
    // 宿主 readText 会剥掉一个 UTF-8 BOM，写回时须逐字恢复。
    const head = fs.readBytes(scriptUri, 3);
    const bom = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? "\ufeff" : "";
    const source = fs.readText(scriptUri);
    const code = maskCapl(source);
    const shadow = /\bchar\s+cfg(?:App|Driver)(?:Hex|Rsa)\b/;
    const assignment = /\bcfg(?:App|Driver)(?:Hex|Rsa)\b\s*(?:\[[^\]]*\]\s*)?(?:=(?!=)|[+*/%&|^-]=|\+\+|--)/;
    const chunks = [bom];
    let depth = 0, variables = false, start = 0, copied = 0;
    for (const symbol of code.matchAll(/[{};]/g)) {
        const mark = symbol[0];
        const statement = code.slice(start, symbol.index);
        const field = /\bcfg(?:App|Driver)(?:Hex|Rsa)\b/.exec(statement);
        if (field && variables && depth === 1) {
            const key = field[0];
            const declaration = /^\s*char\s+(\w+)\s*\[\s*([1-9]\d*)\s*\]\s*=\s*"~*"\s*$/.exec(statement);
            if (mark !== ";" || !declaration || declaration[1] !== key) {
                throw new Error(`${key} 必须是 char 数组的单个字符串初始化声明`);
            }
            if (!pending.has(key)) throw new Error(`${key} 重复声明`);
            const name = pending.get(key);
            const capacity = Number(declaration[2]);
            if (!Number.isSafeInteger(capacity) || capacity <= name.length) throw new Error(`${key} 数组容量不足`);
            chunks.push(source.slice(copied, start + statement.indexOf('"') + 1), name);
            copied = start + statement.lastIndexOf('"');
            pending.delete(key);
        } else if (field && (shadow.test(statement) || assignment.test(statement))) {
            throw new Error(`variables 外存在文件名声明或赋值：${field[0]}`);
        }
        if (mark === "{") {
            if (depth === 0) variables = /^\s*variables\s*$/.test(statement);
            ++depth;
        } else if (mark === "}" && --depth < 0) throw new Error("CAPL 大括号不匹配");
        start = symbol.index + 1;
    }
    if (depth !== 0) throw new Error("CAPL 大括号不匹配");
    if (code.slice(start).trim()) throw new Error("CAPL 末尾存在未结束的语句");
    if (pending.size) throw new Error(`variables 中缺少声明：${[...pending.keys()].join(", ")}`);
    return chunks.join("") + source.slice(copied);
}

export function prepareUserFiles(plan) {
    const parent = projectDirectory(plan.projectUri);
    // 全部脚本先校验；任何目标有歧义都不暂存，不改写前序脚本。
    const scripts = plan.targets.map(target => {
        const {name, scriptUri} = target;
        if (!scriptUri.startsWith(`${parent}/Flash/${name}/CAPL/`) || !/\.can$/i.test(scriptUri)) {
            throw new Error(`只能修改 ${name} 的任务工作区 CAPL 副本`);
        }
        try { return rewriteCapl(target); }
        catch (error) { throw new Error(`${name} CAPL 校验失败：${error.message || error}`); }
    });
    fs.mkdir(STAGE);
    for (const {files} of plan.targets) {
        for (const file of files) fs.copy(file.sourceUri, file.uri, false);
    }
    plan.targets.forEach(({scriptUri}, index) => fs.writeText(scriptUri, scripts[index], true));
}

export function prepareTestSetupLayout(projectUri) {
    const projectDirectoryUri = projectDirectory(projectUri);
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
