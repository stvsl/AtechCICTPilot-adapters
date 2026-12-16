import "./panel.mjs";
import "./select.mjs";
import "./spin.mjs";

let nextErrorId = 0;

export function installFormValidation(form, signal) {
    const error = document.createElement("span");
    error.id = `boot-field-error-${++nextErrorId}`;
    error.className = "boot-field-error";
    let anchor;
    let description;
    let pending = false;

    function clear() {
        if (!anchor) return;
        anchor.removeAttribute("aria-invalid");
        if (description === null) anchor.removeAttribute("aria-describedby");
        else anchor.setAttribute("aria-describedby", description);
        error.remove();
        anchor = undefined;
    }

    form.addEventListener("input", clear, {signal});
    form.addEventListener("reset", clear, {signal});
    form.addEventListener("invalid", (event) => {
        event.preventDefault();
        if (pending) return;
        pending = true;
        const control = event.target;
        // 浏览器可能在相邻 invalid 事件之间执行微任务。等整轮校验结束再聚焦首个错误控件。
        setTimeout(() => {
            pending = false;
            if (signal?.aborted || !form.contains(control) || !control.willValidate || control.validity.valid) return;
            clear();
            const wrapper = control.closest("boot-select, boot-spin");
            anchor = wrapper?.querySelector(".select-trigger") ?? control;
            description = anchor.getAttribute("aria-describedby");
            anchor.setAttribute("aria-invalid", "true");
            anchor.setAttribute("aria-describedby", [description, error.id].filter(Boolean).join(" "));
            error.textContent = validationMessage(control);
            (wrapper ?? control).after(error);
            anchor.focus();
        });
    }, {capture: true, signal});
}

function validationMessage(control) {
    const {validity} = control;
    if (validity.badInput) return "请输入有效数字。";
    if (validity.valueMissing) return control.tagName === "SELECT" ? "请选择一项。" : "请输入内容。";
    if (validity.rangeUnderflow) return `不能小于 ${control.min}。`;
    if (validity.rangeOverflow) return `不能大于 ${control.max}。`;
    if (validity.stepMismatch) return control.step === "1" ? "请输入整数。" : `请输入符合步长 ${control.step} 的数值。`;
    return control.validationMessage;
}
