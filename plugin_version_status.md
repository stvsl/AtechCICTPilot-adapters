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
      "build_number": 10,
      "content_sha256": "6d18e272299b00177d30b7bf8e10b7c80a1b4fc1a0aeb891d31c341792b5e8ee"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 2,
      "content_sha256": "7e7df06b87401c3a244d251f2c8ae7b502f22b0d4b4f019463886807e1f8854e"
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
      "build_number": 2,
      "content_sha256": "c6a025a4d583a2e5d926d05ff7b0ed95ac72a070b526dc7ae54fa6f9a9b9cd57"
    }
  ]
}
```
