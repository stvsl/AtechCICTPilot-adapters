/*
 * hello_world_adapter CANoe 测试模块解析的回归夹具。
 *
 * 运行：node --test tests/hello_world_canoe_test_modules.test.mjs
 * 锁定平台口径：只认测试节点子树里的 <VFileName>（缩进的 End_Of_Object 不得泄漏后续引用）。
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
