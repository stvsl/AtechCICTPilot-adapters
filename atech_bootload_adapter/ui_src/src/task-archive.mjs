const encoder = new TextEncoder();
const filename = encoder.encode("bootload.yaml");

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

// 示例归档固定为单个 STORE 成员、UTF-8 文本；不接受路径或任意文件。
export function taskArchive(yaml) {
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

export function configurationArchive(configuration) {
    return taskArchive(configurationYaml(configuration));
}
