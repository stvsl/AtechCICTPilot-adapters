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
    // 包装原生控件，保留表单提交、浏览器校验、键盘操作和原生事件冒泡。
    const attributes = ["label", "unit", "name", "type", "value", "checked", "disabled", "required",
        "readonly", "placeholder", "min", "max", "step", "maxlength", "minlength", "pattern",
        "autocomplete", "inputmode", "spellcheck", "multiple", "accept", "form", "aria-label", "aria-describedby", "aria-invalid"];
    // 样式与组件分别去重：宿主可能只注入了基础样式，或仅注册了部分组件。
    const previous = document.getElementById("atech-auto-ui-components") || document.getElementById("atech-auto-ui");
    if (previous?.hasAttribute("data-ate-library") && globalThis.customElements?.get("ate-confirm")) return;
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
  :where(input:not([type]),input:is([type=text],[type=number],[type=password],[type=email],[type=url],[type=tel],[type=search]),textarea):enabled {
    caret-color:var(--atech-foreground); cursor:text;
  }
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
  ate-confirm:not([hidden]) { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:10px 12px;
    color:var(--atech-foreground); background:var(--atech-surface); border:1px solid var(--atech-separator);
    border-inline-start:3px solid var(--atech-accent); border-radius:8px }
  ate-confirm[variant=danger] { border-inline-start-color:var(--atech-danger) }
  ate-confirm > strong { flex:1 1 200px; min-width:0; overflow-wrap:anywhere }
  ate-confirm > .ate-confirm-actions { display:flex; flex-wrap:wrap; gap:8px; margin-inline-start:auto; justify-content:flex-end }
  ate-file input[type=file] { min-width:0; overflow:hidden; text-overflow:ellipsis }
  ate-file input::file-selector-button { font:inherit; color:inherit; background:var(--atech-surface); cursor:pointer;
    border:1px solid var(--atech-border); padding:4px 12px; margin-inline-end:8px; border-radius:6px; min-height:28px }
  ate-file input:enabled:hover::file-selector-button { border-color:var(--atech-hover-border); background:var(--atech-disabled-fill) }
  ate-file input:disabled::file-selector-button { cursor:not-allowed; color:var(--atech-disabled-text) }
  :where(ate-tabs) { display:block; min-width:0 }
  ate-tabs > [role=tablist] { display:flex; gap:16px; overflow-x:auto; margin-bottom:12px; border-bottom:1px solid var(--atech-separator) }
  ate-tabs > [role=tablist] > button { flex:none; border:none; border-radius:0; padding:6px 4px 10px; font-size:14px; color:var(--atech-muted); background:transparent }
  ate-tabs > [role=tablist] > button:is(:hover,[aria-selected=true]) { color:var(--atech-accent) }
  ate-tabs > [role=tablist] > button[aria-selected=true] { font-weight:600; box-shadow:inset 0 -3px var(--atech-accent) }
  ate-tabs > [role=tablist] > button:focus-visible { outline:2px solid var(--atech-accent); outline-offset:-2px }
  ate-tabs > [role=tabpanel][hidden] { display:none !important }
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
  :where(ate-file,ate-input,ate-select,ate-number) { display:block; min-width:0 }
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
  ate-select .ate-picker > select:not([multiple]) {
      appearance: none; -webkit-appearance: none; width: 100%; padding-inline-end: 30px;
      text-overflow: ellipsis; background-image: none; cursor: pointer;
  }
  ate-select .ate-picker > select:disabled { cursor: not-allowed; }
  ate-select select[aria-expanded=true] { border-color: var(--atech-accent); }
  ate-select select[aria-expanded=true] + .ate-expand::after { transform: rotate(225deg); margin-top: 3px; }
  ate-select select[multiple] + .ate-expand { display: none; }
  .ate-menu.ate-select-list {
      position: fixed; inset: auto; margin: 0; z-index: 10000; color: var(--atech-foreground);
      font: inherit; line-height: 1.5; text-align: start;
  }
  .ate-select-list [aria-selected=true] { font-weight: 600; }
  .ate-select-list [aria-selected=true]::after { content: "✓"; margin-inline-start: auto; padding-inline-start: 8px; }
  .ate-select-list .ate-group { padding: 4px 8px; color: var(--atech-muted); font-size: 12px; }
  ate-tree { display:block; min-width:0; overflow:auto; padding:2px 9px 4px 1px; overscroll-behavior:contain;
      scrollbar-color:color-mix(in srgb,var(--atech-muted) 38%,transparent) transparent; scrollbar-width:thin }
  ate-tree:hover { scrollbar-color:var(--atech-hover-border) transparent }
  ate-tree [role=treeitem] { outline:none; min-width:0 }
  ate-tree > [role=treeitem] + [role=treeitem][aria-expanded] { margin-block-start:8px }
  ate-tree [role=group] { margin-inline-start:12px; padding-inline-start:7px; border-inline-start:1px solid var(--atech-separator) }
  ate-tree .ate-tree-row {
      display:flex; gap:8px; align-items:center; min-height:29px; margin:1px 0; padding:4px 9px;
      border-radius:6px; cursor:pointer; user-select:none; line-height:1.45; position:relative;
  }
  ate-tree .ate-tree-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  ate-tree [aria-expanded] > .ate-tree-row { font-weight:600; color:var(--atech-foreground) }
  ate-tree [aria-expanded] > .ate-tree-row::before {
      content:""; flex:none; width:5px; height:5px; border:solid var(--atech-muted);
      border-width:0 1.5px 1.5px 0; transform:rotate(-45deg);
  }
  ate-tree [aria-expanded=true] > .ate-tree-row::before { transform:translateY(-2px) rotate(45deg) }
  ate-tree .ate-tree-count { margin-inline-start:auto; font-size:11px; font-weight:500; color:var(--atech-muted);
      background:var(--atech-disabled-fill); padding:1px 6px; border-radius:10px; font-variant-numeric:tabular-nums }
  ate-tree .ate-tree-row:hover { background:color-mix(in srgb,var(--atech-foreground) 6%,transparent) }
  ate-tree [aria-selected=true] > .ate-tree-row {
      color:var(--atech-link); background:color-mix(in srgb,var(--atech-accent) 13%,transparent); font-weight:600;
  }
  ate-tree [aria-selected=true] > .ate-tree-row::before {
      content:""; position:absolute; inset:6px auto 6px 0; width:3px; border-radius:3px; background:var(--atech-accent);
  }
  ate-tree [role=treeitem]:focus-visible > .ate-tree-row { outline:2px solid var(--atech-accent); outline-offset:-2px }
  ate-tree .ate-tree-empty { text-align:center; padding:16px 4px; color:var(--atech-muted) }
  .ate-clearable { position:relative; display:block; flex:1; width:100%; min-width:0; --clear-end:4px }
  .ate-clearable.ate-picker, .ate-clearable.ate-spin { --clear-end:28px }
  .ate-clearable:has(> input[type=number]):not(.ate-spin) { --clear-end:22px }
  .ate-clearable > input { width:100%; padding-inline-end:calc(var(--clear-end) + 24px) !important }
  .ate-clearable > input[type=search]::-webkit-search-cancel-button { appearance:none }
  button.ate-clear {
      display:grid; place-items:center; padding:0; min-height:0; width:19px; height:19px; border:0;
      border-radius:50%; background:transparent; color:var(--atech-muted); font:16px/1 sans-serif; cursor:pointer;
  }
  .ate-clearable > .ate-clear { position:absolute; inset-inline-end:var(--clear-end); top:50%; transform:translateY(-50%) }
  ate-ipv4 .ate-clear { flex:none }
  button.ate-clear:hover { color:var(--atech-foreground); background:var(--atech-disabled-fill) }
  .ate-clearable:has(input:is(:disabled,[readonly])) .ate-clear, ate-ipv4:has(input:is(:disabled,[readonly])) .ate-clear,
  button.ate-clear:disabled, button.ate-clear[hidden] { display:none }
  ate-table-editor td[data-cell] { min-width:84px; height:40px; overflow-wrap:anywhere; cursor:text }
  ate-table-editor td[data-cell]:hover { background:var(--atech-disabled-fill) }
  ate-table-editor td[data-cell]:focus-visible, ate-table-editor td[data-cell]:focus-within { outline:1px solid var(--atech-accent); outline-offset:-1px }
  ate-table-editor td[aria-invalid=true] { color:var(--atech-danger); box-shadow:inset 0 -2px var(--atech-danger) }
  ate-table-editor fieldset:disabled td[data-cell] { cursor:default; color:var(--atech-disabled-text) }
  ate-table-editor td button.ate-clear { color:var(--atech-muted); margin:0; padding:0 }
  :where([hidden]:not([hidden="until-found"])) { display:none !important }
}
`;
    if (!previous?.hasAttribute("data-ate-library")) {
        style.setAttribute("data-ate-library", "");
        if (previous) style.id = "atech-auto-ui-components";
        (document.head || document.documentElement).append(style);
    }
    if (!globalThis.customElements || !globalThis.HTMLElement) return;

    function define(tag, component) {
        if (!customElements.get(tag)) customElements.define(tag, component);
    }
    register("ate-file", "file");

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
                    if (select) setupSelect(this, control);
                    if (tag === "ate-combobox") setupCombo(this);
                    if (kind === "number" && this.hasAttribute("spin")) setupSpin(control);
                    if (["text", "number", "search", "email", "url", "tel", "password"].includes(control.type)) {
                        setupClear(this, [control]);
                    }
                    // 脚本可能在文档头运行，此时解析器尚未生成选项和按钮文字。
                    if (select || button) this.observer = new MutationObserver(() => this.collectChildren());
                }
                if (this.observer) {
                    this.collectChildren();
                    this.observer.observe(this, { childList:true });
                }
            }
            disconnectedCallback() { this.observer?.disconnect(); this.closeMenu?.(); }
            collectChildren() {
                const children = [...this.childNodes].filter(node => button ? node !== this.control : node.matches?.("option,optgroup"));
                if (!children.length) return;
                this.control.append(...children);
                if (select && this.pendingValue != null) this.value = this.pendingValue;
            }
            attributeChangedCallback(name, oldValue, value) {
                if (!this.control) return;
                if (select) this.closeMenu?.();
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
                this.syncClear?.();
            }
            get files() { return this.control?.files ?? null; }
            get value() { return this.control?.value ?? this.getAttribute("value") ?? ""; }
            set value(value) {
                if (!this.control) { this.setAttribute("value", value); return; }
                if (select) this.closeMenu?.();
                this.control.value = value;
                this.syncClear?.();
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

    // 清空操作和手工编辑走相同的事件路径；IPv4 四段作为一个值更新。
    function setupClear(host, inputs, box) {
        const first = inputs[0];
        if (!box) {
            box = first.parentElement;
            if (!box.matches(".ate-picker, .ate-spin")) {
                box = document.createElement("span");
                first.replaceWith(box);
                box.append(first);
            }
            box.classList.add("ate-clearable");
        }
        const clear = document.createElement("button");
        clear.type = "button";
        clear.className = "ate-clear";
        clear.tabIndex = -1;
        clear.textContent = "×";
        clear.setAttribute("aria-label", "清空" + (host.getAttribute("label") || host.getAttribute("aria-label") || "输入"));
        box.append(clear);
        host.syncClear = () => {
            clear.hidden = !inputs.some(input => input.value || input.validity.badInput);
        };
        host.addEventListener("input", host.syncClear);
        host.addEventListener("focusin", host.syncClear);
        host.syncClear();
        clear.addEventListener("mousedown", event => event.preventDefault());
        clear.addEventListener("click", event => {
            event.preventDefault();
            if (first.matches(":disabled, [readonly]")) return;
            host.value = "";
            first.focus();
            for (const type of ["input", "change"]) first.dispatchEvent(new Event(type, {bubbles:true}));
        });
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
    // 原控件继续负责表单、校验与焦点，只替换单选下拉的系统弹窗。
    function setupSelect(host, control) {
        const box = document.createElement("span");
        box.className = "ate-picker";
        control.replaceWith(box);
        const arrow = document.createElement("span");
        arrow.className = "ate-expand";
        box.append(control, arrow);
        const menu = document.createElement("div");
        menu.className = "ate-menu ate-select-list";
        menu.id = `ate-options-${++menuId}`;
        menu.hidden = true;
        menu.setAttribute("role", "listbox");
        if (menu.showPopover) menu.setAttribute("popover", "manual");
        host.append(menu);
        control.setAttribute("aria-controls", menu.id);
        control.setAttribute("aria-expanded", "false");
        let active;
        let listeners;
        const enabled = item => item.getAttribute("aria-disabled") !== "true";

        function close() {
            if (menu.hidden) return;
            listeners.abort();
            menu.hidePopover?.();
            menu.hidden = true;
            control.setAttribute("aria-expanded", "false");
            control.removeAttribute("aria-activedescendant");
            active = undefined;
        }
        host.closeMenu = close;

        function highlight(item) {
            if (!item || !enabled(item)) return;
            active?.classList.remove("active");
            active = item;
            item.classList.add("active");
            control.setAttribute("aria-activedescendant", item.id);
            item.scrollIntoView({block: "nearest"});
        }

        function choose(item) {
            if (!item || !enabled(item) || control.matches(":disabled")) return;
            const index = Number(item.dataset.index);
            close();
            if (index === control.selectedIndex) return;
            control.selectedIndex = index;
            for (const type of ["input", "change"]) control.dispatchEvent(new Event(type, {bubbles: true}));
        }

        function open() {
            if (control.matches(":disabled") || control.multiple) return;
            menu.replaceChildren();
            let previous;
            for (const option of control.options) {
                if (option.hidden || option.parentElement.hidden) continue;
                const group = option.closest("optgroup");
                if (group && group !== previous) {
                    const heading = document.createElement("div");
                    heading.className = "ate-group";
                    heading.textContent = group.label;
                    menu.append(heading);
                }
                previous = group;
                const item = document.createElement("div");
                item.id = `${menu.id}-${option.index}`;
                item.dataset.index = option.index;
                item.textContent = option.label;
                item.setAttribute("role", "option");
                item.setAttribute("aria-selected", String(option.selected));
                item.setAttribute("aria-disabled", String(option.matches(":disabled")));
                menu.append(item);
            }
            if (!menu.childElementCount) return;
            const rect = control.getBoundingClientRect();
            const below = innerHeight - rect.bottom - 8;
            const above = rect.top - 8;
            menu.style.width = `${rect.width}px`;
            menu.style.left = `${rect.left}px`;
            menu.hidden = false;
            menu.showPopover?.();
            const up = below < Math.min(220, menu.scrollHeight + 2) && above > below;
            menu.style.maxHeight = `${Math.max(0, Math.min(220, up ? above : below))}px`;
            menu.style.top = up ? "auto" : `${rect.bottom + 4}px`;
            menu.style.bottom = up ? `${innerHeight - rect.top + 4}px` : "auto";
            control.setAttribute("aria-expanded", "true");
            const items = [...menu.querySelectorAll("[role=option]")].filter(enabled);
            highlight(items.find(item => item.getAttribute("aria-selected") === "true") ?? items[0]);
            listeners = new AbortController();
            const opts = {capture: true, signal: listeners.signal};
            window.addEventListener("resize", close, opts);
            window.addEventListener("scroll", event => { if (!menu.contains(event.target)) close(); }, opts);
            document.addEventListener("pointerdown", event => { if (!host.contains(event.target)) close(); }, opts);
        }

        control.addEventListener("mousedown", event => {
            if (control.multiple || event.button !== 0) return;
            event.preventDefault();
            control.focus();
        });
        control.addEventListener("click", event => {
            if (control.multiple) return;
            event.preventDefault();
            if (menu.hidden) open(); else close();
        });
        control.addEventListener("blur", close);
        control.addEventListener("keydown", event => {
            if (control.multiple) return;
            if (event.key === "Tab") return close();
            if (["Enter", " ", "F4"].includes(event.key) || (event.altKey && event.key === "ArrowDown")) {
                event.preventDefault();
                if (menu.hidden) open(); else choose(active);
                return;
            }
            if (menu.hidden) return;
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close();
                return;
            }
            if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return close();
            event.preventDefault();
            const items = [...menu.querySelectorAll("[role=option]")].filter(enabled);
            const index = items.indexOf(active);
            highlight(items[{ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1}[event.key]]);
        });
        menu.addEventListener("mousedown", event => event.preventDefault());
        menu.addEventListener("click", event => choose(event.target.closest("[role=option]")));
    }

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
            open(input.value === selected ? "" : input.value);
        }, {signal});
        input.addEventListener("input", () => {
            if (menu.hidden && input.value === selected && input.validity.valid) return;
            const valid = !input.value || options("").includes(input.value);
            if (valid) selected = input.value;
            input.setCustomValidity(!strict || valid ? "" : "请从列表选择有效选项。");
            if (!input.value) return close();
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

    define("ate-ipv4", class extends HTMLElement {
        static get observedAttributes() { return ["disabled", "readonly"]; }
        attributeChangedCallback() {
            for (const input of this.parts ?? []) {
                input.disabled = this.hasAttribute("disabled");
                input.readOnly = this.hasAttribute("readonly");
            }
        }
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
                input.addEventListener("input", event => {
                    input.setCustomValidity(Number(input.value) > 255 ? "地址段不能超过 255。" : "");
                    if (!event.isComposing && event.inputType?.startsWith("insert") && input.value.length === 3
                        && input.selectionStart === 3 && input.validity.valid) {
                        controls[index + 1]?.select();
                    }
                });
                input.addEventListener("keydown", event => {
                    if (input.readOnly || event.isComposing) return;
                    if (event.key === ".") {
                        event.preventDefault();
                        if (input.value && input.validity.valid && input.selectionStart === input.selectionEnd) controls[index + 1]?.select();
                    } else if (event.key === "Backspace" && !input.value) {
                        event.preventDefault();
                        controls[index - 1]?.select();
                    }
                });
                input.addEventListener("paste", event => {
                    if (input.readOnly) return;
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
            this.attributeChangedCallback();
            setupClear(this, controls, group);
            this.value = this.getAttribute("value") || "";
        }
        get value() { return this.parts.some(part => part.value) ? this.parts.map(part => part.value).join(".") : ""; }
        set value(value) {
            const parts = value.split(".");
            this.parts.forEach((part, index) => {
                part.value = parts[index] ?? "";
                part.setCustomValidity(Number(part.value) > 255 ? "地址段不能超过 255。" : "");
            });
            this.syncClear();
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
    define("ate-fieldset", class extends Container {
        static get observedAttributes() { return ["disabled"]; }
        get disabled() { return this.hasAttribute("disabled"); }
        set disabled(value) { this.toggleAttribute("disabled", Boolean(value)); }
        initialize() { this.control.disabled = this.disabled; }
        attributeChangedCallback() { if (this.control) this.initialize(); }
    });
    define("ate-form", class extends Container {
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
    // 只切换面板可见性，不销毁页内控件、输入草稿和事件绑定。
    let tabSequence = 0;
    define("ate-tabs", class extends HTMLElement {
        connectedCallback() {
            if (!this.bar) {
                this.bar = document.createElement("div");
                this.bar.setAttribute("role", "tablist");
                this.bar.setAttribute("aria-label", this.getAttribute("aria-label") || "标签页");
                this.prepend(this.bar);
                this.bar.onclick = event => this.select(event.target);
                this.bar.onkeydown = event => {
                    const tabs = [...this.bar.children];
                    const index = tabs.indexOf(event.target);
                    const next = {ArrowLeft:index - 1, ArrowRight:index + 1, Home:0, End:tabs.length - 1}[event.key];
                    if (!Number.isInteger(next) || index < 0) return;
                    event.preventDefault();
                    const tab = tabs[(next + tabs.length) % tabs.length];
                    if (this.select(tab)) tab.focus();
                };
                this.observer = new MutationObserver(() => this.refresh());
            }
            this.refresh();
            this.observer.observe(this, {childList:true});
        }
        disconnectedCallback() { this.observer.disconnect(); }
        refresh() {
            this.panels = [...this.children].filter(node => node.hasAttribute("data-tab"));
            this.bar.replaceChildren(...this.panels.map(panel => {
                const button = document.createElement("button");
                button.type = "button";
                button.id = `ate-tab-${++tabSequence}`;
                button.value = panel.dataset.tab;
                button.textContent = panel.dataset.label || button.value;
                panel.id ||= `${button.id}-panel`;
                button.setAttribute("role", "tab");
                button.setAttribute("aria-controls", panel.id);
                panel.setAttribute("role", "tabpanel");
                panel.setAttribute("aria-labelledby", button.id);
                panel.tabIndex = 0;
                return button;
            }));
            if (this.panels.length) this.value = this.value;
        }
        get value() { return this.getAttribute("value") ?? ""; }
        set value(key) {
            if (!this.bar) { this.setAttribute("value", key); return; }
            const tabs = [...this.bar.children];
            const current = tabs.find(tab => tab.value === key) || tabs[0];
            this.setAttribute("value", current?.value ?? key);
            tabs.forEach((tab, index) => {
                const active = tab === current;
                tab.tabIndex = active ? 0 : -1;
                tab.setAttribute("aria-selected", String(active));
                this.panels[index].hidden = !active;
            });
        }
        select(tab) {
            if (tab.parentElement !== this.bar || tab.value === this.value) return false;
            const detail = {from:this.value, to:tab.value};
            if (!this.dispatchEvent(new CustomEvent("beforetabchange", {bubbles:true, cancelable:true, detail}))) {
                if (this.bar.contains(document.activeElement)) this.bar.querySelector('[aria-selected="true"]')?.focus();
                return false;
            }
            this.value = tab.value;
            this.dispatchEvent(new CustomEvent("tabchange", {bubbles:true, detail}));
            this.dispatchEvent(new Event("change", {bubbles:true}));
            return true;
        }
    });
    // 树节点只在配置时创建，过滤与折叠保留节点身份和叶子选中状态。
    define("ate-tree", class extends HTMLElement {
        constructor() {
            super();
            this.leaves = new Map();
            this.addEventListener("click", event => {
                const row = event.target.closest(".ate-tree-row");
                if (row) this.activate(row.parentElement);
            });
            this.addEventListener("keydown", event => this.navigate(event));
        }
        connectedCallback() { this.setAttribute("role", "tree"); }
        configure(nodes, value = "") {
            const leaves = new Map();
            const build = node => {
                const item = document.createElement("div");
                item.setAttribute("role", "treeitem");
                item.setAttribute("aria-label", node.label);
                item.tabIndex = -1;
                item.dataset.search = `${node.label} ${node.keywords ?? ""}`.toLowerCase();
                const row = document.createElement("div");
                row.className = "ate-tree-row";
                const name = document.createElement("span");
                name.className = "ate-tree-name";
                name.textContent = row.title = node.label;
                row.append(name);
                item.append(row);
                if (node.children) {
                    const count = document.createElement("span");
                    count.className = "ate-tree-count";
                    row.append(count);
                    const group = document.createElement("div");
                    group.setAttribute("role", "group");
                    group.append(...node.children.map(build));
                    item.append(group);
                    item.dataset.open = String(node.expanded !== false);
                } else {
                    if (typeof node.id !== "string" || !node.id || leaves.has(node.id)) {
                        throw new TypeError("树叶节点需要唯一的非空字符串 id");
                    }
                    item.dataset.id = node.id;
                    item.setAttribute("aria-selected", "false");
                    leaves.set(node.id, item);
                }
                return item;
            };
            const roots = nodes.map(build);
            this.empty = document.createElement("div");
            this.empty.className = "ate-tree-empty";
            this.leaves = leaves;
            this.replaceChildren(...roots, this.empty);
            this.value = value;
        }
        get value() { return this.selected?.dataset.id ?? ""; }
        get matchCount() { return this.matchesTotal ?? 0; }
        get selectionVisible() { return this.isRowVisible(this.selected); }
        // 外部页签隐藏时仍维护树内键盘入口，不依赖页面祖先的可见性。
        isRowVisible(item) {
            if (!item) return false;
            for (let node = item; node && node !== this; node = node.parentElement) {
                if (node.hidden) return false;
            }
            return this.contains(item);
        }
        set value(id) {
            this.selected?.setAttribute("aria-selected", "false");
            this.selected = this.leaves.get(id);
            this.selected?.setAttribute("aria-selected", "true");
            for (let parent = this.parentItem(this.selected); parent; parent = this.parentItem(parent)) {
                parent.dataset.open = "true";
            }
            this.filter(this.query);
        }
        parentItem(item) { return item?.parentElement === this ? null : item?.parentElement.closest("[role=treeitem]"); }
        expand(item, open, notify = true) {
            item.setAttribute("aria-expanded", String(open));
            item.lastElementChild.hidden = !open;
            if (!this.query) item.dataset.open = String(open);
            if (notify) this.notifyView();
        }
        filter(text = "") {
            this.query = text.trim().toLowerCase();
            if (!this.empty) return;
            const visit = (item, matched) => {
                const match = matched || item.dataset.search.includes(this.query);
                let count = Number(match);
                if (item.dataset.open !== undefined) {
                    count = 0;
                    for (const child of item.lastElementChild.children) count += visit(child, match);
                    item.firstElementChild.lastElementChild.textContent = count;
                    this.expand(item, Boolean(this.query) || item.dataset.open === "true", false);
                }
                item.hidden = !count;
                return count;
            };
            let total = 0;
            for (const item of this.children) if (item !== this.empty) total += visit(item, false);
            this.matchesTotal = total;
            this.empty.hidden = total > 0;
            this.empty.textContent = this.query ? "没有匹配项" : "暂无数据";
            const target = this.selectionVisible ? this.selected : this.visible()[0];
            this.tabStop(target);
            if (target && this.scrollHeight > this.clientHeight) {
                const bounds = this.getBoundingClientRect();
                const row = target.firstElementChild.getBoundingClientRect();
                if (row.top < bounds.top) this.scrollTop += row.top - bounds.top;
                else if (row.bottom > bounds.bottom) this.scrollTop += row.bottom - bounds.bottom;
            }
            this.notifyView();
        }
        notifyView() {
            const detail = {value:this.value, matchCount:this.matchCount, selectionVisible:this.selectionVisible};
            this.dispatchEvent(new CustomEvent("treeviewchange", {bubbles:true, detail}));
        }
        visible() {
            return [...this.querySelectorAll("[role=treeitem]")].filter(item => this.isRowVisible(item));
        }
        tabStop(item) {
            if (this.current) this.current.tabIndex = -1;
            this.current = item;
            if (item) item.tabIndex = 0;
        }
        focusItem(item) {
            if (!item) return;
            this.tabStop(item);
            item.focus({preventScroll:true});
            item.firstElementChild.scrollIntoView({block:"nearest"});
        }
        activate(item) {
            this.focusItem(item);
            if (item.hasAttribute("aria-expanded")) {
                this.expand(item, item.lastElementChild.hidden);
            } else if (this.selected !== item) {
                this.selected?.setAttribute("aria-selected", "false");
                this.selected = item;
                item.setAttribute("aria-selected", "true");
                this.notifyView();
                for (const type of ["input", "change"]) this.dispatchEvent(new Event(type, {bubbles:true}));
            }
        }
        navigate(event) {
            const item = event.target;
            if (item.getAttribute("role") !== "treeitem") return;
            const items = this.visible();
            const index = items.indexOf(item);
            switch (event.key) {
            case "ArrowDown": this.focusItem(items[index + 1]); break;
            case "ArrowUp": this.focusItem(items[index - 1]); break;
            case "Home": this.focusItem(items[0]); break;
            case "End": this.focusItem(items.at(-1)); break;
            case "ArrowRight":
                if (item.getAttribute("aria-expanded") === "false") this.expand(item, true);
                else if (item.hasAttribute("aria-expanded")) this.focusItem(items[index + 1]);
                break;
            case "ArrowLeft":
                if (item.getAttribute("aria-expanded") === "true") this.expand(item, false);
                else this.focusItem(this.parentItem(item));
                break;
            case "Enter": case " ": this.activate(item); break;
            default: return;
            }
            event.preventDefault();
        }
    });

    define("ate-choices", class extends HTMLElement {
        get value() { return this.querySelector("ate-radio input:checked")?.value ?? ""; }
        set value(value) {
            for (const radio of this.querySelectorAll("ate-radio")) radio.checked = radio.value === value;
        }
    });
    register("ate-combobox", "text");
    for (const kind of ["input", "select", "number", "checkbox", "switch", "radio", "button"]) {
        register("ate-" + kind, kind === "input" ? "text" : kind);
    }
    // 只负责就地确认与焦点，不缓存业务数据，也不执行删除。
    define("ate-confirm", class extends HTMLElement {
        connectedCallback() {
            if (this.prompt) return;
            this.hidden = true;
            this.setAttribute("role", "group");
            this.prompt = document.createElement("strong");
            this.prompt.setAttribute("role", "status");
            this.dismiss = document.createElement("ate-button");
            this.dismiss.textContent = "取消";
            this.accept = document.createElement("ate-button");
            const actions = document.createElement("div");
            actions.className = "ate-confirm-actions";
            actions.append(this.dismiss, this.accept);
            this.append(this.prompt, actions);
            this.dismiss.addEventListener("click", () => this.cancel());
            this.accept.addEventListener("click", () => this.finish("confirm"));
            this.addEventListener("keydown", event => {
                if (event.key !== "Escape" || event.isComposing || this.hidden) return;
                event.preventDefault();
                event.stopPropagation();
                this.cancel();
            });
        }
        disconnectedCallback() {
            this.hidden = true;
            this.trigger = null;
        }
        show(message, trigger = document.activeElement) {
            if (!this.isConnected) throw new Error("请先挂载确认条");
            if (typeof message !== "string" || !message.trim()) throw new TypeError("请说明操作影响");
            this.trigger = trigger;
            this.prompt.textContent = message;
            this.setAttribute("aria-label", message);
            this.accept.setAttribute("variant", this.getAttribute("variant") === "danger" ? "danger" : "primary");
            this.accept.control.textContent = this.getAttribute("confirm-label") || "确认";
            this.hidden = false;
            this.dismiss.focus();
            this.scrollIntoView({block:"nearest"});
        }
        cancel() { this.finish("cancel"); }
        finish(type) {
            if (this.hidden) return;
            this.hidden = true;
            const target = this.trigger;
            this.trigger = null;
            if (target?.isConnected) target.focus();
            this.dispatchEvent(new Event(type, {bubbles:true}));
        }
    });
    // 行数据与可见编辑器分离，只有活动单元格挂载一个编辑组件。
    define("ate-table-editor", class extends HTMLElement {
        static formAssociated = true;
        static get observedAttributes() { return ["disabled"]; }
        constructor() {
            super();
            this.internals = this.attachInternals();
            this.invalidCells = new Set();
            this.addEventListener("invalid", event => {
                if (event.target !== this) return;
                event.preventDefault();
                this.reportValidity();
            });
        }
        get disabled() { return this.hasAttribute("disabled"); }
        set disabled(value) { this.toggleAttribute("disabled", Boolean(value)); }
        attributeChangedCallback() {
            if (this.disabled) this.finish();
            if (this.group) this.group.disabled = this.disabled;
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
            // 复用每列一个离屏校验控件，不给每个单元格常驻输入框。
            this.validators = columns.map(column => {
                const validator = document.createElement(column.type === "select" ? "select" : "input");
                if (column.type === "select") {
                    for (const option of column.options) validator.add(new Option(option.label, option.value));
                } else validator.type = column.type || "text";
                for (const key of ["min", "max", "step", "required", "placeholder", "pattern"]) {
                    if (column[key] != null) validator[key] = column[key];
                }
                return validator;
            });
            this.body.ondblclick = event => {
                if (event.target.matches("td[data-cell]")) this.edit(event.target);
            };
            this.body.onkeydown = event => {
                if (event.isComposing || !["Enter", "F2", "Escape"].includes(event.key)) return;
                const cell = event.target.closest("td[data-cell]");
                if (!cell || event.defaultPrevented) return;
                if (this.active?.cell === cell) {
                    if (event.key === "F2") return;
                    event.preventDefault();
                    event.stopPropagation();
                    this.finish(event.key === "Escape");
                    cell.focus();
                } else if (event.key !== "Escape") {
                    event.preventDefault();
                    this.edit(cell);
                }
            };
            viewport.append(table);
            const add = document.createElement("button");
            add.type = "button";
            add.onclick = () => {
                this.finish();
                const row = this.appendRow({});
                this.refresh();
                row.cells[0].focus();
                this.changed();
            };
            this.group.append(viewport, add);
            this.replaceChildren(this.group);
            this.rows = rows;
        }
        set rows(values) {
            this.active = null;
            this.invalidCells.clear();
            this.body.replaceChildren();
            for (const value of values) this.appendRow(value);
            this.refresh();
        }
        get rows() {
            return Array.from(this.body.rows, row => {
                const value = {...row.data};
                if (this.active?.cell.parentElement === row) {
                    const {cell, input} = this.active;
                    value[this.columns[cell.cellIndex].key] = this.readValue(input);
                }
                return value;
            });
        }
        readValue(input) {
            if (input.type === "checkbox") return input.checked;
            if (input.type === "number") return input.value === "" ? null : input.valueAsNumber;
            return input.value;
        }
        fill(input, value) {
            if (input.type === "checkbox") input.checked = Boolean(value);
            else input.value = value ?? "";
            if (input.tagName === "SELECT") input.setCustomValidity(input.selectedIndex < 0 ? "请重新选择有效选项" : "");
        }
        validate(cell, input) {
            if (input.validity.valid) {
                this.invalidCells.delete(cell);
                cell.removeAttribute("aria-invalid");
            } else {
                this.invalidCells.add(cell);
                cell.setAttribute("aria-invalid", "true");
            }
        }
        syncValidity() {
            if (this.invalidCells.size) this.internals.setValidity({customError:true}, "请检查表格中的无效数据");
            else this.internals.setValidity({});
        }
        reportValidity() {
            if (this.group.matches(":disabled")) return true;
            if (this.active) {
                this.validate(this.active.cell, this.active.input);
                this.syncValidity();
            }
            if (!this.invalidCells.size) return true;
            const cell = this.body.querySelector('td[aria-invalid="true"]');
            this.edit(cell);
            this.active.input.reportValidity();
            return false;
        }
        display(cell) {
            const index = cell.cellIndex;
            const {key, type} = this.columns[index];
            const row = cell.parentElement;
            const value = row.data[key];
            const validator = this.validators[index];
            this.fill(validator, value);
            this.validate(cell, validator);
            let text = value;
            if (type === "checkbox") text = value ? "是" : "否";
            else if (type === "select") text = validator.selectedOptions[0]?.label ?? value;
            cell.textContent = text == null || text === "" ? "—" : String(text);
        }
        edit(cell) {
            if (this.group.matches(":disabled") || this.active?.cell === cell) return;
            this.finish();
            const {key, type = "text", label} = this.columns[cell.cellIndex];
            const row = cell.parentElement;
            const validator = this.validators[cell.cellIndex];
            const field = document.createElement(type === "text" ? "ate-input" : `ate-${type}`);
            field.setAttribute("aria-label", `第 ${row.sectionRowIndex + 1} 行 ${label || key}`);
            for (const attr of validator.attributes) if (attr.name !== "type") field.setAttribute(attr.name, attr.value);
            if (type === "select") field.append(...Array.from(validator.options, item => item.cloneNode(true)));
            cell.replaceChildren(field);
            const input = field.control;
            this.fill(input, row.data[key]);
            field.syncClear?.();
            const active = this.active = {cell, input};
            input.addEventListener("input", () => {
                if (type === "select") input.setCustomValidity("");
                this.validate(cell, input);
                this.syncValidity();
            });
            field.addEventListener("focusout", event => {
                if (this.active === active && !field.contains(event.relatedTarget)) this.finish();
            });
            input.focus();
            // 保留原值并显示插入点，不自动全选覆盖用户内容。
            if (type === "text") input.setSelectionRange(input.value.length, input.value.length);
        }
        finish(cancel = false) {
            if (!this.active) return;
            const {cell, input} = this.active;
            this.active = null;
            const {key} = this.columns[cell.cellIndex];
            const data = cell.parentElement.data;
            const value = this.readValue(input);
            const restore = cancel || input.validity.badInput || input.selectedIndex === -1;
            if (!restore) data[key] = value;
            this.display(cell);
            this.syncValidity();
            if (restore && value !== data[key]) this.changed();
        }
        changed() {
            for (const type of ["input", "change"]) this.dispatchEvent(new Event(type, {bubbles:true}));
        }
        appendRow(value) {
            const row = this.body.insertRow();
            row.data = {...value};
            for (const {key, type, options, defaultValue} of this.columns) {
                const cell = row.insertCell();
                cell.dataset.cell = "";
                cell.tabIndex = 0;
                const initial = Object.hasOwn(value, key) ? value[key] : defaultValue;
                if (type === "checkbox") row.data[key] = Boolean(initial);
                else if (type === "number") {
                    const validator = this.validators[cell.cellIndex];
                    this.fill(validator, initial);
                    row.data[key] = this.readValue(validator);
                }
                else if (type === "select") row.data[key] = String(initial ?? options[0].value);
                else row.data[key] = String(initial ?? "");
                this.display(cell);
            }
            const actions = row.insertCell();
            for (const [label, delta] of [["上移", -1], ["下移", 1], ["删除", 0]]) {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = label;
                button.onclick = () => {
                    this.finish();
                    const index = row.sectionRowIndex;
                    if (delta < 0) row.previousElementSibling.before(row);
                    else if (delta > 0) row.nextElementSibling.after(row);
                    else {
                        for (const cell of row.cells) this.invalidCells.delete(cell);
                        row.remove();
                    }
                    this.refresh();
                    const target = delta ? row : this.body.rows[Math.min(index, this.body.rows.length - 1)];
                    (target?.cells[0] ?? this.group.lastChild).focus();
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
                const buttons = row.lastChild.children;
                buttons[0].disabled = index === 0;
                buttons[1].disabled = index === rows.length - 1;
                for (const button of buttons) button.setAttribute("aria-label", prefix + button.textContent);
            }
            this.syncValidity();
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
