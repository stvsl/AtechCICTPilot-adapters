/*
 * 本模块集中保存整个插件固定不变的配置，避免多个阶段分别维护相同的 URI 或限制值。
 * 文件访问必须使用宿主提供的虚拟 URI；不能替换为本机绝对路径。
 */

// 完成工作负载后记录到日志与执行摘要中的固定消息。
export const message = "Hello, World!";

// 输入参数的上限与 PackageInfo.json 中声明的范围一致。
export const maximumTestCaseDurationMs = 60000;

// 批量执行进度最多上报 100 次，避免进度事件数量随工程用例增长。
export const simulatedTestCaseProgressReportLimit = 100;

// 用例明细不再截断：宿主按内部系统口径保留 100 万条，统计始终覆盖实际执行位置。
export const reportedTestCaseDetailLimit = 1000000;

// 工程包解压目标前缀；每次校验追加时间戳，避免复用同一节点里的旧目录。
export const projectExtractionUriPrefix = "workspace://hello-world/project";

// 插件执行数据只写入当前节点私有的工作区。
export const workspaceDirectoryUri = "workspace://hello-world";
export const workspaceContextUri = workspaceDirectoryUri + "/context.json";
export const workspaceSummaryUri = workspaceDirectoryUri + "/execution.json";
export const cleanupMarkerUri = workspaceDirectoryUri + "/cleanup.json";

/*
 * 模拟测试报告：直接使用随包发布的 CANoe 报告文件，作为本插件的产物。
 * 文件放在插件包的 reports/ 目录，发布阶段复制到产物区并登记到对应槽位。
 */
export const packagedReportDirectoryUri = "plugin://reports";
export const packagedReports = [
    {
        slot: "REPORT_HTML",
        file: "Platform_CAN(FD)_Genral(18)-report.html",
        mediaType: "text/html"
    },
    {
        slot: "REPORT_PDF",
        file: "Platform_CAN(FD)_Genral(18)-report.pdf",
        mediaType: "application/pdf"
    },
    {
        slot: "REPORT_XML",
        file: "Platform_CAN(FD)_Genral(18)-report.xml",
        mediaType: "application/xml"
    }
];
