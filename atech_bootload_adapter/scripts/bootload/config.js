import * as fs from "@atech/fs";
import * as task from "@atech/task";
import {dump, CORE_SCHEMA} from "../vendor/js-yaml.js";
import {COMMON, CAN, DOIP, configurationValues, readFields} from "./fields.js";

const FIRMWARE = {APP_FILE: "application", FLASH_DRIVER: "flash-driver",
    CALIBRATION: "calibration"};

export function parseConfiguration(source) {
    return configurationValues(readFields(source));
}

export function prepareConfiguration() {
    const packageUri = task.input("CONFIG_PACKAGE");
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
    // 内部系统全量接受：YAML 配置字节数不再设上限，只保留“ZIP 内唯一 YAML”校验。
    const config = parseConfiguration(fs.readText(files[0].uri));
    for (const [input, option] of Object.entries(FIRMWARE)) {
        const value = task.input(input);
        if (value === undefined) continue;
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
            return uri;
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
            // CLI 在宿主侧解析资源 URI 为临时硬链接，本插件不接触任务输入的本机路径。
            const values = Array.isArray(value) ? value : [value];
            result.push(...values.map((item) => typeof item === "string" && item.startsWith("input://")
                ? {uri: item} : String(item)));
        }
    }
    return result;
}
