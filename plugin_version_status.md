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
      "build_number": 24,
      "content_sha256": "431f49d0a2af2ad9f54f7e58e66b39dc8f4fca8761f435e5239e0c2739342b7c"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 19,
      "content_sha256": "da852d7061d2ab1ac6e2af05793747e2c778b3981377bd7482174b942ff70dd3"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 20,
      "content_sha256": "f88db88e2030523fb0e9ea1733469392566e545c77eff80c017340efc2d5b3cd"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 20,
      "content_sha256": "7df53fbc5b2b9e1d731b2d351fde239a61e6f8bb9a298582681ac854e317e314"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 28,
      "content_sha256": "dfbf9a03eb0927665a4975cef5fd25fce58285a72ee1308d7d0a843782958859"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 23,
      "content_sha256": "aa3f50c0424640b924b1d4c2d40cd178ee0febceed81cd244f2850d4e3aedbc4"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 20,
      "content_sha256": "7cced33f023c1b6a37a7007d249152d9441119be10d3184a8a80794327fddcca"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 36,
      "content_sha256": "99847230b7772c523628131cf51211ed0768786b8acff9495ee4dfdb2742c355"
    }
  ]
}
```
