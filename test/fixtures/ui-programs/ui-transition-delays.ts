// Stylesheets installed through an idempotent helper, transition and animation
// shorthands in sheet rules, and per-element delay lists written at run time:
// inline lists, custom properties and negative delays.
function installStyle(id: string, css: string, refresh = false): HTMLStyleElement {
    let style = document.getElementById(id) as HTMLStyleElement | null;
    if (!style) {
        style = document.createElement("style");
        style.id = id;
        style.textContent = css;
        document.head.appendChild(style);
    } else if (refresh) {
        style.textContent = css;
    }
    return style;
}
const LEAD = 40;
installStyle("delay-sheet", `
    .pill { opacity: 0; width: 10px; height: 10px; transition: opacity 100ms linear, width 100ms linear ${LEAD + 60}ms; }
    .pill.open { opacity: 1; width: 110px; }
    .later { opacity: 0; transition: opacity 100ms linear; transition-delay: 200ms; }
    .reset { opacity: 0; transition-delay: 200ms; transition: opacity 100ms linear; }
    .own { opacity: 0; transition: opacity 100ms linear 50ms; }
    .later.on, .reset.on, .own.on { opacity: 1; }
    .dot { width: 4px; height: 4px; animation: pulse 400ms linear infinite; animation-delay: var(--delay, 0ms); }
    @keyframes pulse { from { opacity: 0; } to { opacity: 1; } }
`);
installStyle("delay-sheet", ".ignored { opacity: 0.5; }");
function hideCss(exempt: string): string {
    return `body.hidden > *:not(.${exempt}) { display: none; }`;
}
installStyle("hide-sheet", hideCss("pill"));
const badge = document.createElement("div");
badge.id = "badge";
badge.style.cssText = ["position:absolute", "left:12px", "transition:opacity 90ms linear"].join(";");
document.body.appendChild(badge);
// A number generation does not know: the delays are written at run time.
const springMs = 120 + Math.floor(Math.random());
const pill = document.createElement("div");
pill.id = "pill";
pill.className = "pill";
pill.style.transitionDelay = `${springMs}ms, ${springMs * 2}ms`;
document.body.appendChild(pill);
for (const name of ["later", "reset", "own"]) {
    const element = document.createElement("div");
    element.id = name;
    element.className = name;
    document.body.appendChild(element);
}
const stars: [string, number][] = [["star", 0.3]];
for (const [id, delay] of stars) {
    const star = document.createElement("i");
    star.id = id;
    star.className = "dot";
    star.style.animationDelay = `${delay}s`;
    document.body.appendChild(star);
}
for (const [id, delay] of [["mote", -0.1], ["late-mote", -0.9]] as const) {
    const mote = document.createElement("i");
    mote.id = id;
    mote.className = "dot";
    mote.style.setProperty("--delay", `${delay}s`);
    document.body.appendChild(mote);
}
globalThis.close();
export {};
