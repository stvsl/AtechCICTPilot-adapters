# Hello World 测试适配器

hello_world_adapter 用于验证多阶段执行、模拟长时任务、日志、进度、报告和
始终清理行为，使用 JavaScript 运行时，无外部软件或设备依赖。

本插件与 CANoe 测试插件共用扫描器，跳过总线功能块及调试器中的模块副本。从
CANOE_PROJECT 工程包解析 canoe.json 配置，再读取 .cfg/.tse 测试节点引用的测试
模块，并按最近的测试节点类型区分——VXmlTestNode 只取 .vxt/.xml 的
testgroup/capltestcase（子树里的 CAPL 源码与 .cbf 是该 XML 测试模块的组成/编译
产物，不单独枚举）；VCaplTestNode 才取 CAPL 源码（.can/.cin/.c）的 testcase 定义、
编译产物（.cbf）的 testcase 符号（加密源码 .canencr/.cinencr 回退同目录同名 .cbf）。
另外解析 JSON .cfg 的 TestUnit/TestCase。不再按计数生成模拟用例树，也不支持旧的自定义
用例文件格式。

台架扫描会按工程内容上报一种工程类型。混合工程或类型未确定的工程保留在「全部」，可继续查看用例。

## 快速开始

在仓库根目录构建：

~~~
cmake --preset=dev-fast
cmake --build --preset=dev-fast --target plugin_hello_world_adapter
~~~

在 GUI 或 TUI 中导入并启用生成的插件包，然后创建离线任务：

1. 为 CANOE_PROJECT 选择工程文件夹或 ZIP。工程至少包含一个 .cfg，用例来自 .cfg/.tse 测试
   节点引用的测试模块（VXmlTestNode 只取 .vxt/.xml，VCaplTestNode 取
   .can/.cin/.c/.cbf）或 JSON .cfg 的 TestUnit/TestCase；可带 canoe.json 声明版本组
   与配置列表。
2. 点击 TEST_CASE_PATHS 的「选择用例」，树来自工程包解析结果；留空执行工程内
   全部可枚举用例。
3. 填写单条执行时长（短任务可用 0 毫秒）并提交。

本机扫描可选配 `LOCAL_PROJECT_ROOT`。离线选择不受扫描根限制。目录模式直接只读解析原工程，模拟执行和清理只写任务工作区。

工程包示例：

~~~text
project.zip
├── canoe.json
├── project/
│   └── E22H_Test.cfg
└── test_Environment/
    ├── Test Environment.tse
    └── Communication_Test.vxt
~~~

~~~text
E22H_Test.cfg         <VFileName V9 QL> 1 "..\test_Environment\Test Environment.tse"
Test Environment.tse  <VFileName V9 QL> 1 "Communication_Test.vxt"
Communication_Test.vxt  <testgroup ident="TG0"><capltestcase name="TG0_TC1_SC01">
~~~

完成后查看产物中的三份 CANoe 报告（HTML / PDF / XML，随插件包发布，内容与
包内 reports/ 文件逐字节一致）。模拟用例随机通过与失败，工作流在模拟批次完整
执行并校验成功后完成；选择用例时统计只覆盖实际执行位置。

## 枚举口径与降级

- 枚举与平台 `CanoeEngineeringPackageParser` 同口径，并按**最近的测试节点类型**取模块：
  `VXmlTestNode` 只取 `.vxt/.xml`，子树里的 CAPL 源码与 `.cbf` 是该 XML 测试模块的
  组成/编译产物，不单独枚举、也不计入缺失；`VCaplTestNode` 才取
  `.can/.cin/.c/.cbf`，加密源码回退同目录同名 `.cbf`。CAPL 用例按 `TG{n}_` 前缀分组；
  报告来源为 `test-environment`、`capl`、`compiled` 的组合（JSON .cfg 为 `cfg-json`）。
- 单个模块读不到时，该配置标记为「枚举不完整」（`projectSummary.enumerationComplete`
  为 false）。此时平台用例树里已选中、但本地枚举不到的用例按 `task.warning` 告警
  执行并归入「未枚举用例」组，不再阻断任务。
- 解析实现：对象树按行解析（与平台 `parseObjectTree` 同口径），`.cbf` 字节流按 8 KiB 分块转
  latin-1 字符串后整体扫描；文件大小与条目数不设上限（内部系统要求全量接受），
  解析按模块分块进行，规模由工程本身决定；这不是解释器缺陷规避——脚本层曾用于绕开 Boa `indexOf`/`split` 二次复杂度的分块正则扫描已在
  引擎修复后移除（见 CHANGELOG 2026-12-08）。
- 枚举完整时保持严格失败：选中工程包外的用例仍明确报
  `TEST_CASE_PATHS 中的用例不在工程包内`。

## 文档与维护

- [输入、工程包格式、离线用例选择、执行阶段与验证边界](docs/usage.md)。
- [插件清单](PackageInfo.json)、[工作流](StepConfig.groovy)与[脚本入口](scripts/hello_world.js)。

本插件的示例和模拟约定在本目录维护。宿主执行机制见
[运行时执行契约](https://github.com/stvsl/AtechCICTPilot/blob/master/docs/runtime/execution.dox)。
