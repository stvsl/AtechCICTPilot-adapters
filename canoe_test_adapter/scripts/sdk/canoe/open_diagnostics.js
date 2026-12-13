const serverFaults = new Set(["0x80010105", "0x80010108", "0x800706ba", "0x800706be"]);

function field(record, name, index) {
    const named = record.data.find((item) => item.name === name);
    const positional = record.data[index];
    return String(named?.value ?? (positional?.name ? "" : positional?.value) ?? "").trim();
}

function filename(value) {
    return String(value).split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, "").slice(0, 160);
}

function reportId(value) {
    return /^\{?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\}?$/i.test(value)
        ? value.replace(/[{}]/g, "").toLowerCase() : "";
}

function exception(value) {
    const code = /^(?:0x)?([0-9a-f]{8})$/i.exec(value);
    return code ? "异常码=0x" + code[1] : "";
}

export function matchingEvents(records, pid) {
    const matches = [];
    const reports = new Set();
    const application = (value) => /^CANoe(?:32|64)?\.exe$/i.test(filename(value));
    const add = (record, ...details) => matches.push([record.time, record.provider, "事件 " + record.id,
        ...details.filter(Boolean)].join(" · "));
    for (const r of records) {
        if (r.provider === "Application Error" && r.id === "1000"
                && application(field(r, "AppName", 0)) && Number(field(r, "ProcessId", 8)) === pid) {
            const module = filename(field(r, "ModuleName", 3));
            add(r, module && "故障模块=" + module, exception(field(r, "ExceptionCode", 6)));
            const id = reportId(field(r, "IntegratorReportId", 12));
            if (id) reports.add(id);
        } else if (r.provider === "Application Hang" && r.id === "1002"
                && application(field(r, "AppName", 0)) && Number(field(r, "ProcessId", 2)) === pid) {
            add(r);
            const id = reportId(field(r, "ReportId", 6));
            if (id) reports.add(id);
        } else if (r.provider === ".NET Runtime" && r.id === "1026" && Number(r.processId) === pid) {
            const message = field(r, "", 0);
            const app = /^(?:Application|应用程序)\s*[:：]\s*(.+)$/im.exec(message);
            if (app && application(app[1].trim())) {
                const kind = /^(?:Exception Info|异常信息)\s*[:：]\s*([\w.]+)/im.exec(message);
                add(r, kind && "异常=" + kind[1]);
            }
        }
    }
    // WER 的系统 PID 属于报告进程，只按前面已核实的故障报告 ID 关联。
    for (const r of records) {
        if (r.provider === "Windows Error Reporting" && r.id === "1001"
                && application(field(r, "P1", 5)) && reports.has(reportId(field(r, "ReportId", 19)))) {
            const kind = field(r, "EventName", 2);
            const crash = kind.toUpperCase() === "APPCRASH";
            const module = crash && filename(field(r, "P4", 8));
            add(r, /^[\w-]{1,64}$/.test(kind) && kind, module && "故障模块=" + module,
                crash && exception(field(r, "P7", 11)));
        }
    }
    return matches;
}

export async function openFaultDiagnostic(error, cfg, version, processId, startedAt, cli, task) {
    const code = String(error?.details?.hresult || "").toLowerCase();
    if (error?.code !== "COM_ERROR" || !serverFaults.has(code)
            || String(error.details.member).toLowerCase() !== "open") return "";
    const prefix = "CANoe " + version + " · " + filename(cfg) + " · Application.Open (" + code + ")";
    const pid = Number(processId);
    if (!Number.isSafeInteger(pid) || pid <= 0) return prefix + " · 未取得实例 PID，无法关联 Windows 事件";
    const label = prefix + " · PID=" + pid;
    try {
        // 给 Windows 错误报告留出落盘时间，每次 Open 故障只发起一次有界读取。
        task.sleep(2000);
        const interval = Math.min(300000, Math.max(1, task.monotonicMs() - startedAt + 1500));
        const response = cli.readSystemEvents("Application", interval);
        const rows = matchingEvents(response.records, pid);
        const summary = rows.length ? rows.slice(0, 6).join("\n") : "未查到与此进程匹配的事件";
        return label + " · Windows Application（最近 " + Math.ceil(interval / 1000) + " 秒） · " + summary
            + (rows.length > 6 || response.truncated ? "（查询或显示已达上限）" : "");
    } catch (e) {
        return label + " · 读取 Windows Application 日志失败：" + (e.message || String(e));
    }
}
