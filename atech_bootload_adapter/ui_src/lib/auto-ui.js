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
  :where(ate-table) { padding:0; overflow:auto }
  :where(table) { width:100%; border-collapse:collapse; background:var(--atech-surface) }
  :where(th,td) { padding:6px 10px; text-align:start; border-bottom:1px solid var(--atech-separator) }
  :where(th) { color:var(--atech-muted); background:var(--atech-disabled-fill) }
  :where(tr[aria-selected=true]) { background:color-mix(in srgb,var(--atech-accent) 15%,transparent) }
  :where(ate-input,ate-select,ate-number) { display:block; min-width:0 }
  :where(.ate-field) { display:flex; flex-wrap:wrap; gap:4px 8px; align-items:center; min-height:28px }
  :where(.ate-field > input:not([type=checkbox]),.ate-field > select) { flex:1; width:100% }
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
  :where([hidden]:not([hidden="until-found"])) { display:none !important }
}
`;
    (document.head || document.documentElement).append(style);
    if (!globalThis.customElements || !globalThis.HTMLElement) return;

    // 包装原生控件，保留表单提交、浏览器校验、键盘操作和原生事件冒泡。
    const attributes = ["label", "unit", "name", "type", "value", "checked", "disabled", "required",
        "readonly", "placeholder", "min", "max", "step", "maxlength", "minlength", "pattern",
        "autocomplete", "multiple", "form", "aria-label", "aria-describedby", "aria-invalid"];
    function register(tag, kind) {
        if (customElements.get(tag)) return;
        const toggle = kind === "checkbox" || kind === "switch";
        const button = kind === "button";
        const select = kind === "select";
        customElements.define(tag, class extends HTMLElement {
            static get observedAttributes() { return attributes; }
            connectedCallback() {
                if (!this.control) {
                    const control = this.control = document.createElement(button || select ? kind : "input");
                    if (button) control.type = "button";
                    else if (!select) control.type = toggle ? "checkbox" : kind;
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
    for (const kind of ["input", "select", "number", "checkbox", "switch", "button"]) {
        register("ate-" + kind, kind === "input" ? "text" : kind);
    }
    for (const tag of ["ate-panel", "ate-alert", "ate-table"]) {
        if (!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {
            connectedCallback() {
                if (tag === "ate-alert" && !this.hasAttribute("role")) this.setAttribute("role", "status");
            }
        });
    }
})();
