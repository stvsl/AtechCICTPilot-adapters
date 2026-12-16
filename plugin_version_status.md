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
      "build_number": 8,
      "content_sha256": "eeee19e5d70389d203443b47c34ad4490226018fb05095c0eaedc03a9c297167"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 9,
      "content_sha256": "9309b2a2bddc43c2a2f118dbafbdd249a0d22027933557d2eace86d254e44f0c"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.1",
      "build_number": 2,
      "content_sha256": "9e5db64d95d2044ef280d05f80ab8008d4d113f1fca2d0f9613f4183e9ba4164"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 8,
      "content_sha256": "2a5ad7d451226c9dbe53a6af4d5bbbd40de0b12bd0887bd267cdd9e9905d1849"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 9,
      "content_sha256": "8b06dcd10eed7e8bd783d042fbaef054bd6323cd659956b085f5ad3307f6d085"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.1",
      "build_number": 7,
      "content_sha256": "d7b5f5abec1b418c1304a2e8528e1dad339cbdb1c2ba6c27b1af90169211b023"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.3.3",
      "build_number": 2,
      "content_sha256": "f83f8a73a82b5ec04f97eca25dc728bf16eb099102cf1f8cbe759de7e02f21c2"
    }
  ]
}
```
