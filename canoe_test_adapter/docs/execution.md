# CANoe 测试适配器执行逻辑

本文说明 `canoe_test_adapter` 的工程规划、动态阶段、逐工程报告和错误处理。
插件在 GUI 与 TUI 中运行相同的 JavaScript 工作流。

## 工作流

`StepConfig.groovy` 声明固定准备阶段，并在 `beginExecution()` 运行时按工程计划动态添加
逐工程阶段。动态阶段会在静态的 `summarizeExecution()` 之前按序执行。

| 顺序 | 导出函数 | 用途 |
| --- | --- | --- |
| 固定 | `prepare(projectPackage)` | 打开工程目录或解压 ZIP、生成工程计划、解析报告和用例输入 |
| 固定 | `launch()` | 按设备设置附加实例，或切换 COM 注册后启动目标 CANoe |
| 固定 | `connect()` | 连接并核对 Automation 实例版本 |
| 固定 | `beginExecution()` | 添加第一个动态工程阶段 |
| 动态 | `executeProject(index)` | 打开单个配置、运行测试、收集报告、释放当前配置 |
| 固定 | `summarizeExecution()` | 发布所有工程结果，检查工程执行完整性和报告处理错误 |
| 收尾 | `collectArtifacts()` | 失败、取消或中断时补收当前工程部分报告并发布摘要 |
| 清理 | `cleanup()` | 停止测试和 Measurement，按实例所有权退出 CANoe 并释放句柄 |

`task.addStage()` 每次只添加一个后继工程阶段；当前阶段完成后，新阶段再按相同方式添加
下一个工程。动态阶段不设置超时，取消或停止任务仍会立即结束。

### 启动与 COM 注册

`NEW_CANOE_WHEN_START=true` 时，`launch()` 按以下顺序执行：

1. 根据 `CANOE_VERSION` 解析目标 `Exec64/CANoe64.exe`，关闭当前活动的 Automation
   实例并等待它退出。
2. 查询 `CANoe.Application` 的 CLSID 及其 `LocalServer32`。注册缺失或所指
   可执行文件与目标路径不一致时，解析同一目标安装中的
   `Exec64/RegisterComponents.exe`。
3. 通过 Windows UAC 以管理员权限运行注册工具。该工具不带参数时会注册其所属
   CANoe 安装；适配器等待它结束，并要求退出码为 0。
4. 重新读取 `LocalServer32`，只有它严格指向目标 `CANoe64.exe` 才以
   `-embedding` 启动进程，随后由 `connect()` 核对 Automation 的可执行路径和主版本。

注册已经匹配时不会请求 UAC。用户取消 UAC、注册工具启动失败/超时/返回非零退出码，
或注册后复核仍不匹配，都会立即终止主流程，不再进入 Automation 连接等待。任务结束后
不会恢复原先的 COM 注册；最后成功选择的目标版本保持为后续 Automation 默认版本。

`NEW_CANOE_WHEN_START=false` 时只附加当前活动实例，不关闭进程、不运行注册工具，也不
修改 COM 注册；`connect()` 仍要求该实例的 `Application.Version` 等于
`CANOE_VERSION`。

## 工程计划

优先级如下：

1. 提供 `TEST_CASE_PATHS` 时，按 V2 名称子树中的配置、环境、模块、Variant 或 Profile 和用例查找目标。每个批次独立执行并分别发布报告，子树中重复完整路径对应的所有用例都会执行。
   每个配置的 `.cfg` 路径相对于 `canoe.json` 所在目录。
2. 未提供 `TEST_CASE_PATHS` 且存在唯一 `canoe.json` 时，解析版本组，筛选
   `CanoeVersion <= CANOE_VERSION`，选择最高兼容版本。该版本组的 `Configuration`
   数组顺序就是执行顺序；路径相对于 `canoe.json` 所在目录。
3. 没有 `canoe.json` 时，递归查找全部 `.cfg`，以相对路径排序后执行。

所有配置都必须存在且为安全相对 `.cfg` 路径。用例树和清单均在开始 CANoe 执行前
验证路径；准备阶段提前核验首个 `.cfg` 的文件头版本，避免不兼容时启动 CANoe。
后续 `.cfg` 在该工程即将执行时核验，因此前序工程已完成后，才会遇到后续配置的
版本不兼容并停止。

当前 CANoe 主版本支持 15 至 20。配置文件的 CANoe 软件主版本必须小于或等于设备版本，
例如 CANoe 17 可以向下打开 CANoe 16 工程。无法识别的版本头和高于系统版本的配置都
作为致命错误处理。

## 每工程执行和资源边界

每个动态阶段按以下顺序运行：

1. 核验 `.cfg` 版本，并调用 `Application.Open` 打开配置；配置切换前停止旧工程的
   Measurement，释放旧 Configuration / Measurement COM 句柄。
2. 输出“正在选择用例”，定位测试环境及模块或测试配置，切换变体并核实。用完整 XML 分组路径排除无关组，无分组信息时遍历所有候选用例。只写入需要变化的状态，启用上级后重新检查下级。未选组不能整体禁用时逐项取消。重新枚举并核对实际勾选范围，确认禁用的分组不再展开。未指定选择时保留工程原有勾选。输出“用例选择结束”、批次、已确认数量和耗时。定位不唯一、读取中断或复核不一致时记录原因并中止该批次。
3. 按报告选项设置格式并记录文件基线。按任务开关在 Measurement 启动前后检查 BLF 录制情况。
4. 串行运行配置中的测试。通信模块按已启动用例的 Verdict 收齐结果，vTESTstudio 还需等待测试配置停止运行。
5. 选择了 BLF 以外的格式时，等待原生报告写入完成，按需转换并发布。
6. 停止测试和 Measurement，移除临时日志块。仅在选中 BLF 时收集并暂存测量日志，节点汇总时统一发布。释放本工程 COM 句柄，保留 CANoe 应用会话供下一个工程使用。

### BLF 测量日志

在 `CANOE_REPORT_TYPE` 中选中 `BLF` 才会发布和回传 BLF。未选时，无论文件来自工程还是插件补录，正常结束和中断补收均跳过 BLF。
单选 BLF 时跳过原生报告配置、等待、转换。只勾选报告类型不会启动补录。

任务开关“主动启用 BLF 录制按钮”（`CANOE_ENABLE_RECORDING`）默认关闭。关闭时插件不操作日志块。
开启时，插件在测量前检查 `Configuration.OnlineSetup.LoggingCollection`。

- 没有 BLF 块时，在测量前创建临时块。已有 BLF 块时，等测量启动后读取各块的 `Trigger.Active`。
- 任一工程 BLF 块正在记录时直接沿用。全部未激活时才尝试添加临时块。状态未知或当前 CANoe 拒绝添加时告警，工程日志仍按报告选项处理。
- 插件只对自己的临时块调用 `Trigger.Start` 和 `Trigger.Stop`。工程中的条件触发器稍后启动时，在下一次用例轮询时停止补录，交接处可能短暂重叠。

临时块输出到本节点的独立目录，尝试按 102400 kB 分卷。测量停止后按专属路径重新定位并移除该日志块。
插件不主动保存配置，也不修改已有块的触发条件、过滤器和路径。
无法确认块的归属时保留现场并告警。接口不可用、启动失败或无文件时检查 `LogWarnings`，自动化断连沿用原有错误处理。

选中 BLF 后，插件还会按测量前的基线、文件大小和修改时间收集授权工程目录内新增或变化的 BLF。其他程序同时写入同一工程的 BLF 也可能被识别为本批日志。
工程写到授权目录以外的日志不会被采集。长时间测量需要为原始分卷、暂存副本和 ZIP 同时预留空间。

每 500 毫秒检查一次，连续三次稳定且非空后复制到本节点临时目录。复核源文件状态与副本大小后才纳入打包范围。
同一节点的所有批次在正常汇总或中断补收时统一打包一次。仅向 `CANOE_REPORT` 的「报告/BLF」分组发布 `BLF日志.zip`（`application/zip`）。平台任务按 `REPORT` 回传，离线任务保留本地 ZIP。
压缩包位于 `artifact://canoe-test/reports/BLF日志.zip`。按批次和来源分目录，例如 `批次001/工程日志/08_TestLog/run.blf` 和 `批次002/主动录制/CANoe.blf`。含分卷的工程在 `Reports` 中各自引用同一个归档。
客户端使用流式 Deflate 压缩，按需启用 ZIP64。旧客户端明确拒绝压缩选项时提示并改用 ZIP 存储模式。无有效分卷时不建空包，打包失败告警且不回传散件。
执行汇总中每个配置的 `Logs` 记录来源 `Origin`（`recording` 为主动录制，`project` 为工程自带）、原相对路径 `Source`、包内路径 `Entry`、成功发布后的 ZIP 地址 `Uri` 和原文件字节数。
`LogWarnings` 记录录制及采集异常，日志警告不改变测试判定。

### XML 用例定位

配置、勾选回读和句柄刷新使用相同的规则。在对应模块和分组内，先按用例树的名称匹配 `Name`。
只有在该范围内没有匹配名称时，才在没有可读 `Name` 的对象中按 `Title` 查找。
同一路径的重复叶子必须全部匹配。匹配数量不符或同一对象被不同路径占用时，插件记录路径和数量，停止当前批次，避免误跑。

### 用例判定

执行树发布时，所有选中用例均为待执行。模块或配置启动成功后，按 CANoe 勾选回读顺序标记一条用例为执行中，取得判定后先结束这一条，再推进到下一条。界面显示的是串行执行顺序推定的当前项。自动化接口未提供逐条开始信号，启用随机排序或并发时，当前项可能与 CANoe 窗口不同。测试中断时清除运行标记，保留已取得的判定，未取得判定的用例不计为通过或失败。

`Verdict` 是 CANoe 枚举，宿主按整数交给脚本：`0` 表示 NotAvailable（该用例还没有
判定），`1` 表示通过，其余为失败类判定。只有拿到非 `0` 的判定才算该用例执行完毕，
未执行的用例保持“待执行”，不会被提前标记为通过或失败。轮询只读已缓存用例元素的
`Verdict`；元素句柄读不出来时按测试单元重走一遍用例树刷新句柄，避免每次轮询都
重新枚举整棵树压满 CANoe 的 Automation 通道。

### 原生和转换报告落盘

直接打开本机工程时，CANoe 可能写入工程文件。适配器在执行前记录原有报告的大小和时间，
只采集新增或变化且稳定的报告。读取基线失败时停止执行。报告转换与清理使用
`workspace://canoe-test/reports`，不删除工程中的历史报告。

CANoe 在测试运行期间只写暂存报告，测试或 Measurement 结束后才把最终报告写入工程
报告目录（现场工程为 `07_Report`）。收集报告时先给 CANoe 15 秒自行落盘；仍未出现
时先停止测试和 Measurement 触发落盘，再等待到报告就绪、任务取消或工作流等待上限。报告目录按路径段
识别（`report`、`reports` 或以它们结尾的编号目录），CANoe 的 `rpt<十六进制>.vtestreport`
暂存文件与配置/数据库目录里的 XML 不会被当成最终报告。

查看器导出 XML、PDF，PowerShell 补充用例步骤以及
`sabcmd` 转换 HTML 均不另设调用时限，仍受宿主任务取消及阶段控制。
查看器返回 104 或 `IncompatibleReportException` 时每隔 1 秒重试，不限制累计转换时间；
进程崩溃或其他错误不重试。

VTEST 选择 HTML 时生成原生 vtestreport；只选 XML 时仍直接生成 XML。通信测试由工程决定原生格式。
从 vtestreport 导出 XML 后立即复用已迁移的临时副本生成 HTML，再清理并处理下一份。只请求 HTML 时中间 XML 直接写入临时目录。
宿主将随包脚本和 C# 源码以带 BOM 的 UTF-8 写入本次临时目录。PowerShell 使用系统 .NET Framework 编译和执行。XML 中的 skipped 不参与已执行用例的顺序匹配。日志分段记录耗时和步骤数。
有原生报告时，插件用 Windows PowerShell 5.1（仅子进程 RemoteSigned）加载所选查看器随附的
`API Packages` 中的 Vector DataApi（net48），在临时副本上按报告 GUID、用例顺序、标题和开始时间匹配。
只为没有步骤的用例补充真实 TestStep（含嵌套步骤），不将准备阶段或判定原因伪装成用例步骤。
无原生报告时直接转换 XML；接口缺失、策略限制或匹配失败时告警并使用原 XML。单独发布的 XML 不补写。

HTML 由目标 CANoe 安装中的 `Exec64/sabcmd.exe` 使用 `Report/onepage.xslt` 转换 XML。
补充步骤不超过 10,000 条时直接渲染。超过该数量时，单个进程逐用例写入临时数据，样式表只生成报告框架、每种判定的行样式及跳转锚点。按原顺序每 500 条独立 gzip 压缩并嵌入一个 HTML。模板不匹配或合并失败时记录报告错误，不发布占位内容。
分页报告需要启用 JavaScript 并支持 `DecompressionStream` 的浏览器，无需联网。点击「查看步骤」展开或输入页码，概览链接直接打开目标页并标出第一条对应步骤。切换用例或页码释放旧行。浏览器查找、打印只包含当前已加载的步骤。
样式表与输入输出参数均使用文件 URI，转换前先还原 Windows 的 `\\?\` 和 `\\?\UNC\`
扩展路径前缀，并保留原样空格、中文和百分号，以兼容转换器的路径读取方式。

报告产物使用 `artifact://canoe-test/reports/<cfg 文件名（不含扩展名）>/`，保留原名中的
中文、空格和标点，并保留工程内相对目录。同名配置（不区分大小写）按执行顺序为后续目录
追加 `-2`、`-3` 等编号，跳过其他配置本身使用的名称，避免报告覆盖。最后发布
`artifact://canoe-test/execution-result.json`，其中包含工程状态、用例 Verdict、报告错误、
各工程报告路径和执行错误。

任务执行成功后，客户端将整体进度记为 100%。即使所有用例都得到 `error` 或 `fail`
判定，只要流程正常完成，任务仍执行成功。摘要各字段的含义如下。

- `Completed` 表示全部计划工程均已运行完毕，每个工程都取得了预期数量的用例判定。
- `Projects[].Status` 表示工程执行状态。工程完成且执行和报告处理均无错误时为 `passed`。
- `Passed` 仅在全部工程执行成功且每条用例都通过时为 `true`。
- `StartedProjectCount` 和 `CompletedProjectCount` 分别统计已开始和已完成测试的工程数量。

准备阶段按 CFG 向“测试详情”发布已选用例，初始状态为“待执行”。未指定用例时，
打开 CFG 并确认实际启用项后发布列表。CANoe 拒绝启动测量时保留已有列表。
模块成功启动后只标记本模块的用例为运行中，按批次和本批已完成数量分配 10% 至 95% 的进度，正常汇总后到 100%。每条用例取得 Verdict 后更新对应行，不同 CFG 或测试单元的同名用例各自保留判定。

收尾阶段（`collectArtifacts`）还会通过 `task.reportResult()` 把逐用例 Verdict 与
通过 / 失败统计上报宿主。`result` 为 `passed` / `failed`，`message` 记录原始 Verdict。统计覆盖全部已执行用例，逐用例
明细按实际结果全量上报（不再有 5000 条上限）。未执行任何用例时不上报，
不会把“未执行”伪造成“全部通过”。

## 失败与取消

| 情况 | 后续工程 | 最终结果 |
| --- | --- | --- |
| 测试用例 Verdict 未通过 | 继续 | 保留失败用例与原始判定，流程正常完成时任务成功、进度 100% |
| 工程未执行或用例判定不齐 | 汇总时检查 | 任务失败，保留已取得的判定 |
| 报告生成、转换或发布失败 | 继续 | 记录报告错误，汇总阶段将任务判为失败 |
| 工程测试配置或执行发生可恢复错误 | 尝试清理后继续 | 该工程记为失败，汇总阶段将任务判为失败 |
| COM 注册切换失败或用户取消 UAC | 终止 | 未启动目标 CANoe，立即进入收尾 |
| `.cfg` 版本高于 CANoe、配置打不开 | 终止 | 保留当前部分结果，执行收尾和资源清理 |
| CANoe Automation 断开或进程异常退出 | 终止 | 执行收尾和资源清理 |
| 用户取消或阶段超时 | 停止新增工程阶段 | 尝试补收当前部分报告并清理资源 |

报告转换失败不会阻止后续工程。Automation 断开是例外：报告处理检测到断连后立即终止
工程序列。主阶段失败后，宿主仍运行 `post.always`；收尾只补收尚未处理的当前工程，正常
完成过的报告不会重复发布。

`NEW_CANOE_WHEN_START=true` 时由插件启动并拥有 CANoe 进程，最终清理会退出该进程；
附加现有进程时默认保留它。设置 `QuitAttachedInstance=true` 可显式请求退出附加实例。

## 输入和运行前提

| 输入 | 要求 |
| --- | --- |
| `CANOE_PROJECT` | 必填工程目录或 `.zip`，含一个或多个 `.cfg`，可含 `canoe.json` |
| `TEST_CASE_PATHS` | 可选平台用例选择子树，由 V2 离线用例树裁剪生成 |
| `CANOE_REPORT_TYPE` | 必填多选，可选 `vtestreport`、`XML`、`HTML`、`PDF`、`BLF` |
| `CANOE_ENABLE_RECORDING` | 可选布尔开关，默认关闭。开启时允许按需补录 BLF |
| `CANOE_VERSION` | 必填 CANoe 主版本 15、16、17、18、19 或 20 |
| `NEW_CANOE_WHEN_START` | 必填布尔值：启动新实例或附加当前实例 |

需要 Windows CANoe Automation。启动新实例还要求目标安装包含
`Exec64/RegisterComponents.exe`，并允许用户批准 UAC。报告转换使用宿主按
`CANOE_VERSION` 发现的 CANoe Report Viewer 和 `sabcmd.exe`；版本安装路径可通过
清单中的可选设备目录指定为发现失败时的回退路径。

## 源码定位

- [工作流](../StepConfig.groovy)
- [插件清单](../PackageInfo.json)
- [入口和逐工程执行](../scripts/canoe_test.js)
- [工程规划和用例树校验](../scripts/sdk/canoe/project_plan.js)
- [CANoe 会话和配置切换](../scripts/sdk/canoe/session.js)
- [报告自动化](../scripts/canoe_test/report_automation.js)
- [报告文件跟踪](../scripts/canoe_test/report_files.js)
- [用例判定映射](../scripts/canoe_test/verdicts.js)
- [工程包格式](project-package.md)
- [版本支持维护](version-support.md)




\n

\n
