# 变更记录 - 动态阶段测试插件

本文件记录本插件对外的行为变更。每次修改插件内容都要在这里追加一条，并确认
`PackageInfo.json` 的 `PackageVersion` 已在本文中出现；`tools/plugin_pack.py` 会校验这一点。

## 1.0.0 - 2026-12-01

### 变更（2026-12-10 之二，移除规模限制）
- 按用户要求删除 STAGE_COUNT/FAIL_AT_STAGE 的 100 与 1000 上限：阶段数不再受限，
  只保留「非负安全整数」与 `failAtStage <= stageCount` 结构校验。

### 变更
- 补齐产物槽位声明，改用严格发布接口。
- 补充包图标、节点默认超时与默认失败处理配置。

### 说明
- 首次登记变更记录。更早的历史见插件仓库 `git log -- dynamic_stage_test_adapter`。
