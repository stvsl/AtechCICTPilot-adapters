# CANoe 测试工程包

`CANOE_PROJECT` 支持工程目录或 ZIP 压缩包，可包含多个 CANoe `.cfg` 工程。适配器按工程计划
顺序打开配置、运行测试，并在切换到下一工程前收集当前工程报告。

台架扫描收到 `options.includeEngineeringPackageId` 后，按工程内所有已选配置的解析结果判型。只有测试模块时返回 `CANOE_TEST_PACKAGE_TEST_MODEL`，只有明确的 `TestUnits` 或其导出清单时返回 `CANOE_TEST_PACKAGE_TEST_UNIT`。返回值放在用例树顶层的 `engineeringPackageId` 字段中。混用两类来源、仅有无分组的 `TestCases` 或没有判型证据时省略这个字段，用例照常保留。普通离线扫描继续返回原 V2 用例树。

## 工程发现顺序

任务通过 `TEST_CASE_PATHS` 平台用例选择指定用例。用例树由 `OfflineCaseProvider` 从
工程包解析，选择结果以 V2 名称子树传给插件。同一完整路径匹配多个用例时全部执行。

未提供 `TEST_CASE_PATHS` 时，适配器在工程中查找唯一的 `canoe.json`。

- 找到时，筛选 `CanoeVersion` 小于或等于设备 `CANOE_VERSION` 的版本组，取其中最高版本；
- 版本组内的 `Configuration` 按 JSON 数组顺序执行；
- 找不到兼容版本组时，在开始 CANoe 执行前报错。

没有 `canoe.json` 时，递归发现工程中的全部 `.cfg`，按相对路径排序后执行。
路径比较不区分大小写；大小写相同的路径以原始字符串顺序作为次级排序条件。

`canoe.json` 中的配置路径相对于该 JSON 文件所在目录。路径必须指向工程内存在的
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

`TEST_CASE_PATHS` 只接受 V2 名称子树，例如 `{"version":2,"nodes":[{"type":"directory","name":"project/bench.cfg","children":[{"type":"directory","name":"环境","children":[{"type":"directory","name":"Variant B","children":[{"type":"case","name":"TC_01"}]}]}]}]}`。每个选择节点必须来自当前工程扫描。树中目录和用例均允许同名。相同完整路径的多个叶子按扫描树保留，执行时全部匹配。未知用例、空目录或结构不合法时停止相应执行。

CANoe 的 TCID 或 XML ident 不参与选择路径。插件按名称路径建立执行计划。同一路径有多个扫描项时会将它们全部加入计划，并逐项与 Automation 对象核对。

XML 用例按 CFG、测试环境、测试模块、Variant、嵌套组、用例显示，省略缺失的层级。读取 `<variant name="A">描述</variant>` 的 name 作为别名，组和用例的 `variants="A B"` 条件逐层取交集。公共用例在每个适用别名下独立出现。显式选择按模块和别名分批，设置 `TestVariant` 后回读并重新枚举。

vTESTstudio 可在真实 CFG 旁放置导出的可用用例清单，例如 `Bench.cfg.cases.json`。编译后的 TestUnit 无法直接离线枚举时需要此清单。用例项可用字符串或 `{Name, TCID}` 对象。选择按 Profile、TestUnit 和用例名称组成的路径传递。同一路径对应多条用例时全部执行。

```json
{"TestConfigurations":[{"Name":"Seat","VariantProfiles":[{"Name":"Comfort","TestUnits":[{"Name":"UnitA","TestCases":[{"Name":"CheckSeat","TCID":"7c1a4dd1-33c0-4558-9019-4e577bafc5be"}]}]}]}]}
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

`CANOE_REPORT_TYPE` 是必填多选项，至少选择 `vtestreport`、`XML`、`HTML`、`PDF`、`BLF` 中的一种。
勾选 `BLF` 后，当前节点的有效日志统一发布到 `artifact://canoe-test/reports/BLF日志.zip`。
`CANOE_ENABLE_RECORDING` 只控制插件是否主动补录。单选 `BLF` 时无需等待原生测试报告。
每个工程结束后，适配器生成并发布该工程所选的其他报告。其他报告位于
`artifact://canoe-test/reports/<cfg 文件名（不含扩展名）>/`，例如 `project/flash1.cfg`
对应 `reports/flash1/`。文件夹保留配置原名中的中文、空格和标点；同名配置（不区分大小写）
按执行顺序追加 `-2`、`-3` 等编号，并跳过其他配置原本使用的名称，避免报告互相覆盖。
最终汇总文件为 `artifact://canoe-test/execution-result.json`，包含各工程状态、用例结果、
报告错误和已发布产物。

`NEW_CANOE_WHEN_START` 决定启动新 CANoe 进程或附加现有进程。版本和实例所有权见
[执行说明](execution.md)，支持版本见[版本指南](version-support.md)。GUI 与 TUI 共用相同
的工程和用例树契约。




\n
