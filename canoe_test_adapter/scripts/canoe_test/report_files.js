function text(value) {
    return value === undefined || value === null ? "" : String(value);
}

function normalizedUri(uri) {
    return text(uri).trim().toLowerCase();
}

function modifiedAtValue(value) {
    if (value instanceof Date) {
        const milliseconds = value.getTime();
        return Number.isFinite(milliseconds) ? String(milliseconds) : "";
    }
    return text(value);
}

function normalizedEntry(entry) {
    if (entry === null || entry === undefined
            || (entry.type !== undefined && entry.type !== "file")) {
        return null;
    }
    const uri = text(entry.uri).trim();
    const size = Number(entry.size);
    if (uri === "" || !Number.isFinite(size) || size < 0) {
        return null;
    }
    return {
        uri,
        size,
        modifiedAt: modifiedAtValue(entry.modifiedAt)
    };
}

export function isNativeReportUri(uri) {
    const lower = normalizedUri(uri);
    return lower.endsWith(".vtestreport") || lower.endsWith(".xml");
}

// 原生报告统一发布到 reports；同名文件按发布顺序加编号，避免静默覆盖。
export function nativeVtestReportArtifactPath(uri, occupiedPaths = []) {
    if (!Array.isArray(occupiedPaths)) {
        throw new Error("occupiedPaths must be an array");
    }
    const normalizedSource = text(uri).trim().replace(/\\/g, "/");
    const fileName = normalizedSource.substring(normalizedSource.lastIndexOf("/") + 1);
    const extension = ".vtestreport";
    if (!fileName.toLowerCase().endsWith(extension)) {
        throw new Error(`CANoe native report must end with ${extension}: ${uri}`);
    }

    const sourceExtension = fileName.substring(fileName.length - extension.length);
    const stem = fileName.substring(0, fileName.length - extension.length);
    const occupied = new Set(occupiedPaths.map(normalizedUri));
    let candidate = `reports/${fileName}`;
    let sequence = 2;
    while (occupied.has(normalizedUri(candidate))) {
        candidate = `reports/${stem}-${sequence}${sourceExtension}`;
        ++sequence;
    }
    return candidate;
}

function isLikelyNativeReportUri(uri) {
    const lower = normalizedUri(uri);
    const fileName = lower.substring(Math.max(lower.lastIndexOf("/"),
                                               lower.lastIndexOf("\\")) + 1);
    const isTemporaryVtestReport = /^rpt[0-9a-f]+\.vtestreport$/.test(fileName);
    if (lower.endsWith(".vtestreport")) {
        return !isTemporaryVtestReport;
    }
    if (!lower.endsWith(".xml")) {
        return false;
    }
    // 报告目录按路径段识别：工程常把报告放在 07_Report 这类编号目录里，
    // 只匹配 "/report" 会漏掉它们；配置与数据库目录里的 XML 不算报告。
    const directories = lower.split("/").slice(0, -1);
    const inReportDirectory = directories.some((part) =>
        part === "report" || part === "reports" || part.endsWith("report")
        || part.endsWith("reports"));
    return inReportDirectory || fileName.includes("report");
}

function sameReportFileState(left, right) {
    const first = normalizedEntry(left);
    const second = normalizedEntry(right);
    return first !== null && second !== null
        && normalizedUri(first.uri) === normalizedUri(second.uri)
        && first.size === second.size
        && first.modifiedAt === second.modifiedAt;
}

function decodeUtf8Bytes(bytes) {
    let output = "";
    let index = 0;
    while (index < bytes.length) {
        const first = Number(bytes[index]) & 0xff;
        let codePoint = 0;
        let length = 0;
        if (first <= 0x7f) {
            codePoint = first;
            length = 1;
        } else if (first >= 0xc2 && first <= 0xdf) {
            codePoint = first & 0x1f;
            length = 2;
        } else if (first >= 0xe0 && first <= 0xef) {
            codePoint = first & 0x0f;
            length = 3;
        } else if (first >= 0xf0 && first <= 0xf4) {
            codePoint = first & 0x07;
            length = 4;
        } else {
            output += "\ufffd";
            ++index;
            continue;
        }

        if (index + length > bytes.length) {
            output += "\ufffd";
            ++index;
            continue;
        }
        let valid = true;
        for (let offset = 1; offset < length; ++offset) {
            const continuation = Number(bytes[index + offset]) & 0xff;
            if ((continuation & 0xc0) !== 0x80) {
                valid = false;
                break;
            }
            codePoint = (codePoint << 6) | (continuation & 0x3f);
        }
        if ((length === 3 && codePoint < 0x800)
                || (length === 4 && codePoint < 0x10000)
                || (codePoint >= 0xd800 && codePoint <= 0xdfff)
                || codePoint > 0x10ffff) {
            valid = false;
        }
        if (!valid) {
            output += "\ufffd";
            ++index;
            continue;
        }
        if (codePoint <= 0xffff) {
            output += String.fromCharCode(codePoint);
        } else {
            const high = Math.floor((codePoint - 0x10000) / 0x400) + 0xd800;
            const low = ((codePoint - 0x10000) % 0x400) + 0xdc00;
            output += String.fromCharCode(high, low);
        }
        index += length;
    }
    return output;
}

export function decodeCliText(value) {
    if (value === undefined || value === null) {
        return "";
    }
    if (typeof value === "string") {
        return value.trim();
    }
    if (typeof TextDecoder === "function") {
        try {
            return new TextDecoder().decode(value).trim();
        } catch (_) {
            // 非标准运行时或无效输入继续使用本地 UTF-8 解码器。
        }
    }
    if (typeof value.length === "number") {
        try {
            return decodeUtf8Bytes(value).trim();
        } catch (_) {
            // 非字节数组对象仍回退到普通字符串表示。
        }
    }
    return text(value).trim();
}

function preferredCliStreamText(result, localTextField, bytesField) {
    const localText = decodeCliText(result && result[localTextField]);
    return localText !== ""
        ? localText : decodeCliText(result && result[bytesField]);
}

// CLI 同时保留原始字节和宿主按本地代码页解码的文本；诊断信息优先使用后者。
export function cliResultText(result) {
    const values = [
        preferredCliStreamText(result, "standardErrorLocalText", "standardError"),
        preferredCliStreamText(result, "standardOutputLocalText", "standardOutput")
    ].filter((value, index, items) => value !== ""
        && items.indexOf(value) === index);
    return values.join("; ");
}

/*
 * CANoe 可能先保留上一次报告路径，再异步删除并重建同名文件。跟踪器只接收
 * 相对基线有变化、非空且连续多个完整快照一致的报告。目录扫描还会排除 CANoe 在
 * 配置目录中生成的 rpt<十六进制>.vtestreport 暂存文件，避免在它被移动到
 * 最终报告路径前提前转换或发布。
 */
export class ReportFileTracker {
    constructor(baseline = [], stableObservations = 3) {
        this.baseline = new Map();
        for (const candidate of baseline) {
            const entry = normalizedEntry(candidate);
            if (entry !== null && isNativeReportUri(entry.uri)) {
                this.baseline.set(normalizedUri(entry.uri), entry);
            }
        }
        const observations = Number(stableObservations);
        this.requiredStableObservations = Number.isFinite(observations)
            ? Math.max(2, Math.floor(observations)) : 3;
        this.previousSignature = "";
        this.stableObservationCount = 0;
    }

    observe(entries = [], preferredUris = []) {
        const preferred = new Map();
        preferredUris.forEach((uri, index) => {
            const key = normalizedUri(uri);
            if (key !== "" && !preferred.has(key)) {
                preferred.set(key, index);
            }
        });

        const candidates = new Map();
        for (const candidate of entries) {
            const entry = normalizedEntry(candidate);
            if (entry === null || entry.size === 0 || !isNativeReportUri(entry.uri)) {
                continue;
            }
            const key = normalizedUri(entry.uri);
            if (!preferred.has(key) && !isLikelyNativeReportUri(entry.uri)) {
                continue;
            }
            const baselineEntry = this.baseline.get(key);
            if (baselineEntry !== undefined
                    && sameReportFileState(entry, baselineEntry)) {
                continue;
            }
            candidates.set(key, entry);
        }

        const canonical = Array.from(candidates.entries())
            .sort((left, right) => left[0].localeCompare(right[0]));
        const signature = canonical.map(([key, entry]) =>
            `${key}\u0000${entry.size}\u0000${entry.modifiedAt}`).join("\u0001");
        if (signature === "") {
            this.stableObservationCount = 0;
        } else if (signature === this.previousSignature) {
            ++this.stableObservationCount;
        } else {
            this.stableObservationCount = 1;
        }
        this.previousSignature = signature;
        if (this.stableObservationCount < this.requiredStableObservations) {
            return [];
        }

        return canonical.map(([, entry]) => entry).sort((left, right) => {
            const leftRank = preferred.has(normalizedUri(left.uri))
                ? preferred.get(normalizedUri(left.uri)) : Number.MAX_SAFE_INTEGER;
            const rightRank = preferred.has(normalizedUri(right.uri))
                ? preferred.get(normalizedUri(right.uri)) : Number.MAX_SAFE_INTEGER;
            return leftRank === rightRank
                ? left.uri.localeCompare(right.uri) : leftRank - rightRank;
        });
    }
}
