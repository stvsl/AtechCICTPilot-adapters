import {configurationValues, readFields} from "../../scripts/bootload/fields.js";
import {normalizeConfiguration} from "./configuration.mjs";

const encoder = new TextEncoder();


export function configurationYaml(configuration) {
    const newline = String.fromCharCode(10);
    return Object.entries(configuration).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(newline) + newline;
}

function crc32(data) {
    let crc = 0xffffffff;
    for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function memberName(member) {
    if (typeof member !== "string" || /[\\:\x00-\x1f]/.test(member)
            || member.split("/").some((part) => !part || part === "." || part === "..")) {
        throw new Error("配置 ZIP 成员路径无效。");
    }
    const filename = encoder.encode(member);
    if (filename.length > 65535) throw new Error("配置 ZIP 成员路径过长。");
    return filename;
}

// 只生成一个 UTF-8 YAML 成员；编辑时保留用户原包内的成员名。
export function taskArchive(yaml, member = "bootload.yaml") {
    const filename = memberName(member);
    const data = encoder.encode(yaml);
    if (!data.length || data.length > 64 * 1024) throw new Error("任务 YAML 大小超出允许范围。");
    const central = 30 + filename.length + data.length;
    const centralSize = 46 + filename.length;
    const end = central + centralSize;
    const bytes = new Uint8Array(end + 22);
    const view = new DataView(bytes.buffer);
    const u16 = (offset, value) => view.setUint16(offset, value, true);
    const u32 = (offset, value) => view.setUint32(offset, value, true);
    const checksum = crc32(data);
    u32(0, 0x04034b50);
    u16(4, 20);
    u16(6, 0x800);
    u16(12, 33); // DOS 日期 1980-01-01。
    u32(14, checksum);
    u32(18, data.length);
    u32(22, data.length);
    u16(26, filename.length);
    bytes.set(filename, 30);
    bytes.set(data, 30 + filename.length);
    u32(central, 0x02014b50);
    u16(central + 4, 20);
    u16(central + 6, 20);
    u16(central + 8, 0x800);
    u16(central + 14, 33);
    u32(central + 16, checksum);
    u32(central + 20, data.length);
    u32(central + 24, data.length);
    u16(central + 28, filename.length);
    bytes.set(filename, central + 46);
    u32(end, 0x06054b50);
    u16(end + 8, 1);
    u16(end + 10, 1);
    u32(end + 12, centralSize);
    u32(end + 16, central);
    return bytes;
}

export function initialSelection({selection, config}) {
    if (selection != null) return readSelection(selection);
    if (config == null) return;
    if (typeof config !== "object" || Array.isArray(config)) throw new Error("宿主配置无效。");
    if (!Object.keys(config).length) return;
    // 工程表单传入的是对象，不要求它像 YAML 一样按字段顺序排列。
    return selectionFromFields({mode: config.mode, ...config});
}

function selectionFromFields(fields, member) {
    return {member, fields, form: normalizeConfiguration(configurationValues(fields))};
}

export function readSelection(entries) {
    if (!Array.isArray(entries) || entries.length !== 1 || !/\.ya?ml$/i.test(entries[0]?.path)) {
        throw new Error("配置 ZIP 内必须只包含一份 .yaml 或 .yml 文件");
    }
    const {path, bytes} = entries[0];
    memberName(path);
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 64 * 1024) throw new Error("无效的 YAML 配置大小");
    const fields = readFields(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
    return selectionFromFields(fields, path);
}

export function configurationArchive(configuration, selection) {
    const fields = normalizeConfiguration(configuration);
    if (selection) {
        for (const [key, value] of Object.entries(selection.fields)) {
            if (key === "force" || key === "verbose"
                    || (fields.mode === selection.fields.mode && !Object.hasOwn(fields, key))) {
                fields[key] = value;
            }
        }
    }
    configurationValues(fields);
    return taskArchive(configurationYaml(fields), selection?.member);
}
