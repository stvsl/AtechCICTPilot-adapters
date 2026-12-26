# VCarDAS 刷写流程模拟器

这个测试工具按“旧版工程和测量控制 + 新版用户文件管理”组合接口。它只在本机接收 WebSocket 请求，不连接真实 DAS，不执行 CAPL、DLL、命令脚本，不读写设备。代码在 `tests` 下，不随插件发布。

## 一次跑通 FL、FR

在主仓库根目录执行。使用 Python 3.11 或更高版本，建议在已有隔离环境中安装测试依赖。

```sh
python3 -m pip install -r src/adapter/tests/vcardas/simulator/requirements.txt
python3 -B src/adapter/tests/vcardas/simulator/demo.py
python3 -B src/adapter/tests/vcardas/simulator/test_simulator.py -v
```

演示只连接自己新开的随机回环端口，结束即关闭。每次在 `target/vcardas-sim-YYYYMMDD/demo-*/` 生成一份新的测试副本。控制台打印 `execution.json` 路径和汇总；`ReportPath` 指向每轮带“模拟执行”标识的 HTML。所有输入均为现场合成的占位文本，不要把这些文件用在台架上。临时目录请在当日检查完后清理。

```text
Demo.das
Flash/<ECU>/CAPL/Flash.can
Flash/<ECU>/DLL/Mock.dll
Software/<ECU>/01_DriverOrSBL/{FlashFile/payload.hex,RSA/sidecar.rsa}
Software/<ECU>/03_TestVersion_APP/{FlashFile/payload.hex,RSA/sidecar.rsa}
stage/<ECU>_{Driver,App}.{hex,rsa}
```

示例故意让不同角色、不同 ECU 的原始文件重名。它直接生成已填好四个文件名的脚本副本，并额外校验每项实际登记的源路径。真实插件的工程解析、原脚本修改、平台动态阶段和报告发布不在此示例中。

## 回归正式插件入口

主仓库根目录运行 `python3 -B src/adapter/tests/vcardas/test_bridge.py -v`。需要支持 `registerHooks` 的 Node 和主仓库运行时工具。Python 启动隔离服务，Node 加载正式入口并按追加顺序执行动态阶段，不连接生产端口。这里替代了平台宿主、压缩包解包和 Windows 进程操作；不能代替实机验收。

检查双 ECU 的实际文件来源、脚本改写、结果与报告。覆盖后台持续忙和明确失败、SDK 登记和缺少 `UserFileList` 时的工程副本登记，以及全批重名、文件篡改、编译失败、报告失败、等待销毁时取消和收尾超时、运行标识更换、启动回包丢失、第二轮用例失败。测试自动删除每轮临时目录。

## 单独启动供调试连接

把 `--root` 指向隔离目录（例如上面新建的 `demo-*` 目录，需写出实际路径）。该目录需可写，新报告只写入新建的 `sim-reports-*`。

```sh
python3 -B src/adapter/tests/vcardas/simulator/server.py --root <隔离目录> --port 18777
```

调试客户端连 `ws://127.0.0.1:18777/`。一条文本请求一条响应，无请求 ID。先发 `{"MethodName":"ApplicationStatus","Parameters":[]}` 确认 `Result.FrameworkVersion` 是 `SIMULATED`，再发 `{"MethodName":"OpenProject","Parameters":["Demo.das"],"Options":{"IgnoreWarningDialogs":true}}`。之后按下表操作。`ExitApplication` 或 Ctrl+C 结束服务。

不允许占用真实工具默认端口 8777。调试插件时应在测试宿主注入模拟连接与模拟进程检查，不要把 Python 注册为真实 VCarDAS，也不要绕过生产版的空窗口、进程校验和独占检查。

## 模拟范围和顺序

| 范围 | 远程方法 | 模拟约束 |
| --- | --- | --- |
| 打开与退出 | `ApplicationStatus`、`Running`、`OpenProject`、`ExitApplication` | 每个进程一个工程，断线保留状态；返回真实模拟进程 PID。 |
| 配置树 | `TestSetupOpen`、`TestSetupTree`、`TestSetupDelete`、`TestSetupInsertModule`、`TestSetupSetActive` | 单层 `Test Environment` 带 `Flash_Old`。只支持普通 CAPL 模块。使用实际返回的节点 ID。 |
| 配置和编译 | `TestModuleConfigure`、`BackgroundWaitIdle`、`TestModuleCompile`、`TestModuleSetCaseActive`、`TestModuleCases` | 检查脚本和 DLL 路径，等待后台空闲。只识别 UTF-8 文件中四个 char 文件名变量和单层 testcase 声明，不执行编译。 |
| 用户文件 | `UserFileList`、`UserFileAdd`、`UserFileReload`、`UserFileSync`、`UserFileSyncAll`、`UserFileCreateFolder`、`UserFileRenameFolder`、`UserFileDelete` | 内存模拟登记、同名替换及大小和修改时间。目录改名、删除不操作磁盘。测量时按已挂载模拟，禁止 Sync 和 SyncAll。 |
| 测量和执行 | `Start`、`TestModuleControl`、`TestModuleProgress`、`Stop`、`DeviceExperimentDestroyStatus` | 按模块名启动；只选一个模块、全选用例。每次进度查询推进一项，终态后的查询才给报告。停止后依次返回 Present、Destroyed、Destroyed。 |

单独启动时只检查登记与脚本名称是否匹配，不推断固件真实归属。相对工程路径以 `--root` 为基准；脚本、DLL、源文件相对路径以工程所在目录为基准。使用当前系统路径，不转换跨机器路径。

## 故障演练

```sh
python3 -B src/adapter/tests/vcardas/simulator/demo.py --fault destroy --at Flash_FL
python3 -B src/adapter/tests/vcardas/simulator/demo.py --fault case --at Flash_FR
```

演示和独立服务都接受 `--fault` 与可选的 `--at 模块名`。不指定模块时对所有模块生效。演示遇错返回 1，汇总保留已取得的报告，后续目标记为 `NotRun`。

- `compile`：RPC 成功但编译结果失败；`case`：最后一个用例失败，仍有报告。
- `report`：测试通过但报告生成失败；`destroy`：实验一直未销毁，不允许开启下一轮。
- `run-id`：在第二项时切换运行标识；`drop-start`：启动已经生效但回包前断线。不得重发启动。

真实客户端仍需验证：窗口和进程识别、复杂配置树、文件副本挂载、CAPL 编译和 DLL 绑定、设备动作、报告资源完整性与平台发布。模拟结果不能当成实机结论。
