/*
 * hello_world_adapter CANoe 测试模块解析的回归夹具。
 *
 * 运行：node --test tests/hello_world_canoe_test_modules.test.mjs
 * 锁定平台口径：只认测试节点子树里的 <VFileName>（缩进的 End_Of_Object 不得泄漏后续引用）。
 * 并按最近的测试节点类型过滤：VXmlTestNode 只取 .vxt/.xml，VCaplTestNode 才保留 .cbf。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    caplSourceCases,
    compiledModuleCases,
    compiledSibling,
    groupModuleCases,
    isVxtModule,
    moduleSuffix,
    testNodeModuleReferences,
    testSetupReferences
} from '../hello_world_adapter/scripts/hello_world/canoe_test_modules.js';

const CFG = [
    'VModule 1 Begin_Of_Object',
    '  <VFileName V9 QL> 1 "setup.tse"',
    '  VCaplTestNode 7 Begin_Of_Object',
    '    <VFileName V9 QL> 1 "cases/tg1.cin"',
    '    VCaplTestNode 8 Begin_Of_Object',
    '      <VFileName V9 QL> 1 "cases/nested.can"',
    '      <VFileName V9 QL> 1 "cases/tg1.cin"',
    '    End_Of_Object VCaplTestNode 8',
    '    <VFileName V9 QL> 1 base=proj "cases/base.cin"',
    '  End_Of_Object VCaplTestNode 7',
    '  VXmlTestNode 9 Begin_Of_Object',
    '    <VFileName V9 QL> 1 "xml/suite.vxt"',
    '  End_Of_Object VXmlTestNode 9',
    '  <VFileName V9 QL> 1 "outside.cin"',
    'End_Of_Object VModule 1',
    'VOtherNode 2 Begin_Of_Object',
    '  <VFileName V9 QL> 1 "other.cin"',
    'End_Of_Object VOtherNode 2'
].join('\n');

// 顺序与平台 collectModulePaths 的树遍历一致：先节点自身引用，再按子节点顺序递归（改动前实现同序）。
const EXPECTED_TEST_NODE_REFS = [
    'cases/tg1.cin',
    'cases/base.cin',
    'cases/nested.can',
    'xml/suite.vxt'
];

test('只收集测试节点子树里的引用，缩进的 End_Of_Object 不泄漏后续引用', () => {
    const references = testNodeModuleReferences(CFG);
    assert.deepEqual(references, EXPECTED_TEST_NODE_REFS);
    assert.ok(!references.includes('outside.cin'), '测试节点外的引用不得混入');
    assert.ok(!references.includes('other.cin'), '非测试节点的引用不得混入');
});

test('CRLF 行尾与 LF 得到相同结果', () => {
    assert.deepEqual(testNodeModuleReferences(CFG.replace(/\n/g, '\r\n')), EXPECTED_TEST_NODE_REFS);
});

// VXmlTestNode 的 .cbf/.can 是 XML 测试模块的组成/编译产物，不是独立的 CAPL 测试模块。
const VXML_CFG = [
    'VXmlTestNode 11 Begin_Of_Object',
    '  <VFileName V9 QL> 1 "env.vxt"',
    '  <VFileName V9 QL> 1 "env.xml"',
    '  <VFileName V9 QL> 1 "deps.cbf"',
    '  <VFileName V9 QL> 1 "deps.can"',
    'End_Of_Object VXmlTestNode 11'
].join('\n');

test('VXmlTestNode 只保留 .vxt/.xml，忽略子树里的 .cbf/.can 组成模块', () => {
    assert.deepEqual(testNodeModuleReferences(VXML_CFG), ['env.vxt', 'env.xml']);
});

const VCAPL_CFG = [
    'VCaplTestNode 12 Begin_Of_Object',
    '  <VFileName V9 QL> 1 "caps.can"',
    '  <VFileName V9 QL> 1 "caps.cbf"',
    'End_Of_Object VCaplTestNode 12'
].join('\n');

test('VCaplTestNode 保留 .can 源码与 .cbf 编译产物', () => {
    assert.deepEqual(testNodeModuleReferences(VCAPL_CFG), ['caps.can', 'caps.cbf']);
});

const NESTED_VXML_CFG = [
    'VCaplTestNode 20 Begin_Of_Object',
    '  <VFileName V9 QL> 1 "outer/outer.cbf"',
    '  VXmlTestNode 21 Begin_Of_Object',
    '    <VFileName V9 QL> 1 "inner/inner.cbf"',
    '    <VFileName V9 QL> 1 "inner/inner.vxt"',
    '    VCaplTestNode 22 Begin_Of_Object',
    '      <VFileName V9 QL> 1 "deep/deep.cbf"',
    '    End_Of_Object VCaplTestNode 22',
    '  End_Of_Object VXmlTestNode 21',
    'End_Of_Object VCaplTestNode 20'
].join('\n');

test('嵌套时按最近的测试节点类型过滤：外层 VCapl 保留 cbf，内层 VXml 只保留 vxt', () => {
    assert.deepEqual(testNodeModuleReferences(NESTED_VXML_CFG), [
        'outer/outer.cbf',
        'inner/inner.vxt',
        // 更内层的 VCaplTestNode 重新按 CAPL 测试模块口径保留 .cbf。
        'deep/deep.cbf'
    ]);
});

test('没有测试节点时返回空数组', () => {
    const text = 'VModule 1 Begin_Of_Object\n  <VFileName V9 QL> 1 "a.cin"\nEnd_Of_Object VModule 1';
    assert.deepEqual(testNodeModuleReferences(text), []);
    assert.deepEqual(testNodeModuleReferences(''), []);
});

test('测试设置引用只取 .tse 且去重', () => {
    assert.deepEqual(testSetupReferences(CFG), ['setup.tse']);
});

test('CAPL 源码只取行首 testcase/testCase 定义名并去重', () => {
    const source = 'testcase Alpha() {\n}\ntestCase Alpha()\n testcase Beta()\n /* testcase Gamma( */';
    assert.deepEqual(caplSourceCases(source), ['Alpha', 'Beta']);
});

test('编译产物符号按 name()\\0\\0name\\0 校验并去重', () => {
    const parts = ['Good()\u0000\u0000Good\u0000', 'Bad()\u0000\u0000Nope\u0000', 'Good()\u0000\u0000Good\u0000'];
    const text = parts.join('xx');
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; ++index) {
        bytes[index] = text.charCodeAt(index) & 0xFF;
    }
    assert.deepEqual(compiledModuleCases(bytes), ['Good']);
    assert.deepEqual(compiledModuleCases(null), []);
});


test('字节批量转换按 64 KiB 分块且逐字节保真（含分块边界与高位字节）', () => {
    // 覆盖新的分块批量转换路径：长度跨越 64 KiB 边界，符号恰好落在边界两侧，
    // 并包含 0x80–0xFF 的字节，确认每个字节映射到同码点字符（与 ISO-8859-1 一致）。
    const size = 65536 + 4096;
    const bytes = new Uint8Array(size);
    // 填充字节全部取 0x80–0xFF：它们不属于 name 字符集，避免与签名拼成更长的候选名。
    for (let index = 0; index < size; ++index) {
        bytes[index] = 0x80 + (index % 0x80);
    }
    const boundary = 65536;
    bytes[boundary - 'A()\u0000\u0000A\u0000'.length] = 0;
    const signature = 'A()\u0000\u0000A\u0000';
    for (let index = 0; index < signature.length; ++index) {
        bytes[boundary - signature.length + index] = signature.charCodeAt(index);
    }
    const shifted = 'B()\u0000\u0000B\u0000';
    for (let index = 0; index < shifted.length; ++index) {
        bytes[boundary + index] = shifted.charCodeAt(index);
    }
    assert.deepEqual(compiledModuleCases(bytes).sort(), ['A', 'B']);
});

test('高位字节按一一映射保真，不破坏符号定位', () => {
    // latin-1 一一映射保证字节索引与字符索引一致：0x80–0xFF 的噪声既不会触发符号
    // 匹配，也不会让后续合法符号错位（若改成 UTF-8 猜测或多字节折叠就会错位）。
    const noise = [];
    for (let index = 0; index < 512; ++index) {
        noise.push(0x80 + (index % 0x80));
    }
    const filler = String.fromCharCode.apply(null, noise);
    const text = filler + 'Valid()\u0000\u0000Valid\u0000' + filler;
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; ++index) {
        bytes[index] = text.charCodeAt(index) & 0xFF;
    }
    assert.deepEqual(compiledModuleCases(bytes), ['Valid']);
});
test('用例分组与后缀判定与平台口径一致', () => {
    assert.deepEqual(
        groupModuleCases(['TG1_a', 'TG1_b', 'TG2_c', 'plain', 'TG1_a']),
        [
            { name: 'TG1', cases: ['TG1_a', 'TG1_b', 'TG1_a'] },
            { name: 'TG2', cases: ['TG2_c'] },
            { name: '-', cases: ['plain'] }
        ]
    );
    assert.equal(moduleSuffix('a.CIN'), '.cin');
    assert.equal(moduleSuffix('noext'), '');
    assert.equal(isVxtModule('a.vxt'), true);
    assert.equal(isVxtModule('a.cin'), false);
    assert.equal(compiledSibling('x.canencr'), 'x.cbf');
    assert.equal(compiledSibling('z.can'), '');
});
