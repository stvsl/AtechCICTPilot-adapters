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
function findInBlock(bytes, address, first, endAt, checkCancelled) {
    const target = address === undefined ? null : hex(address, 8);
    let visited = 0;
    for (let start = bytes.indexOf(83, first); start >= 0 && start < endAt; start = bytes.indexOf(83, start + 1)) {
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
    return null;
}

// 向前读一个字节判定行首，向后多读一条最长记录和行尾。跨块的行只检查一次。
function findRecord(size, read, address, checkCancelled) {
    const block = 256 * 1024;
    for (let pos = 0; pos < size; pos += block) {
        checkCancelled();
        const start = Math.max(0, pos - 1);
        const length = Math.min(size, pos + block + 515) - start;
        const bytes = read(start, length);
        if (bytes.length !== length) throw new Error("读取 APP S19 期间文件大小发生变化");
        const record = findInBlock(bytes, address, pos - start, pos - start + block, checkCancelled);
        if (record) return {...record, start: start + record.start};
    }
    const target = address === undefined ? null : hex(address, 8);
    throw new Error(target === null ? "APP S19 未找到 BCM 标识符" : `APP S19 未找到计数器记录 0x${target}`);
}

function variant(record, index, change) {
    const {start, line, header} = record;
    const offset = header + index * 2;
    if (offset + 2 > line.length - 2) throw new Error("APP S19 目标记录数据过短");
    const before = parseInt(line.slice(offset, offset + 2), 16);
    const after = change(before);
    const data = line.slice(header, offset) + hex(after) + line.slice(offset + 2, -2);
    // 原记录校验已通过，按唯一修改字节的差值更新反码校验和。
    const checksum = (parseInt(line.slice(-2), 16) + before - after) & 255;
    const replacement = data.toUpperCase() + hex(checksum);
    const bytes = new Uint8Array(replacement.length);
    for (let i = 0; i < replacement.length; i++) bytes[i] = replacement.charCodeAt(i);
    return {offset: start + header, bytes};
}

export function geelyPatches(size, read, checkCancelled = () => {}) {
    const bcm = findRecord(size, read, undefined, checkCancelled);
    const counter = findRecord(size, read, bcm.address + 0x40, checkCancelled);
    return {
        HW: variant(counter, 15, value => (value + 1) & 255),
        SW: variant(bcm, 2, () => 0x4C),
    };
}
