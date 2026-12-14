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
      "build_number": 5,
      "content_sha256": "6d1882f3fd72d81606508353c92fe29dc9c53f237f145138bc1695f46cf80359"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 7,
      "content_sha256": "3bc8e98142fee92e44040b44eecfd44e5784fd8b59b4d325ad2a0c7fe85485d8"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.0",
      "build_number": 14,
      "content_sha256": "76c09a1d7c31f3f600433c4d56ce083f29bc9d4188051ab3bf22d8914d353924"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 6,
      "content_sha256": "898b634a00c38026900aced85c5886a56b8bb9b4389e36d4c72468eba4c1163f"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 7,
      "content_sha256": "2df05179a15b715fdb4625f93baf57c801b3c4060a801a46d7e2f092b95d30ec"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.1",
      "build_number": 5,
      "content_sha256": "62a1828e16d14981a113161d4be886db8a13184888049356c862f23c51d9951d"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.3.2",
      "build_number": 4,
      "content_sha256": "a2d82d76a43f13b991f5128f074b1d5f98d1b6b3043a6703aca7f6ebc4d5de7c"
    }
  ]
}
```
