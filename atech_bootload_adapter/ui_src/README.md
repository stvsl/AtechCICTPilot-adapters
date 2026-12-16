# BootLoad 插件 UI 示例

本页只编辑宿主当前打开的一份参数，不选择工程包，不连接设备，也不调用 BootLoad CLI。宿主传入 `host.init.selection` 时优先解析其中唯一的 YAML；没有 ZIP 时可读取宿主的单份 `config` 对象（包括工程模式）。两者都没有或配置对象为空时，使用默认值，项目和驱动等必填项由用户填写。已有参数损坏时显示错误，只能取消，不会退回默认值覆盖原包。

「应用」和「确定」都生成新 ZIP，交给宿主处理 `CONFIG_PACKAGE`。新建时成员名为 `bootload.yaml`；编辑已有 ZIP 时沿用原 YAML 成员名和同一传输模式的隐藏字段。切换模式只保留通用隐藏参数 `force` 和 `verbose`。固件等输入不由此页配置。

## 本地预览、构建与测试

在 `atech_bootload_adapter` 目录执行：

```sh
node ui_src/build.mjs
python3 -m http.server --bind 127.0.0.1 8080
```

打开 <http://127.0.0.1:8080/ui_src/mock.html>，在独立模拟宿主内预览交付页面。填写项目和 CAN 驱动，或切换到 DoIP 并填写实体地址。模拟宿主只校验归档交接，不写文件；「应用」更新基线，「确定」成功后关闭，「取消」对未应用修改询问是否放弃。刷新还原默认值。

模拟宿主按系统主题初始化，勾选或取消「深色主题」可在编辑中切换。桌面自动提供样式；平台及预览通过通信模块加载同一份 `lib/auto-ui.js`。业务页面不判断明暗、不监听换肤、不维护颜色表，切换主题不重置表单。

```sh
node ui_src/build.mjs
node ui_src/build.mjs --check
node --test ui_src/tests/demo.test.mjs
```

构建无依赖安装或打包器，按清单复制静态资产到 `ui/`。包入口固定为 `ui/index.html`，发布前将生成资产与源码一并更新，`--check` 会校验两者字节一致。测试使用 Node 的内置运行器；归档测试另用 Python 标准库验证成员与 CRC（可用 `PYTHON` 指定 Python 命令）。

## 目录与宿主边界

- `lib/`：原生控件使用统一自动样式。保留 `<boot-panel>` 的动态标题、`<boot-select>` 的键盘和定位、`<boot-spin>` 的步进操作；这些定制控件按需引用公共语义色。`installFormValidation(form)` 将浏览器校验气泡替换为字段旁的错误提示。
- `src/`：页面、参数校验、配置归档及页面宿主接口。
- `src/host-api.mjs`、`src/protocol-transport.mjs`：宿主独占操作栏。包络版本 1，`ui.ready.body.schemaVersion` 为 2。首次 `ui.state` 后宿主可发 `host.action`；页面以同一 id 和 action 交付 `ui.config_archive`，更新状态后以同一 id 回复 `ui.action_result`。校验或生成失败也返回失败结果，允许重试。初始化失败仅发 `ui.init_error`，仍响应宿主关闭检查。
- `mock.html` 和 `src/mock-host.mjs`：通过独立 iframe 和 MessageChannel 预览，不进入交付目录。

插件清单在专用 UI 区块申请 `select_files`、`read_selection`、`save_archive`，与刷写运行脚本的 CLI 权限相互独立。桌面宿主在离线向导中将已选 ZIP 的成员交给页面，校验返回 ZIP 后另存并回填当前字段。工程模式则交给工程表单。每次应用成功更新基线，失败保留修改；保存中不能关闭，收到 `host.closed` 后清理页面并回复 `ui.closed`。
