// 普通页面和公共通信桥共用同一套颜色校验。重复加载不改变已应用的主题。
(() => {
    if (globalThis.atechApplyTheme) return;
    const keys = [
        "canvas", "surface", "foreground", "muted", "border", "separator", "hoverBorder",
        "disabledFill", "disabledText", "accent", "accentHover", "accentPressed", "accentText",
        "link", "danger", "success", "input", "placeholder",
    ];
    globalThis.atechApplyTheme = ({theme, palette} = {}, target = globalThis) => {
        const root = target.document?.documentElement;
        if (!root || (theme !== "dark" && theme !== "light")) return;
        root.dataset.theme = theme;
        root.style.colorScheme = theme;
        for (const key of keys) {
            const name = "--atech-" + key.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
            const color = palette?.[key];
            if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) root.style.setProperty(name, color);
            else root.style.removeProperty(name);
        }
    };
})();

(() => {
    "use strict";
    if (typeof document === "undefined" || !document.createElement || !document.documentElement) return;
    if (document.getElementById("atech-auto-ui")) return;
    const style = document.createElement("style");
    style.id = "atech-auto-ui";
    const dark = `
    color-scheme:dark; --atech-canvas:#29292a; --atech-surface:#1c1c1e; --atech-input:#252527;
    --atech-foreground:#e5eaf3; --atech-muted:#a8abb2; --atech-placeholder:#909399;
    --atech-border:#434345; --atech-separator:#3a3a3c; --atech-hover-border:#82848a;
    --atech-disabled-fill:#252527; --atech-disabled-text:#87878c;
    --atech-accent:#315bef; --atech-accent-hover:#3c67f4; --atech-accent-pressed:#2648bd;
    --atech-link:#86baff; --atech-danger:#ff9a94; --atech-success:#67c23a;
    `;
    style.textContent = `
@layer atech-base {
  :where(:root) {
    color-scheme:light; font:12px/1.5 system-ui,"Microsoft YaHei",sans-serif;
    --atech-canvas:#f5f7f9; --atech-surface:#fff; --atech-input:#fff;
    --atech-foreground:#303133; --atech-muted:#606266; --atech-placeholder:#787b80;
    --atech-border:#dcdfe6; --atech-separator:#e4e7ed; --atech-hover-border:#909399;
    --atech-disabled-fill:#f5f7fa; --atech-disabled-text:#787b80;
    --atech-accent:#007aff; --atech-accent-hover:#006dde; --atech-accent-pressed:#005bbf;
    --atech-accent-text:#fff; --atech-link:#005bbf; --atech-danger:#b42318; --atech-success:#217439;
    color:var(--atech-foreground); background:var(--atech-canvas); accent-color:var(--atech-accent);
    scrollbar-color:var(--atech-hover-border) transparent; scrollbar-width:thin;
  }
  :where(:root[data-theme="dark"]) { ${dark} }
  @media (prefers-color-scheme:dark) { :where(:root:not([data-theme])) { ${dark} } }
  :where(*) { box-sizing:border-box }
  :where(body) { margin:0 }
  :where(a) { color:var(--atech-link) }
  :where(small,output,.ate-unit) { color:var(--atech-muted) }
  :where(*)::-webkit-scrollbar { width:8px; height:8px }
  :where(*)::-webkit-scrollbar-thumb { border-radius:6px; background:var(--atech-hover-border) }
  :where(button,input,select,textarea) { font:inherit; color:inherit }
  :where(input:not([type]),input:is([type=text],[type=number],[type=password],[type=email],[type=url],[type=tel],[type=search],[type=date],[type=time],[type=datetime-local]),textarea,select,button,input:is([type=button],[type=submit],[type=reset])) {
    min-width:0; min-height:28px; padding:3px 7px; border:1px solid var(--atech-border); border-radius:6px; background:var(--atech-input);
  }
  :where(input,textarea)::placeholder { color:var(--atech-placeholder); opacity:1 }
  :where(input,textarea,select,button):where(:enabled:hover) { border-color:var(--atech-hover-border) }
  :where(button,input:is([type=button],[type=reset],[type=submit])) { cursor:pointer; padding-inline:14px; background:var(--atech-surface) }
  :where(button:enabled:hover,input:is([type=button],[type=reset],[type=submit]):enabled:hover,tr:hover) { background-color:var(--atech-disabled-fill) }
  :where(ate-button[variant=primary] > button,button[data-variant=primary],input[data-variant=primary]) { background:var(--atech-accent); border-color:transparent; color:var(--atech-accent-text) }
  :where(ate-button[variant=primary] > button,button[data-variant=primary],input[data-variant=primary]):where(:enabled:hover) { background:var(--atech-accent-hover) }
  :where(ate-button[variant=primary] > button,button[data-variant=primary],input[data-variant=primary]):where(:enabled:active) { background:var(--atech-accent-pressed) }
  :where(ate-button[variant=danger] > button,ate-alert:is([type=error],[type=danger])) { color:var(--atech-danger); background:var(--atech-surface); border-color:currentColor }
  :where(:focus-visible) { outline:2px solid var(--atech-accent); outline-offset:1px }
  :where(input,textarea,select):where(:focus) { border-color:var(--atech-accent) }
  :where([aria-invalid=true],:user-invalid) { border-color:var(--atech-danger); outline-color:var(--atech-danger) }
  :where(button,input,textarea,select):where(:disabled) { cursor:not-allowed; color:var(--atech-disabled-text); background-color:var(--atech-disabled-fill) }
  :where(ate-panel,article,dialog,ate-alert,ate-table) { padding:12px 16px; border-radius:10px; border:1px solid var(--atech-separator); background:var(--atech-surface); color:inherit }
  :where(ate-panel,ate-alert,ate-table) { display:block; min-width:0 }
  :where(ate-panel + ate-panel) { margin-top:12px }
  :where(ate-panel[title])::before { content:attr(title); display:block; padding-inline-start:8px; border-inline-start:3px solid var(--atech-accent); font-weight:600; font-size:14px; line-height:1.1; margin-block:2px 12px }
  :where(ate-alert) { border-inline-start:3px solid currentColor; color:var(--atech-link) }
  :where(ate-alert[type=success]) { color:var(--atech-success) }
  :where(ate-alert[type=warning]) { border-inline-start-color:var(--atech-danger); color:var(--atech-foreground) }
  :where(ate-fields) { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,max(200px,50% - 12px)),1fr)); align-items:start; gap:12px 24px }
  :where(ate-fields > *) { min-width:0 }
  :where(ate-fields > [wide]) { grid-column:1/-1 }
  :where(ate-choices) { display:flex; flex-wrap:wrap; align-items:center; gap:4px 20px }
  :where(ate-choices > label) { display:flex; align-items:center; gap:6px; min-height:28px; cursor:pointer }
  :where(ate-choices input) { margin:0 }
  :where(ate-table-editor) { display:block; min-width:0 }
  :where(ate-table-editor > fieldset) { margin:0; padding:0; border:0 }
  :where(ate-table-editor ate-table) { max-height:320px; border-radius:6px }
  :where(ate-table-editor th) { position:sticky; top:0; z-index:1; white-space:nowrap }
  :where(ate-table-editor td) { padding:5px 6px }
  :where(ate-table-editor td :is(input:not([type=checkbox]),select)) { width:100%; min-width:84px }
  :where(ate-table-editor td:last-child) { white-space:nowrap }
  :where(ate-table-editor td button) { padding-inline:6px; margin-inline:2px }
  :where(ate-table-editor td button:last-child:enabled) { color:var(--atech-danger) }
  :where(ate-table-editor fieldset > button) { margin-top:8px }
  :where(ate-table) { padding:0; overflow:auto }
  :where(table) { width:100%; border-collapse:collapse; background:var(--atech-surface) }
  :where(th,td) { padding:6px 10px; text-align:start; border-bottom:1px solid var(--atech-separator) }
  :where(th) { color:var(--atech-muted); background:var(--atech-disabled-fill) }
  :where(tr[aria-selected=true]) { background:color-mix(in srgb,var(--atech-accent) 15%,transparent) }
  :where(ate-input,ate-select,ate-number) { display:block; min-width:0 }
  :where(.ate-field) { display:flex; flex-wrap:wrap; gap:4px 8px; align-items:center; min-height:28px }
  :where(.ate-field > input:not([type=checkbox],[type=radio]),.ate-field > select) { flex:1; width:100% }
  :where(.ate-label) { flex-basis:100% }
  :where(.ate-label:empty,.ate-unit:empty) { display:none }
  :where(ate-checkbox,ate-switch,ate-button) { display:inline-block; vertical-align:middle }
  :where(input[type=checkbox][role=switch]) { appearance:none; position:relative; margin:0; width:32px; height:18px; border-radius:10px; background:var(--atech-hover-border); cursor:pointer }
  :where(input[type=checkbox][role=switch]:checked) { background:var(--atech-accent) }
  :where(input[type=checkbox][role=switch]:disabled) { opacity:.55; cursor:not-allowed }
  :where(input[type=checkbox][role=switch])::after { content:""; position:absolute; inset-block-start:2px; inset-inline-start:2px; width:14px; height:14px; border-radius:50%; background:var(--atech-accent-text) }
  :where(input[type=checkbox][role=switch]:checked)::after { inset-inline-start:16px }
  @media (prefers-reduced-motion:no-preference) { :where(input[type=checkbox][role=switch])::after { transition:inset-inline-start .15s } }
  :where(fieldset) { border:1px solid var(--atech-separator); border-radius:6px; min-width:0 }
  ate-form, ate-fieldset, ate-ipv4, ate-combobox { display:block; min-width:0 }
  ate-fieldset > fieldset { display:grid; gap:inherit; margin:0; padding:0; border:0 }
  ate-choices[label]::before { content:attr(label); flex-basis:100% }
  ate-choices[label] { column-gap:20px; row-gap:4px }
  ate-radio > label { cursor:pointer }
  ate-combobox { position:relative }
  ate-combobox:has(input[aria-expanded=true]) { z-index:3 }
  ate-combobox input, ate-ipv4 input { width:100% }
  ate-ipv4 > div { margin-top:4px; display:flex; gap:4px; align-items:center }
  ate-ipv4 input { min-width:0; padding-inline:2px; text-align:center }
  .ate-picker, .ate-spin { flex:1; width:100% }
  .ate-spin { position: relative; display: block; min-width: 0; }
  .ate-spin input[type="number"] { width: 100%; }
  .ate-spin:has(.ate-spin-actions) input { padding-inline-end: 28px; }
  .ate-spin:has(.ate-spin-actions) input[type="number"] { appearance: textfield; }
  .ate-spin:has(.ate-spin-actions) input::-webkit-inner-spin-button,
  .ate-spin:has(.ate-spin-actions) input::-webkit-outer-spin-button { appearance: none; margin: 0; }
  .ate-spin-actions {
      position: absolute;
      inset-block: 1px;
      inset-inline-end: 1px;
      display: grid;
      grid-template-rows: 1fr 1fr;
      width: 22px;
      border-inline-start: 1px solid var(--atech-border);
  }
  .ate-spin .ate-spin-actions button {
      display: grid;
      place-items: center;
      height: auto;
      min-height: 0;
      padding: 0;
      border: 0;
      border-radius: 0;
      color: var(--atech-muted);
  }
  .ate-spin .ate-spin-actions button:hover:enabled { color: var(--atech-link); background: var(--atech-canvas); }
  .ate-spin .ate-spin-actions button:active:enabled { background: var(--atech-disabled-fill); }
  .ate-spin .ate-spin-actions button:disabled { color: var(--atech-disabled-text); }
  .ate-spin button.spin-up { border-block-end: 1px solid var(--atech-border); border-start-end-radius: 5px; }
  .ate-spin button.spin-down { border-end-end-radius: 5px; }
  .ate-spin-actions button::before {
      content: "";
      width: 5px;
      height: 5px;
      border: solid currentColor;
      border-width: 0 1.5px 1.5px 0;
      transform: translateY(-1px) rotate(45deg);
  }
  .ate-spin-actions .spin-up::before { transform: translateY(1px) rotate(225deg); }
  .ate-spin:has(input[readonly]) .ate-spin-actions { display: none; }

  .ate-field-error {
      display: block;
      margin-top: 2px;
      color: var(--atech-danger);
      font-size: 12px;
      overflow-wrap: anywhere;
  }
  .ate-menu {
      position: absolute;
      inset: calc(100% + 4px) 0 auto;
      overflow: auto;
      overscroll-behavior: contain;
      padding: 4px;
      border: 1px solid var(--atech-border);
      border-radius: 6px;
      background: var(--atech-surface);
      box-shadow: 0 4px 12px color-mix(in srgb, currentColor 12%, transparent);
  }
  .ate-menu.opens-above { inset: auto 0 calc(100% + 4px); }
  .ate-menu [role="option"] {
      display: flex;
      align-items: center;
      min-height: 28px;
      padding: 4px 8px;
      border-radius: 4px;
      overflow-wrap: anywhere;
      cursor: pointer;
  }
  .ate-menu [aria-selected="true"] { color: var(--atech-link); }
  .ate-menu .active { background: color-mix(in srgb, var(--atech-accent) 12%, var(--atech-surface)); }
  .ate-menu [aria-disabled="true"] { color: var(--atech-disabled-text); cursor: default; }
  .ate-picker { position: relative; min-width: 0; }
  .ate-picker input { padding-inline-end: 30px; text-overflow: ellipsis; }
  .ate-picker .ate-expand {
      position: absolute; inset: 1px 1px 1px auto; width: 28px; padding: 0;
      display: grid; place-items: center; pointer-events: none;
  }
  .ate-expand::after {
      content: ""; width: 6px; height: 6px; margin-top: -3px; transform: rotate(45deg);
      border: solid var(--atech-muted); border-width: 0 1.5px 1.5px 0;
  }
  .ate-picker input[aria-expanded="true"] + .ate-expand::after { transform: rotate(225deg); margin-top: 3px; }
  .ate-menu { max-height: min(220px, 48vh); font-size: 13px; }
  .ate-menu [role="option"]:hover { background: color-mix(in srgb, var(--atech-accent) 18%, var(--atech-surface)); }
  :where([hidden]:not([hidden="until-found"])) { display:none !important }
}
`;
    (document.head || document.documentElement).append(style);
    if (!globalThis.customElements || !globalThis.HTMLElement) return;

    // 包装原生控件，保留表单提交、浏览器校验、键盘操作和原生事件冒泡。
    const attributes = ["label", "unit", "name", "type", "value", "checked", "disabled", "required",
        "readonly", "placeholder", "min", "max", "step", "maxlength", "minlength", "pattern",
        "autocomplete", "inputmode", "spellcheck", "multiple", "form", "aria-label", "aria-describedby", "aria-invalid"];
    function register(tag, kind) {
        if (customElements.get(tag)) return;
        const toggle = ["checkbox", "switch", "radio"].includes(kind);
        const button = kind === "button";
        const select = kind === "select";
        customElements.define(tag, class extends HTMLElement {
            static get observedAttributes() { return attributes; }
            connectedCallback() {
                if (!this.control) {
                    const control = this.control = document.createElement(button || select ? kind : "input");
                    if (button) control.type = "button";
                    else if (!select) control.type = kind === "switch" ? "checkbox" : kind;
                    if (kind === "switch") control.setAttribute("role", "switch");
                    if (button) this.append(control);
                    else {
                        const field = document.createElement("label");
                        field.className = "ate-field";
                        this.caption = document.createElement("span");
                        this.unit = document.createElement("small");
                        this.unit.className = "ate-unit";
                        if (toggle) field.append(control, this.caption);
                        else {
                            this.caption.className = "ate-label";
                            field.append(this.caption, control, this.unit);
                        }
                        this.append(field);
                    }
                    for (const name of attributes) {
                        if (this.hasAttribute(name)) this.attributeChangedCallback(name, null, this.getAttribute(name));
                    }
                    if (tag === "ate-combobox") setupCombo(this);
                    if (kind === "number" && this.hasAttribute("spin")) setupSpin(control);
                    // 脚本可能在文档头运行，此时解析器尚未生成选项和按钮文字。
                    if (select || button) this.observer = new MutationObserver(() => this.collectChildren());
                }
                if (this.observer) {
                    this.collectChildren();
                    this.observer.observe(this, { childList:true });
                }
            }
            disconnectedCallback() { this.observer?.disconnect(); }
            collectChildren() {
                const children = [...this.childNodes].filter(node => button ? node !== this.control : node.matches?.("option,optgroup"));
                if (!children.length) return;
                this.control.append(...children);
                if (select && this.pendingValue != null) this.value = this.pendingValue;
            }
            attributeChangedCallback(name, oldValue, value) {
                if (!this.control) return;
                if (name === "label") {
                    if (this.caption) this.caption.textContent = value || "";
                    return;
                }
                if (name === "unit") {
                    if (this.unit) this.unit.textContent = value || "";
                    return;
                }
                if (name === "type") {
                    if (button) this.control.type = value || "button";
                    if (kind === "text") this.control.type = value || "text";
                    return;
                }
                if (select && name === "value") { this.value = value ?? ""; return; }
                if (value === null) this.control.removeAttribute(name);
                else this.control.setAttribute(name, value);
            }
            get value() { return this.control?.value ?? this.getAttribute("value") ?? ""; }
            set value(value) {
                if (!this.control) { this.setAttribute("value", value); return; }
                this.control.value = value;
                if (select) this.pendingValue = this.control.selectedIndex < 0 ? value : null;
            }
            get checked() { return this.control?.checked ?? this.hasAttribute("checked"); }
            set checked(value) {
                if (this.control) this.control.checked = value;
                else this.toggleAttribute("checked", Boolean(value));
            }
            get disabled() { return this.hasAttribute("disabled"); }
            set disabled(value) { this.toggleAttribute("disabled", Boolean(value)); }
            get name() { return this.getAttribute("name") || ""; }
            set name(value) { this.setAttribute("name", value); }
            focus(options) { this.control?.focus(options); }
            click() { this.control?.click(); }
        });
    }
    let nextErrorId = 0;

    function installFormValidation(form, signal) {
        const error = document.createElement("span");
        error.id = `ate-field-error-${++nextErrorId}`;
        error.className = "ate-field-error";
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
                const wrapper = control.closest("ate-number,ate-combobox,ate-input,ate-ipv4,ate-choices,ate-select");
                anchor = control;
                description = anchor.getAttribute("aria-describedby");
                anchor.setAttribute("aria-invalid", "true");
                anchor.setAttribute("aria-describedby", [description, error.id].filter(Boolean).join(" "));
                error.textContent = validationMessage(control);
                if (wrapper) wrapper.append(error);
                else control.after(error);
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

    function setupSpin(input) {
        if (input.step === "any") return;
        const container = document.createElement("span");
        container.className = "ate-spin";
        input.replaceWith(container);
        container.append(input);
        const actions = document.createElement("span");
        actions.className = "ate-spin-actions";
        for (const [direction, label] of [["up", "增加"], ["down", "减少"]]) {
            const button = document.createElement("button");
            button.type = "button";
            button.tabIndex = -1;
            button.className = `spin-${direction}`;
            button.setAttribute("aria-label", label + (input.labels[0]?.textContent.trim() ?? "数值"));
            button.addEventListener("mousedown", (event) => event.preventDefault());
            button.addEventListener("click", () => {
                if (input.matches(":disabled, [readonly]")) return;
                const previous = input.value;
                if (direction === "up") input.stepUp();
                else input.stepDown();
                input.focus();
                if (input.value !== previous) {
                    input.dispatchEvent(new Event("input", {bubbles: true}));
                    input.dispatchEvent(new Event("change", {bubbles: true}));
                }
            });
            actions.append(button);
        }
        container.append(actions);
    }

    let menuId = 0;
    function setupCombo(host) {
        const input = host.control;
        const menu = document.createElement("div");
        menu.id = `ate-options-${++menuId}`;
        menu.className = "ate-menu";
        menu.hidden = true;
        menu.setAttribute("role", "listbox");
        menu.setAttribute("aria-label", host.getAttribute("label") || "选项");
        input.setAttribute("role", "combobox");
        input.setAttribute("aria-controls", menu.id);
        input.setAttribute("aria-autocomplete", "list");
        input.setAttribute("aria-expanded", "false");
        input.autocomplete = "off";
        const box = document.createElement("span");
        box.className = "ate-picker";
        input.replaceWith(box);
        const arrow = document.createElement("span");
        arrow.className = "ate-expand";
        box.append(input, arrow);
        box.parentElement.after(menu);
        host.setOptions = source => {
            host.events?.abort();
            host.events = new AbortController();
            const options = typeof source === "function" ? source :
                query => source.filter(item => item.toLowerCase().includes(query.toLowerCase()));
            menu.hidden = true;
            input.setAttribute("aria-expanded", "false");
            input.removeAttribute("aria-activedescendant");
            input.setCustomValidity("");
            installPicker(input, menu, host.events.signal, options, host.hasAttribute("strict"));
        };
    }

    function installPicker(input, menu, signal, options, strict) {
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
            const matches = options(query);
            for (const [index, name] of matches.entries()) {
                const item = document.createElement("div");
                item.id = `${menu.id}-${index}`;
                item.setAttribute("role", "option");
                item.setAttribute("aria-selected", String(name === selected));
                item.textContent = name;
                menu.append(item);
            }
            if (!matches.length) menu.textContent = strict ? "没有匹配的选项" : "使用自定义值";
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
        if (strict && selected && !options("").includes(selected)) input.setCustomValidity("请从列表选择有效选项。");
        input.addEventListener("click", () => {
            if (!menu.hidden) return close();
            if (input.value === selected) input.select();
            open(input.value === selected ? "" : input.value);
        }, {signal});
        input.addEventListener("input", () => {
            if (menu.hidden && input.value === selected && input.validity.valid) return;
            const valid = options("").includes(input.value);
            if (valid) selected = input.value;
            input.setCustomValidity(!strict || valid ? "" : "请从列表选择有效选项。");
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

    customElements.define("ate-ipv4", class extends HTMLElement {
        connectedCallback() {
            if (this.parts) return;
            const caption = document.createElement("span");
            caption.textContent = this.getAttribute("label");
            const group = document.createElement("div");
            group.setAttribute("role", "group");
            group.setAttribute("aria-label", caption.textContent);
            this.append(caption, group);
            const controls = this.parts = [];
            for (let index = 0; index < 4; index++) {
                const input = document.createElement("input");
                input.inputMode = "numeric";
                input.pattern = "[0-9]{1,3}";
                input.maxLength = 3;
                input.required = this.hasAttribute("required");
                input.placeholder = "0";

                input.setAttribute("aria-label", `${this.getAttribute("label")} 第 ${index + 1} 段`);
                if (index) group.append(".");
                group.append(input);
                controls.push(input);
                input.addEventListener("input", () => {
                    input.setCustomValidity(Number(input.value) > 255 ? "地址段不能超过 255。" : "");
                });
                input.addEventListener("keydown", event => {
                    if (event.key === ".") {
                        event.preventDefault();
                        controls[index + 1]?.select();
                    } else if (event.key === "Backspace" && !input.value) {
                        event.preventDefault();
                        controls[index - 1]?.select();
                    }
                });
                input.addEventListener("paste", event => {
                    const text = event.clipboardData.getData("text").trim();
                    if (!text.includes(".")) return;
                    event.preventDefault();
                    if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(text)) {
                        input.value = "";
                        input.dispatchEvent(new Event("input", {bubbles: true}));
                        return;
                    }
                    const values = text.split(".");
                    controls.forEach((part, i) => {
                        part.value = values[i];
                        part.dispatchEvent(new Event("input", {bubbles: true}));
                    });
                });
            }
            this.value = this.getAttribute("value") || "";
        }
        get value() { return this.parts.map(part => part.value).join("."); }
        set value(value) {
            const parts = value.split(".");
            this.parts.forEach((part, index) => {
                part.value = parts[index] ?? "";
                part.setCustomValidity(Number(part.value) > 255 ? "地址段不能超过 255。" : "");
            });
        }
    });

    class Container extends HTMLElement {
        connectedCallback() {
            if (!this.control) {
                this.control = document.createElement(this.localName.slice(4));
                this.append(this.control);
                this.initialize();
            }
            // 宿主可能在解析子节点前就注册组件。
            const collect = () => {
                for (const child of [...this.childNodes]) {
                    if (child !== this.control) this.control.append(child);
                }
            };
            collect();
            this.observer = new MutationObserver(collect);
            this.observer.observe(this, {childList:true});
        }
        disconnectedCallback() { this.observer?.disconnect(); }
    }
    customElements.define("ate-fieldset", class extends Container {
        static get observedAttributes() { return ["disabled"]; }
        get disabled() { return this.hasAttribute("disabled"); }
        set disabled(value) { this.toggleAttribute("disabled", Boolean(value)); }
        initialize() { this.control.disabled = this.disabled; }
        attributeChangedCallback() { if (this.control) this.initialize(); }
    });
    customElements.define("ate-form", class extends Container {
        initialize() {
            this.control.addEventListener("submit", event => event.preventDefault());
            installFormValidation(this.control);
        }
        field(name) {
            const fields = this.querySelectorAll("ate-ipv4,ate-number,ate-input,ate-switch,ate-checkbox,ate-combobox,ate-select");
            const group = [...this.querySelectorAll("ate-choices[name]")].find(item => item.getAttribute("name") === name);
            return group ?? [...fields].find(item => item.getAttribute("name") === name)
                ?? this.control.elements.namedItem(name);
        }
        load(values) {
            for (const [name, value] of Object.entries(values)) {
                const field = this.field(name);
                if (!field) continue;
                if (typeof value === "boolean") field.checked = value;
                else field.value = value;
            }
        }
        values() {
            const data = Object.fromEntries(new FormData(this.control));
            for (const input of this.control.querySelectorAll("input[name]:enabled")) {
                if (input.type === "number") data[input.name] = input.valueAsNumber;
                if (input.type === "checkbox") data[input.name] = input.checked;
            }
            for (const address of this.querySelectorAll("ate-ipv4[name]")) {
                if (!address.parts[0].matches(":disabled")) data[address.getAttribute("name")] = address.value;
            }
            return data;
        }
        checkValidity() { return this.control.checkValidity(); }
    });
    customElements.define("ate-choices", class extends HTMLElement {
        get value() { return this.querySelector("ate-radio input:checked")?.value ?? ""; }
        set value(value) {
            for (const radio of this.querySelectorAll("ate-radio")) radio.checked = radio.value === value;
        }
    });
    register("ate-combobox", "text");
    for (const kind of ["input", "select", "number", "checkbox", "switch", "radio", "button"]) {
        register("ate-" + kind, kind === "input" ? "text" : kind);
    }
    // 行操作只移动原节点，保留未完成的数字输入、校验状态及未展示的业务字段。
    if (!customElements.get("ate-table-editor")) customElements.define("ate-table-editor", class extends HTMLElement {
        static get observedAttributes() { return ["disabled"]; }
        get disabled() { return this.hasAttribute("disabled"); }
        set disabled(value) { this.toggleAttribute("disabled", Boolean(value)); }
        attributeChangedCallback() {
            if (this.group) this.group.disabled = this.hasAttribute("disabled");
        }
        configure(columns, rows = []) {
            const keys = new Set();
            for (const {key, type = "text", options} of columns) {
                if (!key || keys.has(key) || !["text", "number", "checkbox", "select"].includes(type)) {
                    throw new TypeError("请检查列名、重复列或列类型");
                }
                if (type === "select" && !options?.length) throw new TypeError("下拉列需要选项");
                keys.add(key);
            }
            if (!keys.size) throw new TypeError("至少需要一列");
            this.columns = columns;
            this.group = document.createElement("fieldset");
            this.group.disabled = this.hasAttribute("disabled");
            const viewport = document.createElement("ate-table");
            const table = document.createElement("table");
            table.setAttribute("aria-label", this.getAttribute("label") || "编辑表格");
            const header = table.createTHead().insertRow();
            for (const column of [...columns, {label:"操作"}]) {
                const th = document.createElement("th");
                th.scope = "col";
                th.textContent = column.label || column.key;
                header.append(th);
            }
            this.body = table.createTBody();
            viewport.append(table);
            const add = document.createElement("button");
            add.type = "button";
            add.textContent = "添加行";
            add.onclick = () => {
                const row = this.appendRow({});
                this.refresh();
                row.cells[0].firstChild.focus();
                this.changed();
            };
            this.group.append(viewport, add);
            this.replaceChildren(this.group);
            this.rows = rows;
        }
        set rows(values) {
            this.body.replaceChildren();
            for (const value of values) this.appendRow(value);
            this.refresh();
        }
        get rows() {
            return Array.from(this.body.rows, row => {
                const entries = this.columns.map(({key, type}, index) => {
                    const input = row.cells[index].firstChild;
                    const value = type === "checkbox" ? input.checked :
                        type === "number" ? (input.value === "" ? null : input.valueAsNumber) : input.value;
                    return [key, value];
                });
                return {...row.original, ...Object.fromEntries(entries)};
            });
        }
        reportValidity() {
            return [...this.body.querySelectorAll("input,select")].every(input => input.reportValidity());
        }
        changed() {
            for (const type of ["input", "change"]) this.dispatchEvent(new Event(type, {bubbles:true}));
        }
        appendRow(value) {
            const row = this.body.insertRow();
            row.original = {...value};
            for (const column of this.columns) {
                const {key, type = "text", options} = column;
                const input = document.createElement(type === "select" ? "select" : "input");
                if (type === "select") {
                    for (const option of options) input.add(new Option(option.label, option.value));
                } else input.type = type;
                for (const name of ["min", "max", "step", "required", "placeholder", "pattern"]) {
                    if (column[name] != null) input[name] = column[name];
                }
                const initial = Object.hasOwn(value, key) ? value[key] : column.defaultValue;
                if (type === "checkbox") input.checked = Boolean(initial);
                else if (initial != null || type !== "select") input.value = initial ?? "";
                if (type === "select" && input.selectedIndex < 0) {
                    // 旧选值不在当前选项内时必须重新选择，不能静默覆盖为空值。
                    input.setCustomValidity("请重新选择有效选项");
                    input.oninput = () => input.setCustomValidity("");
                }
                row.insertCell().append(input);
            }
            const actions = row.insertCell();
            for (const [label, delta] of [["上移", -1], ["下移", 1], ["删除", 0]]) {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = label;
                button.onclick = () => {
                    const index = row.sectionRowIndex;
                    if (delta < 0) row.previousElementSibling.before(row);
                    else if (delta > 0) row.nextElementSibling.after(row);
                    else row.remove();
                    this.refresh();
                    const target = delta ? row : this.body.rows[Math.min(index, this.body.rows.length - 1)];
                    (target?.cells[0].firstChild ?? this.group.lastChild).focus();
                    this.changed();
                };
                actions.append(button);
            }
            return row;
        }
        refresh() {
            const rows = this.body.rows;
            for (const row of rows) {
                const index = row.sectionRowIndex;
                const prefix = `第 ${index + 1} 行 `;
                this.columns.forEach(({label, key}, i) => {
                    row.cells[i].firstChild.setAttribute("aria-label", prefix + (label || key));
                });
                const buttons = row.lastChild.children;
                buttons[0].disabled = index === 0;
                buttons[1].disabled = index === rows.length - 1;
                for (const button of buttons) button.setAttribute("aria-label", prefix + button.textContent);
            }
            this.group.lastChild.textContent = rows.length ? "添加行" : "暂无数据，添加首行";
        }
    });
    for (const tag of ["ate-panel", "ate-alert", "ate-table"]) {
        if (!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {
            connectedCallback() {
                if (tag === "ate-alert" && !this.hasAttribute("role")) this.setAttribute("role", "status");
            }
        });
    }
})();
