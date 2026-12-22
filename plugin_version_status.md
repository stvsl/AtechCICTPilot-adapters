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
      "build_number": 2,
      "content_sha256": "fe7e95649fcd98eb0660d72eadd8e25d846fc85ac644c7215a179fa33dc1e839"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.2.1",
      "build_number": 2,
      "content_sha256": "ab2ea1c457a8eccc76f8443ea57dfba3d8427881a288c0b12249abc3d293730e"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.2",
      "build_number": 1,
      "content_sha256": "78d39ce5153dc89c795d15d8680c8b548bcdeb366840a5026c6c85dd9c7c7619"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.11",
      "build_number": 1,
      "content_sha256": "3eb18be7b17fc7b3050329dfbc036a838e5df50362ac8b75dff5a5e0fdbd82de"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.1",
      "build_number": 1,
      "content_sha256": "c16c73241268e90489feabf9f703acb10ad1c2907599fc213f41fec5d2cac671"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.3-platform",
      "build_number": 3,
      "content_sha256": "f8187bb23de584c71854c353ecb75049fbcb588677845de1d4a32894b8ff5c28"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.4.7",
      "build_number": 1,
      "content_sha256": "c895ed5cf7bbaab48af9fdc434505c167531f443b24585837ac8359bd1de8204"
    },
    {
      "package_id": "flash_parameter_config",
      "base_version": "1.3.2",
      "build_number": 1,
      "content_sha256": "b3376adf6e1c19e5fe0694e1f1f451adb28a22a0f11d31655b84e4e5a6b99f3a"
    }
  ]
}
```
