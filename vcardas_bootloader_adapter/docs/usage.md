# VCarDAS 刷写使用说明

## 执行前

1. 在目标 Windows 台架配置 `VCARDAS_EXE`，指向实际使用的 `VCarDAS2.exe`。需要允许启动 Windows PowerShell，并保证 `ws://localhost:8777` 对应这个实例。
2. 确认该 DAS 同时支持工程、配置树、测量、测试模块、报告、实验销毁查询与 `UserFileList` / `UserFileAdd`。只有其中一组接口的版本不能执行完整流程。
3. 手动处理并关闭旧工程，停止测量。可以只保留空白启动页，也可以退出软件。插件不会替你保存或关闭旧工程。任务运行中不要操作同一个实例。
4. 核对脚本、DLL、固件、签名及目标硬件。插件不修改通信地址、诊断流程、安全算法、超时或用例设计，也不代替固件兼容性和签名校验。只使用可信工程。

## 工程 ZIP

平台选择「VCarDAS 刷写工程」（`VCAR_DAS_FLASH_PACKAGE`）及版本；离线选择 ZIP。工程包中须有且只有一个非空 `.das`，`Flash` 与它同级。外层可有工程目录。

```text
Project/
  Vehicle.das
  Flash/
    FL/
      CAPL/Flash.can
      DLL/Boot.dll
    FR/
      CAPL/Flash.can
      DLL/Boot.dll
```

每个控制器的两个目录下各放一个非空的 `.can` 和 `.dll`，原名不限。控制器名区分大小写，使用 1–128 位英文字母、数字、下划线或连字符，首位不能为连字符。不得使用 Windows 设备名或仅大小写不同的名字。工程保留唯一的根环境 `Test Environment`，原有测试模块将在任务副本内清空。

CAPL 应为 UTF-8，在顶层 `variables` 块中各有一个如下声明。示意值可不同，数组十进制长度必须能容纳新名称及结尾空字符。不要用宏、条件编译、续行、重复定义或另行赋值来选择文件。

```c
variables {
  char cfgAppHex[256]    = "App.hex";
  char cfgAppRsa[256]    = "App.rsa";
  char cfgDriverHex[256] = "Driver.hex";
  char cfgDriverRsa[256] = "Driver.rsa";
}
```

插件只替换任务副本中这四个字符串的内容。请预先完成其余参数适配，保证脚本能从工程用户文件根目录按文件名读取。

## 刷写软件包目录

选择包含控制器文件夹的目录，而不是直接选择 `FL`。平台自动按 ZIP 传输，离线直接选目录。仅需要刷写 FL 时，保留 FL 一层，不放 FR。

```text
Software/
  FL/
    01_DriverOrSBL/
      FlashFile/driver.hex
      RSA/driver.rsa
    03_TestVersion_APP/
      FlashFile/app.hex
      RSA/app.rsa
  FR/
    01_DriverOrSBL/
      FlashFile/driver.hex
      RSA/driver.rsa
    03_TestVersion_APP/
      FlashFile/app.hex
      RSA/app.rsa
```

- 每个 `FlashFile` 只放一个非空 HEX，每个 `RSA` 只放一个非空 RSA。原名可包含空格，角色之间及控制器之间可重名。不要上传 CBF、备份版本或分片。可选的 `05_TestVersion_CAL` 不参与本流程。
- 软件包可选工程控制器的子集，名称必须完全一致，执行顺序按名称排序。整批文件及脚本先检查，控制器或文件有歧义时不打开工具。
- FL 的四个用户文件为 `FL_Driver.hex`、`FL_Driver.rsa`、`FL_App.hex`、`FL_App.rsa`。超过 48 字符的控制器使用避让已有名称的短前缀，实际对应关系见执行计划。不要预先在用户文件根目录登记这些同名文件或目录。

## 运行与结果

工程只打开一次。插件检查整批别名冲突，按节点 ID 清理任务副本中的旧测试模块，保留环境与文件夹。刷新到 `刷写 FL（Flash_FL）` 阶段后，插件创建普通 CAPL 模块，绑定脚本和 DLL，登记四个文件并回读，编译后全选可执行用例，只激活本模块。

每个目标启动单独的测量。取得本轮报告、停止测量且连续两次确认实验销毁后，才会出现下一个阶段。编译失败、用例未通过、报告缺失、身份变化、超时或取消都会阻止后续目标。**失败并不保证已发出的设备操作没有生效。** 若收尾异常，先在台架核对当前模块、测量和设备状态，不要直接重跑。

查看任务产物中的 **VCarDAS 刷写执行报告** 和各控制器原始报告。通过、失败、未执行分别显示，未执行不算通过。执行计划、文件登记、编译诊断、结果快照及收尾记录用于定位故障。打开工具前就无法建立目标计划时，以准备阶段错误为准。
