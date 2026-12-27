const log = document.createElement("div");
log.id = "log";
document.body.appendChild(log);
let order = "";
function record(value: string): void {
    order += value;
    log.textContent = order;
}
const sheet = document.createElement("style");
sheet.textContent =
    ".fade{opacity:1;transition:opacity 0.2s}.fade.is-hidden{opacity:0}.quick{transition:opacity 0.05s}" +
    ".swatch{opacity:1;transition:opacity 0.1s}.open .swatch{opacity:0}.origin{opacity:1;transition:opacity 0.05s}.origin.open{opacity:0.5}";
document.head.appendChild(sheet);
const root = document.createElement("div");
root.id = "root";
root.className = "fade";
const child = document.createElement("div");
child.id = "child";
child.className = "fade quick";
root.appendChild(child);
document.body.appendChild(root);
// Computed styles serialize from the layout after their first read.
const style = (element: HTMLElement): string => {
    const computed = getComputedStyle(element);
    return (
        computed.display +
        "," +
        computed.opacity +
        "," +
        computed.visibility +
        "," +
        computed.zIndex
    );
};
if (style(root) === style(child) + "!") record("!");
const hide = (e?: TransitionEvent): void => {
    // A descendant's transition bubbles here too.
    if (e && (e.target !== root || e.propertyName !== "opacity")) {
        record("c");
        return;
    }
    root.removeEventListener("transitionend", hide);
    record(e ? "T" : "t");
    record(
        "[" + style(root) + ";" + window.getComputedStyle(child).opacity + "]",
    );
};
root.addEventListener("transitionend", hide);
document.addEventListener(
    "transitionend",
    (event) => {
        if (event.target === child) record("D");
    },
    { capture: true },
);
const origin = document.createElement("div");
origin.id = "origin";
origin.className = "origin";
function swatch(id: string, delay: string): void {
    const element = document.createElement("div");
    element.id = id;
    element.className = "swatch";
    element.style.transitionDelay = delay;
    origin.appendChild(element);
}
swatch("a", "20ms");
swatch("b", "40ms");
document.body.appendChild(origin);
// One bubbling listener settles every control whose transition ends;
// the origin's own transition is told apart by identity.
origin.addEventListener("transitionend", (e) => {
    if (
        e.propertyName === "opacity" &&
        e.target instanceof HTMLElement &&
        e.target !== origin
    ) {
        e.target.style.transitionDelay = "0ms";
        e.target.classList.add("settled");
        e.target.dataset.settled = e.propertyName;
    }
});
export {};
