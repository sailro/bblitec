const panel = document.createElement("div");
panel.id = "panel";
panel.style.cssText = "--Span:40px;--span:5px;--Tone:red;height:20px;--Inline:'position:fixed;font:bold 20px serif;';--Nested:[{a;b}]";
if (panel.style.getPropertyValue("--Inline") !== "'position:fixed;font:bold 20px serif;'" ||
    panel.style.getPropertyValue("--Nested") !== "[{a;b}]") throw new Error("inline custom values");
panel.style.setProperty("--Text", "'position:fixed;font:bold 20px serif;'");
if (panel.style.getPropertyValue("--Text") !== "'position:fixed;font:bold 20px serif;'")
    throw new Error("custom declaration contents");
panel.style.setProperty("--Span", "60px");
if (panel.style.getPropertyValue("--Span") !== "60px" || panel.style.getPropertyValue("--span") !== "5px")
    throw new Error("case-sensitive custom properties");
panel.style.setProperty("height", "30px", "");
if (panel.style.height !== "30px" || panel.style.removeProperty("height") !== "30px" || panel.style.getPropertyValue("height") !== "")
    throw new Error("shared field storage and removal");
if (panel.style.removeProperty("--absent") !== "") throw new Error("absent declaration");
const child = document.createElement("div");
child.id = "child";
child.style.cssText = "width:var(--Span,20px);height:10px;background-color:var(--Tone,green)";
panel.appendChild(child);
document.body.appendChild(panel);
const other = document.createElement("div");
other.id = "other";
document.body.appendChild(other);
let selected = panel;
function change(): string { selected = other; return "blue"; }
selected.style.setProperty("--Tone", change());
if (panel.style.getPropertyValue("--Tone") !== "blue" || other.style.getPropertyValue("--Tone") !== "")
    throw new Error("style receiver before value effects");
globalThis.close();
export {};
