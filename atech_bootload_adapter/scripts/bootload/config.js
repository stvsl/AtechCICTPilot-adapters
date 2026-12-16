import * as fs from "@atech/fs";
import * as task from "@atech/task";
import {dump, CORE_SCHEMA} from "../vendor/js-yaml.js";
import {configurationValues, readFields} from "./fields.js";
import {FIRMWARE} from "./arguments.js";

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
        if (value === undefined && input !== "APP_FILE") continue;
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
    return config;
}

export function publishConfiguration(config) {
    fs.writeText("artifact://bootload/resolved.yaml", dump(config, {
        schema: CORE_SCHEMA, forceQuotes: true, quotingType: '"', lineWidth: -1
    }));
    task.publish("BOOTLOAD_CONFIG", "artifact://bootload/resolved.yaml",
        "实际刷写配置", "application/yaml", "");
}
