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
      "build_number": 3,
      "content_sha256": "77fe4dc79c4314cc2fe71a4884baf5297a3e56e65acf03f7fd2d12abc496c736"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.0",
      "build_number": 5,
      "content_sha256": "e485fa8ef19a69209804881ba3c7e8e9cac26415df5806fa2935ccac7889c70c"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.3.0",
      "build_number": 4,
      "content_sha256": "5047e472404d03fae541884ed5308f6d2aafb5d47f7840e4deb27b12e1ea0947"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.0",
      "build_number": 12,
      "content_sha256": "b97fe32548d4d89a0eefb8932cc0189453c7c354c559c8da3036b399513c3d91"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.1",
      "build_number": 4,
      "content_sha256": "6e10689849de1635d50c32241304ffd89de9de0bd1ddf06179ccd4db7182696c"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.0",
      "build_number": 5,
      "content_sha256": "be734c4ea171832a526638fa0df9688f4730bd9fd5861c8cc3c314f6a0b981f3"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.1",
      "build_number": 3,
      "content_sha256": "561c8a4aac4ee779910ff0bfcd9b81bcea1cd286541d26bb2bc38921e880b157"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.3.1",
      "build_number": 4,
      "content_sha256": "3cdb8180f75004fcf2a72baf09710beeef5c63f56d19f4992d560f68d16de9b2"
    }
  ]
}
```
