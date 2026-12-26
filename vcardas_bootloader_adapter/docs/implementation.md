# VCarDAS 插件实现与验收

以工程、测试模块和实验销毁 API 为基础。运行时直接发送 WebSocket RPC，不需要在台架安装 Python SDK。依据服务端实际响应选择用户文件登记方式。

## 工作流与隔离

- `prepare`：工程解至 `workspace://project`，平台软件 ZIP 解至 `workspace://software`，离线软件目录只读。按控制器名称建立计划并发布用例树。先校验全部 CAPL，再复制四项到 `workspace://stage`，禁止覆盖。保留 BOM、换行、注释和非目标代码。只在任务副本内简化测试配置布局。
- `openTool`：本机任务用全局互斥锁串行控制同一端口。不修改共享配置。先查找进程，无实例且端口空闲时才以 `--unattended` 启动。仅在本机 `VCARDAS_ACCEPT_DISCLAIMER` 启用时，按新进程 PID、路径、启动时间、WPF 窗口及按钮身份确认一次启动声明。监听后再连接，核对 SDK 身份和空窗口证据。接管后检查初始测量，必要时先停止。调用一次 `OpenProject`，记录警告并在测量关闭时打开 `TestSetupOpen`。
- `beginExecution`：确认停止，读取 `TestSetupTree` 与 `UserFileList`。工程根环境须唯一匹配 `Test Environment`。根目录按大小写不敏感检查整批别名；发生冲突时连第一个旧模块也不删。逐一 `TestSetupDelete` 移除旧模块并回读，不能误删环境和普通目录。只追加第一轮动态阶段。
- `runTarget(index)`：拒绝重入、跳号与重复执行。只有本轮成功且通过取消检查才用 `task.addStage` 追加下一轮。每个目标只对应一对开始和结束事件。
- `collectResults` 与始终执行的 `cleanup`：正常发布整批结果，异常先收尾再补发。失败不重启、不回滚已进行的刷写，不将未运行目标计入通过。无法保证进程被强杀或设备失联时仍能完成外部清理。

## 等待与取消

- `ensureStoppedForSetup` 在接管空窗口后、打开任务工程后、清理与配置模块前以及每轮编译前读取 `Running`。编译前的检查放在后台空闲确认之后。仅当结果为 `true` 时发送一次 `Stop`，等待 `Running=false` 和连续两次 `Destroyed`，工程已打开时再等后台空闲，最后复查测量已关闭。若命令被拒、状态无效或测量重新开启，停止后续操作。回包丢失时收尾只核验，不重复发送停止命令。
- 工程打开后先等待空闲，再调用 `TestSetupOpen`。配置前后、编译前后和测量前均检查后台任务和数据库预解析。SDK 的 `BackgroundWaitIdle` 要求单次参数在 (0, 900] 秒内。每次传 10 秒，明确返回仍忙或后台计数非零时继续只读查询，其他错误直接上报。
- WebSocket 一次只发送一条请求，用 `receive(handle, 0)` 在同一连接轮询原响应。暂时没有帧时休眠 20 至 500 毫秒，定期记录等待进度。取消或传输失败时关闭连接，不重发原操作。
- 正常流程不设插件累计等待期限。客户端阶段预算、握手、发送、互斥锁和进程检查仍有独立限制。收尾单次回包和状态轮询保留 120 秒保护。仅在收尾发出 `ExitApplication` 后立即阻塞接收最后一帧（宿主上限 30 秒），避免 DAS 关闭连接时错过回执。断线仍报错，不重发退出命令。

## 单轮成功条件

1. `TestSetupInsertModule` 返回新 ID。`TestModuleConfigure` 绑定一个 `.can` 与一个 DLL，禁止自动创建脚本。
2. 默认逐个调用 `UserFileAdd`，只传 DAS 机器上的绝对路径。省略目录表示用户文件根。`UserFileList` 回读名称、类型、来源路径和存在状态。若整批预检明确返回缺少 `UserFileList` 方法，则提前写任务副本的 `System/Flushfiles/flushfiles.data` 和 `Files`，回读登记并比对暂存文件与副本的 SHA-256。两条路径均在编译后再核对一次。传输、解析、业务或写入失败时禁止切换路径。
3. `BackgroundWaitIdle` 返回空闲后调用 `TestModuleCompile`，检查成功标识、节点和编译产物。`TestModuleSetCaseActive` 全选，`TestModuleCases` 递归统计已启用的叶子；数量必须大于零。`TestSetupSetActive` 仅勾选当前模块并回读验证。
4. `Start` 后确认 `Running`，先查旧进度，再发送一次 `TestModuleControl(name, "start", 300)`。300 秒为 SDK 单次命令确认上限。若服务端明确报告已执行命令的确认超时，只通过 `TestModuleProgress` 查询新的 `RunId`，后续每次轮询均须一致。运行和报告生成分别等待至明确终态。
5. `IsFinal` 只表示结束。必须为 `Passed / Completed`，总数、执行数、通过数与选中数相等，失败为零。即使用例失败，也先尝试收取该轮 `Ready` 报告。报告不可用、路径无效、复制为空或回执不符均不能通过。
6. `Stop` 后确认 `Running=false`，在销毁等待期内连续两次读到 `DeviceExperimentDestroyStatus.State=Destroyed`。不重发已提交的停止命令。收尾重连须再次核对进程身份，不对其他运行标识发送模块停止命令或收取其报告。退出已接管的工具并释放本机互斥锁。

## 产物与验收

- `execution-plan.json` 记录源 URI、暂存别名、工程脚本和组件；每轮 `users-N.json`、`compile-N.json` 与 `reports/<ECU>/` 分开保存，原始报告按目标和文件序号发布。
- `module-results.json` 保存控制器状态和已观察的运行快照；`execution-report.html` 是独立的可读汇总。模块通过但销毁失败时，保留通过快照，控制器阶段仍判失败。`cleanup.json` 单独说明收尾结果。
- 仓库中的 JS 定向测试覆盖输入、清单、会话、传输和原生层契约。`test_bridge.py` 使用真实插件入口、工程适配、会话、RPC 与汇总逻辑；替代宿主、原生进程操作和解包，连接仅限测试进程的随机回环端口。模拟编译只识别示例声明，不验证二进制、签名或真实挂载。
- 现场验收：先核验支持两组接口的 Windows 实例与空窗口识别，再用批准的测试工程确认脚本实际编译、用户文件挂载、设备刷写、实验销毁、原始报告及平台动态阶段。报告生成失败、启动回包丢失或首轮失败时，不得追加下一个控制器。
