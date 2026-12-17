# 刷写参数表配置工具

依次选择厂商、平台和车型，自动载入车型预设。导入 Excel 只回填匹配的非空 DID。执行时发布新版参数表、配置后的原工程副本和变更记录。吉利 1.0 还从原始 APP 生成并单独发布 TamperHW、TamperSW 两份兼容性测试文件。插件不执行设备刷写。详见[使用说明](docs/usage.md)。

- 「本机能力配置 → 配置」中维护全局车型预设，只有自定义参数可以删除或改名。任务中只载入和编辑本次参数。
- 在平台的任务设置中选择 CANoe Test Model 或 Test Unit 工程，单独选择刷写参数配置，点击「选择文件夹」上传本次刷写测试文件夹。
- 作者：Dotrust。新标识 `flash_parameter_config`，替代原吉利专用包。
- 配置与执行共用 `ui/workbook.mjs` 和 `ui/vendor/` 下的便携工作簿模块，依赖版本与许可证随包提供。
- 开发时在当前目录执行插件校验与构建；回归核验见[样例检查脚本](../tests/flash_parameter_config/verify.py)。
