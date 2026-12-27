const panel = document.createElement("div");
panel.id = "panel";
panel.className = "active";
panel.style.cssText = "width:120px;height:40px";
panel.style.height = "60px";
panel.removeAttribute("STYLE");
panel.removeAttribute("class");
if (panel.style.height !== "") throw new Error("removed styles");
panel.hidden = true;
const state: {element: HTMLElement | null} = {element: panel};
state.element?.removeAttribute("hidden");
if (panel.hidden) throw new Error("optional removal");
function clear(): void { state.element = null; }
clear();
state.element?.removeAttribute("hidden");
const button = document.createElement("button");
button.disabled = true;
button.removeAttribute("disabled");
if (button.disabled) throw new Error("removed boolean attribute");
panel.appendChild(button);
document.body.appendChild(panel);
const markup = document.createElement("div");
markup.id = "markup";
markup.innerHTML = '<div><img class="picture" src="tile.png" alt="" width="20" height="20"></div>';
const picture = markup.querySelector(".picture") as HTMLImageElement;
picture.setAttribute("width", "24");
if (picture.getAttribute("width") !== "24") throw new Error("markup image mutation");
document.body.appendChild(markup);
// The attribute list order: markup order, then each new name at
// the end; a rewrite keeps its place, a removal drops it, a CSSOM
// write creates "style".
if (picture.getAttributeNames().join() !== "class,src,alt,width,height")
    throw new Error("markup attribute names " + picture.getAttributeNames().join());
const names = document.createElement("span");
names.setAttribute("data-b", "1");
names.id = "names";
names.setAttribute("TITLE", "x");
names.setAttribute("data-b", "2");
names.style.height = "4px";
names.className = "c";
names.removeAttribute("id");
names.setAttribute("id", "again");
if (names.getAttributeNames().join() !== "data-b,title,style,class,id")
    throw new Error("attribute names " + names.getAttributeNames().join());
names.removeAttribute("style");
const bare = document.createElement("p");
if (names.getAttributeNames().length !== 4 || bare.getAttributeNames().length !== 0)
    throw new Error("removed attribute names");
globalThis.close();
export {};
