const sheet = document.createElement("style");
sheet.textContent =
    ".line { font-size: 16px; line-height: 20px; } .line i { display: inline-block; width: 10px; height: 10px; }" +
    " .down { vertical-align: -4px; } .up { vertical-align: 4px; } .half { vertical-align: 50%; } .em { vertical-align: -0.25em; }";
document.head.appendChild(sheet);
const line = document.createElement("div");
line.className = "line";
line.textContent = "x";
document.body.appendChild(line);
const box = (id: string, className: string): void => {
    const element = document.createElement("i");
    element.id = id;
    element.className = className;
    line.appendChild(element);
};
box("base", "");
box("down", "down");
box("up", "up");
box("half", "half");
box("em", "em");
globalThis.close();
export {};
