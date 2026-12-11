# Hello World 输入、工程包与执行

## 输入与参数

| 输入 | 必填 | 规则 |
| --- | --- | --- |
| CANOE_PROJECT | 是 | .zip；CANoe 风格工程包，解析 canoe.json、配置引用的测试环境（.tse/.vxt）与 JSON .cfg |
| TEST_CASE_IDS | 否 | case_selection；平台用例列表 JSON；留空时执行工程内全部可枚举用例 |
| TEST_CASE_DURATION_MS | 是 | 整数毫秒，0～60000；每条用例的模拟执行时长 |

无设备属性，也不查询任何设备绑定：本插件只读清单输入与工程包，canoe.json 的
版本组始终取最高版本组（版本提示只是解析函数的可选入参，供测试注入，不来自设备）。

该插件是模拟工作负载，不会启动 CANoe、不会调用 COM；工程包只作为配置与用例
来源。真实 CANoe 工程通过配置引用的测试环境解析用例（.cfg → .tse → .vxt），
不解析 .cfg 内的二进制内联定义；只登记在 .cfg 内联结构里、未出现在 .vxt 中的
用例无法枚举，详见下文。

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
- 选择版本：始终取 canoe.json 里的最高版本组（本插件不读设备绑定；版本提示仅供测试注入）
  版本组；没有兼容组时明确报错；
- 版本组内 Configuration 顺序就是执行顺序，重复配置按大小写不敏感去重。

### 3. 测试节点引用的测试模块（.vxt/.xml、.can/.cin/.c、.cbf）

真实 CANoe 工程把测试模块挂在测试节点上，配置只引用测试设置：

~~~text
E22H_Test.cfg  VCaplTestNode → <VFileName V9 QL> 1 "..\capl\nm_test.cbf"
E22H_Test.cfg  <VFileName V9 QL> 1 "..\test_Environment\Test Environment.tse"
Test Environment.tse  VXmlTestNode → <VFileName V9 QL> 1 "Communication_Test.vxt"
Communication_Test.vxt  <testgroup ident="TG0"><capltestcase name="TG0_TC1_SC01">
~~~

- 只登记 `VCaplTestNode`/`VXmlTestNode` 子树里的 `<VFileName>` 引用（与平台解析器
  一致），.cfg 正文里的 .tse 引用会继续展开到测试设置里的测试节点；
- 引用按**最近的测试节点类型**过滤：`VXmlTestNode` 只取 `.vxt/.xml`，其子树里的
  CAPL 源码与 `.cbf` 是该 XML 测试模块的组成/编译产物，不单独枚举、也不计入缺失；
  `VCaplTestNode` 才取 `.can/.cin/.c/.cbf`。嵌套测试节点按自身类型重新判定：外层
  VCapl 的 `.cbf` 保留，内层 VXml 的 `.cbf` 忽略、内层 `.vxt` 保留；
- 模块按后缀解析：`.vxt/.xml` 取 testgroup/capltestcase；`.can/.cin/.c` 取 CAPL 源码的
  `testcase` 定义；`.cbf` 取编译产物里的 `name()\0\0name\0` 符号；
  `.canencr/.cinencr` 回退同目录同名 `.cbf`。CAPL 用例按 `TG{n}_` 前缀分组，
  无前缀归入 `-`；
- .cfg/.tse 是 CANoe 对象转储文本，可能是本地代码页而非 UTF-8；解析按字节读取后
  解码（BOM 优先，其次合法 UTF-8，最后按 latin-1 保底），只依赖 ASCII 结构；
- 引用中的绝对路径（`D:\...`）指向开发机工程目录，一律忽略；只有工程包内存在的
  模块才会被采用；
- .vxt 的 testgroup 成为测试组、capltestcase 成为用例；多个 .vxt 时组名前加文件名；
- 同名用例只在**同一测试组内**去重：不同组/模块的同名用例各占一个位置（与 CANoe 按元素逐个执行一致）；
- 严格按 .cfg 独立：每个配置的用例只来自它自己的引用链（JSON .cfg 的 TestUnits/TestCases，
  或该 .cfg/.tse 测试节点引用的模块）；取不到就是该配置 0 条用例，绝不借用其它配置或包内
  未被引用的 .vxt——CANoe 是按 cfg 打开、选用例、执行，借用会让列表在 CANoe 里不存在；
- 每个配置都会出现在选择树里（哪怕 0 条用例）；被引用但不在包内的模块记录在该分组节点的
  `missing` 字段，界面据此说明“枚举不完整”。

#### 3.1 枚举完整性与降级

- 单个模块读不到时，该配置标记为「枚举不完整」，报告摘要里
  `projectSummary.enumerationComplete` 为 false；
- 枚举不完整时，平台用例树里已选中、但本地枚举不到的用例按 `task.warning` 告警执行，
  并单独归入「未枚举用例」组；枚举完整时仍保持严格失败；
- 加密源码缺同名 `.cbf`、包内相对路径的模块缺失，都会把该配置标记为不完整；
- 解析实现：对象树按行解析（与平台 `parseObjectTree` 同口径），`.cbf` 字节流按 8 KiB 分块转
  latin-1 字符串后整体扫描。文件大小与条目数不设上限（内部系统要求全量接受），
  解析按模块分块进行，规模由工程本身决定。

### 4. 没有测试环境时解析 JSON .cfg

逐个读取已选配置的 .cfg。仅当内容是 JSON 时解析：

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
提供配置引用的测试环境（.tse/.vxt）或 JSON .cfg。这是模拟插件的已知限制，不是 CANoe 对等实现。

### 5. 没有 canoe.json

递归发现全部 .cfg，按 ZIP 相对路径（大小写不敏感、原始字符串次级排序）作为配置；
用例仍按上述链路（配置引用的 .tse/.vxt 或 JSON .cfg）解析。

### 6. 限制与错误

- 配置数、用例数与出现次数都不设上限；工程包与单个文件大小也不设上限；
- 只保留名称结构校验：用例名最长 4096 字符、测试单元名最长 256 字符；
- 未知配置、缺失 .cfg、非法路径、空用例名、多个 canoe.json、重复用例名都
  直接失败或在树中按首次出现合并，不静默丢弃。

## 选择树与选择语义

离线 provider 返回：

~~~
{
  "version": 1,
  "cases": [
    {
      "name": "project/flash1.cfg",
      "children": [
        {"name": "通信层", "children": [{"caseName": "C01", "variant": "project/flash1.cfg"}]},
        {"name": "应用层", "children": [{"caseName": "C02", "variant": "project/flash1.cfg"}]}
      ]
    }
  ]
}
~~~

- 每个配置一个分组；JSON .cfg 有 TestUnit 时再分单元组；
- 没有单元的配置直接挂 case 叶子；
- 解析过程经 `task.info` 上报进度标记（当前 cfg 与序号、正在解析的测试模块），宿主据此在界面显示当前 cfg，并按 cfg 分别计算停滞超时；
- 每个 cfg 各出一个分组，跨分组不去重：真实诊断工程的 6 个配置共享同一批用例名，
  只在同一分组内要求 caseName 唯一（宿主与界面同口径），否则界面看起来“只解析了一个 cfg”；
- 选择按 `variant` 归属：叶子把所属配置路径写进 variant，同一个 caseName 出现在多个
  配置时只执行该配置内的位置；不带 variant 的旧列表按工程顺序落到第一个列出该名字的配置；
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
[{"caseName":"C01","variant":"project/flash1.cfg"},{"caseName":"C02","variant":"project/flash1.cfg"}]
~~~

任务运行时插件通过 task.requirement("TEST_CASE_IDS") 取得输入文件 URI，再
fs.readText 后 JSON.parse；只接受这一种结构。留空或空数组表示执行工程内全部
可枚举用例；variant 是叶子所属配置路径，同名用例只在该配置内执行，variant 指向
工程包外的配置时任务在校验阶段明确失败；选中名称不存在时同样失败，不回退全量。

## 产物（模拟测试报告）

本插件的产物直接使用随包发布的 CANoe 报告文件，不生成自造报告：

| 槽位 | 文件（包内 reports/） | 媒体类型 |
| --- | --- | --- |
| REPORT_HTML | Platform_CAN(FD)_Genral(18)-report.html | text/html |
| REPORT_PDF | Platform_CAN(FD)_Genral(18)-report.pdf | application/pdf |
| REPORT_XML | Platform_CAN(FD)_Genral(18)-report.xml | application/xml |

三个槽位都是必产单值；发布阶段把包内文件按原名复制到 artifact:// 后逐一登记，
产物内容与包内文件逐字节一致。

## 执行阶段

| 阶段导出 | 行为 |
| --- | --- |
| prepareWorkspace | 创建 workspace://hello-world，重置状态并写入 context.json |
| validateInput | 校验单条执行时长，解析 CANOE_PROJECT 与 TEST_CASE_IDS，发布待执行用例树 |
| helloWorld | 按工程配置/单元/用例逐条模拟；输出开始/结束日志与批量进度 |
| verifyResult | 校验执行位置数、统计与三份随包报告可读，生成并回读工作区执行摘要 |
| publishReport | 把三份随包报告复制到 artifact:// 并发布 REPORT_HTML/REPORT_PDF/REPORT_XML |
| cleanup | post.always 写入 cleanup.json，保留报告和工作区供诊断 |

用例树按配置发布：configId 为 CONFIG_01 起的稳定编号，显示名为 .cfg 相对路径；
有 TestUnit 时发布单元分组，否则一个“测试用例”分组。内部 caseId 为
`CONFIG_01_U02_C003`（configId + 单元序号 + 用例序号），保证同名用例在不同配置或
测试组下都有独立状态。
执行统计的 total 是实际执行的“位置”数；同名用例在两个配置出现时计 2 条。
逐用例明细最多上报 5000 条。

工作区执行摘要（workspace://hello-world/execution.json）包含工程摘要：version、
source、configurationCount、configurations、项目用例总数、本次执行位置数、
单条时长、统计与真实耗时；它只用于诊断，不作为产物发布。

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
同名用例按 variant 派单、版本组选择与执行统计。

GUI 操作效果由用户验证。全体适配器共用的开发规范见
[插件开发约定](https://github.com/stvsl/AtechCICTPilot/blob/master/docs/development/plugin-development.md)。
