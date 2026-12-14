import * as fs from "@atech/fs";

function safeRelativeConfigurationPath(value, field) {
    if (typeof value !== "string") {
        throw new Error(field + " 必须是相对 .cfg 路径");
    }
    const path = value.trim();
    if (path === "" || path.includes("\\") || path.startsWith("/")
            || path.includes(":")
            || path.split("/").some((part) =>
                part === "" || part === "." || part === "..")
            || !path.toLowerCase().endsWith(".cfg")) {
        throw new Error(field + " 必须是安全的 .cfg 相对路径");
    }
    return path;
}

function comparePath(left, right) {
    const leftKey = left.toLowerCase();
    const rightKey = right.toLowerCase();
    if (leftKey < rightKey) {
        return -1;
    }
    if (leftKey > rightKey) {
        return 1;
    }
    return left < right ? -1 : left > right ? 1 : 0;
}

function sortConfigurationPaths(paths) {
    if (!Array.isArray(paths)) {
        throw new Error("CANoe 配置路径必须为数组");
    }
    return paths.map((path, index) =>
        safeRelativeConfigurationPath(path, "Configuration[" + index + "]"))
        .sort(comparePath);
}

function selectCompatibleConfigurations(manifest, systemVersion) {
    if (!Array.isArray(manifest) || manifest.length === 0) {
        throw new Error("canoe.json 必须包含非空 JSON 数组");
    }
    const versionText = String(systemVersion ?? "").trim();
    const targetVersion = versionText === "" ? Infinity : Number(versionText);
    if (versionText !== "" && (!Number.isSafeInteger(targetVersion) || targetVersion < 1)) {
        throw new Error("CANOE_VERSION 必须为正整数");
    }

    const compatible = [];
    manifest.forEach((entry, index) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
            throw new Error("canoe.json[" + index + "] 必须是对象");
        }
        const versionText = String(entry.CanoeVersion === undefined
            || entry.CanoeVersion === null ? "" : entry.CanoeVersion).trim();
        if (!/^[1-9][0-9]*$/.test(versionText)) {
            throw new Error("canoe.json[" + index
                + "].CanoeVersion 必须是表示正整数的字符串");
        }
        const version = Number(versionText);
        if (!Number.isSafeInteger(version)) {
            throw new Error("canoe.json[" + index + "].CanoeVersion 数值过大");
        }
        if (!Array.isArray(entry.Configuration) || entry.Configuration.length === 0) {
            throw new Error("canoe.json[" + index
                + "].Configuration 必须为非空数组");
        }
        const configurations = entry.Configuration.map((path, pathIndex) =>
            safeRelativeConfigurationPath(path,
                "canoe.json[" + index + "].Configuration[" + pathIndex + "]"));
        if (version <= targetVersion) {
            compatible.push({version, configurations, index});
        }
    });

    if (compatible.length === 0) {
        throw new Error("canoe.json 没有与以下 CANOE_VERSION 兼容的配置 "
            + targetVersion);
    }
    const highestVersion = Math.max(...compatible.map((entry) => entry.version));
    const configurations = compatible.filter((entry) => entry.version === highestVersion)
        .sort((left, right) => left.index - right.index)
        .flatMap((entry) => entry.configurations);
    return {version: String(highestVersion), configurations};
}

function validateConfigurationPaths(paths, availablePaths) {
    const available = new Map(availablePaths.map((path) =>
        [path.toLowerCase(), path]));
    const seen = new Set();
    return paths.map((path) => {
        const safePath = safeRelativeConfigurationPath(path, "Configuration");
        const key = safePath.toLowerCase();
        const actualPath = available.get(key);
        if (actualPath === undefined) {
            throw new Error("工程计划引用了不存在的 .cfg: " + safePath);
        }
        if (seen.has(key)) {
            throw new Error("CANoe 配置重复，" + safePath);
        }
        seen.add(key);
        return actualPath;
    });
}

export function relativePath(rootUri, uri) {
    const prefix = rootUri.replace(/\/$/, "") + "/";
    if (!uri.startsWith(prefix)) {
        throw new Error("文件在工程目录之外，" + uri);
    }
    return uri.substring(prefix.length);
}

// 解压仅用于文件输入。目录由宿主授权，扫描和执行都保持原始 input:// 根。
export function openProjectRoot(projectUri, extractionRoot) {
    const {type} = fs.stat(projectUri);
    if (type === "directory") return projectUri;
    if (type !== "file") throw new Error("CANOE_PROJECT 必须指向 ZIP 文件或工程目录");
    if (fs.exists(extractionRoot)) throw new Error("工程解压目标已存在: " + extractionRoot);
    fs.extractZip(projectUri, extractionRoot);
    return extractionRoot;
}

// 只对本机工程跳过清单声明的一级产物目录。ZIP 保持原有布局，报告收集单独枚举。
function projectEntries(root) {
    if (!root.startsWith("input://")) return fs.list(root, true);
    const rules = JSON.parse(fs.readText("plugin://PackageInfo.json")).LocalProjectDiscovery;
    const fold = name => name.replace(/[A-Z]/g, letter => letter.toLowerCase());
    const ignored = new Set((rules?.ignoreDirectories ?? []).map(fold));
    if (!ignored.size) return fs.list(root, true);

    // 先枚举根，避免遍历报告子树。分次读取仍按宿主单次递归的总条目数和深度计限。
    const entries = fs.list(root, false);
    for (let index = entries.length - 1; index >= 0; --index) {
        const dir = entries[index];
        if (dir.type !== "directory" || ignored.has(fold(dir.name))) continue;
        const children = fs.list(dir.uri, true);
        if (entries.length + children.length > 10000) throw new Error("工程目录条目超限");
        for (const child of children) {
            if (child.type === "directory" && relativePath(root, child.uri).split("/").length > 32) {
                throw new Error("工程目录深度超限");
            }
            entries.push(child);
        }
    }
    return entries;
}

// 用例提供器与执行阶段共用工程选择规则。用例文件引用以工程根目录为界，
// CANoe 打开配置和收集报告仍以 canoe.json 所在目录为工作根。
export function loadProjectPlan(extractionRootUri, deviceVersion) {
    const files = projectEntries(extractionRootUri)
        .filter((entry) => entry.type === "file")
        .map((entry) => ({
            uri: entry.uri,
            relative: relativePath(extractionRootUri, entry.uri)
        }));
    const manifests = files.filter((file) =>
        file.relative.split("/").pop().toLowerCase() === "canoe.json");
    if (manifests.length > 1) {
        throw new Error("工程包包含多个 canoe.json，无法确定工程计划");
    }
    const manifest = manifests[0];
    const rootUri = manifest === undefined
        ? extractionRootUri : manifest.uri.substring(0, manifest.uri.lastIndexOf("/"));
    const configurationFiles = files.filter((file) => file.relative.toLowerCase().endsWith(".cfg"));
    const available = new Map(configurationFiles
        .filter((file) => file.uri.startsWith(rootUri + "/"))
        .map((file) => [relativePath(rootUri, file.uri), file]));
    const availablePaths = Array.from(available.keys());
    let version = null;
    let configurationPaths;
    let source;
    if (manifest === undefined) {
        configurationPaths = sortConfigurationPaths(availablePaths);
        source = "工程中的 .cfg 文件（按相对路径排序）";
    } else {
        let value;
        try {
            value = JSON.parse(fs.readText(manifest.uri).replace(/^\uFEFF/, ""));
        } catch (error) {
            throw new Error("canoe.json 的 JSON 格式无效，" + error.message);
        }
        const selected = selectCompatibleConfigurations(value, deviceVersion);
        configurationPaths = selected.configurations;
        version = selected.version;
        source = deviceVersion ? `canoe.json（兼容 CANoe ${deviceVersion}）` : "canoe.json";
    }
    const paths = validateConfigurationPaths(configurationPaths, availablePaths);
    if (paths.length === 0) {
        throw new Error("CANOE_PROJECT 中没有 CANoe 的 .cfg 文件");
    }
    // 对象转储引用相对于归档内完整路径解析，打开工程仍使用工作根和相对配置名。
    return {
        rootUri,
        source,
        version,
        files,
        configurations: paths.map((configuration) => ({
            configuration,
            file: available.get(configuration)
        }))
    };
}
