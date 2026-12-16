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
      "base_version": "1.4.1",
      "build_number": 5,
      "content_sha256": "b42937313eaf9d3f3f5d62dcfacdecd0a7130616f73ea021559f8662aa7899e9"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 12,
      "content_sha256": "321295bc6fbfc0c5aaff8d8bc3228d98ba6b099a30cc7ce6803369d36348c3d6"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.1",
      "build_number": 5,
      "content_sha256": "788984e1cabc476eedb7f23d4c2327ff31d404d7a803c7c177deef1a34ada48f"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 11,
      "content_sha256": "6b412b934273301bc97809c9737d4f7c2dc87d2e70ec4e4e0b6400b3e83854c3"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 12,
      "content_sha256": "a0952fad8e537354ec397797f3d7dc82860c4a6a42cf7f5cc275ecc31d38293c"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.1",
      "build_number": 10,
      "content_sha256": "56e26e0aa71b45d918fe66fa84732642732ac16aea0d6c8b2652d2d07a90d846"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.4.1",
      "build_number": 5,
      "content_sha256": "a87ccd125bce9329d2b653247c87f88e82429ddb0c73db06a144015f2a062fc0"
    },
    {
      "package_id": "flash_parameter_config",
      "base_version": "1.1.3",
      "build_number": 2,
      "content_sha256": "0a4b02dba70f2c3f609cc295132fd764af1bc0177a18443df46302aa932808f5"
    }
  ]
}
```
