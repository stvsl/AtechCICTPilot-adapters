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
      "base_version": "1.4.0",
      "build_number": 1,
      "content_sha256": "7b693959e4062a9c80aa12190a5470974d008e1f1dc76ef2caaa6dee2cd15025"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 10,
      "content_sha256": "9b54b74d259193d523d37690d6d7a32c7207a36a05e4bb813c6758c672de4dd2"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.1",
      "build_number": 3,
      "content_sha256": "536c1d4e4a87df21b0c5b6560c72efd30aed8f3a8ae596a728214499abe7b908"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 9,
      "content_sha256": "12971abdc1bf724f6bdd324ef51b9928ffd4b78bece2a85f41308aa18172cce6"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 10,
      "content_sha256": "f89614cb05b85f504c0b326e13a81ed9eab7e3f3c85ac3a1a9f6f1358f8e5049"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.1",
      "build_number": 8,
      "content_sha256": "e230e7a5b5588dedf8d414096156d11507e961201c4ab3f22441cbb2daa303b2"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.4.1",
      "build_number": 3,
      "content_sha256": "a9afdae02c98d5b369348bdd515344b30ca5d673e09e71a97319fa1e8a6dfa46"
    }
  ]
}
```
