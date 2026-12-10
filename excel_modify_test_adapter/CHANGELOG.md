# 变更记录 - ExcelModifyTest 适配器

本文件记录本插件对外的行为变更。每次修改插件内容都要在这里追加一条，并确认
`PackageInfo.json` 的 `PackageVersion` 已在本文中出现；`tools/plugin_pack.py` 会校验这一点。

## 1.0.0 - 2026-12-01

### 变更（2026-12-10 之二，移除规模限制）
- 按用户要求移除工作簿规模上限：输入/输出 16 MiB、展开资源与单部件字节、部件数量上限
  全部删除，大工作簿整本处理。
- 保留结构校验：必须是 Uint8Array、重复部件/不安全部件名、`_xmlsignatures/`、`vbaProject.bin`
  拒绝、DTD/实体拒绝、Excel 坐标 16384×1048576 范围。

### 变更
- 补齐产物槽位声明，改用严格发布接口。
- 补充包图标、节点默认超时与默认失败处理配置。

### 说明
- 首次登记变更记录。更早的历史见插件仓库 `git log -- excel_modify_test_adapter`。
