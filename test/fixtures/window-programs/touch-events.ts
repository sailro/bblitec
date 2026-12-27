const log = document.createElement("div");
log.id = "log";
document.body.appendChild(log);
const pad = document.createElement("div");
pad.id = "pad";
pad.style.cssText =
    "position:absolute;left:20px;top:20px;width:200px;height:100px";
document.body.appendChild(pad);
const other = document.createElement("div");
other.id = "other";
other.style.cssText =
    "position:absolute;left:300px;top:20px;width:200px;height:100px";
document.body.appendChild(other);
let order = "";
function record(value: string): void {
    order += value;
    log.textContent = order;
}
function ids(list: TouchList): string {
    let text = "";
    for (const touch of list) text += String(touch.identifier);
    return text;
}
function where(target: EventTarget | null): string {
    return target === pad ? "p" : target === other ? "o" : "?";
}
function describe(event: TouchEvent): string {
    return (
        where(event.target) +
        ids(event.touches) +
        "/" +
        ids(event.targetTouches) +
        "/" +
        ids(event.changedTouches)
    );
}
function canceling(type: string): boolean {
    return pad.getAttribute("data-cancel") === type;
}
pad.addEventListener("pointerover", () => record("O"));
pad.addEventListener("pointerdown", (event) => {
    record("D");
    if (canceling("pointerdown")) event.preventDefault();
});
pad.addEventListener("pointermove", () => record("V"));
pad.addEventListener("pointerup", () => record("U"));
pad.addEventListener("pointerleave", () => record("L"));
pad.addEventListener("mouseover", () => record("o"));
pad.addEventListener("mousemove", () => record("v"));
pad.addEventListener("mousedown", () => record("m"));
pad.addEventListener("mouseup", () => record("u"));
pad.addEventListener("click", () => record("K"));
window.addEventListener("touchstart", () => record("w"), { capture: true });
pad.addEventListener(
    "touchstart",
    (event) => {
        const touch = event.changedTouches[0]!;
        record(
            "S" +
                describe(event) +
                "@" +
                String(touch.clientX) +
                "," +
                String(touch.pageY),
        );
        if (event.touches !== event.touches) record("#");
        event.preventDefault();
        if (event.defaultPrevented) record("!");
    },
    { passive: true },
);
pad.addEventListener("touchstart", (event) => {
    if (canceling("touchstart")) event.preventDefault();
});
pad.addEventListener("touchmove", (event) => record("M" + describe(event)));
pad.addEventListener("touchend", (event) => record("E" + describe(event)));
pad.addEventListener("touchend", () => record("1"), { once: true });
pad.addEventListener("touchcancel", (event) =>
    record("C" + describe(event) + (event.cancelable ? "!" : "")),
);
const controller = new AbortController();
pad.addEventListener("touchmove", () => record("x"), {
    signal: controller.signal,
});
controller.abort();
other.addEventListener("touchstart", (event) => record("S" + describe(event)));
other.addEventListener("touchend", (event) => record("h" + describe(event)));
document.addEventListener("touchstart", (event) => {
    event.preventDefault();
    record(event.defaultPrevented ? "d!" : "d");
});
function passiveHandler(event: TouchEvent): void {
    const before = event.defaultPrevented;
    event.preventDefault();
    if (event.defaultPrevented !== before)
        throw new Error("top-level handler passive default");
}
document.documentElement.addEventListener("touchstart", passiveHandler);
document.body.addEventListener("touchstart", passiveHandler, {
    capture: false,
});
document.body.addEventListener(
    "touchstart",
    (event) => {
        if (canceling("body")) event.preventDefault();
    },
    { passive: false },
);
other.addEventListener("touchmove", (event) => {
    event.preventDefault();
    if (!event.defaultPrevented)
        throw new Error("element handler is not passive");
});

export {};
