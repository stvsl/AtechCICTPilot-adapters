# 插件构建版本状态

本文件是插件构建轮次的唯一持久状态，请与插件源码一起审查和保存。
完整版本为 `基础版本_四位轮次`；每个 PackageId + 基础版本从 0001 独立递增，
最大 9999。仅成功打包后更新状态；无变化构建保持版本及本文件字节不变。
不要删除历史或手工重置轮次；损坏状态会使构建明确失败。
以下 JSON 由 `tools/plugin_pack.py` 在跨进程锁内原子更新。

```json
{
  "schema_version": 1,
  "builds": [
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 1,
      "content_sha256": "e384efab52c43dee08acaf7f758d2e817a0ce84ce88e799e687900312379ef09"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 1,
      "content_sha256": "22837f8defc3ff75321cc71e07bb55f11b248a979c2366d71d62e66ea92e56f3"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 1,
      "content_sha256": "7387426c3024798ac85a06f880246986d45a50abf55ff13c3d0db8b734a3a28e"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 1,
      "content_sha256": "667d83ddb10dfc39022254911def3d3d125967fc5c42dc887af0064cac299ca1"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 1,
      "content_sha256": "3f3661736ccf6c080442555c81178249e2fb4c6bd2e1cda0050d5e2be4c4b6f3"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 1,
      "content_sha256": "0f9dc26ddee3c911c2e27761cec34c4b3e5a86b7980c7866740584abbe7a3a75"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 1,
      "content_sha256": "3296f989a954324f548b86d06796e5fa99402df157cf7f44bc0407054249ec7d"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 2,
      "content_sha256": "be69a98f74ba5cf7167dc3ba9465ab75eb4d875907f439849ea382297c41b16c"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 2,
      "content_sha256": "18037499a4cb7cc1facf0e438d20bdf8faebd59749a9076cb90b53c11d6bea34"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 2,
      "content_sha256": "1cf9ab53171e6126b0d2503291e1000f2617f37f2c86f2ae500b1744daa2aac9"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 2,
      "content_sha256": "76afd0c498f22e4c0c2eea404246971f86a87e642caccfad31495c1531272491"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 2,
      "content_sha256": "43b1d2f2bb4c9d8ad4d82dbff800bc031bd20db0d62ffd6d1e1358eb7c5e60ef"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 2,
      "content_sha256": "a655f941066455fea5a6e8bcb25a66c7f18b184a1fc9f9a0c4c14d7c6e13868a"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 2,
      "content_sha256": "74da96a4def825a4fd1cd6fd6d24b537a6b8040a990f96840fc4982ca881dc41"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 3,
      "content_sha256": "69bdda1ea371d26cd5f33f11e03bc918a45b6ae015e6d2140fc6b109f81dc346"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 3,
      "content_sha256": "85dfe07134f52c7d025b4861da1d55ef9f62f6ac6da6f971d76bb1b57219e639"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 3,
      "content_sha256": "1720de3cf001861762acdb80c64925b3fad8b9b2b376e3413e43b2d10ada9c16"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 3,
      "content_sha256": "4b1a51e10516318a796cfd0904da2ac472d91158e2cc7dc24cecabc63f7d0c32"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 3,
      "content_sha256": "dc612fe70b265e704a022c4498299c9d718e1616bc00d8bea19e29035e04af3e"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 3,
      "content_sha256": "25a0536e7bad4aadaa4630065c12d9e32adc784e1471422612a2b0f279fe668e"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 3,
      "content_sha256": "ac23d311111273d0816c6f1dd6043e238cc958d6c6a5e68e6f5b305933e5fc40"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 4,
      "content_sha256": "43ada1507923b7b6010c8c666827d6855fdba9a2aafed181a54eff645f92f1e1"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 4,
      "content_sha256": "ce1d8fe4c01232465a4edcec3c749109d430913fd3ad5b2b38241e0b652c0234"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 4,
      "content_sha256": "a72ba695c48691c58434db76fbd1aff67d9f84a893405c643d554ba9f1e5a1f9"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 4,
      "content_sha256": "9f66483c067ca7dfdbc960a26c47d06e379fe202d7486e05728310d7331c0d9b"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 4,
      "content_sha256": "dca5bab90d4b87ab01dbd1fa41eaba7a72a6d736b8c7f298bed6eb6e08b8cb10"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 4,
      "content_sha256": "b0853b38abdbd50dd29f15d32871db63c784fd82fd99f2dd461b0ce5391d0cfd"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 4,
      "content_sha256": "546c1ad9016070050a94cfd9a06ba0e67f6ba4786fa6b602ddbd281dc67d895b"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 5,
      "content_sha256": "ad511efe7d7a0332da7339baf24eb21ca2351720bd06296d8ccfcce6416672e8"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 5,
      "content_sha256": "9ae716b39f0e6374ad8b7de7d91f01b5cc7e7369f7974c15cec2e2b9003fa223"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 6,
      "content_sha256": "d1400b4a4b569f4615af17fdd3d54319f8313e52de6b4d42dd34379fbf84f472"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 5,
      "content_sha256": "e714a473e3c8c0540be150d8137460668d7529d3c15e35fe33ccd650ba87d6a6"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 6,
      "content_sha256": "8be2b989c109e107ea39cc141edfc47da46ce4b43031ecc83ee68ce2de3e9bb8"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 5,
      "content_sha256": "ebeb39ed6252f6a6e81673e52eb778e322e73b71a5dbf1760a00c443d5aa34f9"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 7,
      "content_sha256": "9e1a125ded486683c4b95c33f2d1b2e0df066d7fcdacc5c5cdc82d2445997249"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 8,
      "content_sha256": "435d58906db77230ffaf839539e9f08768dd409ce3505e0af11e4bd9456ca0d0"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 5,
      "content_sha256": "3727d672d57a6ff17df09d381ade39e3e3742fec41ef48aa0cc6f4c08ca33a53"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 5,
      "content_sha256": "d4af3242b83c88e86ecb809ba4c09bee95143ecf7c7622742c50a34da9a803e5"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 6,
      "content_sha256": "4c895f409a2d09a5551125a92612bea3459d592ae7c28d10441c819e1128a013"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 6,
      "content_sha256": "0b0e5632289c0f0af5a0ed0bb77e272fb5dfa1c570feebaac77cedc90b0f5cc7"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 7,
      "content_sha256": "933138307ee4721930a79d03cef027be2383fd648ceec4a6007b0753baefd210"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 5,
      "content_sha256": "82f3434924bd19541aac462d14d860c19ca0212f0b070f34a071fde51cc4843f"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 6,
      "content_sha256": "708f2a10e868db76b6ccfb6a47526b752273616692e5bc002275edaa675e7e4c"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 6,
      "content_sha256": "9f66483c067ca7dfdbc960a26c47d06e379fe202d7486e05728310d7331c0d9b"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 6,
      "content_sha256": "a72ba695c48691c58434db76fbd1aff67d9f84a893405c643d554ba9f1e5a1f9"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 9,
      "content_sha256": "9e1a125ded486683c4b95c33f2d1b2e0df066d7fcdacc5c5cdc82d2445997249"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 8,
      "content_sha256": "ad511efe7d7a0332da7339baf24eb21ca2351720bd06296d8ccfcce6416672e8"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 7,
      "content_sha256": "ebeb39ed6252f6a6e81673e52eb778e322e73b71a5dbf1760a00c443d5aa34f9"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 7,
      "content_sha256": "e714a473e3c8c0540be150d8137460668d7529d3c15e35fe33ccd650ba87d6a6"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 9,
      "content_sha256": "8be2b989c109e107ea39cc141edfc47da46ce4b43031ecc83ee68ce2de3e9bb8"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 8,
      "content_sha256": "33b459e084d43ea814bfbbde9bf591e4b7130feaded706ac32e240069af98ab0"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 9,
      "content_sha256": "d8e920093ad172deef2921f32650e26e9f0fe43e3e1dc5c40bde97ec14f2e7fe"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 7,
      "content_sha256": "82f3434924bd19541aac462d14d860c19ca0212f0b070f34a071fde51cc4843f"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 7,
      "content_sha256": "6b7bd7ffa39abdcff6072ca914ceca194bf3a143cf1f256bdfd3bd9ed0c18d1d"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 8,
      "content_sha256": "4c895f409a2d09a5551125a92612bea3459d592ae7c28d10441c819e1128a013"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 10,
      "content_sha256": "435d58906db77230ffaf839539e9f08768dd409ce3505e0af11e4bd9456ca0d0"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 7,
      "content_sha256": "d4af3242b83c88e86ecb809ba4c09bee95143ecf7c7622742c50a34da9a803e5"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 10,
      "content_sha256": "f6b68a2ff7b7fa54e4591e5011f3ce5614c5e622f2c16f905e418109f138f3bd"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 10,
      "content_sha256": "933138307ee4721930a79d03cef027be2383fd648ceec4a6007b0753baefd210"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 8,
      "content_sha256": "9f66483c067ca7dfdbc960a26c47d06e379fe202d7486e05728310d7331c0d9b"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 8,
      "content_sha256": "a72ba695c48691c58434db76fbd1aff67d9f84a893405c643d554ba9f1e5a1f9"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 8,
      "content_sha256": "708f2a10e868db76b6ccfb6a47526b752273616692e5bc002275edaa675e7e4c"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 9,
      "content_sha256": "e714a473e3c8c0540be150d8137460668d7529d3c15e35fe33ccd650ba87d6a6"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 11,
      "content_sha256": "9e1a125ded486683c4b95c33f2d1b2e0df066d7fcdacc5c5cdc82d2445997249"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 11,
      "content_sha256": "24a12539a82def19348a8886fb5e4da3d189fbd70644bfefbb2c2611edca8436"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 11,
      "content_sha256": "8be2b989c109e107ea39cc141edfc47da46ce4b43031ecc83ee68ce2de3e9bb8"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 12,
      "content_sha256": "338f04077dc14160736808ea9a48130a7c5f2a6ca15f20ab7bcdc5c8b72ed8a0"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 12,
      "content_sha256": "1bdc69e4225096f3cd5b2a1e95631d3fed36839f3597f6c6f6bd74790d9d9491"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 9,
      "content_sha256": "17afcff00479b6e03053ae0b3b2a05e1fb530b3b7edf0927b12c0420908fb627"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 12,
      "content_sha256": "ab5d2a64b7fb40594acb9b9f34fc46a787fa01b05da795b26fac64058a543b32"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 10,
      "content_sha256": "8ead54321c9fe5dc7b5b4b1dfc33c85cce46fed65f6c259ea267fa9a60423222"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 9,
      "content_sha256": "0a10d15a893f8cef8816a9918c7159f61a700ea87b783ecf41144212bd932070"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 9,
      "content_sha256": "3210a69e3f75fc389fc1cdd0decffe0c106a4f67acefbb25b5ff6a9b24c2aab8"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 10,
      "content_sha256": "499c877d1fa99fd5933694fb943dc8ae23c73b6bd44a9f624fed637a41e1af45"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 11,
      "content_sha256": "a83da5b00446e490449faa7b038977073a1d6bcc90344c48867c974a6a0b9d74"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 13,
      "content_sha256": "253c941d9a5cad4da40ecdf652041462f3f1bdce540dc8463cf6e00f2f1ca1f1"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 13,
      "content_sha256": "e5fe88a93f64fd72053bc2865d774f2753540286b66749a1c19552898024c8e0"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 10,
      "content_sha256": "9cbfba2625ba1ca3fdea216c352a91d24a52b2866e6cc3742af0f8abe86de06f"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 13,
      "content_sha256": "2b55cfb9c7b3f8baaeb467f7429e959c3f55476b42a60cf8a75178de91c8d04a"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 10,
      "content_sha256": "2aec82a7e718a7a0cbbdb6e46a7fbdf842c6f4c0988feb969df1b2ef0c605276"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 1,
      "content_sha256": "7c323de501b860951601909abd0844ff5b16dc3b7c2d0ac0d711d7113c02d00f"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 2,
      "content_sha256": "663fc869ee9f7cb69deed198ed6316369c94c9a98894d6ef8ce23460c22613b8"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 3,
      "content_sha256": "5ecb4a4feccf3d2ec5596153f6bbc40a2b64c8c5a25549aa7c37fc1427b5156a"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 4,
      "content_sha256": "7167a1643576101e7bae4d89995c5a4b6e7b33abe30d7b5da0f46d951e7545b9"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 5,
      "content_sha256": "0242f0165e6ea67d70d96c049e7bab8fda9e7ca36884e0953a68788565ddca06"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 6,
      "content_sha256": "8ee509a6317458286c20a579688f8325a80e2d639793c4666db906e1715ff055"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 7,
      "content_sha256": "cc6877c269e8e4b0d0c2f3410335bca104d1fd9ff3259257ea5df03d0a049146"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 8,
      "content_sha256": "1a9640c9658db3629e85ee99e2f760694a9dc7b7ef888c669ecb8db28f6debd1"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 9,
      "content_sha256": "61856bc81d252b863d37236feb3c73c449b47c92eb76dbe739e437e14d4325ab"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 10,
      "content_sha256": "fe0396585dcfc85614385e5d29ce9d258348a032d054428f0df937d265459cd2"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 11,
      "content_sha256": "cf8091a538c0cb305c33aa846b6dd41fe252263ec8182ff4f6edd685dc4e375f"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 12,
      "content_sha256": "4903c8ec038d4365f55b2a17798f05976b4d757053cd30c399170001695d10a5"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 13,
      "content_sha256": "2a64c0967c939775d303e2451c0efa33f0c62911d2bd1189d4f8f5bccb8f784c"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 14,
      "content_sha256": "0168134b7e47f82428dd7c28ceaa98ebb68dc7ff8c26bad14967c9b1b817b5bd"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 15,
      "content_sha256": "8136d5c93ba1611e670022ff566bd2a8f5fb89b034e39ea60005918eb62adef9"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 16,
      "content_sha256": "f45a1a6526cd739f072246de62724fd199c427fb9eec4dbf7a0ed7e236809c55"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 17,
      "content_sha256": "d61b04976990c0e483ce34c974ae901f3d0db3a25f377ade7ab4f1efe3fa0237"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 18,
      "content_sha256": "72aa12b2d686fbae83a16098bdd59457eec94b81899dc84e24daf124beb91d63"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 19,
      "content_sha256": "31da1ae288f2ca50ef3964e0c12fff8f1694f1d5a29de1a627818c7e79f9a10f"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 20,
      "content_sha256": "2385a582850ce807ec3dcb615ed8c2de998ea30182863ee7a5964d86f8a4bf11"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 21,
      "content_sha256": "720ec06a91b17a5c63d4d5c081bc0698ca9a739a98305c1e877d2b836b4f6165"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 22,
      "content_sha256": "95c16848dc2685d6195e23d1dd17ad43bec8800e9fcadcf2b2a6e11bfa253363"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 23,
      "content_sha256": "41bf5bd9bce18663c4cd43aa687db76b349b905ff3ea0fecc0ac22271c86be7d"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 24,
      "content_sha256": "9be431b3a1bb062ddcf78533300f6de5782b5ff23f899848cf006a322c958774"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 25,
      "content_sha256": "3702f2ded0279573b74f69dc294d1e55c7b0a5a2655161258610dd56c76bd4c4"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 26,
      "content_sha256": "82915fe2beb18d0c8071c2a049a62dcaeff9e62ce3a3e5b9db3f302717a5a664"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 11,
      "content_sha256": "9fe5335c04cadd8920968ab25535b193e99b68bac1c9ff5e3f7c4e1d73496f7a"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 11,
      "content_sha256": "367f29209a2eb0f9ab6c9b9203932c5a3970fa9c8b8716a20be4361423c7964b"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 27,
      "content_sha256": "fef4c3bc03142cb1df184490bbabdd1a9952ba050e296a49cc653776d04694e7"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 14,
      "content_sha256": "435a685e029a76fa7e285e38c446234aefa7c16aa5bf284c9271918fab87c310"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 14,
      "content_sha256": "dedf5112fb3ab27a8a2a389727abc2870e64c12018a2929d2a9049c856c903eb"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 15,
      "content_sha256": "237de6a70cd121ed470e50c5819a92fed4ceb7b9cec14b149f0c8a88ad60fce1"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 16,
      "content_sha256": "2a09ad54a4583a2de5132616044e87610e1d2cfdbc9d316fc6294233b2cacbc1"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 11,
      "content_sha256": "62b3dd641749061cfa737e006ff1f795eb2bfbe95695d6f901c72e2010afbbb4"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 12,
      "content_sha256": "a069663a290858f17bbb16d6a6367c4f9207d7df3828e3d38ec3a2268684a5fa"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 15,
      "content_sha256": "6ca87ebdc64a1abc0aa0a0954d66c9c77c0bae480ac243112966deed58c8b5bb"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 12,
      "content_sha256": "78f96d03077434b99ba4e9c29ff3df04bb3b927a58b2dcde847b916ffd1decab"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 12,
      "content_sha256": "224c6516cc27129030ea9082a13068bed508b3824b33fc8e83a53b86a18d2c5d"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 17,
      "content_sha256": "e80092de32badbc2adf1d1677b8e9ce2cb0630201d4ea0500e64dd1698c24e50"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 28,
      "content_sha256": "414c2eb81230b5e1c8c0a8162836551083d571e35f6f5a0b7e0eb8ce57e0086e"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 14,
      "content_sha256": "48e63ce453c6e34447dc1ba03dcc614ed6a245e3a980b2b2491f8429d616d695"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 16,
      "content_sha256": "b367a3426d0e6885046bf8f68589bf8d77c342a4ab9a98bfcd34353affac9b63"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 12,
      "content_sha256": "bcddf89488e24b5a8c33d6fcd5b799f951765498dd434089930232beda887650"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 13,
      "content_sha256": "9bf8efaa3cfc17531c688eb018bd4e76e4ec1f376e4e5915598a63f35826d058"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 17,
      "content_sha256": "b170d87844056d300661d1751bdb9e001ba8426b9c78ef55c0fcb6078282d71d"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 13,
      "content_sha256": "617e41f1eb8e9f674c51c67afc459d64572efde5208fb8dfb6aeb8dfe429ce1d"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 13,
      "content_sha256": "e6666c9959f8253295db9c73312824f30d321c13c62690b9b00ec7a09460add3"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 18,
      "content_sha256": "996bec98cf1ba4ca1e6bcbf86665ff31ccf0bd24f15e5a9635705fcb1d6b543f"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 29,
      "content_sha256": "89c856c752a73d1c23cc6d3bb5fc917dbe494578f17f5cc9a924d7657bb91f9d"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 15,
      "content_sha256": "ca8860a3b66f92001ddd5d8fca05806309207248c836301b2cb262cdc239d5e7"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 19,
      "content_sha256": "715e03c450bbe48be238cf3f3fcf6d4d0c9c24fa3647a6ff985786609a2103fe"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 16,
      "content_sha256": "cb0ca4821399521469af8a57e1e560feabf485f1b15f699df0bfedab48e6a1f1"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 13,
      "content_sha256": "0b041da6a32836e34ce48b71a00ddbc8f14bec10fd4e33f6db0e7c1a50379005"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 14,
      "content_sha256": "340ec83858f3bb508f71a3005494691cd70819e3e10763ad2dcda307da8fc8dd"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 18,
      "content_sha256": "e84db3d04dfbae9d75c60954d4474b24353e724c729c336f9667ab75adcd0195"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 14,
      "content_sha256": "a6f8e17f5eb88ab11090016a73749bf4e468f464172fda35ec178b4e0cc7f09b"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 14,
      "content_sha256": "2d7d4cc0e72722cdf50fdd77a242f3373e53242c8d54ab2e765f266393d84938"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 20,
      "content_sha256": "ab93903a264405dcf492c21a62391957618f39928aba1eaa7ef4535b17484ab3"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 30,
      "content_sha256": "9d5bf92bbbc3f1fe6a6f1f3d910042a36b37c3bb7732981756ff1fc23039dfad"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 17,
      "content_sha256": "451fd98b7ff2e64567ae8e00d76fa7063641b1740c1ed7122eb8bc22ba1cb14b"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 14,
      "content_sha256": "358cd6b30d576aa0b66854398301f0c3aadb967d211cfee3506f821f5fe1c31f"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 15,
      "content_sha256": "57e39b19fb75f1820e4a20ce5b633536b963aba9f2bcf4716ad60fdc71225e86"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 19,
      "content_sha256": "f67a9ee97eb9c6dec554f80b0ede2f6b82a39005da1dace70a684c625b30666d"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 15,
      "content_sha256": "995aa3cb2d8344979867df690d41647e42d2e64be1a153ed8d018ef2896cc472"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 15,
      "content_sha256": "b5f4dca4546065c031b6671c540d77f7cf1f2b6db277aaa24c339d3f8d691362"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 21,
      "content_sha256": "67cbbc431e3b810cac8c2b5cda3fa51e5ef1ee65e016825320a47d53b6a04a59"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 31,
      "content_sha256": "198a0523eabcb9040a23d769acf7d075bc6cdd8b24399d85ca4166cee513836a"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 18,
      "content_sha256": "b8b163bbbc9c59549f704768da20fd8435b514f0979f4d1e1423ae2be2af002e"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 15,
      "content_sha256": "39f9ffc28027b34a2dbe285e54f18e76471dbbd3cd830f69eb807525cb0bf0b5"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 16,
      "content_sha256": "8190d52f12020dda0b4cbcc23faa35b53348d244aa112dc4be6a3c6e77c49d19"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 20,
      "content_sha256": "212a3ff535879009c80d654692866ebbea8aac73978302c9f28c6cea3bfcfcdc"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 16,
      "content_sha256": "d51e23cbf6f7f86412bcb467e61e368d2ed1e037848a9f0049dc35b7b0c2cdbf"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 16,
      "content_sha256": "c5644da3c760e10caa35db652bb495a699b76eddebc91ea49b17b950354b5a7c"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 22,
      "content_sha256": "c9327cd2e4ef09b9e37c42257d8831c86b3c8753b6b1ce99d17b78946c855f8a"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 32,
      "content_sha256": "1b2ece8828d8ce9311205715f79818bad47d117cac2407944fd42ef392620538"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 19,
      "content_sha256": "9d8757ee22cb211a3ef389f7d5d5ac1612f765b4373a8c71c4485dba25858174"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 16,
      "content_sha256": "35e7844bcb8231c2b972025b383dadded7d0a2225252d685ed09463f3f8d5506"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 17,
      "content_sha256": "765f22ae00f3c0885a74b4ea0a14336634f56e0cbffed3c047b05f96197bcfe4"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 21,
      "content_sha256": "925790e3f69e942ef576fdb7cbd7bdc979c7a5b0de8c207750ec3936bf56cd54"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 17,
      "content_sha256": "79fb0ae6cf92737b16e525395da32ef97fd3501f419c6c2f076607432e264b98"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 17,
      "content_sha256": "b9ce569b5cda2cb7bbe4911d985d935f216f28bd10fb18726090359d990133e0"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 23,
      "content_sha256": "c28db52ed9a8029fa82cc1d7cdd22f6d87d65aed31997d68fc86c258707f0980"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 33,
      "content_sha256": "7932c4e0bf17aa3f2684009c516353a8521bff746e84fd8d757d55fe05a9618c"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 20,
      "content_sha256": "e57d89f7a06b7a3e81f6d3382df455f86d95678a0b9ee3c05f37e5be057ae906"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 17,
      "content_sha256": "fd40dde2ee8ea13a981783839641afba479a3cabbc3f22384d0b84fe424520fe"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 18,
      "content_sha256": "4dd5a9352d90762091b2862fbe3b006d5d986c4b6a2cbb024ccad2c88329ee10"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 22,
      "content_sha256": "d452d001ffafa247b6f558bbf9635e9d4fc745638f5771d8d2eb09a23dc98ee8"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 18,
      "content_sha256": "839763016bb35f87005391d491123d41842a6af6903538f104867ad334440689"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 18,
      "content_sha256": "e48835ec962c7d5464410ddd4a87e6ab5e864ec852732bac7372091c0ad2e508"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 24,
      "content_sha256": "d87f980c1398fff8b23000f77079be8245df68e41b2baf6c2476e3eb827f8549"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 34,
      "content_sha256": "b503b58e38df2d7e7d686d9d0d755d62a2f2beb678b72e692a296ae7c38b8763"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 21,
      "content_sha256": "56df5eae74f7888a1b517f50d2f09170d3a8673834d58b2db7b5a115ac28f142"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 25,
      "content_sha256": "472954f9b4ddeb1038a799e97102f702a42d78efb618c3cac5f4fbb5a6985514"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 26,
      "content_sha256": "d87f980c1398fff8b23000f77079be8245df68e41b2baf6c2476e3eb827f8549"
    },
    {
      "package_id": "atech_bootload_adapter",
      "base_version": "1.0.1",
      "build_number": 18,
      "content_sha256": "22623e91ccec1f487c2e5030123d9730c5beab2d4a442fe9dc8bff4adee46777"
    },
    {
      "package_id": "canoe_flash_adapter",
      "base_version": "1.0.0",
      "build_number": 19,
      "content_sha256": "034027514f8d89ad661f1af41363ab36d048111b1cff51eee1ff978da2b2f604"
    },
    {
      "package_id": "canoe_test_adapter",
      "base_version": "1.0.0",
      "build_number": 23,
      "content_sha256": "c5335ecb877ceb0edbdaf3d3acbe093181c9254bbd863ffb7ecb0ef898618efb"
    },
    {
      "package_id": "dynamic_stage_test_plugin",
      "base_version": "1.0.0",
      "build_number": 19,
      "content_sha256": "fb22a55a8b057aeb30b18d58c6c1e9612bdf8eedbbdde3f0690bbce01fc48529"
    },
    {
      "package_id": "ExcelModifyTest",
      "base_version": "1.0.0",
      "build_number": 19,
      "content_sha256": "9084de4e9dec7c3ff63e04304a46bc585503df37b5ac4977f3c8f5cc7d42a3e3"
    },
    {
      "package_id": "hello_world_adapter",
      "base_version": "1.0.0",
      "build_number": 27,
      "content_sha256": "17e96c3f60abbb8c284bd4d255a06359acc3c947438b98c1336b6dc9cda43140"
    },
    {
      "package_id": "vcardas_bootloader_adapter",
      "base_version": "1.0.0",
      "build_number": 35,
      "content_sha256": "8ce16fe252c3f45278c69015ad42f0fc7d290fd03eb3d3d2a5bc40599d438574"
    },
    {
      "package_id": "vcarea_test_adapter",
      "base_version": "1.0.0",
      "build_number": 22,
      "content_sha256": "8b39da705746058b9522fc4f6dbe43ce83b0177a08b6588f1c1a610ff4da3658"
    }
  ]
}
```
