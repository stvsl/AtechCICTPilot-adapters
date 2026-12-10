# 插件构建版本状态

本文件是插件构建轮次的唯一持久状态，请与插件源码一起审查和保存。
完整版本为 `基础版本_四位轮次`；每个 PackageId 从 0001 独立递增，最大 9999。
只保留每个插件的最新一条记录，不保存历史轮次；换基础版本时该条从 0001 重新计数。
仅成功打包后更新状态；无变化构建保持版本及本文件字节不变。
以下 JSON 由 `tools/plugin_pack.py` 在跨进程锁内原子更新。

```json
{
  "schema_version": 1,
  "builds": [
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.1.3",
      "build_number": 11,
      "content_sha256": "a217a7e41ca3f254feda6ecd7fc86e11b03f18c59db3fd5bb8929bc21a8fc053"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.2",
      "build_number": 3,
      "content_sha256": "84ef4c9b8665ac0ac9c844913a02c2b11e57f2f1fa5e79b3819c923d8c0259cd"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 26,
      "content_sha256": "08976097b99a58a8d70931b8924f2c47eef37449841dc3cc0a1135063000f58b"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 25,
      "content_sha256": "f1095ed821b310c2a6d9bd0dfa8805508fa9a2cdd28144597bcc4d15431cb55d"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 49,
      "content_sha256": "db95819e1f9889f3232f4fb1aeb45caecb603b1155ff403fbd6cfd1e8612c216"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 31,
      "content_sha256": "0eb67f9bfd5461efee5366d2af6888660a19717ef6f62b8a188036802c86a6e0"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 26,
      "content_sha256": "5a689f29dfdbb4a2c85ff0e2a0050146e888b68801cde4f4e4ffb2242f20de3a"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 43,
      "content_sha256": "43896c7a2de981b38299ca21bec63c5ca28fa264c43e4ed5b2857b4536aa3a36"
    }
  ]
}
```
