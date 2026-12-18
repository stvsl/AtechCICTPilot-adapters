import * as fs from "@atech/fs";
import * as task from "@atech/task";
import {validate} from "../ui/model.mjs";
import {writeWorkbook} from "../ui/workbook.mjs";
import {isProjectCandidate, projectZipOptions, projectTargets} from "./project.mjs";
import {geelyPatches} from "./geely.mjs";

function unique(items, label) {
    if (items.length !== 1) throw new Error(`${label} 需要唯一匹配，实际找到 ${items.length} 项`);
    return items[0];
}

function readConfig(dir) {
    fs.extractZip(task.input("config"), dir);
    const entries = fs.list(dir, true);
    const required = ["config.json", "template.xlsx"];
    if (entries.length !== 2 || !required.every(name => entries.some(item =>
        item.type === "file" && item.size && item.uri === dir + "/" + name))) {
        throw new Error("配置包根目录必须包含 config.json 和 template.xlsx，请在配置页重新导入 Excel 并保存");
    }
    const config = validate(JSON.parse(fs.readText(dir + "/config.json")));
    return {config, template: fs.readBytes(dir + "/template.xlsx")};
}

// 奇瑞每个版本的 HEX 和签名同目录配对。签名只写入表格，不复制到刷写区。
const versions = [
    ["01_DriverOrSBL", "CfgDriverFile", "CfgDriverFilCfgSecuritySignature"],
    ["03_TestVersion_APP", "CfgAppFile1", "CfgAppFile1_SecuritySignature"],
    ["10_OldVersion_APP", "CfgLowAppFile", "CfgLowAppFileSecuritySignature"],
    ["07_Tamper_Integrity_APP", "CfgTamperIntegrityAppFile", "CfgTamperIntegritySecuritySignature"],
    ["06_Tamper_Compatibility_APP", "CfgTamperCompatibilityAppFile", "CfgTamperCompatibilitySecuritySignature"],
];

function signature(entry) {
    if (!entry.size || entry.size > 262144) throw new Error("签名文件大小不正确：" + entry.name);
    const text = fs.readText(entry.uri).trim().split(/[\s,]+/).map(v => v.replace(/^0x/i, "")).join("").toUpperCase();
    if (!/^(?:[0-9A-F]{2})+$/.test(text) || text.length > 32767) throw new Error("无效的十六进制签名：" + entry.name);
    return text;
}

// 离线选择目录，平台上传文件夹时自动打包。兼容多带一层根目录的归档。
function mediaRoot(source, root) {
    if (fs.stat(source).type === "directory") return source;
    fs.extractZip(source, root);
    const entries = fs.list(root, false).filter(item => item.name !== "__MACOSX" && item.name !== ".DS_Store");
    if (entries.length === 1 && entries[0].type === "directory") {
        const name = entries[0].name.toLowerCase();
        if (!versions.some(([part]) => name.includes(part.toLowerCase())) && !name.includes("05_testversion_cal")) {
            return entries[0].uri;
        }
    }
    return root;
}

function mediaFiles(root, isChery, values) {
    const all = fs.list(root, true);
    function sub(parent, part) {
        if (!parent) return null;
        const dirs = all.filter(f => f.type === "directory" && f.uri === parent + "/" + f.name);
        const key = part.toLowerCase();
        const exact = dirs.filter(f => f.name.toLowerCase() === key);
        const found = exact.length ? exact : dirs.filter(f => f.name.toLowerCase().includes(key));
        return found.length ? unique(found, part).uri : null;
    }
    function pick(dir, suffix) {
        if (!dir) return null;
        const found = all.filter(f => f.type === "file" && f.uri === dir + "/" + f.name && f.name.toLowerCase().endsWith(suffix));
        return found.length ? unique(found, dir + " 下的 " + suffix) : null;
    }
    const files = {};
    if (isChery) {
        for (const [folder, key, rsaKey] of versions) {
            const dir = sub(root, folder);
            const hex = pick(sub(dir, "FlashFile"), ".hex");
            const rsa = pick(sub(dir, "RSA"), ".rsa");
            if (hex) files[key] = hex;
            else values[key] = "";
            if (rsa) values[rsaKey] = signature(rsa);
            else if (hex) task.warning(folder + " 没有提供 RSA，保留模板对应值");
        }
        if (!Object.keys(files).length) throw new Error("奇瑞素材未找到可用的 FlashFile/*.hex");
    } else {
        for (const [folder, key] of [["01_DriverOrSBL", "CfgDriverFile"], ["03_TestVersion_APP", "CfgAppFile1"], ["05_TestVersion_CAL", "CfgAppFile2"]]) {
            const dir = sub(root, folder);
            const file = pick(sub(dir, "FlashFile"), ".s19") || pick(dir, ".s19");
            if (!file) throw new Error(folder + " 缺少 S19");
            files[key] = file;
        }
        const app = files.CfgAppFile1;
        task.info(`正在从 ${app.name} 独立生成 TamperHW 和 TamperSW`);
        const patches = geelyPatches(app.size, (offset, length) => fs.readBytes(app.uri, length, offset), () => task.checkCancelled());
        for (const [kind, patch] of Object.entries(patches)) {
            const name = app.name.slice(0, -4) + "_Tamper" + kind + ".s19";
            files["CfgTamper" + kind + "CompatibilityAppFile"] = {name, uri: app.uri, size: app.size, patch, slot:"TAMPER_" + kind};
        }
    }
    const names = new Set();
    for (const file of Object.values(files)) {
        const name = file.name.toLowerCase();
        if (!file.size || names.has(name)) throw new Error("刷写文件为空或文件名重复：" + file.name);
        names.add(name);
    }
    return files;
}

// 目录输入也只对副本写入。保留工程包外层目录及非目标资源。
function stageProject(source, root) {
    if (fs.stat(source).type === "file") {
        fs.extractZip(source, root);
    } else {
        fs.mkdir(root);
        visitProject(source, item => {
            const target = root + item.uri.slice(source.length);
            if (item.type === "directory") fs.mkdir(target);
            else fs.copy(item.uri, target, false);
        });
    }
    return root;
}

// 每次只取一层目录，定位参数表时不保留无关文件的元数据。
function visitProject(root, visit) {
    const pending = [root];
    while (pending.length) {
        task.checkCancelled();
        for (const item of fs.list(pending.pop(), false)) {
            visit(item);
            if (item.type === "directory") pending.push(item.uri);
        }
    }
}

export function run() {
    // 同一任务的多个节点共用临时根，重跑也不能复用上次解压的文件。
    const prefix = `temp://flash-${Date.now()}-${Math.random().toString(36).slice(2)}-`;
    const {config, template} = readConfig(prefix + "config");
    const {oem, platform, model} = config;
    const flashPaths = {};
    const isChery = oem === "奇瑞" && platform === "EEA5.0";
    if (!isChery && !(oem === "吉利" && platform === "1.0平台")) throw new Error("未实现的平台：" + oem + platform);
    const files = mediaFiles(mediaRoot(task.input("media"), prefix + "media"), isChery, flashPaths);
    task.info(`${oem} / ${platform} / ${model}：已读取配置模板，正在创建工程副本`);
    const root = stageProject(task.input("project"), prefix + "project");
    const candidates = [];
    visitProject(root, item => {
        if (isProjectCandidate(item)) candidates.push(item);
    });
    const {book, created, flash: dir} = projectTargets(root, candidates);
    const workbook = book.slice(root.length + 1);
    const flashName = dir.slice(dir.lastIndexOf("/") + 1);
    if (!fs.exists(dir)) fs.mkdir(dir);
    const old = fs.list(dir, false);
    const replacements = [];
    for (const [key, file] of Object.entries(files)) {
        task.checkCancelled();
        const matches = old.filter(f => f.name.toLowerCase() === file.name.toLowerCase());
        if (matches.length && (matches.length !== 1 || matches[0].type !== "file")) throw new Error("目标名称冲突：" + file.name);
        const name = matches.length ? matches[0].name : file.name;
        const target = dir + "/" + name;
        if (file.patch) fs.copy(file.uri, target, !!matches.length, file.patch.offset, file.patch.bytes);
        else fs.copy(file.uri, target, !!matches.length);
        const sep = isChery ? "\\" : "\\\\";
        flashPaths[key] = ["..", flashName, name].join(sep);
        const item = {key, name, bytes:file.size, action:matches.length ? "覆盖" : "新增"};
        if (file.slot) {
            item.slot = file.slot;
            item.generatedFrom = files.CfgAppFile1.name;
        }
        replacements.push(item);
    }
    task.info((created ? "正在从配置模板新建参数表：" : "正在更新参数表：") + workbook);
    const warnings = [];
    function warn(message) {
        warnings.push(message);
        task.warning(message);
    }
    const bytes = writeWorkbook(template, oem, platform, config.values, flashPaths, warn);
    fs.writeBytes(book, bytes, !created);
    if (created) warn(`原工程没有参数表，已在副本中新建 ${workbook}。请确认工程会读取该表。`);
    task.checkCancelled();
    const started = task.monotonicMs();
    const archive = fs.createZip(root, "artifact://Flash-Configured.zip", projectZipOptions);
    const elapsed = (task.monotonicMs() - started) / 1000;
    task.info(`工程打包完成，共 ${archive.entries} 项，${(archive.bytes / 1048576).toFixed(1)} MiB，耗时 ${elapsed.toFixed(3)} 秒`);
    // 只从已完成的工程副本取发布件，保证独立下载和工程引用的是同一版本。
    fs.copy(book, "artifact://BootloaderTest.xlsx", true);
    const generated = replacements.filter(item => item.slot);
    for (const {name} of generated) fs.copy(dir + "/" + name, "artifact://" + name, true);
    const report = {oem, platform, model, warnings, workbook, workbookAction:created ? "新增" : "覆盖",
        fields: [...Object.values(config.values), flashPaths].flatMap(group => Object.keys(group).filter(key => group[key] !== "")), replacements};
    fs.writeText("artifact://changes.json", JSON.stringify(report, null, 2), true);
    task.checkCancelled();
    task.publish("WORKBOOK", "artifact://BootloaderTest.xlsx", "BootloaderTest.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "");
    for (const {slot, name} of generated) {
        task.publish(slot, "artifact://" + name, name, "application/octet-stream", "");
    }
    task.publish("ENGINEERING", "artifact://Flash-Configured.zip", "Flash-Configured.zip", "application/zip", "");
    task.publish("REPORT", "artifact://changes.json", "changes.json", "application/json", "");
    task.info("工程生成完成，原始输入未修改");
}
