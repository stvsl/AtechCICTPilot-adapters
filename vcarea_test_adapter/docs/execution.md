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

Connector 只读连接发现以可重试的短请求执行：SDK 内部 RPC 和 MQTT 连接等待为 3 秒，宿主调用预算为 5 秒，单次没有应答就释放客户端并重新查询。启动就绪与后续配置发现均没有总等待时限，任务取消仍可中断；Plan 执行、报告等业务等待规则不变。无法撤回已经发出的外部操作。

- 插件运行时必须提供 `@atech/dllnet` 及 `workers/dllnet_worker.exe`。清单 Permissions.DLLNet.Assemblies 限定默认路径或工位软件同目录下的 Connector SDK，客户端不读取 DLLNet 注册表授权。
- VCarEA 安装目录必须包含 `KY.VCar.Central.Connector.Sdk.dll`；中心服务路径按
  `CentralServices\\VCarEA.Central.Service.exe` 解析。
- Connector 连接或 key 查询暂未成功时持续探测，不绕过配置发现阶段；返回的连接信息格式无效时明确失败。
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
| 启动并等待实验环境就绪 | `startMeasurement` | 启动实验环境（启动应答即就绪，实测同步加载 XIL 环境），等待环境稳定 |
| 执行测试计划 | `execute` | 逐个执行 Plan，等待 `Plan/Stop` 或 `Run/Stop` 后关闭。失败判定计入用例统计和摘要，继续执行后续计划 |
| 收集测试报告 | `collectArtifacts` | 在可取消的普通阶段等待渲染，经 `Report/Download` 和 `Report/Push` 下载 ZIP，校验 SHA-256、提取所选格式并发布 JSON 摘要。收集错误由本阶段报告 |
| 清理 | `cleanup` | 停止活动 Plan，关闭 Plan、实验环境和工程，断开 MQTT，并停止本次插件启动的 VCarEA |

`post.always` 仅执行清理。执行或收集阶段中断后，清理阶段尝试停止活动 Plan，
保留已有判定、报告路径、已下载的产物及事件，不再等报告生成或启动下载。
停止与关闭命令各自最多等待 5 秒，未确认的操作记录为结果未知，然后继续释放资源。

EA 协议只提供执行和停止，暂停请求会等待当前 Plan 完整结束；收到 `Case/Stop`
不会停止包含它的 Plan。到达 Plan 边界后才确认暂停，继续后再执行下一项。
每个 `Case/Stop` 和 Plan 完成会重置宿主节点预算。等待结束事件期间每 15 秒报告一次进度。

执行请求前通过 `cli.isChildRunning` 记录本次启动的 VCarEA 是否已有直接子进程
`VCarEAExecutorMgmt.exe`。等待执行应答及结束事件时每秒观察一次，只有确认管理器
从无到有，随后连续消失 15 秒且没有收到计划结束事件，才将该次执行记为中断。
此时保留已有事件，停止和关闭仍走清理阶段。请检查 VCarEA 日志中的 `is invalid`
及映射路径告警。附加模式、进程查询失败或未确认管理器启动时，不根据耗时推断结束。

管理器异常退出时，插件只读取本次启动进程在工程 `.hlt/App/<进程号>/<编号>/TestDataPack.tdp`
下新生成的唯一清单。以打开 Plan 返回的 `CaseID` 核对 `InvalidCaseItems`，
错误中最多列出前 8 个名称，摘要 `Plans[].InvalidCases` 保存匹配项。清单缺失、读取失败
或归属不明确时保留原中断原因。插件不改写工程、信号映射或厂商判定。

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
  收到后保留固定的 500 毫秒收尾窗口。Plan 内每个子 Case 都可能产生
  `Case/Stop`，该事件只参与结果统计，绝不作为 Plan 完成判据。
- 文档没有实验环境状态查询接口：`Environment` 启动应答（实测约 12 秒，
  期间同步加载 XIL 环境）即为环境就绪判据。执行期间宿主会另起“执行器 broker”
  （动态端口与凭据，执行结束即关闭），适配器不连接该 broker。
- 工程打开应答可能早于 VCarEA 后台恢复 TBF 和工程树构造；适配器每 500 毫秒轮询工程配置列表，探测到测试配置与测试台配置路径连续稳定（5 秒）后才继续，不设总等待时限；
  配置请求仍对“当前项目未找到配置路径”的瞬态应答做有界重试。配置请求
  始终使用任务工程目录中枚举到的真实路径大小写，避免 VCarEA 工程树匹配失败；
  实测配置列表返回的是绝对路径（以打开工程时传入的目录为前缀）。配置完成后
  继续轮询 Plans 接口；本地 `.plan` 只用于路径校验和大小写映射，Plans 接口始终
  为空时不会绕过 VCarEA 工程树直接执行磁盘文件。
- 实测 VCarEA 1.8.4.0826 同一时刻只处理一个业务接口：并发请求会被立即拒绝
  （`Code=1`、消息“其他接口正在工作，请稍后重试！”），且该拒绝应答**不复用请求
  ID**（宿主重新生成 GUID），按 ID 匹配会把拒绝当成无关消息而一直等待。
  适配器按状态代码与消息文本识别忙拒绝，每隔 1 秒重发同一
  请求，直到收到真正的业务应答或任务取消。打开工程应答后宿主仍在后台恢复（实测窗口
  最长约 33 秒），期间所有业务请求都会被这样拒绝，这是“打开工程并配置测试
  环境”阶段最典型的等待场景。
- TBF 配置请求本身会同步加载实验环境，实测耗时 16~24 秒，属正常行为。
- “打开工程并配置测试环境”阶段不设应答总时限：
  打开工程应答实测 5~35 秒（宿主把后台恢复计入应答时间时更久），
  适配器持续等待并覆盖后台恢复窗口、忙拒绝重发与 TBF 环境加载。
- 文档没有规定多份 TCF/TBF 的选择方式；当前按接口返回顺序选择第一份并输出警告。
- 接口固定以 `FileFormatType=0`（ZIP）推送报告：下载应答的 `ReportPushTopic`
  为动态主题（实测 `KY/VCar/Report/Push/File/<voucher>`），数据包为小端序
  `[int32 index][int32 length][data]`；ZIP 内实测包含 html、pdf、xlsx 与
  sqlite 数据库。选择旧版格式时适配器从 ZIP 中提取对应文件（ZIP 本体保留），
  提取失败时仅告警并保留 ZIP。
- VCarEA 1.8.4 可能分别为执行应答与实际报告目录生成不同时间戳。若路径不同，只在同一父目录检查同名计划，用 HTML 中的运行 ID 唯一匹配终止事件，摘要同时保留原路径和实际路径。MQTT 单帧预算为 4 MiB。
- 实测 VCarEA 在执行停止后异步渲染报告目录：`data/vcar_ea_data_report.db`
  先落盘，约 2~3 秒后 html/pdf/xlsx 才写入；渲染完成前下载报告只能得到
  仅含数据库的 ZIP（实测 5359 字节，完整报告为 609889 字节）。适配器下载前
  按 500 ms 间隔轮询报告目录，等到任务请求的格式（仅请求 ZIP 时等待三种
  旧版格式）全部出现再下载，不设总等待时限。本机工程需先确认报告路径在工程内，
  目录中的文件均为本次新增或更新；目录尚未生成时的 `NOT_FOUND` 也继续等待，直到满足条件或任务取消。厂商接口会打包整个目录，
  若取消时仍有旧文件或缺少请求的格式，适配器在清理后保留工程原文件。
- `FileHashCode` 实测为组包 ZIP 的 SHA-256，适配器本地校验并记录结果
  （不匹配时告警，不阻断产物发布）。
- 获取下载信息时，15 秒未收到应答会复用请求 ID 重发。推送阶段连续 15 秒没有新分包或首次推送确认时，退订旧主题并申请新的下载凭据。不同轮次的分包分别处理，整个下载没有总时限。
- 内部系统全量接受：不再限制报告事件条数、报告包数量与报告字节数，也不丢弃事件。
- 适配器不设置业务超时或总等待时限，等待持续到条件满足、出现非重试错误或任务取消；
  仅保留轮询/稳定观察间隔（配置探测 500 毫秒、配置稳定 5 秒、环境稳定 1 秒、
  终止事件收尾 500 毫秒、忙重试 1 秒等）。停止实验环境接口在环境未运行时返回
  `Code=0` 且消息为“未启动实验环境”，适配器按幂等结果处理。

## 常用节点选项

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `ConnectionKey` | `VCarEA` | Connector 服务 key；也可使用 `VCarEA.Executor` |
| `AttachExisting` | `false` | 为 `false` 时始终调用 `VCarEA.exe`，避免把残留的 Connector 服务误判为 API 宿主；为 `true` 时只复用已有实例，Connector 服务不可用则直接失败 |
| `ConstraintUpdate` | `true` | 打开工程及配置 TCF/TBF 时强制更新工程执行树 |
| `UpdateVariables` | 无 | 执行 Plan 时是否更新工程变量（按原样传给 VCarEA） |

本插件不提供超时节点选项。工程就绪、Plan 执行、报告渲染与下载没有总等待时限，
持续到收到结果、出现不可重试错误或任务取消。底层宿主/
MQTT 业务调用按接口要求传递正 int32 毫秒参数并取协议上限（约 24.8 天）；
Connector 只读发现按前述 3 秒 RPC / 5 秒宿主预算反复探测，单次到期不会结束任务，
取消任务仍会中断等待。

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
