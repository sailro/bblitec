// Animation shorthands with fill-mode and direction keywords, in any order.
const sheet = document.createElement("style");
sheet.textContent = `
    .box { width: 10px; height: 4px; opacity: 0.5; }
    .both.go { animation: fade 100ms linear 100ms both; }
    .forwards.go { animation: fade 100ms linear forwards; }
    .plain.go { animation: fade 100ms linear; }
    .reverse.go { animation: fade 100ms linear reverse forwards; }
    .alternate.go { animation: fade 100ms linear 2 alternate-reverse forwards; }
    .leading.go { animation: backwards fade 100ms linear; }
    @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
`;
document.head.appendChild(sheet);
for (const id of ["both", "forwards", "plain", "reverse", "alternate", "leading"]) {
    const element = document.createElement("div");
    element.id = id;
    element.className = id + " box";
    document.body.appendChild(element);
}
globalThis.close();
export {};
