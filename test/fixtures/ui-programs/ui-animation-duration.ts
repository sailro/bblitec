// Sheet duration longhands after and before their shorthands, a
// reduced-motion rule's override and inline duration lists.
const style = document.createElement("style");
style.textContent = `
    .dot { width: 4px; height: 4px; transition: opacity 400ms; animation: pulse 400ms linear infinite; }
    .fast { transition-duration: 0s; }
    .slow { animation-duration: 800ms; }
    .reset { animation-duration: 800ms; animation: pulse 400ms linear infinite; }
    .tween { width: 4px; height: 4px; opacity: 0; transition: opacity 400ms linear; }
    .long { transition-duration: 800ms; }
    .tween-reset { transition-duration: 800ms; transition: opacity 400ms linear; }
    .instant { transition-duration: 0s; }
    @media (prefers-reduced-motion: reduce) { .calm { animation-duration: 2.4s; } }
    @keyframes pulse { from { opacity: 0; } to { opacity: 1; } }
`;
document.head.appendChild(style);
for (const [id, className] of [["base", "dot"], ["slow", "dot slow"], ["reset", "dot reset"], ["calm", "dot calm"], ["inline", "dot fast"], ["tween", "tween long"], ["tween-reset", "tween tween-reset"], ["instant", "tween instant"]] as const) {
    const dot = document.createElement("i");
    dot.id = id;
    dot.className = className;
    document.body.appendChild(dot);
}
const inline = document.getElementById("inline")!;
// Numbers generation does not know: the durations are written at run time.
const runtimeZero = Math.floor(Math.random());
inline.style.animationDuration = `${1600 + runtimeZero}ms`;
inline.style.transitionDuration = `${200 + runtimeZero}ms`;
globalThis.close();
export {};
