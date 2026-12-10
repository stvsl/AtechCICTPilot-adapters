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
      "base_version": "1.1.2",
      "build_number": 1,
      "content_sha256": "77c97076ae53bde4786df4c8bb5f1bbf17d5ccf66ad8412e673e35a0128bb281"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.2",
      "build_number": 1,
      "content_sha256": "0a33d9111b2b0777c9715bb6f4029e28094b72f8749e2dd91600db7d57988759"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 24,
      "content_sha256": "b710fe91aa0ea96bb9766adaff5b3e974853dab488f5a6033d0890133a737541"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 24,
      "content_sha256": "efc099bdb05965aae559d31882579b60995412fa862553bf337b7cc59a9fdffa"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 36,
      "content_sha256": "a6cdec3d2dbdb9e32ef427e23f83781f0ca64bfad146f40fe95bc68994225a79"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 27,
      "content_sha256": "7fa7ce669f0d740657d93682ac6c7103fbc5d2f0d33ab23813a3b73cdaf1442a"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 24,
      "content_sha256": "eab4a439bd2f79ed07fbcaa10f5dab49e47ebbaa0f1c600cb12f7e6d09833509"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 40,
      "content_sha256": "189759de67d87488ae28d7e34459911c7b2fefbca0a50a6fba797ea6d8f161da"
    }
  ]
}
```
