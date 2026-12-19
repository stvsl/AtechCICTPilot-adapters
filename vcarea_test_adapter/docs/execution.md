# VCarEA 测试适配器

适配器保留旧版 Connector SDK 启动与连接配置查询流程，并通过
[EA 外部调用接口](EA外部调用接口.md)声明的 MQTT 3.1.1 接口打开工程、配置测试环境、
执行 Plan，最后下载 VCarEA 生成的 ZIP 报告。Plan 内引用的 `.case` 由 VCarEA
负责解析和调度，适配器不再枚举或直接执行 `.case`。

每个 Plan 在发送执行请求前发布开始事件，等待停止并汇总事件后发布结束事件。客户端计算两者之间的毫秒数。

## 依赖

Connector 接入使用 `scripts/vcarea/connector_sdk` 中由 DLL 工作台生成的包装库：
业务代码调用 `sdk.Connect()`、`client.TryGetConnectionInfo()` 和 `client.Dispose()`。
接口配置在同目录的 `bindings.json`；调整 SDK 声明后通过工作台重新生成。
包装库隐藏通用调用、重载选择和对象句柄管理，仍复用受限 dllnet 运行时。

- 插件运行时必须提供 `@atech/dllnet` 及 `dllnet_worker.exe`。
- VCarEA 安装目录必须包含 `KY.VCar.Central.Connector.Sdk.dll`；中心服务路径按
  `CentralServices\\VCarEA.Central.Service.exe` 解析。
- Connector 连接或 key 查询失败会终止流程，不会绕过旧版配置发现阶段。
- `docs/` 下的排障辅助脚本需要 pythonnet：Python 3.12 请使用 pip 安装的
  `pythonnet>=3.0.3`；VCarEA 自带 site-packages（3.0.1）仅适配 Python <= 3.11。

## 执行阶段

| 阶段 | 导出函数 | 说明 |
| --- | --- | --- |
| 准备 VCarEA 测试工程 | `prepare` | 打开本机目录或解压工程 ZIP，定位唯一的 `.hlt` 和至少一个 `.plan` 文件，解析平台用例选择和报告格式 |
| 启动 VCarEA | `launch` | 默认启动 `VCarEA.exe` 并等待指定 Connector key 就绪；仅在 `AttachExisting=true` 时复用已有实例 |
| 获取 MQTT 连接配置 | `readMqttConfig` | 调用 `TryGetConnectionInfo`，发布旧版 `MQTT_CONFIG` 产物，并把实际连接参数交给 MQTT 阶段 |
| 连接 EA MQTT 服务 | `connect` | 使用 Connector 返回的 broker 参数连接，重试接入握手直至 VCarEA 返回登记成功 |
| 打开工程并配置测试环境 | `configure` | 打开工程，探测后台初始化完成，配置 TCF/TBF，并通过 Plans 接口查询待执行 Plan |
| 启动并等待实验环境就绪 | `startMeasurement` | 启动实验环境（启动应答即就绪，实测同步加载 XIL 环境）；随后对执行端口接口做一次有界观察并记录，不作为失败判据 |
| 执行测试计划 | `execute` | 逐个打开、执行并等待 `Plan/Stop` 或 `Run/Stop` 后关闭选中的 Plan；`Case/Stop` 仅作为子 Case 明细采集 |
| 收集测试报告 | `collectArtifacts` | 先等待 VCarEA 渲染报告目录（数据库先落盘、html/pdf/xlsx 稍后生成），再按 `Report/Download -> Report/Push` 流程下载 ZIP（校验 SHA-256），按需从 ZIP 中提取 html/pdf/xlsx，并发布 JSON 执行摘要 |
| 清理 | `cleanup` | 停止活动 Plan，关闭 Plan、实验环境和工程，断开 MQTT，并停止本次插件启动的 VCarEA |

报告收集与清理均位于 `post.always`，按先收集、后关闭资源的顺序执行。
失败、超时或取消后也会停止活动 Plan、保留已收到的报告目录与事件，并尝试下载
部分报告；即使停止或下载再次失败，JSON 摘要也会先行落盘。原始失败不会被收尾错误覆盖。

EA 协议只提供执行和停止，暂停请求会等待当前 Plan 完整结束；收到 `Case/Stop`
不会停止包含它的 Plan。到达 Plan 边界后才确认暂停，继续后再执行下一项。
每个 `Case/Stop` 和 Plan 完成会重置宿主节点预算。工作流为执行阶段配置了 7 天的兜底超时。

等待执行应答及计划结束期间，每 30 秒记录当前等待内容和收到的 `Case/Stop` 条数。
Plan 打开接口返回的条目可能含有分组，不能据此推断计划已完成。
在支持 `cli.isChildRunning` 的客户端上，适配器每秒检查自己启动的 VCarEA 的直接子进程
`VCarEAExecutorMgmt.exe`。只有观察到本轮管理器从无到有、随后连续消失 15 秒，
且仍未收到计划终止事件，才判定执行中断并进入收尾。附加实例、无法观察到管理器、
查询出错时仍以协议事件和原超时为准。单次查询失败会清零退出等待时间。

若管理器退出但没有终止事件，先在 VCarEA 日志中查找 `the case […] is invalid` 和
`CaseMappingUpdater`，核对对应 Case 的信号映射、当前测试配置引用的参数文件及
测试台实际加载的模型。仅生成数据库也不能证明测试计划已结束。

## 任务输入

| 输入 | 说明 |
| --- | --- |
| `VCAR_EA_PROJECT` | 必填的 VCarEA 工程目录或 ZIP，工程内必须且只能包含一个 `.hlt` 文件 |
| `TEST_PLAN_PATHS` | 可选的平台用例选择（`case_selection`）；按 V2 名称子树指定 `.plan`，省略时执行 Plans 接口返回的全部 Plan |
| `VCAR_EA_REPORT_TYPE` | 必填；保留旧版 `html`、`pdf`、`xlsx`，并提供原生 `zip`。接口固定推送 ZIP（实测内含 html/pdf/xlsx/sqlite），旧版格式从 ZIP 中提取，ZIP 本体一并保留 |

## 离线用例选择

提供器递归读取工程内的 `.plan`。每段目录均映射为一个 `directory`，叶子 `case` 只显示含扩展名的文件名。选择值保留被选中的叶子和祖先目录。匹配到同名完整位置的所有 Plan 都会执行。

`TEST_PLAN_PATHS` 使用与扫描树相同的 V2 名称子树，例如 `{"version":2,"nodes":[{"type":"directory","name":"b","children":[{"type":"directory","name":"sub","children":[{"type":"case","name":"x.plan"}]}]}]}`。准备阶段验证选择树，获取 Plans 后再次确认每个叶子属于可执行计划，只运行匹配项。相同完整路径的叶子保留，执行所有匹配项。省略可选字段时执行全部可执行计划。未知用例、空目录和旧格式均拒绝执行。

## 工位属性

| 属性 | 说明 |
| --- | --- |
| `VCAR_EA_SOFTWARE_PATH` | `VCarEA.exe` 路径；为空时使用 `C:\\KunyiSoftwares\\VCarEA\\VCarEA.exe` |
| `VCAR_EA_WORK_DIR` | 旧版 VCarEA 工作目录字段，继续保留在清单中 |
| `VCAR_EA_DEVICE_CONFIG_PATH` | 旧版设备配置 ZIP 字段，继续保留在清单中 |

`EA外部调用接口.md` 没有工作目录或设备配置 ZIP 的加载接口，因此后两个字段
只会被记录到执行摘要，不会擅自发送给 EA。

## 协议与假设

- `readMqttConfig` 使用旧版 Connector SDK 返回的 Host、Port、UserName、
  Password 和 KeepAliveSeconds。实测 VCarEA 1.8.4.0826 的 broker 端口与凭据
  每次启动随机（例如 `127.0.0.1:23804` + GUID 用户名/密码）；文档中的
  `127.0.0.1:11883` / `VCarAPI` 是过期默认值，仅作为协议模块初始值。
- 报告事件由宿主转发到主 broker，主题带 `KY/` 前缀（订阅
  `KY/VCar/EA/TestReport/#`）。Plan 完成只接受 `Plan/Stop` 或 `Run/Stop`，
  收到后保留 `ReportEventSettleMs` 收尾窗口。Plan 内每个子 Case 都可能产生
  `Case/Stop`，该事件只参与结果统计，绝不作为 Plan 完成判据。
- 文档没有实验环境状态查询接口：`Environment` 启动应答（实测约 12 秒，
  期间同步加载 XIL 环境）即为环境就绪判据；`KY/VCar/EA/Execution/MqttPort`
  接口在 1.8.4.0826 完全不产生应答（执行期间同样如此），适配器只做一次
  有界观察并记录结果，不作为失败判据。执行期间宿主会另起“执行器 broker”
  （动态端口与凭据，执行结束即关闭），适配器不连接该 broker。
- VCarEA 1.8.4 在工程树构造期间就可能返回完整的 TCF/TBF 列表。接口未提供工程树
  初始化完成标志，适配器按 `ProjectReadyProbeIntervalMs` 轮询两类配置，默认要求路径
  连续稳定 5 秒。列表不全、同类路径或顺序变化、查询失败和接口忙都会重新计时。
  整个探测受 `ProjectReadyTimeoutMs` 限制。清理阶段关闭工程前只探测列表是否齐全。
  配置请求仍对“当前项目未找到配置路径”的瞬态应答做有界重试。UI 线程系统错误
  （`Code=4`）保留原始应答并停止，避免重复提交可能已生效的配置。配置请求
  始终使用任务工程目录中枚举到的真实路径大小写，避免 VCarEA 工程树匹配失败；
  实测配置列表返回的是绝对路径（以打开工程时传入的目录为前缀）。配置完成后
  继续轮询 Plans 接口；本地 `.plan` 只用于路径校验和大小写映射，Plans 接口始终
  为空时不会绕过 VCarEA 工程树直接执行磁盘文件。
- 实测 VCarEA 1.8.4.0826 同一时刻只处理一个业务接口：并发请求会被立即拒绝
  （`Code=1`、消息“其他接口正在工作，请稍后重试！”），且该拒绝应答**不复用请求
  ID**（宿主重新生成 GUID），按 ID 匹配会把拒绝当成无关消息而一直等到超时。
  适配器按状态代码与消息文本识别忙拒绝，每隔 `BusyRetryIntervalMs` 重发同一
  请求，直到收到真正的业务应答或超出本次请求超时；仍然被拒时以“接口忙”
  失败（而不是误导性的“无应答”）。打开工程应答后宿主仍在后台恢复（实测窗口
  最长约 33 秒），期间所有业务请求都会被这样拒绝，这是“打开工程并配置测试
  环境”阶段最典型的等待场景。
- TBF 配置请求本身会同步加载实验环境，实测耗时 16~24 秒，属正常行为。
- “打开工程并配置测试环境”阶段的单次请求使用 `ConfigureResponseTimeoutMs`：
  打开工程应答实测 5~35 秒（宿主把后台恢复计入应答时间时更久），需覆盖
  后台恢复窗口、忙拒绝重发与 TBF 环境加载。
- 文档没有规定多份 TCF/TBF 的选择方式；当前按接口返回顺序选择第一份并输出警告。
- 接口固定以 `FileFormatType=0`（ZIP）推送报告：下载应答的 `ReportPushTopic`
  为动态主题（实测 `KY/VCar/Report/Push/File/<voucher>`），数据包为小端序
  `[int32 index][int32 length][data]`；ZIP 内实测包含 html、pdf、xlsx 与
  sqlite 数据库。选择旧版格式时适配器从 ZIP 中提取对应文件（ZIP 本体保留），
  提取失败时仅告警并保留 ZIP。
- 实测 VCarEA 在执行停止后异步渲染报告目录：`data/vcar_ea_data_report.db`
  先落盘，约 2~3 秒后 html/pdf/xlsx 才写入；渲染完成前下载报告只能得到
  仅含数据库的 ZIP（实测 5359 字节，完整报告为 609889 字节）。适配器下载前
  按 500 ms 间隔轮询报告目录，等到任务请求的格式（仅请求 ZIP 时等待三种
  旧版格式）全部出现再下载。ZIP 工程超过 `ReportRenderTimeoutMs` 后仍告警并继续下载。
  本机工程需先确认报告路径在工程内，目录中的文件均为本次新增或更新。厂商接口会打包整个目录，
  若超时后仍有旧文件或缺少请求的格式，适配器跳过该报告并在执行摘要中记录错误，保留工程原文件。
- `FileHashCode` 实测为组包 ZIP 的 SHA-256，适配器本地校验并记录结果
  （不匹配时告警，不阻断产物发布）。
- 内部系统全量接受：不再限制报告事件条数、报告包数量与报告字节数，也不丢弃事件。
- 文档没有规定各类超时和轮询间隔；代码中的假设值均以
  `TODO` 标注。停止实验环境接口在环境未运行时返回 `Code=0` 且消息为
  “未启动实验环境”，适配器按幂等结果处理。

## 常用节点选项

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `ConnectionKey` | `VCarEA` | Connector 服务 key；也可使用 `VCarEA.Executor` |
| `AttachExisting` | `false` | 为 `false` 时始终调用 `VCarEA.exe`，避免把残留的 Connector 服务误判为 API 宿主；为 `true` 时只复用已有实例，Connector 服务不可用则直接失败 |
| `ConstraintUpdate` | `true` | 打开工程及配置 TCF/TBF 时强制更新工程执行树 |
| `ProjectReadyTimeoutMs` | `120000` | 等待 TCF/TBF 列表稳定、以及等待 Plans 接口返回可执行 Plan 的单阶段超时 |
| `ProjectReadySettleMs` | `5000` | TCF/TBF 列表连续稳定时间（0–1800000 ms）。0 表示列表齐全即继续。应小于工程就绪超时并留出探测时间 |
| `ProjectReadyProbeIntervalMs` | `500` | 工程就绪探测的轮询间隔（100–10000 ms） |
| `ConfigureResponseTimeoutMs` | `60000` | “打开工程并配置测试环境”阶段单次请求应答超时（打开工程、TCF/TBF 配置、就绪后首次查询共用） |
| `BusyRetryIntervalMs` | `1000` | 宿主返回“其他接口正在工作”忙拒绝后的重发间隔（100–60000 ms） |
| `EnvironmentSettleMs` | `1000` | 环境启动应答后的最小稳定等待；设为 0 时立即做执行端口观察 |
| `ExecutionPortProbeMs` | `3000` | 执行端口查询的一次性探测超时；接口无应答时按未应答记录（1–60000 ms） |
| `ReportEventSettleMs` | `500` | 收到 `Plan/Stop` 或 `Run/Stop` 后的收尾窗口上限；窗口结束即认为当前 Plan 完成 |
| `AccessReadyTimeoutMs` | `120000` | 等待 VCarEA API 接入就绪的总超时 |
| `AccessResponseTimeoutMs` | `3000` | 单次 API 接入握手的应答超时 |
| `ResponseTimeoutMs` | `30000` | 普通 MQTT 应答超时 |
| `ExecutionTimeoutMs` | `86400000` | 执行应答及等待终止事件的无用例完成超时；每个 `Case/Stop` 重新计时 |
| `ReportTimeoutMs` | `600000` | 单份报告下载超时 |
| `ReportRenderTimeoutMs` | `30000` | 下载报告前等待 VCarEA 渲染 html/pdf/xlsx 的超时（1000–600000 ms）；超时告警后继续下载 |
| `CleanupTimeoutMs` | `5000` | 单次清理接口应答超时 |

插件启动的 VCarEA 进程由 CLI 运行时托管，清理阶段会停止该进程；如果 VCarEA
将启动请求交给已有的单实例进程后正常退出，则继续连接 MQTT 并等待 API 接入就绪。
使用 `AttachExisting=true` 连接的既有进程不受清理阶段影响。

绿色版 VCarEA 必须以 `VCarEA.exe` 所在目录作为工作目录启动，否则 Gemini 模块和
内置驱动可能无法被发现。VCarEA 自身日志中“未安装 VCarEE 2.0.3+”以及缺少
`C:\ProgramData\ASAM\XIL\Implementation` 的记录不参与适配器就绪判定；适配器
不会创建该目录、扫描注册表或要求安装 VCarEE。Connector 服务可能早于 VCarEA 的
MQTT 业务订阅就绪，因此连接阶段会重复发送接入请求并等待匹配应答；只有登记成功后
才会发送打开工程等业务请求。

## 产物

- `MQTT_CONFIG`：旧版流程保留的 Connector MQTT 连接配置 JSON。
- `VCAREA_REPORT`：每个成功下载的 VCarEA ZIP 报告发布为实例 `zip-<序号>`
  （产物 ID 为 `VCAREA_REPORT.zip-<序号>`，SHA-256 校验结果记录在执行摘要中）。
- `VCAREA_REPORT`：任务选择旧版格式时，从 ZIP 中提取的对应文件发布为实例
  `<格式>-<序号>`（例如 `VCAREA_REPORT.html-1`；仅在 ZIP 内存在该格式时发布）。
- `VCAREA_EXECUTION_RESULT`：包含工程、Plan 状态、Plan 内 Case 清单、接口应答、报告事件、下载结果和采集错误的 JSON 摘要。

扫描进度经 `task.scanProgress` 分为枚举和构树两步。执行结束但没有明确判定的计划只记为完成，不计入通过或失败数。私有 Connector SDK 随本插件发布。
