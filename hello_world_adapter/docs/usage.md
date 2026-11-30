# Hello World 输入、工程包与执行

## 输入与参数

| 输入 | 必填 | 规则 |
| --- | --- | --- |
| CANOE_PROJECT | 是 | .zip；CANoe 风格工程包，解析 canoe.json、TEST_CASES 与 JSON .cfg |
| TEST_CASE_IDS | 否 | case_selection；平台用例列表 JSON；留空时执行工程内全部可枚举用例 |
| WAIT_DURATION_SECONDS | 是 | 整数秒，0～600 |
| TEST_CASE_DURATION_MS | 是 | 整数毫秒，0～60000 |
| TEST_REPORT_TYPE | 是 | 多选报告类型（json / xml），当前只写入报告标记 |

无设备属性。CANOE_VERSION 不写入清单：如果宿主或测试通过设备上下文提供该值，
工程解析会按它选择 canoe.json 版本组；否则选择最高版本组。

该插件是模拟工作负载，不会启动 CANoe、不会调用 COM；工程包只作为配置与用例
来源。真实 CANoe .cfg 的测试用例名必须通过 CANoe COM 枚举，本插件不解析二进制
.cfg，详见下文。

## 工程包解析（模仿 CANoe 测试插件）

CANOE_PROJECT 是 ZIP，解析顺序如下。

### 1. 解压与文件发现

先把工程包解压到节点私有目录，再递归列出普通文件。路径必须安全；含符号链接
或越界路径由宿主文件系统拒绝。

### 2. canoe.json

在工程包中查找唯一的 canoe.json（根目录或任意子目录）。多个 canoe.json 时明确
报错。格式与 CANoe 工程清单一致：

~~~
[
  {"CanoeVersion": "18", "Configuration": ["project/flash1.cfg", "project/flash2.cfg"]},
  {"CanoeVersion": "19", "Configuration": ["project/flash1.cfg", "project/flash2.cfg", "project/flash3.cfg"]}
]
~~~

- CanoeVersion 是正整数字符串；
- Configuration 是相对于 canoe.json 所在目录的安全 .cfg 路径，必须真实存在于
  工程包；
- 选择版本：提供 CANOE_VERSION 时取小于等于该值的最高版本组；未提供时取最高
  版本组；没有兼容组时明确报错；
- 版本组内 Configuration 顺序就是执行顺序，重复配置按大小写不敏感去重。

### 3. 用例文件（CANoe 风格 TEST_CASES）

在 canoe.json 所在目录（没有 canoe.json 时在 ZIP 根目录）按以下优先级查找，
且只允许出现一个：

1. TEST_CASES.json / TEST_CASES.txt
2. test_cases.json / test_cases.txt
3. test-cases.json / test-cases.txt
4. cases.json / cases.txt

JSON 格式与 CANoe 相同：

~~~
[
  {"Configuration": "project/flash1.cfg", "TestCaseNames": ["C01", "C02"]},
  {"Configuration": "project/flash2.cfg", "TestCaseNames": ["C03"]}
]
~~~

文本格式每行一个配置：

~~~
project/flash1.cfg:C01,C02
project/flash2.cfg:C03
~~~

- Configuration 相对于用例文件所在目录，必须匹配已选版本组中的 .cfg；
- 同一配置重复出现时合并用例名并保持首次顺序；
- 用例名 trim 后非空且不超过 4096 字符；
- 用例文件是最明确的用例来源；找到后不再从 .cfg 解析单元/用例。

### 4. 没有用例文件时解析 JSON .cfg

逐个读取已选配置的 .cfg。仅当内容是 UTF-8 JSON 时解析：

~~~
{
  "TestUnits": [
    {"Name": "通信层", "TestCases": [{"Name": "C01"}, "C02"]},
    {"Name": "应用层", "TestCases": ["C03"]}
  ]
}
~~~

或没有测试单元：

~~~
{"TestCases": ["C01", "C02"]}
~~~

TestUnits[].TestCases / TestCaseNames 的每一项可以是字符串或 {"Name": "..."}。
单元名与用例名都会 trim；单元名不超过 256 字符。

真实 CANoe 二进制 .cfg 不是 JSON，本插件不会猜测其内容，该配置视为没有可枚举
用例。若全部配置都无可枚举用例，provider 返回空用例树，执行阶段明确报错并要求
提供 TEST_CASES 或 JSON .cfg。这是模拟插件的已知限制，不是 CANoe 对等实现。

### 5. 没有 canoe.json

递归发现全部 .cfg，按 ZIP 相对路径（大小写不敏感、原始字符串次级排序）作为配置；
用例文件在 ZIP 根目录查找。

### 6. 限制与错误

- 配置最多 64 个，用例名唯一数最多 4096，用例出现次数最多 10000；
- .cfg 路径最长 512 字符，用例名最长 4096 字符；
- 未知配置、缺失 .cfg、非法路径、空用例名、多个 canoe.json、多个用例文件都
  直接失败，不静默丢弃。

## 选择树与选择语义

离线 provider 返回：

~~~
{
  "version": 1,
  "cases": [
    {
      "name": "project/flash1.cfg",
      "children": [
        {"name": "通信层", "children": [{"caseName": "C01", "variant": null}]},
        {"name": "应用层", "children": [{"caseName": "C02", "variant": null}]}
      ]
    }
  ]
}
~~~

- 每个配置一个分组；JSON .cfg 有 TestUnit 时再分单元组；
- 没有单元的配置直接挂 case 叶子；
- 平台用例树要求 caseName 唯一，同名用例跨配置/单元时只在首次出现处保留叶子；
- 选择按名称生效：同一个 caseName 出现在多个配置时，执行阶段会展开到所有位置，
  与 CANoe 按用例名筛选的行为一致；
- 工程包没有可枚举用例时返回空树，选择对话框显示空态。

## 离线用例选择（case_selection）

清单声明了顶层 OfflineCaseProvider：

~~~
"OfflineCaseProvider": {
    "Script": "scripts/offline_cases.js",
    "Function": "provideCases"
}
~~~

宿主把当前表单值作为 requirements、把已选 CANOE_PROJECT 复制为只读
input:// 后传给 provideCases。provider 先解析工程包，再用上面的结构生成树；
不访问 CLI/COM/网络。工程尚未选择时返回空树。

平台列表值由 GUI 写回：

~~~
[{"caseName":"C01","variant":null},{"caseName":"C02","variant":null}]
~~~

任务运行时插件通过 task.requirement("TEST_CASE_IDS") 取得输入文件 URI，再
fs.readText 后 JSON.parse；只接受这一种结构。留空或空数组表示执行工程内全部
可枚举用例；选中名称不存在时任务在校验阶段明确失败，不回退全量。

## 执行阶段

| 阶段导出 | 行为 |
| --- | --- |
| prepareWorkspace | 创建 workspace://hello-world，重置状态并写入 context.json |
| validateInput | 校验等待/单条时长，解析 CANOE_PROJECT 与 TEST_CASE_IDS，发布待执行用例树 |
| helloWorld | 等待指定秒数，按工程配置/单元/用例逐条模拟；输出开始/结束日志与批量进度 |
| verifyResult | 校验执行位置数、统计与报告结构，生成并回读 report.json |
| publishReport | 发布 REPORT_URI，对应 artifact://hello-world-report.json |
| cleanup | post.always 写入 cleanup.json，保留报告和工作区供诊断 |

用例树按配置发布：configId 为 CONFIG_01 起的稳定编号，显示名为 .cfg 相对路径；
有 TestUnit 时发布单元分组，否则一个“测试用例”分组。内部 caseId 由
configId + 单元序号 + 用例序号组成，保证同名用例在不同配置下可独立更新状态。
报告中的 testCaseSummary.total 是实际执行的“位置”数；同名用例在两个配置出现时
计 2 条。逐用例明细最多上报 5000 条。

报告 JSON 包含工程摘要：version、source、configurationCount、configurations、
项目用例总数、本次执行位置数，以及等待/单条时长、统计与真实耗时。

## 测试用例树（@atech/task/case）

| 调用 | 时机 | 说明 |
| --- | --- | --- |
| taskCase.publish(tree) | validateInput | 发布一个配置的完整用例树，重复发布整棵替换 |
| taskCase.start(caseId, {configId, name}) | 每条用例开始前 | 标记用例进入执行中 |
| taskCase.finish(caseId, {configId, result, durationMs, message}) | 每条用例结束后 | 写入结论与实测耗时 |

用例状态先由 start 置为执行中、再由 finish 置为通过或失败，测试详情页可看到
实时进度。durationMs 用真实计时器测量；模拟结论随机通过/失败，用于验证混排观感。

## 维护与验证

入口 scripts/hello_world.js 只组合并导出各阶段函数。工程解析在
scripts/hello_world/project_cases.js；平台列表解析在
scripts/hello_world/case_selection.js；执行在 workload.js；报告在 report.js；
状态在 state.js。修改工程包契约时同步核对清单、本说明和
scripts/offline_cases.js。

可用短任务核对阶段、日志、报告、清理，再用长任务核对暂停、继续、取消与超时。
根仓库测试会真实构建本插件包，并用 CANoe 风格工程包验证 provider 选择树、
同名用例展开、版本组选择与执行统计。

GUI 操作效果由用户验证。全体适配器共用的开发规范见
[插件开发约定](https://github.com/stvsl/AtechCICTPilot/blob/master/docs/development/plugin-development.md)。
