// 汇总仅使用任务实际取得的结果，未启动的 ECU 不计入失败或通过。
function html(value) {
    return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function executionReport(plan, totals, results) {
    const remaining = totals.total - totals.passed - totals.failed;
    const labels = {passed: "通过", failed: "失败", none: "未执行"};
    const rows = totals.cases.map((item, index) => {
        const row = results.get(item.caseId);
        const snapshot = row && (row.cleanupSnapshot || row.snapshot);
        const counts = snapshot ? `${snapshot.Passed} / ${snapshot.Total}` : "—";
        const source = plan.targets[index];
        const files = source.files.map((file) => `<li>${html(file.sourceUri)} → <b>${html(file.name)}</b></li>`).join("");
        const report = row && row.reportCollected ? "已收取" : "未收取";
        return `<tr><th>${html(source.moduleName)}</th><td class="${item.result}">${labels[item.result]}</td>`
            + `<td>${html(counts)}</td><td>${(item.durationMs / 1000).toFixed(1)} s</td><td>${report}</td>`
            + `<td>${html(item.message)}</td></tr>`
            + `<tr><td colspan="6"><details><summary>文件映射与运行标识 · ${html(item.caseId)}</summary>`
            + `<p>RunId：${html(snapshot && snapshot.RunId || "—")}</p><ul>${files}</ul></details></td></tr>`;
    }).join("");
    return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">`
        + `<meta name="viewport" content="width=device-width,initial-scale=1"><title>VCarDAS 刷写执行报告</title>`
        + `<style>body{font:15px/1.6 system-ui;color:#243349;max-width:1120px;margin:4% auto;padding:0 20px}`
        + `table{width:100%;border-collapse:collapse;text-align:left}td,th{padding:10px;border-bottom:1px solid #dce4ec}`
        + `thead{background:#edf3f9}td:last-child{overflow-wrap:anywhere}summary{cursor:pointer;color:#265a92}`
        + `.passed{color:#03714b}.failed{color:#bb3426}.none{color:#687788}main{overflow:auto}</style>`
        + `<h1>VCarDAS 刷写执行报告</h1><p>共 ${totals.total} 个控制器 · 通过 ${totals.passed}`
        + ` · 失败 ${totals.failed} · 未执行 ${remaining}</p><main><table><thead><tr><th>模块</th><th>阶段结果</th>`
        + `<th>通过 / 总用例</th><th>耗时</th><th>原始报告</th><th>说明</th></tr></thead><tbody>${rows}</tbody>`
        + `</table></main><p>各控制器的原始报告见任务产物。阶段结果还包括报告收取和测量销毁确认。</p></html>`;
}
