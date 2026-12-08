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
      "build_number": 26,
      "content_sha256": "b57365394e5da10c5453be187d31679a567d067e0fa1ef1765fac8a978176ad0"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 22,
      "content_sha256": "4c53a0d1f364e01b6f8bcf3370e4ee0e04ad317d02324e19b70e48cad9982d5a"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 22,
      "content_sha256": "143aea81e6937e592af7684091acdbcff285a45ac789f7dff87508c2f276c912"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 22,
      "content_sha256": "f2e6c97e1325ae70ad11129c9b501b5cf2c031c5cda93d66b07f382ec0529ab5"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 33,
      "content_sha256": "40a875d8524450b7b236aa836d9eb7aded63d0544fd2245f7bc2db9b0753d7a1"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 25,
      "content_sha256": "26028b0fcbcdfff64b945fce9401332769b15c6fa82f198b50c8808c21d526c2"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 22,
      "content_sha256": "85da42eaccaabffbb0e71c114f857b15876e9fa5f132bb240c2e1d06f99ea651"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 38,
      "content_sha256": "432ee116cd17e4161d1dab43cd92e76c1a4bd632d24e2c17a1337c8c38335b31"
    }
  ]
}
```
