# BootLoad 插件 UI 示例

这是独立的静态配置页面，不连接设备，也不调用 BootLoad CLI。页面选择 `ATECH_FLASH_PARAMETERS_PACKAGE` 类型的工程包并加载其参数；开发模拟只提供两份合成记录，并不读取同名 ZIP。暂存后可下载一个新的**任务配置 ZIP**，内含单份 `bootload.yaml`，沿用执行脚本读取的 `CONFIG_PACKAGE` 归档形状。工程包选择、暂存及下载均不会修改真实任务或工程包。编辑已有 ZIP 会保留原 YAML 成员名和同一传输模式的隐藏字段。切换模式会保留 force 与 verbose。固件等输入不由此页配置。

## 本地预览、构建与测试

在 `atech_bootload_adapter` 目录执行：

```sh
node ui_src/build.mjs
python3 -m http.server --bind 127.0.0.1 --directory ui 8080
```

打开 <http://127.0.0.1:8080/?mock=1>。选择 CAN 或 DoIP 示例，修改参数并点击「应用配置」；可尝试无效的 IPv4 或过大的进度停滞超时以查看错误反馈。应用成功后可下载示例 ZIP；刷新会还原初始数据。不带 `?mock=1` 时页面不会自动回退到模拟宿主。

```sh
node ui_src/build.mjs
node ui_src/build.mjs --check
node --test ui_src/tests/demo.test.mjs
```

构建无依赖安装或打包器，按清单复制静态资产到 `ui/`。包入口固定为 `ui/index.html`，发布前将生成资产与源码一并更新，`--check` 会校验两者字节一致。测试使用 Node 的内置运行器；归档测试另用 Python 标准库验证成员与 CRC（可用 `PYTHON` 指定 Python 命令）。

## 目录与宿主边界

- `lib/`：通过 `components.css` 和 `components.mjs` 接入亮／暗主题、文本框、按钮、复选框，以及 `<boot-panel>`、`<boot-select>`、`<boot-spin>`。`<boot-spin>` 包裹原生数字输入，保留表单值和键盘步进。调用 `installFormValidation(form)` 可将浏览器校验气泡替换为字段旁的错误提示。
- `src/`：页面、参数校验、配置归档及页面宿主接口。
- `src/host-api.mjs`：本示例的宿主适配边界。预留注入 `globalThis.atechBootloadUIHost`（`version: 1`）；`listEngineeringPackages(type)` 提供 `{id, name, filename, configuration}` 记录；`stageConfiguration({engineeringPackageType, packageId, configuration, entries})` 返回 `{accepted: true}` 才代表宿主接受暂存。桌面配置页使用 protocol-transport.mjs，经受限 MessagePort 交付归档。
- `src/mock-host.mjs`：仅在显式回环预览且未注入宿主时加载，内存暂存并提供示例 ZIP 字节；不请求或授予任何宿主权限。

插件清单在专用 UI 区块申请 `select_files`、`read_selection`、`save_archive`，与刷写运行脚本的 CLI 权限相互独立。桌面宿主在离线向导中将已选 ZIP 的成员交给页面，校验返回 ZIP 后另存并回填当前字段。
