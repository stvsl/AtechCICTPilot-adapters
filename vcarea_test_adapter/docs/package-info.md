# VCarEA 测试适配器 PackageInfo 说明

本文说明 [PackageInfo.json](../PackageInfo.json) 的任务输入、用例提供器声明与工位属性，
对应当前源码清单：`ManifestVersion = 2`、`PackageId = vcarea_test_adapter`、
`PackageVersion = 1.3.6`。清单只描述插件提供什么能力、需要什么输入和允许调用什么；
具体执行阶段与协议细节见[执行说明](execution.md)。

## 基本信息

| 字段 | 当前值 | 说明 |
| --- | --- | --- |
| `ManifestVersion` | `2` | 插件清单格式版本，不是插件发布版本 |
| `PackageId` | `vcarea_test_adapter` | 插件唯一标识 |
| `NodeType` | `Test` | 测试节点，允许声明 `OfflineCaseProvider` |
| `PackageIcon` | `icons/icon.svg` | 包内图标，仅支持 svg/png/ico 且尺寸不超过 512×512 |
| `DefaultTimeOut` | `3600000` | CT 工作流节点默认超时时间（毫秒） |
| `DefaultFailAction` | `stop` | CT 工作流节点失败时默认行为 |
| `Runtime.Language` | `javascript` | 脚本语言；`OfflineCaseProvider.Script` 必须是包内 `.js`/`.mjs` |
| `CallingRuntime` | `["CLI", "DLLNet", "MQTT"]` | 启动 VCarEA、加载 Connector SDK 与访问 EA MQTT 接口 |

`Permissions` 声明 `CLI`（默认路径 `C:\KunyiSoftwares\VCarEA\VCarEA.exe`，可由
`VCAR_EA_SOFTWARE_PATH` 覆盖）与 `MQTT 3.1.1`；`AllowTerminal = false`，不启用
终端能力。
自检和启动均按 `Id = VCarEA` 对应的单项声明选路。仅当软件路径未填写时使用 `DefaultPath`；填写后即使目标不存在也不改用默认安装。

## 任务输入 RequirementProperty

| `id` | 显示名称 | `type` | 必填 | `platform.type` | 说明 |
| --- | --- | --- | --- | --- | --- |
| `VCAR_EA_PROJECT` | VCarEA 工程 | `project` | 是 | `EngineeringPackage` | 工程目录或 `.zip`，工程内必须且只能包含一个 `.hlt`，并至少包含一个 `.plan` |
| `TEST_PLAN_PATHS` | 测试计划（可选） | `case_selection` | 否 | `CaseSelection` | V2 名称子树指定计划，省略字段执行全部可执行 Plan |
| `VCAR_EA_REPORT_TYPE` | VCarEA 测试报告类型 | `enum_multi` | 是 | `Original` | `html`、`pdf`、`xlsx`、`zip` 至少选择一种 |

`TEST_PLAN_PATHS` 不再声明 `fileExtension`，也不再接受 `.json`/`.txt` 用例文件。
离线表单把选中叶子和祖先目录组成 V2 名称子树 JSON，任务运行时插件通过
`task.requirement("TEST_PLAN_PATHS")` 读取该输入文件并 `JSON.parse`。

## OfflineCaseProvider

```json
"OfflineCaseProvider": {
    "Script": "scripts/offline_cases.js",
    "Function": "provideCases"
}
```

提供器使用基础 `fs` 和 `task.sha256` 能力：通过只读 `input://` 枚举本机目录，ZIP 则先解压到 `temp://`。递归
枚举 `.plan` 并按目录分组返回用例树。未提供工程包或工程内没有 `.plan` 时返回
空 `nodes`；不访问 CLI、COM 或网络。选择树结构与执行筛选规则见
[离线用例选择](execution.md#离线用例选择)。

## 工位属性 OnDeviceProperty

| `id` | 显示名称 | `type` | 必填 | 说明 |
| --- | --- | --- | --- | --- |
| `LOCAL_PROJECT_ROOT` | 本地作业工程文件夹 | `directory` | 否 | `LocalScanDirProperty` 指定的本机扫描根 |
| `VCAR_EA_SOFTWARE_PATH` | VCarEA 软件路径 | `file` | 否 | `.exe` 路径；为空时使用默认安装目录 |
| `VCAR_EA_WORK_DIR` | VCarEA 工作目录 | `directory` | 否 | 旧版字段，当前只记录到执行摘要 |
| `VCAR_EA_DEVICE_CONFIG_PATH` | VCarEA 设备配置路径 | `file` | 否 | 旧版字段，当前只记录到执行摘要 |

EA 接口没有加载工作目录或设备配置 ZIP 的入口，后两项不会被擅自发送给 VCarEA。

## 修改与校验

修改属性 ID 时同步检查工作流、入口脚本、`scripts/vcarea/selection.js` 与本文；
修改选择树结构时同步维护 `scripts/offline_cases.js` 和执行阶段的 Plan 选择规则。
清单结构约束由宿主 `ManifestVersion = 2` 校验，不要为适配清单修改根仓库 Schema。
