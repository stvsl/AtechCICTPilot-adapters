# Hello World 测试适配器

hello_world_adapter 用于验证多阶段执行、模拟长时任务、日志、进度、报告和
始终清理行为，使用 JavaScript 运行时，无外部软件或设备依赖。

本插件的用例选择模仿 CANoe 测试插件：从 CANOE_PROJECT 工程包解析
canoe.json 配置、工程内的 CANoe 风格 TEST_CASES 用例文件和 JSON
.cfg 的 TestUnit/TestCase，不再按计数生成模拟用例树。

## 快速开始

在仓库根目录构建：

~~~
cmake --preset=dev-fast
cmake --build --preset=dev-fast --target plugin_hello_world_adapter
~~~

在 GUI 或 TUI 中导入并启用生成的插件包，然后创建离线任务：

1. 选择 CANOE_PROJECT ZIP。工程包至少包含一个 .cfg；可带 canoe.json
   与 TEST_CASES.json/.txt（CANoe 风格用例配置）。
2. 点击 TEST_CASE_IDS 的「选择用例」，树来自工程包解析结果；留空执行工程内
   全部可枚举用例。
3. 填写等待秒数与单条执行时长（短任务可用 0 秒 / 0 毫秒），选择报告类型并提交。

工程包示例：

~~~
project.zip
├── canoe.json
├── TEST_CASES.json
└── project/
    ├── flash1.cfg
    └── flash2.cfg
~~~

~~~
[
  {"Configuration": "project/flash1.cfg", "TestCaseNames": ["C01", "C02"]},
  {"Configuration": "project/flash2.cfg", "TestCaseNames": ["C03"]}
]
~~~

完成后查看 artifact://hello-world-report.json。模拟用例随机通过与失败，
工作流在模拟批次完整执行并校验成功后完成；选择用例时统计只覆盖实际执行位置。

## 文档与维护

- [输入、工程包格式、离线用例选择、执行阶段与验证边界](docs/usage.md)。
- [插件清单](PackageInfo.json)、[工作流](StepConfig.groovy)与[脚本入口](scripts/hello_world.js)。

本插件的示例和模拟约定在本目录维护。宿主执行机制见
[运行时执行契约](https://github.com/stvsl/AtechCICTPilot/blob/master/docs/runtime/execution.dox)。
