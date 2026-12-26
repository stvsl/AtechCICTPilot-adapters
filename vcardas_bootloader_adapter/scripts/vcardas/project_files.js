import * as fs from "@atech/fs";
import * as task from "@atech/task";

// 11 月 SDK 在测量初始化时从磁盘读取根节点，并挂载 Files 或打包为 user.zip。
// 只接受已声明标准模块的任务副本，不猜测自定义模块位置。
function moduleRoot(projectUri) {
    if (!projectUri.startsWith("workspace://project/") || !/\.das$/i.test(projectUri)) {
        throw new Error("用户文件只能登记到任务工程副本");
    }
    const project = JSON.parse(fs.readText(projectUri));
    const modules = Array.isArray(project?.Modules)
        ? project.Modules.filter(row => row?.ModuleName === "Flushfiles") : [];
    if (modules.length !== 1 || modules[0].ModulePath !== "Flushfiles") {
        throw new Error("当前 SDK 缺少 UserFileList，任务工程也没有唯一的标准 Flushfiles 模块");
    }
    return projectUri.slice(0, projectUri.lastIndexOf("/")) + "/System/Flushfiles";
}

function readRows(uri) {
    const rows = JSON.parse(fs.readText(uri));
    if (!Array.isArray(rows)) { throw new Error("工程用户文件登记表不是数组"); }
    const names = new Set();
    for (const row of rows) {
        if (typeof row?.FileName !== "string" || !row.FileName || /[\\/:]/.test(row.FileName)
                || /[. ]$/.test(row.FileName) || typeof row.IsFolder !== "boolean"
                || names.has(row.FileName.toLowerCase())) {
            throw new Error("工程用户文件根目录名称重复或登记格式无效");
        }
        names.add(row.FileName.toLowerCase());
    }
    return rows;
}

export function registerProjectFiles(plan, native) {
    const root = moduleRoot(plan.projectUri);
    const registry = `${root}/flushfiles.data`;
    const folder = `${root}/Files`;
    const rows = fs.exists(registry) ? readRows(registry) : [];
    const reserved = new Set(rows.map(row => row.FileName.toLowerCase()));
    const files = plan.targets.flatMap(target => target.files);
    const entries = new Map();
    for (const {name, uri} of files) {
        if (!/^[A-Za-z0-9_-]{1,48}_(Driver|App)\.(hex|rsa)$/.test(name) || uri !== `workspace://stage/${name}`) {
            throw new Error("禁止登记任务暂存区以外的用户文件");
        }
        const copy = `${folder}/${name}`;
        if (reserved.has(name.toLowerCase()) || fs.exists(copy)) {
            throw new Error(`用户文件名已占用：${name}`);
        }
        reserved.add(name.toLowerCase());
        const path = fs.nativePath(uri);
        const id = task.sha256(path).slice(0, 32);
        if (rows.some(row => row.Id === id)) { throw new Error(`工程用户文件 ID 冲突：${name}`); }
        rows.push({Id: id, FileName: name, IsFolder: false, FilePath: path,
            CreateTime: new Date().toISOString(), Children: []});
        entries.set(name, {path, copy, id});
    }
    fs.mkdir(folder);
    for (const file of files) {
        task.checkCancelled();
        fs.copy(file.uri, entries.get(file.name).copy, false);
    }
    // 使厂商重新按当前文件生成上传包，不沿用工程归档中的旧固件。
    const cache = `${root}/user.zip`;
    if (fs.exists(cache)) { fs.remove(cache); }
    fs.writeText(registry, "\ufeff" + JSON.stringify(rows), true);

    function verify(selected) {
        const actual = new Map(readRows(registry).map(row => [row.FileName, row]));
        const pairs = selected.map(file => {
            const row = actual.get(file.name);
            const expected = entries.get(file.name);
            if (!expected || row?.Id !== expected.id || row.IsFolder || row.FilePath !== expected.path
                    || file.uri !== `workspace://stage/${file.name}` || fs.nativePath(file.uri) !== expected.path) {
                throw new Error(`工程用户文件登记与本轮来源不一致：${file.name}`);
            }
            return {source: expected.path, copy: fs.nativePath(expected.copy)};
        });
        const hashes = native.compareFiles(pairs);
        if (!Array.isArray(hashes) || hashes.length !== selected.length) {
            throw new Error("工程用户文件摘要回执数量不符");
        }
        return selected.map(({key, name, sourceUri, uri}, index) => {
            const expected = entries.get(name);
            const sha256 = hashes[index];
            if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256)
                    || (expected.sha256 && expected.sha256 !== sha256)) {
                throw new Error(`工程用户文件摘要无效或内容已变化：${name}`);
            }
            expected.sha256 = sha256;
            return {key, name, sourceUri, uri, copy: expected.copy, sha256};
        });
    }
    verify(files);
    return {verify};
}
