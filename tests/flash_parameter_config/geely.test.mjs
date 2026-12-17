import assert from "node:assert/strict";
import test from "node:test";
import {geelyVariants} from "../../flash_parameter_config/scripts/geely.mjs";

const ascii = text => Uint8Array.from(text, c => c.charCodeAt(0));
const hex = n => n.toString(16).toUpperCase().padStart(2, "0");

function record(address, data) {
    const bytes = [address.length + data.length + 1, ...address, ...data];
    const checksum = 255 - (bytes.reduce((a, b) => a + b, 0) & 255);
    return "S" + (address.length - 1) + [...bytes, checksum].map(hex).join("");
}

const marker = [0x42, 0x43, 0x4D];
const sw = [0x42, 0x43, 0x4C];
const counter = new Array(15).fill(0x22);

for (const address of [[0x5A, 0x02], [0x10, 0x00, 0x02], [0x10, 0x1E, 0xFF, 0x02]]) {
    test(`S${address.length - 1}：两个测试件独立生成，目标校验正确，保留混合换行和末行`, () => {
        const target = [...address.slice(0, -1), 0x42];
        const make = (label, value) => ascii([
            "S0030000FC",
            // 使计数器在标识之前，并放入一条不以 BCM 开头的干扰记录。
            record(target, [...counter, value]),
            record(address, [1, ...marker]),
            record(address, label),
        ].join("\n") + "\r\nS9030000FC");
        const original = make(marker, 255);
        const result = geelyVariants(original);
        assert.deepEqual(result.HW, make(marker, 0));
        assert.deepEqual(result.SW, make(sw, 255));
        assert.deepEqual(original, make(marker, 255));
    });
}

test("只修改首个标识和对应计数器，正确处理跨地址进位、无结尾换行", () => {
    const make = (label, value) => ascii([
        record([0x10, 0xF0], label), record([0x11, 0x01], marker),
        record([0x11, 0x30], [...counter, value, 0x99]),
    ].join("\r"));
    const result = geelyVariants(make(marker, 2));
    assert.deepEqual(result.HW, make(marker, 3));
    assert.deepEqual(result.SW, make(sw, 2));
});

test("无标识、无计数器、数据过短和损坏的目标行不产生测试件", () => {
    const bcm = record([0x10, 0x00], marker);
    const hw = record([0x10, 0x40], [...counter, 1]);
    assert.throws(() => geelyVariants(ascii(hw)), /BCM/);
    assert.throws(() => geelyVariants(ascii(bcm)), /计数器/);
    assert.throws(() => geelyVariants(ascii(bcm + "\n" + record([0x10, 0x40], counter))), /数据过短/);
    assert.throws(() => geelyVariants(ascii(bcm.slice(0, -2) + "\n" + hw)), /长度或格式/);
    assert.throws(() => geelyVariants(ascii(bcm + "\n" + hw.slice(0, -2) + "00")), /校验和/);
});

test("长输入查找期间响应取消", () => {
    const lines = ascii("S0030000FC\n".repeat(4096));
    assert.throws(() => geelyVariants(lines, () => { throw new Error("取消"); }), /取消/);
});
