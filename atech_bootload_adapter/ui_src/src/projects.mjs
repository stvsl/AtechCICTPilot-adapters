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

export function installPickers(field, signal) {
    installPicker(field("project"), signal, searchProjects("", field("project").value), true);
    installPicker(field("driver"), signal, drivers);
    installPicker(field("baud"), signal, ["125000", "250000", "500000", "1000000"]);
    installPicker(field("fd-baud"), signal, ["1000000", "2000000", "4000000", "5000000", "8000000"]);
}

function installPicker(input, signal, options, strict = false) {
    const menu = document.getElementById(input.getAttribute("aria-controls"));
    let selected = input.value;
    let active = -1;
    function close() {
        menu.hidden = true;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
    }
    function highlight(index) {
        menu.children[active]?.classList.remove("active");
        active = index;
        const item = menu.children[index];
        if (!item) return input.removeAttribute("aria-activedescendant");
        item.classList.add("active");
        input.setAttribute("aria-activedescendant", item.id);
        item.scrollIntoView({block: "nearest"});
    }
    function open(query = "") {
        menu.replaceChildren();
        const matches = filterOptions(options, query);
        for (const [index, name] of matches.entries()) {
            const item = document.createElement("div");
            item.id = `${menu.id}-${index}`;
            item.setAttribute("role", "option");
            item.setAttribute("aria-selected", String(name === selected));
            item.textContent = name;
            menu.append(item);
        }
        if (!matches.length) menu.textContent = strict ? "没有匹配的项目" : "使用自定义值";
        const bounds = input.getBoundingClientRect();
        menu.classList.toggle("opens-above", bounds.top > innerHeight - bounds.bottom && innerHeight - bounds.bottom < 220);
        menu.hidden = false;
        input.setAttribute("aria-expanded", "true");
        highlight(matches.length ? Math.max(0, matches.indexOf(selected)) : -1);
    }
    function choose(value) {
        selected = input.value = value;
        input.setCustomValidity("");
        close();
        input.dispatchEvent(new Event("input", {bubbles: true}));
        input.dispatchEvent(new Event("change", {bubbles: true}));
    }
    input.addEventListener("click", () => {
        if (!menu.hidden) return close();
        if (input.value === selected) input.select();
        open(input.value === selected ? "" : input.value);
    }, {signal});
    input.addEventListener("input", () => {
        if (menu.hidden && input.value === selected) return;
        const valid = options.includes(input.value);
        if (valid) selected = input.value;
        input.setCustomValidity(!strict || valid ? "" : "请从列表选择刷写项目。");
        open(input.value);
    }, {signal});
    input.addEventListener("blur", close, {signal});

    menu.addEventListener("mousedown", event => event.preventDefault(), {signal});
    menu.addEventListener("click", event => {
        if (event.target.matches("[role=option]")) choose(event.target.textContent);
    }, {signal});
    input.addEventListener("keydown", event => {
        if (event.isComposing) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (menu.hidden) return open();
            const count = menu.children.length;
            if (count) highlight((active + (event.key === "ArrowDown" ? 1 : -1) + count) % count);
        } else if (!menu.hidden && ["Escape", "Enter"].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape") choose(selected);
            else if (active >= 0) choose(menu.children[active].textContent);
            else if (!strict) choose(input.value);
        }
    }, {signal});
}
