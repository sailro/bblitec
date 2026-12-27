// Percent-encoded SVG documents, as a stylesheet writes them inline.
const sheet = document.createElement("style");
sheet.textContent = `
    .chevron { position: absolute; left: 0; top: 0; width: 8px; height: 6px; background: center / 8px 6px no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 6'%3E%3Cpath d='M1 1.2 4 4.5 7 1.2' fill='none' stroke='%235a4630' stroke-width='2'/%3E%3C/svg%3E"); }
    .cursor { position: absolute; left: 20px; top: 0; width: 32px; height: 16px; background: no-repeat center / contain url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Crect width='10' height='10' fill='%23ff0000'/%3E%3C/svg%3E"); }
`;
document.head.append(sheet);
for (const name of ["chevron", "cursor"]) {
    const element = document.createElement("div");
    element.id = name;
    element.className = name;
    document.body.append(element);
}
globalThis.close();
export {};
