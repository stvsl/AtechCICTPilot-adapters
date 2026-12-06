const stylesheet = new URL("./panel.css", import.meta.url).href;

customElements.define("boot-panel", class extends HTMLElement {
    constructor() {
        super();
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = stylesheet;
        const header = document.createElement("slot");
        header.name = "title";
        this.attachShadow({mode: "open"}).append(link, header, document.createElement("slot"));
    }
});
