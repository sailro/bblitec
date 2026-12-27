// Animations, a visibility-hidden one, one under display:none and a transition.
const sheet = document.createElement("style");
sheet.textContent = `
    .box { width: 10px; height: 4px; opacity: 0.5; }
    .plain.go { animation: fade 100ms linear; }
    .forwards.go { animation: fade 100ms linear forwards; }
    .hidden { visibility: hidden; }
    .hidden.go, .collapsed.go { animation: fade 100ms linear infinite; }
    .closed { display: none; }
    .fade { transition: opacity 100ms linear; }
    .fade.go { opacity: 1; }
    @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
`;
document.head.appendChild(sheet);
const closed = document.createElement("div");
closed.className = "closed";
document.body.appendChild(closed);
for (const id of ["plain", "forwards", "hidden", "collapsed", "fade"]) {
    const element = document.createElement("div");
    element.id = id;
    element.className = id + " box";
    if (id === "collapsed") closed.appendChild(element);
    else document.body.appendChild(element);
}
const field = document.createElement("input");
field.id = "field";
document.body.appendChild(field);
for (const id of ["title", "banner"]) {
    const text = document.createElement("div");
    text.id = id;
    text.textContent = id;
    document.body.appendChild(text);
}
globalThis.close();
export {};
