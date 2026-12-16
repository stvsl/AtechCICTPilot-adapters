# ATECH BootLoad 离线刷写

插件 ID：`atech_bootload_adapter`。本次实现覆盖离线刷写和客户端进度，GUI 与 TUI
共用执行后端。工具接口按 ATECH BootLoad Tools / CLI **v1.0.0.1** 验证。

## 配置页选择项目

点击刷写项目展开工位快照中的 7 个项目，输入 `chery v03` 可组合筛选。用方向键和回车选择全名，Esc 恢复选择。已有配置中的其他工位项目仍可保留；执行前会重新查询目标工位。CAN / DoIP 单选切换时保留本次输入，只提交当前模式的参数。

驱动支持搜索工位目录快照或直接填写其他目录名。仲裁域和数据域波特率可选预设或输入整数（bit/s）。开启强制 CAN FD 后可填写数据域速率，留空使用项目值；已有独立数据域速率的配置也会显示该项。关闭强制 CAN FD 不会禁止项目自身启用 FD。

DoIP 的实体和广播/组播地址可分段输入，也可在一段中粘贴完整 IPv4。逻辑地址、功能地址与协议版本按十六进制填写，清空恢复项目默认。强制会话和详细日志默认关闭，按需开启。

## 使用步骤

1. 在适配器管理中导入构建生成的 `atech_bootload_adapter-*.cictplugin` 并启用。
2. 在能力的设备属性中选择 `ATECH BootLoad CLI.exe`。设备配置只有这一个文件项。
   保留厂商工具的完整目录，包括 `ATECH BootLoad Tools.exe`、依赖程序集和驱动目录。
   插件以 CLI 所在目录作为工作目录。
3. 修改下面的 CAN 或 DoIP YAML 模板，并压缩成一个真实 ZIP，ZIP 内只放一份
   `.yaml` 或 `.yml` 文件。可以保留目录层级，不要放说明文件或其他配置。
4. 打开离线执行，选择 ATECH BootLoad 能力，填写任务信息和输入，提交任务。
5. 在任务详情的“刷写”阶段查看百分比、状态和日志；任务结束后查看发布产物。

GUI 的 Application 和 Calibration 按文件逐行展示，可一次多选追加、逐行删除或
原地替换，重复文件自动忽略；TUI 在能力页配置 EXE，在离线执行向导中每行填写
一个文件路径，Enter 换行、Tab 切换字段，重复行自动忽略。文件按行顺序传入 CLI，
核对页会列出全部路径。

| 离线输入 | 必选 | 文件要求 |
| --- | --- | --- |
| 配置参数包 `CONFIG_PACKAGE` | 是 | 仅含一份 YAML 的 `.zip` |
| Application `APP_FILE` | 是 | 至少一个固件文件，可多选；支持 `.hex`、`.vbf`、`.s19`、`.mot`、`.sre`、`.mbf`、`.srec` |
| Flash Driver `FLASH_DRIVER` | 否 | `.hex`、`.vbf`、`.s19`、`.mot`、`.sre`、`.mbf`、`.srec` 固件；未选则不传参数 |
| Calibration `CALIBRATION` | 否 | 可多选固件文件，扩展名同 Application；未选则不传参数 |

固件路径来自离线表单，任务执行时转换为本机路径，不能再写入输入 YAML。
支持路径中的中文、空格和括号；参数按独立字符串传给进程，无须自行添加命令行引号。
Application 和 Calibration 每项最多 4096 个文件，不能重复选择同一个文件；
不同目录中的同名文件可以同时选择。任务创建时复制全部文件，源文件后续变化不会
影响本次刷写，任务包导出、重新加载也会保留文件顺序。

多个文件跟在同一个选项后，例如：

```text
--application "app0.vbf" "app1.vbf" --flash-driver "SBL.vbf" --calibration "DATA0.vbf" "DATA1.vbf"
```

`resolved.yaml` 中的 `application`、`calibration` 保存为路径列表；
`flash-driver` 仍为单个路径。更新时须同时更新客户端并重新导入生成的插件包。

## YAML 配置

模板：[CAN](examples/can-download.yaml)、
[DoIP](examples/doip-download.yaml)。第一项是 `mode`，后续字段为 CLI
参数名去掉 `--`，例如 `--project "FLZCU_Chery_E03_V02(RSA4096)"` 对应
`project: "FLZCU_Chery_E03_V02(RSA4096)"`。

配置使用 UTF-8、单文档、平面映射；内部系统全量接受，不再限制配置字节数。
重复键、未知字段、跨模式字段、非法值及 YAML 中的固件路径字段均在启动刷写前报错。

| 字段 | 类型 / 取值 | 默认值 |
| --- | --- | --- |
| `mode` | `can-download` / `doip-download`，必须是第一个字段 | 必填 |
| `project` | CLI `list-projects` 返回的完整项目名称或唯一子串（区分大小写） | 必填 |
| `force`、`verbose` | YAML 布尔值 `true` / `false` | `false` |
| `timeout` | 整数秒，1～2700 | 1800 |
| `stall-timeout` | 整数秒，1～`timeout` | 60 |
| CAN `driver` | 驱动目录名，例如 `PEAK PCAN` | 必填 |
| CAN `channel` | 非负 32 位整数 | 0 |
| CAN `baud` | 正 32 位整数，bit/s | 500000 |
| CAN `fd-baud` | 正 32 位整数，bit/s | 不传，使用 CLI 默认值 |
| CAN `fd` | YAML 布尔值 | `false` |
| DoIP `entity` | IPv4 地址 | 必填 |
| DoIP `source` / `target` | **带引号**的 1～4 位十六进制字符串，可带 `0x` | 省略时使用项目配置 |
| DoIP `target-functional` | 同上 | 不传，使用 CLI 默认值 |
| DoIP `version` | **带引号**的 1～2 位十六进制字符串 | 不传，使用 CLI 默认值 |
| DoIP `multicast` | IPv4 地址 | `"255.255.255.255"` |
| DoIP `route-timeout` | 正 32 位整数，毫秒 | 2000 |

设置 CAN FD 时显式添加 `fd: true`。单独设置 `fd-baud` 不会启用 CAN FD。
布尔值为 `false` 时省略对应参数；CLI 根据参数是否存在启用开关，不能传 `--force=false`。
DoIP 地址必须使用字符串，例如 `target: "0002"`，避免 YAML 将其转换为数字并丢失前导零。

插件先以 30 秒期限执行 `list-projects`，校验项目名称后才启动刷写。
优先匹配完整名称，否则只接受唯一子串；多个候选时停止并列出名称。实际参数和归档均使用全名。
建议固定使用完整名称。升级前如依赖原示例地址，请显式设置 `source: "0E80"`、`target: "0002"`。
刷写阶段预算为 3000 秒；CLI 总超时最大 2700 秒，另加 120 秒作为宿主进程期限，
给准备、连接、归档和退出清理留出余量。CLI 的超时计时从其内部刷写循环开始。
进度停滞由 CLI 自身的 `stall-timeout` 判断，不根据 stdout 静默时间推断。

## 进度与结果

CLI 没有 JSON 进度接口。插件按原始字节拼齐 stdout 的完整行，优先识别 UTF-8，
否则按系统本地代码页解码（中文 Windows 通常为 CP936），再读取进度条的实际百分比。
进度识别只依赖 50 格进度条的结构与末尾百分比，方块或中文标签损坏时也能识别。
重定向输出约每跨过 10% 输出一次，
因此界面以该节奏更新；首次进度输出前显示等待状态。多字节字符、跨块半行、CR/LF
及退出后的末行均支持；完整进度帧没有尾部换行时也立即上报。
stderr 和普通日志中的百分号不参与进度计算，相同百分比不会重复上报。
进度日志统一显示为 `刷写进度：12.0%`，原始方块进度条保留在输出归档中。

修复版插件为 **1.0.1**，使用客户端运行时的 `cli.decodeText()`。
部署时更新客户端，并在适配器管理中导入、启用新插件包；仅替换客户端不会更新
用户仓库中的已安装脚本。核对任务节点记录中的完整包版本与构建识别码。

进程正常退出且退出码为 0 才成功；即使收到 100%，后续非零退出仍显示失败。
退出码 1 表示参数、文件、设备连接或刷写失败；2 表示超时、停滞或停止；64 表示命令错误。
阶段百分比按节点、阶段和清理标识区分，清理阶段不会覆盖刷写阶段的最终进度。
取消、宿主超时和其他异常均会终止并释放进程；清理入口可重复执行。

发布产物位于任务的 `bootload/` 产物目录：

- `resolved.yaml`：应用默认值并注入实际固件路径后的配置。
- `projects-stdout.log`、`projects-stderr.log`、`projects-diagnostic.json`：项目查询记录。
- `flash-stdout.log`、`flash-stderr.log`、`flash-diagnostic.json`：刷写输出和执行诊断。
  所有 `.log` 统一使用 UTF-8，可直接查看中文。
- `projects-stdout.raw`、`projects-stderr.raw`、`flash-stdout.raw`、`flash-stderr.raw`：
  完整保留 CLI 的原始字节，用于核对工具输出编码。
- `*-diagnostic.json` 同时记录实际加载的 `adapterVersion`、进度上报次数
  `progressUpdates` 和最后一次百分比 `lastProgress`。
- `error.json`：参数校验或执行失败的错误信息；取消由阶段状态和进程诊断记录。

日志每秒保存一次，正常退出与清理阶段补齐尾部输出。外部工具及其子进程由宿主管理，
Windows 下还通过 Job Object 在宿主回收时关闭。

## 生成交付文件

```powershell
python tools/package_bootload_examples.py
python tools/compile_plugin.py --source src/adapter/atech_bootload_adapter --out build/delivery/atech-bootload
```

输出目录 `build/delivery/atech-bootload/` 包含 YAML 副本、两个配置 ZIP；
`plugins/` 中为可导入插件。生成文件不提交到源码仓库。
YAML 解析使用随插件打包的 js-yaml 4.1.1（MIT），来源和许可见插件 `scripts/vendor/`。

自动测试使用受控 CLI，不连接车辆或刷写 ECU。真实 CAN / DoIP 工位刷写和 GUI
视觉效果由具备工具依赖与设备的使用者验证。验证记录见 [CLI 调研记录](cli-research.md)。
