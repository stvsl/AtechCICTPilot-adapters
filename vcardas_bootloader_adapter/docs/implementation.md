# VCarDAS 插件实现与验收

同一连接以原版工程和测试模块 API 为基础，补充用户文件接口。运行时直接发送 WebSocket RPC，不需要在台架安装 Python SDK。补丁包没有列出的旧接口并不视为删除；目标软件仍须实测支持这组组合接口。

## 工作流与隔离

- `prepare`：工程解至 `workspace://project`，平台软件 ZIP 解至 `workspace://software`，离线软件目录只读。按控制器名称建立计划并发布用例树。先校验全部 CAPL，再复制四项到 `workspace://stage`，禁止覆盖。保留 BOM、换行、注释和非目标代码。只在任务副本内简化测试配置布局。
- `openTool`：本机任务用全局互斥锁串行控制同一端口。不修改共享配置。核验进程 PID、EXE 路径、启动时间、测量已停止和空窗口证据。未运行时才以 `--unattended` 启动。确认空窗口后取得控制权，调用一次 `OpenProject`，记录警告并打开 `TestSetupOpen`。
- `beginExecution`：确认停止，读取 `TestSetupTree` 与 `UserFileList`。工程根环境须唯一匹配 `Test Environment`。根目录按大小写不敏感检查整批别名；发生冲突时连第一个旧模块也不删。逐一 `TestSetupDelete` 移除旧模块并回读，不能误删环境和普通目录。只追加第一轮动态阶段。
- `runTarget(index)`：拒绝重入、跳号与重复执行。只有本轮成功且通过取消检查才用 `task.addStage` 追加下一轮。每个目标只对应一对开始和结束事件。
- `collectResults` 与始终执行的 `cleanup`：正常发布整批结果，异常先收尾再补发。失败不重启、不回滚已进行的刷写，不将未运行目标计入通过。无法保证进程被强杀或设备失联时仍能完成外部清理。

## 单轮成功条件

1. `TestSetupInsertModule` 返回新 ID。`TestModuleConfigure` 绑定一个 `.can` 与一个 DLL，禁止自动创建脚本。
2. 对四个暂存文件逐个调用 `UserFileAdd`，只传 DAS 机器上的绝对路径。省略目录表示用户文件根；源文件保留至本次任务结束。`UserFileList` 回读名称、文件类型、来源路径和存在状态，编译后再核对一次。不使用全局同步，不覆盖或清理无关登记。
3. `BackgroundWaitIdle` 返回空闲后调用 `TestModuleCompile`，检查成功标识、节点和编译产物。`TestModuleSetCaseActive` 全选，`TestModuleCases` 递归统计已启用的叶子；数量必须大于零。`TestSetupSetActive` 仅勾选当前模块并回读验证。
4. `Start` 后确认 `Running`，先查旧进度，再发送一次 `TestModuleControl(name, "start", 20)`。`TestModuleProgress` 必须给出新的 `RunId`，后续每次轮询均须一致。等待结束最多 30 分钟，再独立等报告 60 秒。
5. `IsFinal` 只表示结束。必须为 `Passed / Completed`，总数、执行数、通过数与选中数相等，失败为零。即使用例失败，也先尝试收取该轮 `Ready` 报告。报告不可用、路径无效、复制为空或回执不符均不能通过。
6. `Stop` 后确认 `Running=false`，在销毁等待期内连续两次读到 `DeviceExperimentDestroyStatus.State=Destroyed`。不重发已提交的停止命令。收尾重连须再次核对进程身份，不对其他运行标识发送模块停止命令或收取其报告。退出已接管的工具并释放本机互斥锁。

## 产物与验收

- `execution-plan.json` 记录源 URI、暂存别名、工程脚本和组件；每轮 `users-N.json`、`compile-N.json` 与 `reports/<ECU>/` 分开保存，原始报告按目标和文件序号发布。
- `module-results.json` 保存控制器状态和已观察的运行快照；`execution-report.html` 是独立的可读汇总。模块通过但销毁失败时，保留通过快照，控制器阶段仍判失败。`cleanup.json` 单独说明收尾结果。
- 仓库中的 JS 定向测试覆盖输入、清单、会话、传输和原生层契约。`test_bridge.py` 使用真实插件入口、工程适配、会话、RPC 与汇总逻辑；替代宿主、原生进程操作和解包，连接仅限测试进程的随机回环端口。模拟编译只识别示例声明，不验证二进制、签名或真实挂载。
- 现场验收：先核验支持两组接口的 Windows 实例与空窗口识别，再用批准的测试工程确认脚本实际编译、用户文件挂载、设备刷写、实验销毁、原始报告及平台动态阶段。报告生成失败、启动回包丢失或首轮失败时，不得追加下一个控制器。
