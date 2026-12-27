const html = document.documentElement;
const body = document.body;
const head = document.head;
if (html === body || head === body || html !== document.documentElement) throw new Error("root identity");
html.id = "root";
body.id = "body";
head.id = "head";
html.lang = "fr";
if (document.documentElement.lang !== "fr") throw new Error("reflected root language");
function setWidth(element: HTMLElement): void { element.style.setProperty("--Width", "83px"); }
setWidth(document.documentElement);
const style = document.createElement("style");
style.textContent = "html > .direct { width:var(--Width);height:11px; }";
document.head.appendChild(style);
const child = document.createElement("div");
child.id = "direct";
child.className = "direct";
html.appendChild(child);
const inner = document.createElement("div");
inner.id = "inner";
inner.style.cssText = "width:var(--Width);height:7px";
document.body.appendChild(inner);
function identity(element: HTMLElement): HTMLElement { return element; }
if (identity(document.body) !== body) throw new Error("body helper identity");
globalThis.close();
export {};
