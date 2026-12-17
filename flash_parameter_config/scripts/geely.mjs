// 吉利 1.0 兼容性测试：两个负向样本各自基于同一个原始 APP，不在彼此结果上叠加。
function hex(value, width = 2) {
    return value.toString(16).toUpperCase().padStart(width, "0");
}

function matches(bytes, pos, text) {
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (bytes[pos + i] !== c && !(c >= 65 && bytes[pos + i] === c + 32)) return false;
    }
    return true;
}

// 仅解码候选行；不拆分或重新拼接整份 S19，保留换行、空行和非目标记录。
function findRecord(bytes, address, checkCancelled) {
    const target = address === undefined ? null : hex(address, 8);
    let visited = 0;
    for (let start = bytes.indexOf(83); start >= 0; start = bytes.indexOf(83, start + 1)) {
        if (++visited % 4096 === 0) checkCancelled();
        if (start && bytes[start - 1] !== 10 && bytes[start - 1] !== 13) continue;
        const type = bytes[start + 1] - 48;
        if (type !== 1 && type !== 2 && type !== 3) continue;
        const width = 2 * (type + 1);
        const header = 4 + width;
        if (target === null) {
            if (!matches(bytes, start + header, "42434D")) continue;
        } else if (address >= 16 ** width || !matches(bytes, start + 4, target.slice(-width))) continue;

        let end = start;
        while (end < bytes.length && bytes[end] !== 13 && bytes[end] !== 10) {
            if (end - start >= 514) throw new Error("APP S19 目标记录过长");
            end++;
        }
        const line = String.fromCharCode(...bytes.subarray(start, end));
        if (!/^S[123][0-9a-fA-F]+$/.test(line) || line.length < header + 2 ||
            line.length !== 4 + 2 * parseInt(line.slice(2, 4), 16)) {
            throw new Error("APP S19 目标记录长度或格式错误");
        }
        let sum = 0;
        for (let i = 2; i < line.length; i += 2) sum += parseInt(line.slice(i, i + 2), 16);
        if ((sum & 255) !== 255) throw new Error("APP S19 目标记录校验和错误");
        return {start, line, header, address: parseInt(line.slice(4, header), 16)};
    }
    throw new Error(target === null ? "APP S19 未找到 BCM 标识符" : `APP S19 未找到计数器记录 0x${target}`);
}

function variant(bytes, record, index, change) {
    const {start, line, header} = record;
    const offset = header + index * 2;
    if (offset + 2 > line.length - 2) throw new Error("APP S19 目标记录数据过短");
    const before = parseInt(line.slice(offset, offset + 2), 16);
    const after = change(before);
    const data = line.slice(header, offset) + hex(after) + line.slice(offset + 2, -2);
    // 原记录校验已通过，按唯一修改字节的差值更新反码校验和。
    const checksum = (parseInt(line.slice(-2), 16) + before - after) & 255;
    const replacement = data.toUpperCase() + hex(checksum);
    const result = bytes.slice();
    for (let i = 0; i < replacement.length; i++) result[start + header + i] = replacement.charCodeAt(i);
    return result;
}

export function geelyVariants(bytes, checkCancelled = () => {}) {
    const bcm = findRecord(bytes, undefined, checkCancelled);
    const counter = findRecord(bytes, bcm.address + 0x40, checkCancelled);
    return {
        HW: variant(bytes, counter, 15, value => (value + 1) & 255),
        SW: variant(bytes, bcm, 2, () => 0x4C),
    };
}
