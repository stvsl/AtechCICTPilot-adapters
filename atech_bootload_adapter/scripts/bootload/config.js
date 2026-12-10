import * as fs from "@atech/fs";
import * as task from "@atech/task";
import {dump, CORE_SCHEMA} from "../vendor/js-yaml.js";
import {COMMON, CAN, DOIP, configurationValues, readFields} from "./fields.js";

const FIRMWARE = {APP_FILE: "application", FLASH_DRIVER: "flash-driver",
    CALIBRATION: "calibration"};

export function parseConfiguration(source) {
    return configurationValues(readFields(source));
}

function requirement(key, optional = false) {
    try {
        return task.requirement(key);
    } catch (error) {
        if (optional && error.code === "NOT_FOUND") {
            return "";
        }
        throw error;
    }
}

export function prepareConfiguration() {
    const packageUri = requirement("CONFIG_PACKAGE");
    if (typeof packageUri !== "string" || !/\.zip$/i.test(packageUri)) {
        throw new Error("配置参数包必须是 ZIP 文件");
    }
    const directory = "temp://bootload-config";
    if (fs.exists(directory)) {
        fs.remove(directory, true);
    }
    fs.extractArchive(packageUri, directory);
    const files = fs.list(directory, true).filter((entry) => entry.type === "file");
    if (files.length !== 1 || !/\.ya?ml$/i.test(files[0].name)) {
        throw new Error("配置 ZIP 内必须只包含一份 .yaml 或 .yml 文件");
    }
    if (files[0].size > 64 * 1024) {
        throw new Error("YAML 配置不能超过 64 KiB");
    }
    const config = parseConfiguration(fs.readText(files[0].uri));
    for (const [input, option] of Object.entries(FIRMWARE)) {
        const value = requirement(input, input !== "APP_FILE");
        if ((value === "" || value === null || value === undefined
                || (Array.isArray(value) && value.length === 0))
                && input !== "APP_FILE") {
            continue;
        }
        const multiple = input !== "FLASH_DRIVER";
        if (multiple && (!Array.isArray(value) || value.length === 0)) {
            throw new Error(`${input} 必须至少选择一个固件文件`);
        }
        const uris = multiple ? value : [value];
        const paths = uris.map((uri) => {
            if (typeof uri !== "string"
                    || !/\.(?:hex|vbf|s19|mot|sre|mbf|srec)$/i.test(uri)
                    || fs.stat(uri).type !== "file") {
                throw new Error(`${input} 必须是 .hex、.vbf、.s19、.mot、.sre、.mbf 或 .srec 固件文件`);
            }
            return fs.nativePath(uri);
        });
        config[option] = multiple ? paths : paths[0];
    }
    fs.mkdir("artifact://bootload");
    fs.writeText("artifact://bootload/resolved.yaml", dump(config, {
        schema: CORE_SCHEMA, forceQuotes: true, quotingType: '"', lineWidth: -1
    }));
    task.publish("BOOTLOAD_CONFIG", "artifact://bootload/resolved.yaml",
        "实际刷写配置", "application/yaml", "");
    return config;
}

export function commandArguments(config) {
    const result = [config.mode];
    for (const key of [...COMMON, ...(config.mode === "can-download" ? CAN : DOIP),
        ...Object.values(FIRMWARE)]) {
        const value = config[key];
        if (value === undefined || value === false
                || (Array.isArray(value) && value.length === 0)) {
            continue;
        }
        result.push(`--${key}`);
        if (value !== true) {
            // 多文件选项只出现一次，各路径独立传参，保留选择顺序和路径内空格。
            result.push(...(Array.isArray(value) ? value : [String(value)]));
        }
    }
    return result;
}
