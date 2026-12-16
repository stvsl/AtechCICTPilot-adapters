export const defaults = {
    mode: "can-download", project: "", timeout: 1800, "stall-timeout": 60,
    driver: "", channel: 0, baud: 500000, fd: false,
    entity: "", multicast: "255.255.255.255", "route-timeout": 2000,
};

function text(value, label) {
    if (typeof value !== "string" || !value.trim() || /^-/.test(value.trim())
            || [...value].some((char) => char.charCodeAt(0) < 32)) {
        throw new Error(`${label}必须非空、不得以 - 开头，也不能包含控制字符。`);
    }
    return value.trim();
}

function integer(value, label, min, max = 2147483647) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${label}必须是 ${min}–${max} 之间的整数。`);
    }
    return value;
}

export function normalizeConfiguration(raw) {
    const {mode} = raw;
    if (mode !== "can-download" && mode !== "doip-download") {
        throw new Error("传输方式必须是 CAN 或 DoIP。");
    }
    const config = {
        mode,
        project: text(raw.project, "刷写项目"),
        timeout: integer(raw.timeout, "总超时", 1, 2700),
    };
    config["stall-timeout"] = integer(raw["stall-timeout"], "进度停滞超时", 1, config.timeout);
    for (const key of ["force", "verbose"]) {
        if (raw[key] === undefined || raw[key] === false) continue;
        if (raw[key] !== true) throw new Error(`${key} 必须是布尔值。`);
        config[key] = true;
    }
    if (mode === "can-download") {
        if (raw["fd-baud"] !== undefined) {
            config["fd-baud"] = integer(raw["fd-baud"], "数据域波特率", 1);
        }
        if (typeof raw.fd !== "boolean") throw new Error("CAN FD 开关必须是布尔值。");
        return {...config, driver: text(raw.driver, "驱动"),
            channel: integer(raw.channel, "通道", 0), baud: integer(raw.baud, "波特率", 1), fd: raw.fd};
    }
    for (const key of ["entity", "multicast"]) {
        if (key === "multicast" && raw[key] === undefined) continue;
        const value = text(raw[key], key === "entity" ? "实体地址" : "广播 / 组播地址");
        if (!/^(?:[0-9]{1,3}[.]){3}[0-9]{1,3}$/.test(value)
                || value.split(".").some(octet => Number(octet) > 255)) {
            throw new Error(`${key} 必须是 IPv4 地址。`);
        }
        config[key] = value;
    }
    for (const key of ["source", "target", "target-functional", "version"]) {
        if (raw[key] === undefined || raw[key] === "") continue;
        const value = text(raw[key], key);
        const digits = key === "version" ? 2 : 4;
        if (!new RegExp(`^(?:0[xX])?[0-9a-fA-F]{1,${digits}}$`).test(value)) {
            throw new Error(`${key} 必须为 1～${digits} 位十六进制数。`);
        }
        config[key] = value;
    }
    return {...config, "route-timeout": integer(raw["route-timeout"], "路由超时", 1)};
}
