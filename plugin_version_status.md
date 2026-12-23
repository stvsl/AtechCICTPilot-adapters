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
      "base_version": "1.4.2",
      "build_number": 3,
      "content_sha256": "c1a6d6ec14e4940de1367133424cd11f8f46be7f229cf06a92b140ebf222a2c4"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.1",
      "build_number": 4,
      "content_sha256": "3c13e3cc2d424b1b8e02da62dbe7afc7c127d6f529561ccaeda70f3ba5248bc7"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.2",
      "build_number": 3,
      "content_sha256": "27c9f9b79e401358d718ee730a14d222bbf8be074184597aa2ea1a905d684982"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.13",
      "build_number": 2,
      "content_sha256": "f3b54dacd1992a4d10b5ad78e51d92c91c22e3234dafd59268facf15bb17ce17"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.1",
      "build_number": 3,
      "content_sha256": "cbe370d3360dfa67e1bc0ce7421f7792e65a23487c5d3f0c47858cc89c2a0937"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.3-platform",
      "build_number": 5,
      "content_sha256": "284d7b799dbb859ea597697cbd4c891d9d0a1854cec5c0351bfc85273aafc37d"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.4.7",
      "build_number": 3,
      "content_sha256": "5ded8f09434bbf6df6e6a733e24051d42111d0694bef3b272c8b62d44035976b"
    },
    {
      "package_id": "flash_parameter_config",
      "base_version": "1.3.2",
      "build_number": 3,
      "content_sha256": "89ec9b306d5677370d8797ce976b4187f9c0920019fbe5310926055cf6b5c57c"
    }
  ]
}
```
