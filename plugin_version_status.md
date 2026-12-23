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
      "build_number": 3,
      "content_sha256": "ec1846d93360110c4badd201f1113733e2f0421b0415e945c968c0bdd915c7ff"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.2.2",
      "build_number": 2,
      "content_sha256": "f28b0e572a17584f61147973d9edbef29a4ac780801762d70b2cac4bd685eff9"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.3.13",
      "build_number": 1,
      "content_sha256": "c5c861f05083ac53b439953e2693f71650770103431ba01a35829724e08a87d8"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.2.1",
      "build_number": 2,
      "content_sha256": "ecf6a4199928924c0ef2e1c79a4c364c0732d511fab0b009cd1c6cc2fe64ea78"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.3.3-platform",
      "build_number": 4,
      "content_sha256": "ebe4d95b451545703bfa2f324b78ed929c6fa4bb6f0d3fce42bd3dd4084c5980"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.4.7",
      "build_number": 2,
      "content_sha256": "5b981a927b39bb442bc00a3467af96f8cb177e5d5b70d864318524019a804cd6"
    },
    {
      "package_id": "flash_parameter_config",
      "base_version": "1.3.2",
      "build_number": 2,
      "content_sha256": "ab31e6e1fc816ef73c8902cb1a68eb150bece6609a7b2bb45e7896403f6080cf"
    }
  ]
}
```
