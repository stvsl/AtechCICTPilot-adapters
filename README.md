# AtechCICTPilot 适配器

本仓库保存 AtechCICTPilot 客户端的内置适配器插件：插件清单、受限 Groovy 工作流、
JavaScript / Python 脚本、随包依赖与插件文档。主程序把本仓库作为 git 子模块挂载在
`src/adapter`，目录名和文件路径与主程序中的 `src/adapter` 完全一致，构建、测试和
文档引用无需改写路径。

- 主程序：[stvsl/AtechCICTPilot](https://github.com/stvsl/AtechCICTPilot)（私有）
- 挂载点：`src/adapter`
- 默认分支：`master`

## 职责边界

客户端提供任务生命周期、事件和已授权的操作系统接口。插件负责被测软件的工程、选择、执行、判定、报告与清理。

插件的操作、等待、结果和错误说明使用中文。保留厂商原始消息、错误码、路径、判定值和协议标识，便于与原始日志核对。

## 共享模块与随包 SDK

```js
import {optionalRequirementText} from "@utils/input.js";
import {parseCaseSelectionText} from "@utils/cases.js";
import {loadProjectPlan} from "@sdk/canoe/project_plan.js";
```

| 源码位置 | 适用范围 |
| --- | --- |
| `utils/javascript/input.js` | 可选绑定、只读 URI 和多选值校验 |
| `utils/javascript/cases.js` | V2 目录、叶子 ID、选择解析、执行树裁剪 |
| `utils/javascript/results.js` | 按配置及用例 ID 管理开始和完成事件，汇总明确判定 |
| `utils/javascript/progress.js` | 进度区间和批次比例 |
| `utils/javascript/wait.js` | 取消、暂停、超时和显式重试策略 |
| `sdk/canoe/` | 工程规划、配置解析、Automation 会话和故障诊断 |
| 插件自身目录 | 私有 SDK、DLL、脚本、资源，继续按清单授权 |

直接从插件源码目录构建即可。静态导入和转导出使用上述字面量，工具名、厂商名、模块名限小写英文字母、数字、下划线与短横线，后缀为 `.js`。共享模块之间同样写完整别名。不要用动态拼接、路径转义或跨目录相对引用。开发时插件和共享目录为同级，`@utils` 和 `@sdk` 保留给打包器。独立 Python 工具按这些书写约定识别依赖，Rust 编译器使用 JavaScript 语法树。

打包器递归加入已引用文件，未引用的共享代码不进入包。已发布插件只使用归档内的版本。修改共享代码后，重新构建引用它的插件。复制单个插件源码到新环境开发时需同时提供它所依赖的共享目录。安装、离线扫描和执行只需要完整发布包。新包要求客户端提供 `task.optionalRequirement` 和 `task.scanProgress`。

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

独立发布使用 `tools/plugin_pack.py`。Rust 客户端另有本地编译器，两者分别计入自身工具身份，避免交替使用同一版本账本。调试插桩仅支持可静态分析的函数子集。受限工作台不读取提交目录之外的共享源码。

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
