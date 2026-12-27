const style = document.createElement("style");
style.textContent = ".inherit { background: inherit; } .initial { background: initial; } .unset { background: unset; } .revert { background: revert; }";
document.head.appendChild(style);
const parent = document.createElement("div");
parent.id = "parent";
parent.style.cssText = "background: #123456; background-clip: padding-box;";
parent.setAttribute("data-keyword", "inherit");
document.body.appendChild(parent);
for (const keyword of ["inherit", "initial", "unset", "revert"]) {
    const child = document.createElement("div");
    child.id = keyword;
    child.className = keyword;
    parent.appendChild(child);
}
const written = document.createElement("div");
written.id = "written";
parent.appendChild(written);
written.style.background = parent.getAttribute("data-keyword") || "initial";
globalThis.close();
export {};
