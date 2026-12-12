import * as taskCase from "@atech/task/case";

// 每次执行独立维护用例状态。事件使用配置和叶子 ID，统计只接收明确判定。
export class CaseResults {
    constructor(detailLimit = Infinity) {
        this.limit = detailLimit;
        this.running = new Set();
        this.finished = new Set();
        this.summary = { total: 0, passed: 0, failed: 0, cases: [] };
    }

    start(configId, caseId, name) {
        const key = JSON.stringify([configId, caseId]);
        if (this.running.has(key) || this.finished.has(key)) {
            throw new Error("用例重复启动 " + caseId);
        }
        taskCase.start(caseId, name ? {configId, name} : {configId});
        this.running.add(key);
    }

    finish(configId, caseId, name, result, message = "", durationMs = 0) {
        const key = JSON.stringify([configId, caseId]);
        if (this.finished.has(key)) return false;
        if (!this.running.has(key)) throw new Error("用例尚未启动 " + caseId);
        taskCase.finish(caseId, {configId, result, durationMs, message});
        this.running.delete(key);
        this.finished.add(key);
        if (result === "passed" || result === "failed") {
            ++this.summary.total;
            ++this.summary[result];
            if (this.summary.cases.length < this.limit) {
                this.summary.cases.push({caseId, name, result, durationMs, message});
            }
        }
        return true;
    }
}
