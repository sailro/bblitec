const sheet = document.createElement("style");
sheet.textContent = `
    .curve { width: 10px; height: 4px; transition: opacity 100ms ease, width 100ms cubic-bezier(.2, .9, .3, 1.5); opacity: 0; }
    .curve.on { width: 110px; opacity: 1; }
    .stepped { width: 10px; height: 4px; transition: width 100ms steps(4, jump-end), opacity 100ms step-start; opacity: 0; }
    .stepped.on { width: 110px; opacity: 1; }
    .initial { opacity: 0; transition: opacity 100ms; }
    .initial.on { opacity: 1; }
    .blink { width: 4px; height: 4px; animation: blink 1s steps(1, end) infinite; }
    @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
`;
document.head.appendChild(sheet);
for (const id of ["curve", "stepped", "initial", "blink"]) {
    const element = document.createElement("div");
    element.id = id;
    element.className = id;
    document.body.appendChild(element);
}
globalThis.close();
export {};
