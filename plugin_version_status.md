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
      "package_id": "atech_bootload_adapter",
      "base_version": "1.3.1",
      "build_number": 2,
      "content_sha256": "b814517da1961e0587691eac46493e3a913b33a80d464fe4c1770cd644214b6e"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 4,
      "content_sha256": "cf4ff283ad82ac7b619b52993d943ca5e1ae4b048c59c1462553e040f06b8f8d"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.3.0",
      "build_number": 3,
      "content_sha256": "4c5da50329e83c5fad058515bfac9c48b4b1c2bec010ce6d74dfa024b6a4d47c"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.0",
      "build_number": 11,
      "content_sha256": "022ce2f929ad4a76df2d324dde9da6ffe827111b9d7407d7f45cd70dae39fd09"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 3,
      "content_sha256": "d667354e3af07f5b4b892632d093a8da9e7a71e4a067cd627f71b9420e8ecbfc"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 4,
      "content_sha256": "8bf3b8f208b363c68e97337ddbee1d93f5cff1181278aae158a998a32a083f18"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.1",
      "build_number": 2,
      "content_sha256": "f7e41f5f8d6847b7c422c3d205f2082a524dfe23a63defd24a8a47d1ca23f69c"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.3.1",
      "build_number": 3,
      "content_sha256": "55e3160c3040e843bfb6a45a862df9e6274d1c8518e9597f2a99a5b8581072bf"
    }
  ]
}
```
