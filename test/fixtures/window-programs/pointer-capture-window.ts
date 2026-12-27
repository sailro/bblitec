let trace = "";
const log = document.createElement("div");
log.id = "log";
document.body.append(log);
function note(text: string): void {
    trace += text;
    log.textContent = trace;
}
function place(element: HTMLElement, style: string): void {
    element.style.cssText = "position:absolute;margin:0;" + style;
    document.body.append(element);
}
const panel = document.createElement("div");
place(panel, "left:0px;top:0px;width:200px;height:150px;");
const other = document.createElement("div");
place(other, "left:300px;top:0px;width:2000px;height:150px;");
const cvs = document.createElement("canvas");
place(cvs, "left:0px;top:200px;width:200px;height:2000px;");
const detached = document.createElement("div");
// The receiver evaluates before the pointer id; an idle mouse is not captured.
let order = "";
function receiver(): HTMLElement {
    order += "t";
    return panel;
}
function pointer(): number {
    order += "p";
    return 1;
}
receiver().setPointerCapture(pointer());
if (order !== "tp" || panel.hasPointerCapture(1)) note("!");
function capturePointerEvent(target: Element, event: PointerEvent): void {
    if (event.isTrusted) target.setPointerCapture(event.pointerId);
}
function installSecondaryPress(target: HTMLElement): void {
    target.addEventListener(
        "pointerdown",
        (event) => {
            try {
                detached.setPointerCapture(event.pointerId);
            } catch (error) {
                if (
                    error instanceof DOMException &&
                    error.name === "InvalidStateError"
                )
                    note("I");
            }
            if (event.isTrusted) {
                try {
                    target.setPointerCapture(event.pointerId);
                } catch {
                    note("!");
                }
            }
            try {
                target.setPointerCapture(99);
            } catch (error) {
                if (
                    error instanceof DOMException &&
                    error.name === "NotFoundError"
                )
                    note("N");
            }
        },
        { capture: true },
    );
}
const lifetime = new AbortController();
const windowListenerOptions: AddEventListenerOptions = {
    capture: true,
    signal: lifetime.signal,
};
let releases = 0;
window.addEventListener(
    "pointerup",
    () => {
        note("W");
        if (++releases === 3) setTimeout(() => globalThis.close(), 0);
    },
    windowListenerOptions,
);
panel.addEventListener("pointerdown", (e) => {
    note("D");
    capturePointerEvent(panel, e);
    note(panel.hasPointerCapture(e.pointerId) ? "h" : "!");
});
panel.addEventListener("gotpointercapture", () => {
    note("G");
});
panel.addEventListener("pointermove", () => {
    note("m");
});
panel.addEventListener("pointerup", () => {
    note("U");
});
panel.addEventListener(
    "lostpointercapture",
    () => {
        note("L");
    },
    { signal: lifetime.signal },
);
other.addEventListener("pointerover", () => {
    note("O");
});
other.addEventListener("pointermove", () => {
    note("x");
});
installSecondaryPress(other);
cvs.addEventListener("pointerdown", (e) => {
    cvs.setPointerCapture(e.pointerId);
    note("c");
});
cvs.addEventListener("pointermove", (e) => {
    if (cvs.hasPointerCapture(e.pointerId)) note("v");
});
cvs.addEventListener("pointerup", () => {
    note("u");
});

export {};
