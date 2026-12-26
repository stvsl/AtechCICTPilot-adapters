import * as task from "@atech/task";
import * as taskCase from "@atech/task/case";
import * as fs from "@atech/fs";
import * as cli from "@atech/cli";

import {createExecutionPlan, prepareTestSetupLayout, prepareUserFiles, softwareRoot} from "./vcardas/project.js";
import {NativeTools} from "./vcardas/native.js";
import {registerProjectFiles} from "./vcardas/project_files.js";
import {VcardasSession} from "./vcardas/session.js";
import {executionReport} from "./vcardas/report.js";

let plan = null;
let native = null;
let session = null;
let current = null;
let phase = "initial";
let failure = "";
const published = new Set();
let nextIndex = 0;
const results = new Map();

// 即使宿主在失败后仍调用后面的固定阶段，也不能接管软件或更改工程。
function transition(expected, next, operation) {
    if (phase !== expected) { throw new Error(failure || `不能从 ${phase} 进入 ${next}`); }
    phase = "busy";
    try {
        operation();
        phase = next;
    } catch (error) {
        failure = String(error.message || error).slice(0, 4096);
        phase = "failed";
        throw error;
    }
}

function publishJson(slot, uri, value, name, group = "VCarDAS", instance = "") {
    fs.writeText(uri, JSON.stringify(value, null, 2));
    task.publish(slot, uri, name, "application/json", group, instance);
}

function summary() {
    const cases = plan.targets.map(({name}) => {
        const row = results.get(name);
        return {caseId: name, name, result: row ? row.result : "none",
            durationMs: row ? row.durationMs : 0,
            message: row ? row.message : failure ? `未执行：${failure}` : "未执行（前序失败、取消或尚未开始）"};
    });
    return {total: cases.length, passed: cases.filter((c) => c.result === "passed").length,
        failed: cases.filter((c) => c.result === "failed").length, cases};
}

function publishResults() {
    if (!plan || published.size === 2) { return; }
    const totals = summary();
    task.reportResult(totals);
    if (!published.has("results")) {
        publishJson("vcardas-results", "artifact://module-results.json",
            {targets: totals.cases, snapshots: [...results.values()]}, "各目标执行结果");
        published.add("results");
    }
    if (!published.has("summary")) {
        const uri = "artifact://execution-report.html";
        fs.writeText(uri, executionReport(plan, totals, results));
        task.publish("vcardas-summary", uri, "VCarDAS 刷写执行报告", "text/html", "VCarDAS", "");
        published.add("summary");
    }
}

export function prepare() {
    transition("initial", "prepared", prepareInputs);
}

function prepareInputs() {
    const root = "workspace://project";
    task.info("解压工程，根据软件包中的控制器目录核对脚本、组件及四个刷写文件");
    fs.extractArchive(task.input("CONFIG_PACKAGE"), root);
    plan = createExecutionPlan(root, softwareRoot(task.input("SOFTWARE_PACKAGE")));
    taskCase.publish({configId: "vcardas", name: "VCarDAS 刷写目标",
        nodes: plan.targets.map(({name}) => ({nodeId: name, name, type: "case"}))});
    task.info(`按名称排序执行：${plan.targets.map((target) => target.name).join(", ")}`);
    task.checkCancelled();
    prepareUserFiles(plan);
    prepareTestSetupLayout(plan.projectUri);
    publishJson("vcardas-execution-plan", "artifact://execution-plan.json", plan, "VCarDAS 刷写目标清单");
    task.reportResult(summary());
}

export function openTool() {
    transition("prepared", "opened", openProject);
}

function openProject() {
    task.checkCancelled();
    native = new NativeTools();
    native.acquire();
    session = new VcardasSession(native);
    session.connect(cli.resolveExecutable("VCARDAS_EXECUTABLE"));
    publishJson("vcardas-session", "artifact://session.json", session.identity, "工具进程身份");
    task.checkCancelled();
    session.openProject(fs.nativePath(plan.projectUri));
}

function addTarget(index) {
    task.checkCancelled();
    const target = plan.targets[index];
    task.addStage({stageId: `flash_${index + 1}`, name: `刷写 ${target.name}（${target.moduleName}）`,
        exportName: "runTarget", arguments: [index]});
}

export function beginExecution() {
    transition("opened", "scheduled", () => {
        session.prepareModules(plan.targets, () => registerProjectFiles(plan, native));
        addTarget(0);
    });
}

function finishTarget(row, result, message) {
    row.result = result;
    row.message = message;
    row.durationMs = task.monotonicMs() - row.startedAt;
    current = null;
    taskCase.finish(row.name, {configId: "vcardas", result, durationMs: row.durationMs, message});
    task.reportResult(summary());
}

export function runTarget(index) {
    if (phase !== "scheduled" || !Number.isInteger(index) || index !== nextIndex || !plan.targets[index]
            || results.has(plan.targets[index].name)) {
        throw new Error("刷写阶段顺序错误或目标已经执行");
    }
    transition("scheduled", index + 1 === plan.targets.length ? "complete" : "scheduled",
        () => executeTarget(index));
}

function executeTarget(index) {
    task.checkpoint();
    const target = plan.targets[index];
    const {name, moduleName} = target;
    const number = index + 1;
    const row = {name, moduleName, result: "none", durationMs: 0, startedAt: task.monotonicMs(),
        message: "执行中", reportCollected: false, measurementStopped: false};
    results.set(name, row);
    current = row;
    try {
        taskCase.start(name, {configId: "vcardas"});
        task.info(`创建模块 ${moduleName} 并绑定本轮脚本和 DLL`);
        const module = session.configureTarget({moduleName, scriptPath: fs.nativePath(target.scriptUri),
            dllPath: fs.nativePath(target.dllUri),
            files: target.files.map((file) => ({...file, path: fs.nativePath(file.uri)})),
            onFiles: (files) => publishJson("vcardas-files", `artifact://users-${number}.json`,
                {moduleName, files}, `${name} 用户文件登记`, `VCarDAS/${name}`, `t${number}`),
            onCompile: (result) => publishJson("vcardas-compile", `artifact://compile-${number}.json`,
                result, `${name} 编译诊断`, `VCarDAS/${name}`, `t${number}`)});
        task.info(`${moduleName}：启动独立测量，执行 ${module.count} 项用例`);
        session.startMeasurement();
        session.run(target, module, (snapshot) => {
            row.snapshot = snapshot;
            task.progress(90 * snapshot.Executed / module.count);
        }, number, () => { row.reportCollected = true; });
        task.info(`${moduleName}：已取得本轮报告，停止测量并确认实验销毁`);
        session.stopMeasurement();
        row.measurementStopped = true;
    } catch (error) {
        failure = String(error.message || error).slice(0, 4096);
        try { finishTarget(row, "failed", failure); }
        catch (reportError) { task.warning(`阶段结果上报失败：${reportError.message || reportError}`); }
        throw error;
    }
    finishTarget(row, "passed", `${moduleName} 通过，已收取报告并确认实验销毁`);
    task.progress(100);
    nextIndex = number;
    task.checkpoint();
    if (nextIndex < plan.targets.length) { addTarget(nextIndex); }
}

export function collectResults() {
    if (phase !== "complete" || nextIndex !== plan.targets.length || summary().passed !== plan.targets.length) {
        // 失败由 cleanup 先确认外部状态，再带上最后进度统一发布。
        throw new Error(failure || "部分控制器未通过本轮刷写");
    }
    publishResults();
    task.progress(100);
}

export function cleanup() {
    phase = "cleanup";
    const errors = [];
    function attempt(operation) {
        try { operation(); } catch (error) { errors.push(String(error.message || error)); }
    }
    // 清理首先处理外部状态，发布失败不能妨碍停止实验和释放互斥锁。
    if (session) {
        attempt(() => session.cleanup((name, snapshot, number) => {
            const row = results.get(name);
            if (!row) { return; }
            row.cleanupSnapshot = snapshot;
            if (!row.reportCollected && snapshot.IsFinal === true
                    && snapshot.ReportState === "Ready" && snapshot.ReportPath) {
                native.collect(plan.targets[number - 1], snapshot.ReportPath, number);
                row.reportCollected = true;
            }
        }));
        session = null;
    }
    if (native) { attempt(() => native.release()); native = null; }
    if (current) { attempt(() => finishTarget(current, "failed", "执行中断，详见收尾快照")); }
    attempt(publishResults);
    publishJson("vcardas-cleanup", "artifact://cleanup.json",
        {success: errors.length === 0, errors}, "停止测量与软件退出记录");
    if (errors.length) { throw new Error(errors.join("；")); }
}
