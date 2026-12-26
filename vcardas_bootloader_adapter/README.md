# VCarDAS Boot 刷写适配器

选择一份工程 ZIP 和一个软件包文件夹。插件按控制器目录同名匹配，把每个目标的 Driver、App 及各自的签名登记为工程用户文件。每个控制器对应一个动态阶段，使用独立测量。只有本轮通过、收到报告并确认实验已销毁，才追加下一个控制器。

**升级注意：** 工程和软件包都必须有控制器层，单目标也不例外。工程每个控制器只需提供 `CAPL` 与 `DLL`。插件不再调用随包打包工具，也不依赖固定刷写目录。配置树清理范围是任务工程副本中的全部旧测试模块，不限同名模块。

要求 Windows 台架上的 DAS 实例提供测试配置、测量、报告与实验销毁查询接口。支持 SDK 用户文件接口或标准工程的 Flushfiles 登记表。启动前关闭旧工程。忽略 `--unattended` 的版本可按[执行说明](docs/usage.md)在本机授权自动确认启动声明。

- [输入目录、脚本要求与执行说明](docs/usage.md)
- [工作流、SDK 接口和验收边界](docs/implementation.md)
- [早期实例与端口调研](docs/sdk-research.md)
- [清单](PackageInfo.json) · [工作流](StepConfig.groovy) · [入口](scripts/entry.js) · [版本记录](CHANGELOG.md)

## 仓库验证

从插件仓库根目录运行。联调测试还需要主仓库的运行时工具和模拟器依赖。

```sh
node --test tests/vcardas/*.test.mjs
python3 -B tests/vcardas/simulator/test_simulator.py -v
python3 -B tests/vcardas/test_bridge.py -v
python3 -B tools/plugin_pack.py build --source vcardas_bootloader_adapter
python3 -B tools/plugin_pack.py verify
```

测试工具不随发布包分发。模拟联调不代替 Windows 实例、真实编译和台架验收。
