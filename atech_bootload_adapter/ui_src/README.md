# BootLoad 插件 UI 示例

本页只编辑宿主当前打开的一份参数，不选择工程包，不连接设备，也不调用 BootLoad CLI。宿主传入 `host.init.selection` 时优先解析其中唯一的 YAML；没有 ZIP 时可读取宿主的单份 `config` 对象（包括工程模式）。两者都没有或配置对象为空时，使用默认值，项目和驱动等必填项由用户填写。已有参数损坏时显示错误，只能取消，不会退回默认值覆盖原包。

「应用」和「确定」都生成新 ZIP，交给宿主处理 `CONFIG_PACKAGE`。新建时成员名为 `bootload.yaml`；编辑已有 ZIP 时沿用原 YAML 成员名和同一传输模式的隐藏字段。切换模式只保留通用隐藏参数 `force` 和 `verbose`。固件等输入不由此页配置。

## 本地预览、构建与测试

在 `atech_bootload_adapter` 目录执行：

```sh
node ui_src/build.mjs
python3 -m http.server --bind 127.0.0.1 --directory ui 8080
```

打开 <http://127.0.0.1:8080/?mock=1>。预览从默认值开始。填写刷写项目和 CAN 驱动，或切换到 DoIP 并填写实体地址，然后点击「应用」；可尝试无效的 IPv4 或过大的进度停滞超时以查看错误反馈。应用成功后可下载示例 ZIP；刷新会还原默认值。「确定」在成功回执后关闭；「取消」不保存，未应用的修改需要确认放弃。不带 `?mock=1` 时页面不会自动回退到模拟宿主。

```sh
node ui_src/build.mjs
node ui_src/build.mjs --check
node --test ui_src/tests/demo.test.mjs
```

构建无依赖安装或打包器，按清单复制静态资产到 `ui/`。包入口固定为 `ui/index.html`，发布前将生成资产与源码一并更新，`--check` 会校验两者字节一致。测试使用 Node 的内置运行器；归档测试另用 Python 标准库验证成员与 CRC（可用 `PYTHON` 指定 Python 命令）。

## 目录与宿主边界

- `lib/`：通过 `components.css` 和 `components.mjs` 接入亮／暗主题、文本框、按钮、复选框，以及 `<boot-panel>`、`<boot-select>`、`<boot-spin>`。`<boot-spin>` 包裹原生数字输入，保留表单值和键盘步进。调用 `installFormValidation(form)` 可将浏览器校验气泡替换为字段旁的错误提示。
- `src/`：页面、参数校验、配置归档及页面宿主接口。
- `src/host-api.mjs`：本示例的宿主适配边界。预留注入 `globalThis.atechBootloadUIHost`（`version: 1`）；`initialize()` 提供 `{packageId, selection?, config?}`，包标识只来自初始化；`stageConfiguration({action, packageId, archive})` 接收新 ZIP 字节并返回 `{accepted: true}` 才代表宿主接受暂存。注入宿主还需实现 `bindLifecycle({onBeforeClose, onDestroy})`、`state({dirty, saving})` 和 `close(reason)`。桌面配置页使用 protocol-transport.mjs，经受限 MessagePort 交付归档。
- `src/mock-host.mjs`：仅在显式回环预览且未注入宿主时加载，从无包状态开始，仅在本地预览提供 ZIP 下载；不请求或授予任何宿主权限。

插件清单在专用 UI 区块申请 `select_files`、`read_selection`、`save_archive`，与刷写运行脚本的 CLI 权限相互独立。桌面宿主在离线向导中将已选 ZIP 的成员交给页面，校验返回 ZIP 后另存并回填当前字段。工程模式则交给工程表单。每次应用成功更新基线，失败保留修改；保存中不能关闭，收到 `host.closed` 后清理页面并回复 `ui.closed`。
