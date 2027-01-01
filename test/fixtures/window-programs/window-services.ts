const fail = (message: string): never => {
    throw new Error(message);
};
const log: string[] = [];
// The compiler spells no message box: the host shows the one a pointermove asks for.
const button = document.createElement("button");
function show(message: string): boolean {
    button.dataset.message = message;
    button.dispatchEvent(new PointerEvent("pointermove"));
    return button.dataset.answer === "true";
}
function nameOf(error: unknown): string {
    return error instanceof Error ? error.name : "unknown";
}
const root = document.documentElement;
const listener = (): void => {
    log.push("change:" + (document.fullscreenElement === root));
};
document.addEventListener("fullscreenchange", listener);
let keys = 0;
let preventing = false;
document.addEventListener("keydown", (event) => {
    keys++;
    log.push(event.key);
    if (preventing) event.preventDefault();
});
async function until(reached: () => boolean, what: string): Promise<void> {
    for (let tries = 0; !reached(); tries++) {
        if (tries > 2000) fail(what);
        await new Promise<void>((resolve) => setTimeout(resolve, 1));
    }
    await tick();
}
const tick = (): Promise<void> =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));
async function fullscreen(): Promise<void> {
    if (document.fullscreenElement !== null) fail("initial fullscreen element");
    await root.requestFullscreen();
    log.push("resolved:" + (document.fullscreenElement === root));
    await tick();
    await root.requestFullscreen();
    await tick();
    // Escape is the page's key: each press reaches it, and the window stays fullscreen.
    show("escape");
    await until(() => keys === 3, "Escape presses");
    if (document.fullscreenElement !== root) fail("Escape left fullscreen");
    await document.exitFullscreen();
    log.push("exited:" + (document.fullscreenElement === null));
    await tick();
    try {
        await document.exitFullscreen();
        fail("exit outside fullscreen");
    } catch (error) {
        log.push("exit:" + nameOf(error));
    }
    // F11 is the window's, unless the page cancels it.
    show("f11");
    await until(() => document.fullscreenElement === root, "F11 enters");
    show("f11");
    await until(() => document.fullscreenElement === null, "F11 leaves");
    preventing = true;
    show("f11 prevented");
    await until(() => keys === 6, "a canceled F11");
    if (document.fullscreenElement !== null) fail("a canceled F11 entered");
    await root.requestFullscreen();
    await tick();
    show("system-leave");
    await until(() => document.fullscreenElement === null, "the system leaves");
    const panel = document.createElement("div");
    document.body.append(panel);
    try {
        await panel.requestFullscreen();
        fail("element fullscreen");
    } catch (error) {
        log.push("element:" + nameOf(error));
    }
    document.removeEventListener("fullscreenchange", listener);
    await root.requestFullscreen();
    await document.exitFullscreen();
    await tick();
    if (!show("fail-next")) fail("refusal");
    try {
        await root.requestFullscreen();
        fail("refused fullscreen");
    } catch (error) {
        log.push(
            "refused:" +
                nameOf(error) +
                ":" +
                (document.fullscreenElement === null),
        );
    }
    await tick();
    const expected =
        "resolved:true,change:true,Escape,Escape,Escape,exited:true,change:false,exit:TypeError,F11,change:true,F11,change:false,F11,change:true,change:false,element:NotSupportedError,refused:TypeError:true";
    if (log.join(",") !== expected || deleted !== 1)
        fail("fullscreen sequence " + log.join(","));
    show("done");
    globalThis.close();
}
// The screen held as a value measures the display the window is on, one object a page.
const screens: Screen[] = [screen, window.screen];
const held = screens[0]!;
if (held !== screens[1] || held !== window.screen) fail("screen identity");
const pixels = (extent: number): number =>
    Math.round(extent * window.devicePixelRatio);
for (const [measured, extent, direct] of [
    [held.width, 1600, screen.width],
    [held.height, 900, screen.height],
    [held.availWidth, 1580, screen.availWidth],
    [held.availHeight, 860, screen.availHeight],
] as const)
    if (Math.abs(pixels(measured) - extent) > 2 || measured !== direct)
        fail(`a screen of ${extent} read as ${measured}, ${direct}`);
if (held.colorDepth !== screen.colorDepth || held.pixelDepth !== screen.colorDepth)
    fail("screen depth " + held.colorDepth);
const rule = { do: { action: "move" } };
const index = 0;
let deleted = 0;
button.id = "button";
button.textContent = "Delete";
button.style.cssText =
    "position:absolute;left:20px;top:20px;width:80px;height:30px;";
document.body.append(button);
// A listener's confirmation waits on the display inside its input transaction.
button.addEventListener("click", () => {
    if (show(`Delete rule ${index + 1} (${rule.do.action})?`)) deleted++;
    void fullscreen();
});
cancelIdleCallback(
    requestIdleCallback(() => fail("a cancelled idle callback")),
);
// The task outlasts the timeout: the callback comes before any idle period.
let timedOut = false;
requestIdleCallback(
    (deadline) => {
        timedOut = deadline.didTimeout && deadline.timeRemaining() === 0;
    },
    { timeout: 1 },
);
const requested = Date.now();
while (Date.now() - requested < 20);
// Read as values, the functions are the ones a call names.
const idle =
    typeof requestIdleCallback === "function"
        ? requestIdleCallback
        : fail("typeof requestIdleCallback");
const cancelIdle = window.cancelIdleCallback;
if (
    !("requestIdleCallback" in window) ||
    !("cancelIdleCallback" in window) ||
    typeof window.cancelIdleCallback !== "function" ||
    typeof idle !== "function" ||
    !(window as { requestIdleCallback?: unknown }).requestIdleCallback ||
    idle !== window.requestIdleCallback ||
    cancelIdle !== cancelIdleCallback
)
    fail("idle functions as values");
cancelIdle(idle(() => fail("an idle callback cancelled by value")));
idle((deadline) => {
    const left = deadline.timeRemaining();
    if (deadline.didTimeout || !(left > 0 && left <= 50))
        fail("idle deadline " + left);
    if (!timedOut) fail("a timed-out idle callback");
    const started = Date.now();
    while (deadline.timeRemaining() > 0)
        if (Date.now() - started > 1000)
            fail("an idle period that never ends");
    // The click lands on the button once it is laid out.
    if (button.getBoundingClientRect().width !== 80) fail("button layout");
    show("click");
});

export {};
