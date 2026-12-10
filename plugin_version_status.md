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
      "base_version": "2.0.0",
      "build_number": 4,
      "content_sha256": "6e2317add96f6ee13972eb42c8f6ea8d35c4d55c6657d4a8603a6be3f77d3894"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 23,
      "content_sha256": "f4dbf54e4a62aa33897a15a7c9c71cd300491445f0bc9ea7bd5ebbb015a4399a"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 23,
      "content_sha256": "5c5f58ae9603bc6e93d3a2651573ad5324fe79f5b7d051602e3450c4a2d6f9f0"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 23,
      "content_sha256": "f1095ed821b310c2a6d9bd0dfa8805508fa9a2cdd28144597bcc4d15431cb55d"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 35,
      "content_sha256": "c5d17a2bab85fad39fc6b7329458a9f418c81863341d83f2185c6af6ba3d333b"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 26,
      "content_sha256": "7dc590c84033cc4ffe76f76016ca6e00091393db6358e00490c9c1e76c64a63b"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 23,
      "content_sha256": "fdad95a26455ec7ad2869f2d138d29f5c811f699262ae2f778481702ffec33be"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 39,
      "content_sha256": "0a5523bed0ae152a834b0251dcd36ea61176d4aea6d32fb21e39ecd427362451"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.1.0",
      "build_number": 1,
      "content_sha256": "7a65190716ffdd0cac43654618b72f9899037f3c0ed272513547beadb0053a09"
    }
  ]
}
```
