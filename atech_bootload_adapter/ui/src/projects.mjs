// 来自工位 CLI 的 list-projects 快照；执行阶段仍以目标工位查询结果为准。
const projects = [
    "AVATR_BDM_E15_V04",
    "FLZCU_Chery_E03_V02(RSA4096)",
    "FLZCU_Chery_E03_V03(RSA4096)",
    "FRZCU_Chery_E03_V02(RSA4096)",
    "FRZCU_Chery_E03_V03(RSA4096)",
    "Geely_ZCUD_SS21_V01",
    "Geely_ZCUP_SS21_V01",
];

const drivers = ["CANalyst-II", "iTEK USBCAN-II", "Kvaser Pro", "PEAK PCAN", "TOSUN TsMaster",
    "TOSUN TsMaster 1.2.0.0", "Value CAN3", "Vector CANoe", "Vector CANoe 20.30.14.0",
    "Virtual Simulator", "Zlg USBCAN"];

function filterOptions(options, query) {
    const words = query.toLowerCase().split(/[\s_-]+/).filter(Boolean);
    return options.filter(name => words.every(word => name.toLowerCase().includes(word)));
}

export function searchProjects(query, existing = "") {
    return filterOptions(existing && !projects.includes(existing) ? [...projects, existing] : projects, query);
}

export function installPickers(field) {
    const project = field("project");
    const existing = project.value;
    project.setOptions(query => searchProjects(query, existing));
    field("driver").setOptions(drivers);
    field("baud").setOptions(["125000", "250000", "500000", "1000000"]);
    field("fd-baud").setOptions(["1000000", "2000000", "4000000", "5000000", "8000000"]);
}
