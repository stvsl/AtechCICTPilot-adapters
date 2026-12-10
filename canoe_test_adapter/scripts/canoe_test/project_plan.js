import * as fs from "@atech/fs";

function safeRelativeConfigurationPath(value, field) {
    if (typeof value !== "string") {
        throw new Error(field + " must be a relative .cfg path");
    }
    const path = value.trim();
    if (path === "" || path.includes("\\") || path.startsWith("/")
            || path.includes(":")
            || path.split("/").some((part) =>
                part === "" || part === "." || part === "..")
            || !path.toLowerCase().endsWith(".cfg")) {
        throw new Error(field + " must be a safe relative .cfg path");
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
        throw new Error("CANoe configuration paths must be an array");
    }
    return paths.map((path, index) =>
        safeRelativeConfigurationPath(path, "Configuration[" + index + "]"))
        .sort(comparePath);
}

function selectCompatibleConfigurations(manifest, systemVersion) {
    if (!Array.isArray(manifest) || manifest.length === 0) {
        throw new Error("canoe.json must contain a non-empty JSON array");
    }
    const versionText = String(systemVersion ?? "").trim();
    const targetVersion = versionText === "" ? Infinity : Number(versionText);
    if (versionText !== "" && (!Number.isSafeInteger(targetVersion) || targetVersion < 1)) {
        throw new Error("CANOE_VERSION must be a positive integer");
    }

    const compatible = [];
    manifest.forEach((entry, index) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
            throw new Error("canoe.json[" + index + "] must be an object");
        }
        const versionText = String(entry.CanoeVersion === undefined
            || entry.CanoeVersion === null ? "" : entry.CanoeVersion).trim();
        if (!/^[1-9][0-9]*$/.test(versionText)) {
            throw new Error("canoe.json[" + index
                + "].CanoeVersion must be a positive integer string");
        }
        const version = Number(versionText);
        if (!Number.isSafeInteger(version)) {
            throw new Error("canoe.json[" + index + "].CanoeVersion is too large");
        }
        if (!Array.isArray(entry.Configuration) || entry.Configuration.length === 0) {
            throw new Error("canoe.json[" + index
                + "].Configuration must be a non-empty array");
        }
        const configurations = entry.Configuration.map((path, pathIndex) =>
            safeRelativeConfigurationPath(path,
                "canoe.json[" + index + "].Configuration[" + pathIndex + "]"));
        if (version <= targetVersion) {
            compatible.push({version, configurations, index});
        }
    });

    if (compatible.length === 0) {
        throw new Error("canoe.json has no configuration compatible with CANOE_VERSION "
            + targetVersion);
    }
    const highestVersion = Math.max(...compatible.map((entry) => entry.version));
    return compatible.filter((entry) => entry.version === highestVersion)
        .sort((left, right) => left.index - right.index)
        .flatMap((entry) => entry.configurations);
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
            throw new Error("CANoe configuration is missing: " + safePath);
        }
        if (seen.has(key)) {
            throw new Error("CANoe configuration is listed more than once: " + safePath);
        }
        seen.add(key);
        return actualPath;
    });
}

export function relativePath(rootUri, uri) {
    const prefix = rootUri.replace(/\/$/, "") + "/";
    if (!uri.startsWith(prefix)) {
        throw new Error("Project file is outside the extracted archive: " + uri);
    }
    return uri.substring(prefix.length);
}

// 用例提供器与执行阶段共用工程选择规则。用例文件引用以 ZIP 根目录为界，
// CANoe 打开配置和收集报告仍以 canoe.json 所在目录为工作根。
export function loadProjectPlan(extractionRootUri, deviceVersion) {
    const files = fs.list(extractionRootUri, true)
        .filter((entry) => entry.type === "file")
        .map((entry) => ({
            uri: entry.uri,
            relative: relativePath(extractionRootUri, entry.uri)
        }));
    const manifests = files.filter((file) =>
        file.relative.split("/").pop().toLowerCase() === "canoe.json");
    if (manifests.length > 1) {
        throw new Error("CANOE_PROJECT contains multiple canoe.json files");
    }
    const manifest = manifests[0];
    const rootUri = manifest === undefined
        ? extractionRootUri : manifest.uri.substring(0, manifest.uri.lastIndexOf("/"));
    const configurationFiles = files.filter((file) => file.relative.toLowerCase().endsWith(".cfg"));
    const available = new Map(configurationFiles
        .filter((file) => file.uri.startsWith(rootUri + "/"))
        .map((file) => [relativePath(rootUri, file.uri), file]));
    const availablePaths = Array.from(available.keys());
    let configurationPaths;
    let source;
    if (manifest === undefined) {
        configurationPaths = sortConfigurationPaths(availablePaths);
        source = "archive .cfg files (relative path order)";
    } else {
        let value;
        try {
            value = JSON.parse(fs.readText(manifest.uri).replace(/^\uFEFF/, ""));
        } catch (error) {
            throw new Error("canoe.json is not valid JSON: " + error.message);
        }
        configurationPaths = selectCompatibleConfigurations(value, deviceVersion);
        source = deviceVersion ? `canoe.json (CANoe ${deviceVersion} compatibility)` : "canoe.json";
    }
    const paths = validateConfigurationPaths(configurationPaths, availablePaths);
    if (paths.length === 0) {
        throw new Error("CANOE_PROJECT does not contain a CANoe .cfg file");
    }
    const rootFiles = files
        .filter((file) => file.uri.startsWith(rootUri + "/"))
        .map((file) => ({
            uri: file.uri,
            relative: relativePath(rootUri, file.uri)
        }));
    return {
        rootUri,
        source,
        files: rootFiles,
        // 仅在整个压缩包只有一个配置时，包内未被引用的 .vxt 才有可推断的归属。
        allowArchiveFallback: available.size === 1,
        configurations: paths.map((configuration) => ({
            configuration,
            file: available.get(configuration)
        }))
    };
}
