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
      "base_version": "1.2.0",
      "build_number": 1,
      "content_sha256": "af0473aac43a5bc08e7b06790f5c7074b94ca697745403a59d5092ff4fd9029e"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 1,
      "content_sha256": "7c437a60173dfd267ac578103fb8a245d6a8500d5c2235673d2e998403247fd8"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.2.0",
      "build_number": 2,
      "content_sha256": "e89042588289fd357a4ee28e559d766f593819d6a3c643dbb0c5d4a813ddb9a5"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.0",
      "build_number": 6,
      "content_sha256": "02d9fc758225ca424f1bf7bedde245a280631a4ea73acff0559eb7812c06c2d2"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.2.0",
      "build_number": 4,
      "content_sha256": "dc783dfd8cd560d8b6a54f3001cccf56eceb771b7b7968453591dfa7cafa0bcb"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 1,
      "content_sha256": "d4ac9e85ca9b4a35ef2bceac9a39655ecffa65fe68326fcdbd8d7a638a6e82b4"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.2.0",
      "build_number": 1,
      "content_sha256": "93abdc9b707deaac8c529f2ae676cac354bf05b9f7d259fa1a1b601006f62b63"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.2.0",
      "build_number": 6,
      "content_sha256": "5bce9713f2b85297e06df2a0f80067707119e4bc343f156314f2ea05600875b2"
    }
  ]
}
```
