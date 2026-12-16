# 刷写参数表配置工具

按厂商、平台和车型选择参数，导入 Excel 后生成刷写测试工程副本和变更记录。标准执行节点，不执行设备刷写。详见[使用说明](docs/usage.md)。

- 「本机能力配置 → 配置」中维护全局车型预设，任务中只载入和编辑本次参数。
- 作者：Dotrust。新标识 `flash_parameter_config`，替代原吉利专用包。
- 配置与执行共用 `ui/workbook.mjs` 和 `ui/vendor/` 下的便携工作簿模块，依赖版本与许可证随包提供。
- 开发时在当前目录执行插件校验与构建；回归核验见[样例检查脚本](../tests/flash_parameter_config/verify.py)。
