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
      "base_version": "1.0.0",
      "build_number": 25,
      "content_sha256": "3e234ff917b4d4b0dd6f5e974756d8483c6392dafa9537faf269346c897fd551"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 20,
      "content_sha256": "bb24ea4c7c0824a67d3fb82fbe69982aeee55a299497231a06b26dcd6ff473a2"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 21,
      "content_sha256": "1c4c11cf081a3c0eb05a9b42209b1ca3ebdbf35dcd4b2b39bc57348f5ed9668f"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 21,
      "content_sha256": "ab894d5a05f8ec03df79d2d1f7530b443ed02c75222dd4b6bcff8a9cf984ab73"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 29,
      "content_sha256": "4e5485cd127df31e1844a1f00afce4e172580ceda47c0add43e90a26ed15562e"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 24,
      "content_sha256": "caa8a463c4b263821854313971ace65dd17360512ef63e9b8b0d99b938c0eb86"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 21,
      "content_sha256": "2cffe95aa3a08c53bee9ae51b210182ef903131a4acfd87262bbbaca41c8ba33"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 37,
      "content_sha256": "5ce4b68d48e61db3eedaa7cd6be58685f27732f79a512ceba5c0ef36c395e0dc"
    }
  ]
}
```
