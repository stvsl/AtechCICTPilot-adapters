customElements.define("boot-spin", class extends HTMLElement {
    connectedCallback() {
        if (this.querySelector(".spin-actions")) return;
        const input = this.querySelector("input[type=number]");
        if (!input || input.step === "any") return;
        const actions = document.createElement("span");
        actions.className = "spin-actions";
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
        this.append(actions);
    }
});
