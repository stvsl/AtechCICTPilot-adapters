# CANoe 测试工程包

`CANOE_PROJECT` 是 ZIP 压缩包，可包含多个 CANoe `.cfg` 工程。适配器按工程计划
顺序打开配置、运行测试，并在切换到下一工程前收集当前工程报告。

## 工程发现顺序

任务通过 `TEST_CASE_IDS` 平台用例选择指定用例。用例树由 `OfflineCaseProvider` 从
工程包解析，选择结果按 V2 叶子 ID传给插件。

未提供 `TEST_CASE_IDS` 时，适配器在压缩包中查找唯一的 `canoe.json`：

- 找到时，筛选 `CanoeVersion` 小于或等于设备 `CANOE_VERSION` 的版本组，取其中最高版本；
- 版本组内的 `Configuration` 按 JSON 数组顺序执行；
- 找不到兼容版本组时，在开始 CANoe 执行前报错。

没有 `canoe.json` 时，递归发现压缩包中的全部 `.cfg`，按相对路径排序后执行。
路径比较不区分大小写；大小写相同的路径以原始字符串顺序作为次级排序条件。

`canoe.json` 中的配置路径相对于该 JSON 文件所在目录。路径必须指向压缩包内存在的
`.cfg` 文件，并使用 `/` 分隔；不允许绝对路径、盘符、反斜杠、空路径段、`.` 或 `..`。

```text
canoe-project.zip
├── canoe.json
└── project/
    ├── flash1.cfg
    ├── flash2.cfg
    └── flash3.cfg
```

```json
[
  {
    "Configuration": ["project/flash1.cfg", "project/flash2.cfg"],
    "CanoeVersion": "18"
  },
  {
    "Configuration": ["project/flash1.cfg", "project/flash2.cfg", "project/flash3.cfg"],
    "CanoeVersion": "19"
  }
]
```

例如设备配置 CANoe 19 时选择版本 19 组；设备配置 CANoe 18 时选择版本 18 组；
设备配置 CANoe 17 时不选择上述清单并报不兼容错误。每个 `.cfg` 文件头还会独立核验，
其主版本必须小于或等于设备版本。

## 指定测试用例

`TEST_CASE_IDS` 只接受 V2 对象，例如 `{"version":2,"caseIds":["c_001"]}`。实际 ID 必须来自本次工程扫描。目录和用例均允许同名，ID 全树唯一。已选 ID 无法识别、重复、为空或无法唯一定位到 Automation 对象时停止相应执行，禁止猜测。

XML 用例按 CFG、测试环境、测试模块、Variant、嵌套组、用例显示，省略缺失的层级。读取 `<variant name="A">描述</variant>` 的 name 作为别名，组和用例的 `variants="A B"` 条件逐层取交集。公共用例在每个适用别名下独立出现。显式选择按模块和别名分批，设置 `TestVariant` 后回读并重新枚举。

vTESTstudio 可在真实 CFG 旁放置导出的可用用例清单，例如 `Bench.cfg.cases.json`。编译后的 TestUnit 无法直接离线枚举时需要此清单。支持以下数据，单元中的用例名称必须能在该 Profile 下唯一定位。

```json
{"TestConfigurations":[{"Name":"Seat","VariantProfiles":[{"Name":"Comfort","TestUnits":[{"Name":"UnitA","TestCases":["CheckSeat"]}]}]}]}
```

按名称找到唯一 TestConfiguration，调用 `SetVariantProfileAsync`，等待 `GetCurrentVariantProfile` 返回目标名称，再读取 TestUnits。切换失败、超时或读回不符均不得启动该批次。没有 Profile 的配置可以直接在 TestConfiguration 下列出 TestUnits。

用例条数不设上限；单个模块的
字节数、名称长度与测试模块个数仍有结构边界。解析过程经 `task.info` 上报进度标记
（`__offline_case_progress__` + JSON，逐配置、逐测试模块各一条），宿主据此显示当前
cfg 并按 cfg 分别计算停滞超时；上报失败不影响解析结果。一次解析按包内相对路径缓存
解码文本与模块解析结果，多个配置引用同一批模块时只解析一次。

扫描和执行共用同一份模块索引。对象树中的 `VDAOGBFunctionBlock` 和 `NDebugger::VDebuggerHost` 子树不提供可执行模块。解析测试节点和备用文件引用时都跳过这两类子树。合法测试模块的顶层用例仍可选择。

解析来源与 hello_world 适配器完全一致：`.cfg` 是 JSON 时取其 `TestUnits`/`TestCases`；
否则收集 `.cfg`/`.tse` 测试节点引用的测试模块，并**按最近的测试节点类型过滤**：
`VXmlTestNode` 只取 `.vxt`/`.xml` 测试环境（testgroup/capltestcase），其子树里的
`.can`/`.cin`/`.c` 与 `.cbf` 是该 XML 测试模块的组成/编译产物，不单独枚举、也不计入
`missing`；`VCaplTestNode` 才取 `.can`/`.cin`/`.c` 的 testcase 定义与 `.cbf` 编译产物符号
（`.canencr`/`.cinencr` 回退同目录同名 `.cbf`）；嵌套测试节点按自身类型重新判定。
**严格按 cfg 独立**：某配置的用例只来自它自己的引用链，取不到就是该配置 0 条用例，
绝不借用其它配置或包内未被引用的 `.vxt`——CANoe 按 cfg 打开、选用例、执行，借用会让列表
在 CANoe 里不存在。每个配置都会出现在选择树里，缺少引用文件通过诊断消息提示，不向目录添加业务字段。

如果没有选择项，适配器复用每个 `.cfg` 中现有的 `TestConfiguration` 或
`TestEnvironment`，执行其中启用的测试用例。
## 报告和结果

`CANOE_REPORT_TYPE` 是必填多选项，至少选择 `vtestreport`、`XML`、`HTML`、`PDF` 中的一种。
每个工程结束后，适配器生成并发布该工程所选的报告。产物位于
`artifact://canoe-test/reports/<cfg 文件名（不含扩展名）>/`，例如 `project/flash1.cfg`
对应 `reports/flash1/`。文件夹保留配置原名中的中文、空格和标点；同名配置（不区分大小写）
按执行顺序追加 `-2`、`-3` 等编号，并跳过其他配置原本使用的名称，避免报告互相覆盖。
最终汇总文件为 `artifact://canoe-test/execution-result.json`，包含各工程状态、用例结果、
报告错误和已发布产物。

`NEW_CANOE_WHEN_START` 决定启动新 CANoe 进程或附加现有进程。版本和实例所有权见
[执行说明](execution.md)，支持版本见[版本指南](version-support.md)。GUI 与 TUI 共用相同
的工程和用例树契约。




\n
