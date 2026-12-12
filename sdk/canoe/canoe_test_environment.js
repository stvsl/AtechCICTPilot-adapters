/*
 * 真实 CANoe 工程的测试环境解析（纯文本，不访问文件系统）。
 *
 * CANoe 把测试用例放在测试环境 XML（.vxt）里，工程配置（.cfg）只引用测试设置
 * （.tse），测试设置再引用 .vxt：
 *
 *   E22H_Test.cfg  <VFileName V9 QL> 1 "..\test_Environment\Test Environment.tse"
 *   Test Environment.tse  <VFileName V9 QL> 1 "Communication_Test.vxt"
 *   Communication_Test.vxt  <testgroup ident="TG0"><capltestcase name="TG0_TC1_SC01">
 *
 * .cfg/.tse 是 CANoe 的对象转储文本（可能是本地代码页而非 UTF-8），因此只按
 * 字节匹配 ASCII 标记；非 ASCII 内容不会参与路径判定。
 */

const VFILE_MARKER = /<VFileName\b[^\n\r]*?>\s*\d+\s*"([^"]*)"/g;
const TAG_PATTERN = /<(\/?)(testgroup|capltestcase|testcase|testmodule|variant)\b([^>]*)>/gi;
const ATTRIBUTE_PATTERN = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/*
 * 抽取 CANoe 对象转储里的文件引用（`<VFileName ...> 1 "路径"`）。
 * 只返回非空引用，保持文档顺序；调用方负责按后缀与包内存在性筛选。
 */
export function fileNameReferences(content) {
    const references = [];
    const body = String(content === undefined || content === null
        ? "" : content);
    let match = VFILE_MARKER.exec(body);
    while (match !== null) {
        const value = match[1].trim();
        if (value !== "") {
            references.push(value);
        }
        match = VFILE_MARKER.exec(body);
    }
    return references;
}

/*
 * 把配置文件里的引用解析成包内相对路径。
 *
 * 绝对路径（盘符/UNC）、协议前缀与越出工程根的 `..` 一律返回 null：
 * 这些引用指向开发机的工程目录，不属于工程包内容。
 */
/*
 * 工程包里的 .cfg/.tse 常混用编码：整文件按 latin-1 兜底解码后，原本是 UTF-8 的中文
 * 文件名会变成“每字节一个字符”的乱码（例如 吉利1.0.vxt → åå©1.0.vxt），引用匹配就会失败。
 * 这里把这类字符串的每个字符还原成字节、再严格按 UTF-8 解一次作为候选名；失败返回 null。
 * 纯脚本层解码，不依赖任何宿主或运行时的原生解码能力。
 */
export function reinterpretLatin1AsUtf8(text) {
    const source = String(text === undefined || text === null ? "" : text);
    let out = "";
    let index = 0;
    while (index < source.length) {
        const first = source.charCodeAt(index);
        if (first > 0xFF) {
            return null;
        }
        if (first < 0x80) {
            out += source[index];
            index += 1;
            continue;
        }
        let extra;
        let code;
        if (first >= 0xC2 && first <= 0xDF) {
            extra = 1;
            code = first & 0x1F;
        } else if (first >= 0xE0 && first <= 0xEF) {
            extra = 2;
            code = first & 0x0F;
        } else if (first >= 0xF0 && first <= 0xF4) {
            extra = 3;
            code = first & 0x07;
        } else {
            return null;
        }
        if (index + extra >= source.length) {
            return null;
        }
        for (let step = 1; step <= extra; step += 1) {
            const next = source.charCodeAt(index + step);
            if (next < 0x80 || next > 0xBF) {
                return null;
            }
            code = (code << 6) | (next & 0x3F);
        }
        if (code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)
                || (extra === 1 && code < 0x80) || (extra === 2 && code < 0x800)
                || (extra === 3 && code < 0x10000)) {
            return null;
        }
        out += String.fromCharCode(code);
        index += extra + 1;
    }
    return out;
}

/* 引用候选名：原样，加上“latin-1 乱码还原为 UTF-8”一次；调用方按序尝试解析。 */
export function referenceNameCandidates(reference) {
    const raw = String(reference === undefined || reference === null ? "" : reference);
    const candidates = [raw];
    const reinterpreted = reinterpretLatin1AsUtf8(raw);
    if (reinterpreted !== null && reinterpreted !== raw) {
        candidates.push(reinterpreted);
    }
    return candidates;
}
export function resolveProjectReference(fromRelative, reference) {
    const base = String(fromRelative === undefined || fromRelative === null
        ? "" : fromRelative);
    const raw = String(reference === undefined || reference === null
        ? "" : reference).trim();
    if (raw === "" || raw.startsWith("/") || raw.startsWith("\\\\")) {
        return null;
    }
    if (/^[A-Za-z]:/.test(raw) || raw.includes(":")) {
        return null;
    }
    const parts = (base.includes("/")
        ? base.substring(0, base.lastIndexOf("/")) : "")
        .split("/").filter((part) => part !== "" && part !== ".");
    for (const piece of raw.split(/[\\/]+/)) {
        if (piece === "" || piece === ".") {
            continue;
        }
        if (piece === "..") {
            if (parts.length === 0) {
                return null;
            }
            parts.pop();
            continue;
        }
        parts.push(piece);
    }
    return parts.length === 0 ? null : parts.join("/");
}

function attributesOf(source) {
    const attributes = {};
    let match = ATTRIBUTE_PATTERN.exec(source);
    while (match !== null) {
        attributes[match[1].toLowerCase()] = (match[2] || match[3] || "").replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
        match = ATTRIBUTE_PATTERN.exec(source);
    }
    return attributes;
}

function displayName(attributes) {
    const title = String(attributes.title || "").trim();
    if (title !== "") {
        return title;
    }
    return String(attributes.ident || attributes.name || "").trim();
}

// 组条件逐层取交集。使用 Variant 的 name 作为 TestVariant，描述文本只供人阅读。
export function parseTestEnvironment(content) {
    const body = String(content || "").replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, "");
    const variants = [];
    const stack = [];
    const items = [];
    let title = "";
    let moduleIdent = "";
    const tags = TAG_PATTERN;
    tags.lastIndex = 0;
    let match;
    while ((match = tags.exec(body)) !== null) {
        const tag = match[2].toLowerCase();
        if (match[1]) {
            if (tag === "testgroup") {
                stack.pop();
            }
            continue;
        }
        const attr = attributesOf(match[3]);
        const name = displayName(attr);
        const ident = (attr.ident || "").trim();
        const allowed = (attr.variants || "").trim().split(/\s+/).filter(Boolean);
        if (tag === "testmodule") {
            title = name;
            moduleIdent = ident;
        } else if (tag === "variant") {
            const alias = (attr.name || "").trim();
            if (!alias || variants.includes(alias)) {
                throw new Error("XML Variant 名称为空或重复 " + alias);
            }
            variants.push(alias);
        } else if (tag === "testgroup") {
            if (!/\/\s*$/.test(match[3])) {
                stack.push({ name, ident, allowed, position: match.index });
            }
        } else if (name) {
            items.push({ name: (attr.name || "").trim() || name, title: name,
                ident, groups: stack.slice(), allowed });
        }
    }
    for (const item of items) {
        for (const part of [...item.groups, item]) {
            for (const alias of part.allowed) {
                if (!variants.includes(alias)) {
                    throw new Error("XML 引用了未声明的 Variant " + alias);
                }
            }
        }
    }
    const cases = [];
    for (const variant of variants.length ? variants : [""]) {
        for (const item of items) {
            if ([...item.groups, item].every(part => !part.allowed.length || part.allowed.includes(variant))) {
                cases.push({ ...item, variant });
            }
        }
    }
    return { title, moduleIdent, cases };
}
