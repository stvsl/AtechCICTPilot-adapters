customElements.define("boot-select", class extends HTMLElement {
    connectedCallback() {
        if (this.trigger) return;
        this.select = this.querySelector("select");
        const label = this.select.labels[0];
        const id = this.select.id;
        this.trigger = document.createElement("button");
        this.trigger.type = "button";
        this.trigger.id = `${id}-trigger`;
        this.trigger.className = "select-trigger";
        this.trigger.setAttribute("role", "combobox");
        this.trigger.setAttribute("aria-expanded", "false");
        this.trigger.setAttribute("aria-labelledby", label.id);
        this.trigger.setAttribute("aria-controls", `${id}-options`);
        if (this.select.required) this.trigger.setAttribute("aria-required", "true");
        const description = this.select.getAttribute("aria-describedby");
        if (description) this.trigger.setAttribute("aria-describedby", description);
        this.caption = document.createElement("span");
        this.trigger.append(this.caption);
        this.menu = document.createElement("div");
        this.menu.id = `${id}-options`;
        this.menu.className = "select-menu";
        this.menu.hidden = true;
        this.menu.setAttribute("role", "listbox");
        this.menu.setAttribute("aria-labelledby", label.id);
        this.append(this.trigger, this.menu);
        label.htmlFor = this.trigger.id;
        this.select.hidden = true;
        this.refresh();

        this.select.addEventListener("change", () => this.refresh());
        this.trigger.addEventListener("click", () => {
            if (this.menu.hidden) this.open();
            else this.close();
        });
        this.trigger.addEventListener("keydown", (event) => this.onKey(event));
        this.addEventListener("focusout", (event) => {
            if (!this.contains(event.relatedTarget)) this.close();
        });
        this.menu.addEventListener("mousedown", (event) => {
            if (event.target.closest("[role=option]")) event.preventDefault();
        });
    }

    disconnectedCallback() { this.close(); }

    refresh() {
        this.close();
        this.caption.textContent = this.select.selectedOptions[0]?.label ?? "";
        this.trigger.disabled = this.select.disabled || this.select.options.length === 0;
    }

    open() {
        if (!this.menu.hidden || this.trigger.matches(":disabled")) return;
        this.items = Array.from(this.select.options, (option, index) => {
            const row = document.createElement("div");
            row.id = `${this.menu.id}-${index}`;
            row.textContent = option.label;
            row.setAttribute("role", "option");
            row.setAttribute("aria-selected", String(option.selected));
            if (option.disabled) row.setAttribute("aria-disabled", "true");
            else {
                row.addEventListener("pointerenter", () => this.highlight(index));
                row.addEventListener("click", () => this.choose(index));
            }
            return row;
        });
        this.menu.replaceChildren(...this.items);
        this.menu.hidden = false;
        this.trigger.setAttribute("aria-expanded", "true");
        this.placeMenu();
        this.highlight(this.select.selectedIndex);
        this.menuListeners = new AbortController();
        const {signal} = this.menuListeners;
        document.addEventListener("pointerdown", (event) => {
            if (!this.contains(event.target)) this.close();
        }, {signal});
        window.addEventListener("resize", () => this.placeMenu(), {signal});
    }

    placeMenu() {
        const rect = this.trigger.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom - 10;
        const above = rect.top - 10;
        const opensAbove = below < Math.min(this.menu.scrollHeight + 2, 216) && above > below;
        this.menu.classList.toggle("opens-above", opensAbove);
        this.menu.style.maxHeight = `${Math.max(0, Math.min(216, opensAbove ? above : below))}px`;
    }

    close() {
        if (!this.menu || this.menu.hidden) return;
        this.menuListeners?.abort();
        this.menu.hidden = true;
        this.trigger.setAttribute("aria-expanded", "false");
        this.trigger.removeAttribute("aria-activedescendant");
        this.active = undefined;
    }

    highlight(index) {
        const row = this.items[index];
        if (!row || row.hasAttribute("aria-disabled")) return;
        this.items[this.active]?.classList.remove("active");
        this.active = index;
        row.classList.add("active");
        this.trigger.setAttribute("aria-activedescendant", row.id);
        if (row.offsetTop < this.menu.scrollTop) this.menu.scrollTop = row.offsetTop;
        const bottom = row.offsetTop + row.offsetHeight;
        if (bottom > this.menu.scrollTop + this.menu.clientHeight) {
            this.menu.scrollTop = bottom - this.menu.clientHeight;
        }
    }

    choose(index) {
        this.close();
        if (this.trigger.matches(":disabled") || this.select.selectedIndex === index) return;
        this.select.selectedIndex = index;
        this.select.dispatchEvent(new Event("input", {bubbles: true}));
        this.select.dispatchEvent(new Event("change", {bubbles: true}));
    }

    onKey(event) {
        if (event.key === "Tab" || event.key === "Escape") {
            if (event.key === "Escape" && !this.menu.hidden) event.preventDefault();
            this.close();
            return;
        }
        if (!["Enter", " ", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        if (this.menu.hidden) { this.open(); return; }
        if (event.key === "Enter" || event.key === " ") {
            if (this.active !== undefined) this.choose(this.active);
            return;
        }
        const step = event.key === "ArrowUp" || event.key === "End" ? -1 : 1;
        const edge = step === 1 ? 0 : this.items.length - 1;
        const start = event.key === "Home" || event.key === "End" || this.active === undefined
            ? edge : this.active + step;
        for (let index = start; index >= 0 && index < this.items.length; index += step) {
            if (!this.items[index].hasAttribute("aria-disabled")) { this.highlight(index); break; }
        }
    }
});
