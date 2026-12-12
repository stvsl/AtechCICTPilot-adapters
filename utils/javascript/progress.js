// 将当前批次的完成比例映射到任务进度区间。百分之百留给调用方完成收尾后上报。
export function progressInRange(start, end, completed, total, batch = 0, batches = 1) {
    if (!(total > 0 && batches > 0 && batch >= 0 && batch < batches)) {
        throw new RangeError("进度计数无效");
    }
    const fraction = Math.max(0, Math.min(1, completed / total));
    return start + Math.floor((end - start) * (batch + fraction) / batches);
}
