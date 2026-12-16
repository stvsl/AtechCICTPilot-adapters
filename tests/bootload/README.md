# BootLoad 插件 UI 示例

本页只编辑宿主当前打开的一份参数，不选择工程包，不连接设备，也不调用 BootLoad CLI。宿主传入 `host.init.selection` 时优先解析其中唯一的 YAML；没有 ZIP 时可读取宿主的单份 `config` 对象（包括工程模式）。两者都没有或配置对象为空时，使用默认值，项目和驱动等必填项由用户填写。已有参数损坏时显示错误，只能取消，不会退回默认值覆盖原包。

「应用」和「确定」都生成新 ZIP，交给宿主处理 `CONFIG_PACKAGE`。新建时成员名为 `bootload.yaml`；已有 ZIP 沿用原成员名。通用开关随表单保存，仅提交当前模式字段；用户清空的可选地址和已关闭的开关不会从旧包恢复。固件由任务提供。

## 本地预览与测试

在插件仓库根目录（含 `atech_bootload_adapter/` 和 `tests/`）执行：

```sh
node --test tests/bootload/demo.test.mjs
python3 -m http.server --bind 127.0.0.1 8080
```

- [模拟宿主](http://127.0.0.1:8080/tests/bootload/mock.html)：直接加载插件的 `ui/index.html`，支持主题切换、应用、确定和取消，不写入真实任务。
- [控件回归](http://127.0.0.1:8080/tests/bootload/controls.html)：检查项目搜索、步进、传输切换、地址清空与换段、校验及模拟应用，成功显示 `PASS`。

只维护 `atech_bootload_adapter/ui/`，直接编辑并打包，无需复制构建。下文运行资源路径均相对此目录。页面沙箱只可访问 `ui/`，若修改业务脚本共享的字段解析或 YAML 资源，需同步核对 `ui/scripts/`；测试检查两侧内容一致。归档测试可用 `PYTHON` 指定 Python 命令。

## 目录与宿主边界

- `lib/auto-ui.js` 与客户端公共组件库同步。业务页只用 `ate-*` 组件；`ate-form` 管理取值和校验，`ate-fieldset` 隔离非当前模式，`ate-combobox` 区分严格选项与自定义输入，`ate-number[spin]` 和 `ate-ipv4` 分别处理步进和地址分段。
- `src/`：页面、参数校验、配置归档及页面宿主接口。
- `src/host-api.mjs`、`src/protocol-transport.mjs`：宿主独占操作栏。包络版本 1，`ui.ready.body.schemaVersion` 为 2。首次 `ui.state` 后宿主可发 `host.action`；页面以同一 id 和 action 交付 `ui.config_archive`，更新状态后以同一 id 回复 `ui.action_result`。校验或生成失败也返回失败结果，允许重试。初始化失败仅发 `ui.init_error`，仍响应宿主关闭检查。
- 测试目录中的 `mock.html` 和 `mock-host.mjs`：通过独立 iframe 和 MessageChannel 预览，不进入交付目录。

插件清单在专用 UI 区块申请 `select_files`、`read_selection`、`save_archive`，与刷写运行脚本的 CLI 权限相互独立。桌面宿主在离线向导中将已选 ZIP 的成员交给页面，校验返回 ZIP 后另存并回填当前字段。工程模式则交给工程表单。每次应用成功更新基线，失败保留修改；保存中不能关闭，收到 `host.closed` 后清理页面并回复 `ui.closed`。
