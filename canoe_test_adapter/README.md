# CANoe 测试适配器

`canoe_test_adapter` 使用 Windows CANoe Automation 执行 ZIP 或本机工程目录中的多个 `.cfg`
工程。适配器按工程清单顺序运行；每个工程结束后先生成并发布报告，再切换到下一个工程。
用例判定失败和报告转换失败会记录到最终汇总并继续后续工程；工程无法打开、版本不兼容
或 Automation 断开时终止剩余工程。

扫描会跳过总线功能块和调试器中的模块副本。更新后请重新扫描，已失效的用例需要重选。客户端按用例进入和离开执行中状态的间隔计时，受判定轮询频率影响。

台架扫描会按工程内容上报一种工程类型。混合工程或类型未确定的工程保留在「全部」，可继续查看用例。

需要 Windows、CANoe 和相应测试工程 / 授权。当前支持主版本 **15、16、17、18、19、20**；
报告转换还需要清单声明的 `sabcmd` 或 CANoe Test Report Viewer。
HTML 补充步骤超过 10,000 条时按每页 500 条离线查看。用新版 Edge、Chrome 或 Firefox 打开单个 HTML 文件并启用 JavaScript。点击用例下的「查看步骤」或概览中的失败、警告链接即可定位。
报告转换不单独限时，仍可取消任务。原生报告落盘等待与重试规则见[报告处理说明](docs/execution.md#原生和转换报告落盘)。

启动新实例时，适配器会先检查 `CANoe.Application` 当前注册的 `LocalServer32`。
若它没有指向 `CANOE_VERSION` 对应的 `CANoe64.exe`，适配器将通过该安装目录下的
`Exec64/RegisterComponents.exe` 请求 Windows 管理员权限，切换并复核 COM 注册后才
启动 CANoe。此时需要在 UAC 提示中批准；取消或切换失败会立即终止任务。附加已有实例
不会修改 COM 注册，但仍会校验实际实例版本。

在仓库根目录构建插件：

```sh
cmake --preset=dev-fast
cmake --build --preset=dev-fast --target plugin_canoe_test_adapter
```

在 GUI 或 TUI 中导入并启用生成的插件，配置 `CANOE_VERSION` 和
`NEW_CANOE_WHEN_START`。任务需提供 `CANOE_PROJECT` 工程目录或 ZIP，并在 `CANOE_REPORT_TYPE`
中至少选择一种报告格式。需要筛选用例时，在 `TEST_CASE_PATHS` 中选择平台用例树中的项目。用例树由离线提供器
从 CANoe 工程包解析，并在 Automation 执行阶段再次核对实际用例。
选择值使用 V2 名称子树，CANoe 的 `tcid` 不参与选择。子树保留重复叶子，执行时匹配全部用例。
XML 用例按分组和 `Name` 定位。即使标题重复或误填成其他用例的名称，仍按用例树中的名称执行。
“测试详情”会在启动 CANoe 前按 CFG 列出已选用例，收到用例判定后更新通过或失败状态。

本机扫描可选配 `LOCAL_PROJECT_ROOT`。离线任务也可直接选择其他工程目录。
目录模式下 CANoe 直接打开原配置，可能修改工程文件。插件仅读取本次新增或更新的
原生报告，转换和清理都在任务工作区进行。

需要回传 BLF 时，请在“CANoe 测试报告类型”中勾选“BLF 测量日志”。可以单选或与其他格式一起选。
“主动启用 BLF 录制按钮”（`CANOE_ENABLE_RECORDING`）默认关闭。开启后，插件仅在工程没有录制 BLF 时尝试补录。
未选 BLF 时，即使已开启补录也不会发布或回传 BLF。选中后，每个 CANoe 节点只在「报告/BLF」发布一个 `BLF日志.zip`，其中保留各批次的原始分卷。详情见[执行说明](docs/execution.md)。

清单字段、任务输入、设备配置与运行时权限见
[PackageInfo.json 说明](docs/package-info.md)。
工程规划规则、`canoe.json` 格式以及用例树来源见
[工程包说明](docs/project-package.md)。
逐工程动态阶段、报告处理、失败和清理行为见[执行说明](docs/execution.md)。
版本维护见[版本指南](docs/version-support.md)。




\n
