import {unzipSync, zipSync, strFromU8, strToU8} from "./vendor/portable-xlsx.mjs";

// 吉利三页按固定行定位，DID 回读时允许中文名称兜底。
export const geely = {
    General: {
        CfgPlatform: 22,
        CfgProject: 23,
        CfgReportTitle: 24,
        CfgPowerPort: 13,
        CfgTestCanChannel: 16,
    },
    Special: {
        CfgMaxLength: 14,
        CfgByteAlignment: 16,
        CfgPressureTestTimes: 22,
    },
    FlashPath: {
        CfgDriverFile: 4,
        CfgAppFile1: 5,
        CfgAppFile2: 6,
        CfgTamperHWCompatibilityAppFile: 34,
        CfgTamperSWCompatibilityAppFile: 35,
    },
    DIDData: {
        CfgEC9A: "写入的零件BOM号-F187",
        CfgEC9B: "写入的软件零件号-F1AE-PART2",
        CfgEC99: "写入的供应商ECU硬件版本号-F193",
        CfgF189: "ECU软件版本号-F189",
        CfgF187: "零件BOM号-F187",
        CfgF1AA: "ECU核心总成零件号-F1AA",
        CfgF1AE: "软件零件号-F1AE",
        CfgF182: "供应商标定软件版本号-F182",
        CfgF195: "供应商ECU软件版本号-F195",
        CfgF193: "供应商ECU硬件版本号-F193",
        CfgF18A: "供应商识别号-F18A",
        CfgF180: "引导程序软件识别号-F180",
    },
};

// 奇瑞按 A 列中文名或 B 列原始键定位，保留模板中签名键的原拼写。
export const chery = {
    General: {
        CfgWakeupType: "唤醒方式",
        CfgPowerSupplyType: "电源设备通信控制",
        CfgPowerPort: "程控电源COM口",
        CfgTestCanChannel: "被测CAN通道",
        CfgControlCanChannel: "设备控制CAN通道",
        CfgDiagCanChannel: "DIAG CAN通道",
        CfgECUInit: "ECU初始化时间",
        CfgPlatform: "平台标志位",
        CfgProject: "项目标志位",
        CfgReportTitle: "报告打印名称",
        CfgDiagSendMode: "诊断发送方式",
    },
    Special: {
        CfgPowerOnRequestProgramming: "上电收到编程会话请求的处理方式",
        CfgPartSupportFlag: "AB分区标志位",
        CfgECUAppMsg: "ECU应用报文ID",
        CfgMaxLength: "36传输最大长度",
        CfgByteAlignment: "字节对齐长度",
        CfgPressureTestTimes: "刷写压测次数",
        Cfg1002_NRC78: "10 02请求是否需要回复NRC0x78",
        CfgMin78: "NRC78和78之间的最小值",
        CfgMax78: "NRC78和78之间的最大值",
    },
    FlashPath: {
        CfgDriverFile: "FlashDriver文件路径",
        CfgAppFile1: "APP文件1",
        CfgLowAppFile: "低版本的APP文件路径",
        CfgTamperIntegrityAppFile: "篡改完整性的App文件",
        CfgTamperCompatibilityAppFile: "篡改兼容性的App文件",
        CfgDriverFilCfgSecuritySignature: "FlashDriver文件安全签名",
        CfgAppFile1_SecuritySignature: "APP文件1安全签名",
        CfgLowAppFileSecuritySignature: "低版本的APP文件安全签名",
        CfgTamperIntegritySecuritySignature: "篡改完整性的App文件安全签名",
        CfgTamperCompatibilitySecuritySignature: "篡改兼容性的App文件安全签名",
    },
    DIDData: {
        CfgF189: "ECU软件版本号-F189",
        CfgF187: "零件BOM号-F187",
        CfgF195: "供应商ECU软件版本号-F195",
        CfgF18A: "供应商识别号-F18A",
        CfgF180: "引导程序软件识别号-F180",
        CfgF013: "零件号数据标识-F013",
        CfgF089: "ECU硬件版本号-F089",
        CfgF195_Low: "低版本的ECU软件版本号-F195",
    },
};

function layout(oem, platform) {
    if (oem === "吉利" && platform === "1.0平台") return geely;
    if (oem === "奇瑞" && platform === "EEA5.0") return chery;
    throw new Error(`不支持的参数表：${oem} / ${platform}`);
}

function openParts(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new Error('工作簿输入不是字节数组');
    const names = new Set();
    let size = 0;
    return unzipSync(bytes, {filter(part) {
        const name = part.name;
        if (names.has(name)) throw new Error('工作簿重复部件：' + name);
        names.add(name);
        size += part.originalSize;
        if (size > 64 * 1024 * 1024) throw new Error("工作簿解压后超过 64 MiB");
        if (/^\/|\\|:|\x00/.test(name) || name.split('/').some(s => s === '..' || s === '.' || s === '__proto__')) {
            throw new Error('不安全的工作簿路径：' + name);
        }
        if (/^_xmlsignatures\/|vbaProjectSignature|^xl\/macrosheets\//i.test(name)) throw new Error('不支持数字签名或宏工作表');
        return true;
    }});
}

function openWorkbook(bytes) {
    const parts = openParts(bytes);
    function read(name) {
        if (!Object.hasOwn(parts, name)) throw new Error('工作簿缺少部件：' + name);
        const xml = strFromU8(parts[name]);
        if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不允许 DTD 或实体声明：' + name);
        return xml;
    }
    // 原工具另存为普通表格：保留配置中的原始文件，但不执行或分发 VBA。
    const types = "[Content_Types].xml";
    const workbookType = "application/vnd.ms-excel.sheet.macroEnabled.main+xml";
    const xmlTypes = read(types);
    if (xmlTypes.includes(workbookType)) {
        const relPath = "xl/_rels/workbook.xml.rels";
        const clean = xml => xml.replace(/<(?:Relationship|Override|Default)\b[^>]*vba(?:Project|Data)[^>]*\/>/gi, "");
        parts[relPath] = strToU8(clean(read(relPath)));
        parts[types] = strToU8(clean(xmlTypes).replace(workbookType,
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"));
        for (const key of Object.keys(parts)) {
            if (/^xl\/(?:_rels\/)?vba(?:Project|Data)\./i.test(key)) delete parts[key];
        }
    } else if (Object.keys(parts).some(key => /vbaProject\.bin$/i.test(key))) {
        throw new Error("工作簿类型与内容不符");
    }
    const xl = 'xl/';
    const strings = xl + 'sharedStrings.xml';
    const shared = Object.hasOwn(parts, strings) ? (read(strings).match(/<si\b[^>]*?(?:\/>|>[\s\S]*?<\/si>)/g) || []).map(text) : [];
    const rels = read(xl + '_rels/workbook.xml.rels').match(/<Relationship\b[^>]*>/g) || [];
    const sheets = read(xl + 'workbook.xml').match(/<sheet\b[^>]*>/g) || [];
    const paths = Object.create(null);
    for (const sheet of sheets) {
        const name = /\sname="([^"]+)"/.exec(sheet)?.[1];
        if (!Object.hasOwn(geely, name) && name !== "DIDDatasheet") continue;
        const id = /\sr:id="([^"]+)"/.exec(sheet)?.[1];
        const rel = id && rels.find(item => item.includes(` Id="${id}"`));
        const target = rel && /\sTarget="(?:\/xl\/)?(worksheets\/[^/"\\]+\.xml)"/.exec(rel);
        if (!target || paths[name]) throw new Error("参数工作表关联路径无效：" + name);
        paths[name] = xl + target[1];
    }
    return {parts, read, paths, shared};
}

function decode(value) {
    const entities = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'"};
    return value.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/g, (_, id) => {
        if (id[0] !== "#") return entities[id];
        return String.fromCodePoint(id[1] === "x" ? parseInt(id.slice(2), 16) : Number(id.slice(1)));
    });
}

function text(xml) {
    const runs = xml.match(/<t(?:\s[^>]*)?>[^<]*<\/t>/g) || [];
    return decode(runs.map(run => run.slice(run.indexOf(">") + 1, -4)).join(""));
}

function cellValue(cell, shared) {
    if (!cell) return "";
    const value = /<v>([^<]*)<\/v>/.exec(cell.xml)?.[1];
    if (value === undefined) return text(cell.xml);
    if (!/\st="s"/.test(cell.attrs)) return decode(value);
    if (!/^\d+$/.test(value) || shared[value] === undefined) throw new Error("参数表共享字符串索引无效");
    return shared[value];
}

function indexRows(xml, shared) {
    const rows = [];
    const pattern = /<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g;
    let row;
    while ((row = pattern.exec(xml))) {
        const number = Number(/^<row\b[^>]*?\sr="(\d+)"/.exec(row[0])?.[1]);
        if (!number) throw new Error("参数表缺少行号");
        const cells = {};
        const patternCell = /<c\b([^>]*?\sr="([ABC])(\d+)"[^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g;
        let match;
        while ((match = patternCell.exec(row[0]))) {
            if (Number(match[3]) !== number || cells[match[2]]) throw new Error("参数表单元格地址异常：" + number);
            cells[match[2]] = {xml: match[0], attrs: match[1]};
        }
        rows.push({number, cells, xml: row[0], start: row.index,
            label: cellValue(cells.A, shared).trim(), key: cellValue(cells.B, shared).trim()});
    }
    return rows;
}

function locate(rows, schema, key, selector, writing) {
    // 新增或改名后的变量只认本表 B 列，注释不参与定位。
    if (selector === undefined) {
        const matches = rows.filter(row => row.key === key);
        if (matches.length > 1) throw new Error(`参数表变量 ${key} 存在多个匹配行，请检查 B 列。`);
        return matches[0];
    }
    if (typeof selector === "number") {
        const named = rows.find(item => item.key === key);
        if (named) return named;
        const row = rows.find(item => item.number === selector);
        // 不覆盖错版模板上同一行的其他变量。
        if (row?.key) return undefined;
        return row;
    }
    if (schema === chery) return rows.find(row => row.key === key || row.label === selector);
    if (writing) return rows.find(row => row.key === key);
    // 吉利原版按 B 列建索引，同名取末行；找不到变量时才按 A 列中文名取首行。
    for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i].key === key) return rows[i];
    }
    return rows.find(row => row.label === selector);
}

function sheetPath(book, schema, sheet) {
    return book.paths[sheet] || (sheet === "DIDData" && schema === geely && book.paths.DIDDatasheet);
}

// 按任务快照中的变量名读取，只在对应工作表查找。
export function readWorkbook(bytes, oem, platform, {didOnly = false, fields} = {}) {
    const schema = layout(oem, platform);
    const book = openWorkbook(bytes);
    if (!book.paths.FlashPath) throw new Error("参数表缺少 FlashPath 工作表");
    const result = {};
    for (const sheet of didOnly ? ["DIDData"] : ["General", "Special", "DIDData"]) {
        const values = result[sheet] = {};
        const path = sheetPath(book, schema, sheet);
        if (!path) continue;
        const rows = indexRows(book.read(path), book.shared);
        for (const key of Object.keys((fields ?? schema)[sheet])) {
            const row = locate(rows, schema, key, schema[sheet][key], false);
            if (!row) continue;
            const value = cellValue(row.cells.C, book.shared);
            if (value.trim()) values[key] = schema === geely ? value.trim() : value;
        }
    }
    return result;
}

// 用内联字符串替换目标 C 列，不改共享字符串及引用它的其他单元格。
function valueCell(attributes, key, value) {
    const raw = String(value);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(raw)) throw new Error(key + ' 包含非法 XML 字符');
    const attrs = attributes.replace(/\st="[^"]*"/, '');
    const escaped = raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<c${attrs} t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`;
}

function patchRow(row, key, value) {
    const {A, B, C} = row.cells;
    if (C) return row.xml.replace(C.xml, () => valueCell(C.attrs, key, value));
    const cell = valueCell(` r="C${row.number}"`, key, value);
    const previous = B || A;
    if (previous) return row.xml.replace(previous.xml, () => previous.xml + cell);
    if (row.xml.endsWith("/>")) return row.xml.slice(0, -2) + ">" + cell + "</row>";
    return row.xml.replace(/^<row\b[^>]*>/, opening => opening + cell);
}

export function writeWorkbook(bytes, oem, platform, parameters, flashPaths, warn = () => {}) {
    const schema = layout(oem, platform);
    const book = openWorkbook(bytes);
    if (!book.paths.FlashPath) throw new Error("参数表缺少 FlashPath 工作表");
    let count = 0;
    for (const [sheet, selectors] of Object.entries(schema)) {
        const values = sheet === "FlashPath" ? flashPaths : parameters[sheet];
        const keys = Object.keys(sheet === "FlashPath" ? selectors : values);
        if (!keys.length) continue;
        const path = sheetPath(book, schema, sheet);
        if (!path) {
            warn("参数表缺少工作表，已跳过：" + sheet);
            continue;
        }
        const xml = book.read(path);
        const rows = indexRows(xml, book.shared);
        const changes = new Map();
        for (const key of keys) {
            const signature = key.endsWith("SecuritySignature");
            const file = sheet === "FlashPath" && !signature;
            // 未选固件清空路径；其余空白值均不覆盖原表。
            if (!file && !Object.hasOwn(values, key)) continue;
            const value = values[key] ?? "";
            if (!file && !value.trim()) continue;
            const row = locate(rows, schema, key, selectors[key], true);
            if (!row) {
                const message = `${sheet} 未匹配参数：${key}`;
                if (sheet === "FlashPath" && value !== "") throw new Error(message);
                warn(message);
                continue;
            }
            if (changes.has(row)) throw new Error(`${sheet} 第 ${row.number} 行匹配多个参数`);
            changes.set(row, patchRow(row, key, value));
        }
        if (!changes.size) continue;
        count += changes.size;
        let offset = 0;
        const chunks = [];
        for (const row of rows) {
            if (!changes.has(row)) continue;
            chunks.push(xml.slice(offset, row.start), changes.get(row));
            offset = row.start + row.xml.length;
        }
        chunks.push(xml.slice(offset));
        book.parts[path] = strToU8(chunks.join(""));
    }
    if (!count) throw new Error("工作簿中未匹配到任何参数");
    return zipSync(book.parts, {level: 0});
}
