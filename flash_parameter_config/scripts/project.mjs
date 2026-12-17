const workbookName = "BootloaderTest.xlsx";

function directory(entries, parent, name) {
    const key = name.toLowerCase();
    const matches = entries.filter(e => e.name.toLowerCase() === key && e.uri === parent + "/" + e.name);
    if (matches.length > 1 || (matches.length && matches[0].type !== "directory")) {
        throw new Error("工程目录名称冲突：" + parent + "/" + name);
    }
    return matches.length ? matches[0].uri : parent + "/" + name;
}

// 同一工程可以有多份配置；常用配置子目录与参数、素材目录同级。
function canoeRoot(root, entries) {
    const roots = new Set();
    const configDirs = ["01_projectcfg", "project", "cfg", "proj", "pkg"];
    for (const entry of entries) {
        if (entry.type !== "file" || !entry.name.toLowerCase().endsWith(".cfg")) continue;
        const parent = entry.uri.slice(0, -entry.name.length - 1);
        const slash = parent.lastIndexOf("/");
        const nested = parent !== root && configDirs.includes(parent.slice(slash + 1).toLowerCase());
        roots.add(nested ? parent.slice(0, slash) : parent);
    }
    if (roots.size !== 1) {
        throw new Error(`工程缺少 ${workbookName}，从 .cfg 找到 ${roots.size} 个工程根目录，请选择单个 CANoe 工程或提供唯一参数表`);
    }
    return [...roots][0];
}

export function projectTargets(root, entries) {
    // 只认标准路径。工程文档、备份等目录里的同名表不参与定位，也不被覆盖。
    const suffix = "/05_parameter/03_excel/" + workbookName.toLowerCase();
    const books = entries.filter(e => e.type === "file" && e.uri.toLowerCase().endsWith(suffix));
    if (books.length > 1) throw new Error(`工程中的标准参数表需要唯一匹配，实际找到 ${books.length} 项`);
    const base = books.length ? books[0].uri.slice(0, -suffix.length) : canoeRoot(root, entries);
    const params = directory(entries, base, "05_Parameter");
    const excel = directory(entries, params, "03_Excel");
    const book = books.length ? books[0].uri : excel + "/" + workbookName;
    if (entries.some(e => e.type !== "file" && e.uri.toLowerCase() === book.toLowerCase())) {
        throw new Error("参数表名称冲突：" + book);
    }
    return {book, created: !books.length, flash: directory(entries, base, "09_FlashFiles")};
}

export const maxProjectBytes = 256 * 1024 * 1024;

// 当前打包器会同时持有工程内容和完整 ZIP。读入文件前检查插件内存预算及 ZIP 条目数。
export function checkPackSize(entries) {
    if (entries.length >= 65535) throw new Error("工程条目过多，打包不支持 ZIP64");
    const bytes = entries.reduce((total, item) => total + (item.type === "file" ? item.size : 0), 0);
    const mib = bytes / (1024 * 1024);
    if (bytes > maxProjectBytes) throw new Error(`工程内容 ${mib.toFixed(1)} MiB，超过插件内存打包上限 256 MiB`);
    return mib.toFixed(1);
}
