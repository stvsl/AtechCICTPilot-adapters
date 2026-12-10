# 变更记录 - CANoe 测试适配器

本文件记录本插件对外的行为变更。每次修改插件内容都要在这里追加一条，并确认
`PackageInfo.json` 的 `PackageVersion` 已在本文中出现；`tools/plugin_pack.py` 会校验这一点。

## 1.1.0 - 2026-12-10

### 变更
- 移植 Hello World 的 CANoe 工程解析与离线用例树。
- 用 `TEST_CASE_IDS` 平台用例选择替代旧的 `TEST_CASES` 文件输入。
- CANoe 执行阶段按所选用例启用测试项，并通过 Automation 核对名称。

## 1.0.0 - 2026-12-01

### 变更
- 新增离线用例提供器，可从 CANoe 工程包解析用例树。
- 补齐产物槽位声明，改用严格发布接口。
- 补充包图标、节点默认超时与默认失败处理配置。

### 说明
- 首次登记变更记录。更早的历史见插件仓库 `git log -- canoe_test_adapter`。


\n
\n