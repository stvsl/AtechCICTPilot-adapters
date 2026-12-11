# CANoe 测试工程包

`CANOE_PROJECT` 是 ZIP 压缩包，可包含多个 CANoe `.cfg` 工程。适配器按工程计划
顺序打开配置、运行测试，并在切换到下一工程前收集当前工程报告。

## 工程发现顺序

任务通过 `TEST_CASE_IDS` 平台用例选择指定用例。用例树由 `OfflineCaseProvider` 从
工程包解析，选择结果按 `{caseName, variant}` 列表传给插件。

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

`TEST_CASE_IDS` 是平台生成的用例列表 JSON。用例树由离线提供器解析 `.cfg` 引用的
`.vxt`、CAPL 源码和 `.cbf` 模块。CANoe Automation 执行时仍会重新枚举并核对名称，
名称不匹配会使当前工程失败。同名用例只在**同一测试组内**去重：不同组/模块的同名用例各占一个位置，
显示条数与 CANoe 按元素逐个执行一致。

每个 `.cfg` 各出一个分组：同名用例出现在多个配置时各分组各保留一份，只在同一父级内
要求 `caseName` 唯一（与宿主用例树校验、界面同口径）。叶子把所属配置路径写进
`variant`，界面按 (caseName, variant) 记录勾选；执行计划据此只打开选中的配置，同名
用例不再展开到其它工程（不带 variant 的旧列表按工程顺序落到第一个列出该名字的配置）。
用例条数不设上限；单个模块的
字节数、名称长度与测试模块个数仍有结构边界。解析过程经 `task.info` 上报进度标记
（`__offline_case_progress__` + JSON，逐配置、逐测试模块各一条），宿主据此显示当前
cfg 并按 cfg 分别计算停滞超时；上报失败不影响解析结果。一次解析按包内相对路径缓存
解码文本与模块解析结果，多个配置引用同一批模块时只解析一次。

解析来源与 hello_world 适配器完全一致：`.cfg` 是 JSON 时取其 `TestUnits`/`TestCases`；
否则收集 `.cfg`/`.tse` 测试节点引用的测试模块，并**按最近的测试节点类型过滤**：
`VXmlTestNode` 只取 `.vxt`/`.xml` 测试环境（testgroup/capltestcase），其子树里的
`.can`/`.cin`/`.c` 与 `.cbf` 是该 XML 测试模块的组成/编译产物，不单独枚举、也不计入
`missing`；`VCaplTestNode` 才取 `.can`/`.cin`/`.c` 的 testcase 定义与 `.cbf` 编译产物符号
（`.canencr`/`.cinencr` 回退同目录同名 `.cbf`）；嵌套测试节点按自身类型重新判定。
**严格按 cfg 独立**：某配置的用例只来自它自己的引用链，取不到就是该配置 0 条用例，
绝不借用其它配置或包内未被引用的 `.vxt`——CANoe 按 cfg 打开、选用例、执行，借用会让列表
在 CANoe 里不存在。每个配置都会出现在选择树里（哪怕 0 条）；被引用但不在包内的模块记录在
该分组的 `missing` 字段（VXml 子树里的编译产物不算被引用）。绝对路径引用属开发机工程目录，
一律忽略；只有包内相对路径缺失或存在同名加密源码时才算枚举不完整。

真实诊断工程包实测：正常情况下 6 个配置合计 **9818** 条（逐配置 0/0/1857/1857/1862/4242，
两个 `PlatformofDiag` 配置各 **1857** 条为基础）；含 `04_TestNodes/Platform.cbf` 的变体包为
**10692** 条——该文件在 `PlatformofDiagETH(15版本)` 与 `PlatformofDiagETH(15版本)V1.0`
的 `VCaplTestNode` 子树里被正常枚举（各 +437），在两个 `PlatformofDiag` 配置里它位于
`VXmlTestNode` 子树，仍固定 1857 条。与 hello_world 适配器逐配置逐用例一致。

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
