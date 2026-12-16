import {COMMON, CAN, DOIP} from "./fields.js";

export const FIRMWARE = {APP_FILE: "application", FLASH_DRIVER: "flash-driver",
    CALIBRATION: "calibration"};

export function resolveProject(output, requested) {
    const name = requested.trim();
    const projects = output.split(/[\r\n]+/).map(line => line.trim()).filter(Boolean);
    if (!projects.length) throw new Error("CLI 未返回项目列表，请检查 projects 日志");
    if (projects.includes(name)) return name;
    // 仅接受唯一子串，避免工具按列表顺序选错工程。
    const matches = projects.filter(project => project.includes(name));
    if (!matches.length) throw new Error(`CLI 未注册刷写项目：${name}，请核对 projects-stdout.log`);
    if (matches.length !== 1) {
        throw new Error(`刷写项目 ${name} 匹配多个项目，请填写完整名称：${matches.join("、")}`);
    }
    return matches[0];
}

export function commandArguments(config) {
    const result = [config.mode];
    for (const key of [...COMMON, ...(config.mode === "can-download" ? CAN : DOIP),
        ...Object.values(FIRMWARE)]) {
        const value = config[key];
        if (value === undefined || value === false
                || (Array.isArray(value) && value.length === 0)) {
            continue;
        }
        result.push(`--${key}`);
        if (value !== true) {
            // CLI 在宿主侧解析资源 URI 为临时硬链接，本插件不接触任务输入的本机路径。
            const values = Array.isArray(value) ? value : [value];
            result.push(...values.map((item) => typeof item === "string" && item.startsWith("input://")
                ? {uri: item} : String(item)));
        }
    }
    return result;
}
