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
      "build_number": 6,
      "content_sha256": "9e6b66156958176415151c9da814c85978f7960e83589a46ebcc1af203f1db99"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 13,
      "content_sha256": "2de81767c768bab5d89198efb75ad39b6ca2582c35df0748f74ddaff54bd7c10"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.1",
      "build_number": 6,
      "content_sha256": "7175b710f76b55ea3d445b1f9fc6604e471bcde4a91c211f5a1644e4b06ef545"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 12,
      "content_sha256": "bed9c72582fba3998cb0b17e420118497ce11d6f70cac5c9b6682bb0b54dee69"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 13,
      "content_sha256": "65b59961c72a7c67a42b8d6e81ef3cb661ab9b7646f2a4356608b26367faae8b"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.1",
      "build_number": 11,
      "content_sha256": "498df12dc54b9dde9d406574e122af6f0cd6ee9f8e70c424f6e213981e959dfa"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.4.2",
      "build_number": 1,
      "content_sha256": "8aef1708051e5c11d0f9f7a269ff6d299931d9ec5442029b9eed70f1291f0479"
    },
    {
      "package_id": "flash_parameter_config",
      "base_version": "1.2.1",
      "build_number": 5,
      "content_sha256": "ad7a75aaa148ac76790b0490ebf9febeeb152f8edc7ec21bdf7ee0d46fa18964"
    }
  ]
}
```
