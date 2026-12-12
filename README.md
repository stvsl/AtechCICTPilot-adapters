# AtechCICTPilot 适配器

本仓库保存 AtechCICTPilot 客户端的内置适配器插件：插件清单、受限 Groovy 工作流、
JavaScript / Python 脚本、随包依赖与插件文档。主程序把本仓库作为 git 子模块挂载在
`src/adapter`，目录名和文件路径与主程序中的 `src/adapter` 完全一致，构建、测试和
文档引用无需改写路径。

- 主程序：[stvsl/AtechCICTPilot](https://github.com/stvsl/AtechCICTPilot)（私有）
- 挂载点：`src/adapter`
- 默认分支：`master`

## 职责边界

本仓库只保存插件自身的内容。插件编译、打包、运行时、工作台与公共契约由主程序维护：

| 能力 | 主程序位置 |
| --- | --- |
| 清单与工作流 C++ 契约 | `src/service/plugin/PluginJson.h` |
| 清单 / 工作流 Schema | `docs/schemas/` |
| 编译与打包工具 | 本仓库 `tools/plugin_pack.py`（唯一实现）；主程序只负责调用与安装 |
| 适配器插件工作台 | `tools/adapter_scaffold/` |
| 插件运行时模块与权限 | `docs/runtime/` |
| 公共开发约定与站点文档 | `docs/development/plugin-development.md` |

## 插件目录

| 插件 | PackageId | 主要用途 |
| --- | --- | --- |
| [ATECH BootLoad](atech_bootload_adapter/README.md) | `atech_bootload_adapter` | 调用厂商 CLI 进行 CAN / DoIP 离线刷写 |
| [CANoe 测试](canoe_test_adapter/README.md) | `canoe_test_adapter` | VTEST / 通信测试、报告生成与发布 |
| [CANoe Flash](canoe_flash_adapter/README.md) | `canoe_flash_adapter` | 调用工程中的刷写模块并验证软件版本 |
| [ExcelModifyTest](excel_modify_test_adapter/README.md) | `ExcelModifyTest` | 验证随包 JavaScript 库定点修改 XLSX |
| [动态阶段测试](dynamic_stage_test_adapter/README.md) | `dynamic_stage_test_plugin` | 验证阶段在运行时逐个创建后继阶段及失败收尾 |
| [Hello World](hello_world_adapter/README.md) | `hello_world_adapter` | 验证多阶段执行、日志、进度、产物与清理 |
| [VCarEA 测试](vcarea_test_adapter/README.md) | `vcarea_test_adapter` | Connector 配置发现、MQTT Plan 执行与报告下载 |
| [VCarDAS BOOT 刷写（开发中）](vcardas_bootloader_adapter/README.md) | `vcardas_bootloader_adapter` | 根据 App/Driver 文件匹配刷写目标并编排测试模块 |

每个插件目录都遵循同一布局，并独立维护 README 和含实际内容的 `docs/`：

```text
<目录>/
├── README.md             插件定位、依赖、快速开始与文档入口
├── CHANGELOG.md          本插件的对外变更记录，每次改动都要追加
├── docs/                 使用契约、工程格式、示例、维护指南与历史调研
├── PackageInfo.json      清单、权限、输入与设备属性
├── StepConfig.groovy     受限 Groovy 工作流源文件
└── scripts/              入口模块、业务脚本与随包依赖
```

目录名与 `PackageId` 可以不同，构建目标使用清单中的 `PackageId`，例如
`excel_modify_test_adapter` 对应 `plugin_ExcelModifyTest`。主程序只会发现同时存在
`PackageInfo.json` 与 `StepConfig.groovy` 的目录，不完整的实验目录会被跳过。

`plugin_version_status.md` 是插件构建轮次的唯一账本：**每个 `PackageId` 只保留一条最新
记录**，写明当前的 `基础版本`、四位轮次与 `content_sha256`，不保存历史轮次。完整版本是
`基础版本_四位轮次`，例如 `1.0.0_0017`；只有内容变化才消耗新轮次，换基础版本时该条从
`0001` 重新计数。账本只回答「这份内容是否已经打过包」。

每个插件目录都必须有 `CHANGELOG.md`，记录对外可见的变更；打包器会强制校验它存在、
非空且包含当前 `PackageVersion`。

## 获取

主程序以子模块方式引用本仓库：

```sh
git clone --recurse-submodules https://github.com/stvsl/AtechCICTPilot.git
# 已有工作区补拉插件
git submodule update --init src/adapter
```

也可以单独克隆本仓库，用于阅读和编辑插件内容：

```sh
git clone https://github.com/stvsl/AtechCICTPilot-adapters.git
```

单独克隆本仓库就能完成构建、打包与验证：打包器 `tools/plugin_pack.py` 只依赖 Python
标准库，不需要主程序的 C++ 工具或 Rust 工具链。

## 构建与验证

```sh
python3 tools/plugin_pack.py build --all              # 打包全部插件
python3 tools/plugin_pack.py build --source hello_world_adapter
python3 tools/plugin_pack.py build --source hello_world_adapter --dry-run
python3 tools/plugin_pack.py verify                    # 账本与已提交产物是否一致
python3 -B tools/test_plugin_pack.py                   # 黄金包与规则回归
node --test tests/hello_world_canoe_test_modules.test.mjs  # hello_world 解析夹具（需 Node 18+）
node --test tests/canoe_test_project_cases.test.mjs       # canoe_test 工程解析夹具（需 Node 22.15+）
node --test tests/canoe_test_hello_world_parity.test.mjs   # 两个适配器解析一致性夹具（需 Node 22.15+）
node --test tests/canoe_test_verdicts.test.mjs             # CANoe Verdict 枚举映射夹具（需 Node 18+）
node --test tests/canoe_test_report_files.test.mjs         # CANoe 报告发现与稳定快照夹具（需 Node 18+）
```

产物只落在 `build/plugins/<PackageId>-<基础版本_四位轮次>.cictplugin`：每个插件在
`build/` 下始终只保留一个最新归档，旧轮次归档在打包成功后删除，展开目录、回执与
构建期临时目录都不落盘（中间物写在系统临时目录，随本次构建清理）。`build/` 不进忽略列表。

主程序侧也调用同一个脚本，因此两侧归档字节一致：Qt 版用
`cmake --build --preset=dev-fast --target plugin_<PackageId>`，RS 版用
`AtechCICTPilot plugin build --source src/adapter/<目录>`。插件的专项测试命令写在各插件文档中。

## 修改流程

1. 修改插件源码，同步在该插件的 `CHANGELOG.md` 追加条目；对外可见的改动要提升
   `PackageInfo.json` 的 `PackageVersion`。
2. 运行 `python3 tools/plugin_pack.py build --all` 重新出包，再用 `verify` 确认账本与产物一致。
3. 在本仓库提交插件源码、`CHANGELOG.md`、`build/` 产物与 `plugin_version_status.md`。
4. 回到主程序提交子模块指针：`git add src/adapter && git commit -m "chore(adapter): 更新适配器子模块"`。

对外可见的改动要提升 `PackageInfo.json` 的 `PackageVersion`（基础版本），打包器会从 0001
重新起算轮次；只改内部实现则保持基础版本，由轮次递增记录。

提交信息沿用主程序的 Conventional Commit 风格（`feat:`、`fix:`、`refactor:`、`chore:` 等），
每次提交只处理一个主题；修改插件行为时同步更新该插件的 README 与 `docs/`。

## 文档

- [插件开发约定](https://github.com/stvsl/AtechCICTPilot/blob/master/docs/development/plugin-development.md)：布局、编译、版本轮次与验证要求。
- [运行时文档](https://github.com/stvsl/AtechCICTPilot/blob/master/docs/runtime/README.md)：脚本可用的模块、权限模型与执行契约。
- [适配器插件工作台](https://github.com/stvsl/AtechCICTPilot/blob/master/tools/adapter_scaffold/README.md)：创建、查看、校验与构建插件。

插件文档引用主程序的公共文档时使用 GitHub 绝对链接，因此在本仓库单页浏览时也能跳转。

## 仓库约定

- 只提交插件源文件；不要提交 `build/` 产物、生成的 `workflow.json` 或 `.cictplugin` 插件包。
- `StepConfig.groovy` 是工作流唯一源文件，生成物由构建产生。
- 真实设备或厂商软件相关的验证边界要写进插件文档，区分受控夹具验证与现场验证。
