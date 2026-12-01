# 变更记录 - CANoe Flash 适配器

本文件记录本插件对外的行为变更。每次修改插件内容都要在这里追加一条，并确认
`PackageInfo.json` 的 `PackageVersion` 已在本文中出现；`tools/plugin_pack.py` 会校验这一点。

## 1.0.0 - 2026-12-01

### 变更
- 支持按工程生成动态阶段，改用新的 JSON 契约。
- 隔离 Windows JSON 契约工具，修正 CANoe 工作区目录属性。
- 支持发布产物分组并扩展 CANoe 用例配置。
- 补充包图标、节点默认超时与默认失败处理配置。

### 说明
- 首次登记变更记录。更早的历史见插件仓库 `git log -- canoe_flash_adapter`。
