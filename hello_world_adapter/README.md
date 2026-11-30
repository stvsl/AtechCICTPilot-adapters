# Hello World 测试适配器

hello_world_adapter 用于验证多阶段执行、模拟长时任务、日志、进度、报告和
始终清理行为，使用 JavaScript 运行时，无外部软件或设备依赖。

本插件的用例选择模仿 CANoe 测试插件：从 CANOE_PROJECT 工程包解析
canoe.json 配置、配置引用的真实 CANoe 测试环境（.cfg 引用测试设置 .tse，
.tse 再引用用例清单 .vxt），以及 JSON .cfg 的 TestUnit/TestCase；
不再按计数生成模拟用例树，也不支持旧的自定义用例文件格式。

## 快速开始

在仓库根目录构建：

~~~
cmake --preset=dev-fast
cmake --build --preset=dev-fast --target plugin_hello_world_adapter
~~~

在 GUI 或 TUI 中导入并启用生成的插件包，然后创建离线任务：

1. 选择 CANOE_PROJECT ZIP。工程包至少包含一个 .cfg；用例来自配置引用的
   测试环境（.tse/.vxt），JSON .cfg 也可直接声明 TestUnit/TestCase；
   可带 canoe.json 声明版本组与配置列表。
2. 点击 TEST_CASE_IDS 的「选择用例」，树来自工程包解析结果；留空执行工程内
   全部可枚举用例。
3. 填写单条执行时长（短任务可用 0 毫秒）并提交。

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

## 文档与维护

- [输入、工程包格式、离线用例选择、执行阶段与验证边界](docs/usage.md)。
- [插件清单](PackageInfo.json)、[工作流](StepConfig.groovy)与[脚本入口](scripts/hello_world.js)。

本插件的示例和模拟约定在本目录维护。宿主执行机制见
[运行时执行契约](https://github.com/stvsl/AtechCICTPilot/blob/master/docs/runtime/execution.dox)。
