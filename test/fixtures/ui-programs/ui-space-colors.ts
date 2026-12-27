const style = document.createElement("style");
style.textContent = ".panel { width: 4px; height: 4px; background: rgb(21 22 38 / 88%); color: rgba(100% 50% 0%); }" +
    ".comma { background: rgba(1,2,3,50%); color: rgb(300, -5, 128); }";
document.head.appendChild(style);
for (const id of ["sheet", "inline"]) {
    const panel = document.createElement("div");
    panel.id = id;
    panel.className = "panel";
    document.body.appendChild(panel);
}
document.getElementById("inline")!.style.backgroundColor = `rgb(${Number("10")} 20 30 / 0.5)`;
const comma = document.createElement("div");
comma.id = "comma";
comma.className = "panel comma";
document.body.appendChild(comma);
globalThis.close();
export {};
