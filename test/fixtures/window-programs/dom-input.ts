const log = document.createElement("div");
log.id = "log";
document.body.appendChild(log);
let order = "";
function record(value: string): void {
    order += value;
    log.textContent = order;
}
function current(event: Event): EventTarget | null {
    return event.currentTarget;
}
function mark(element: HTMLElement): void {
    element.setAttribute("data-target", "yes");
}
const targets: EventTarget[] = [];
const parent = document.createElement("div");
parent.style.cssText =
    "position:absolute;left:20px;top:20px;width:200px;height:80px";
const button = document.createElement("button");
button.id = "button";
button.style.cssText = "position:absolute;left:0;top:0;width:80px;height:40px";
button.textContent = "Press";
parent.appendChild(button);
document.body.appendChild(parent);
document.addEventListener(
    "pointerdown",
    (event) => {
        if (event.target !== button || event.currentTarget !== document)
            throw new Error("document event targets");
        if (current(event) !== document) throw new Error("base event target");
        if (event.target) targets.push(event.target);
        if (targets[0] !== button) throw new Error("stored target");
        mark(event.target as HTMLElement);
        if (
            event.type !== "pointerdown" ||
            event.pointerType !== "mouse" ||
            !event.isPrimary
        )
            throw new Error("pointer fields");
        record("D");
    },
    true,
);
const options = { capture: false, once: true, passive: false };
button.addEventListener(
    "pointerdown",
    (event) => {
        if (
            !(event.target instanceof HTMLButtonElement) ||
            event.target instanceof HTMLInputElement ||
            event.target instanceof HTMLSelectElement ||
            event.target instanceof HTMLTextAreaElement
        )
            throw new Error("event target interface");
        if (event.currentTarget !== button)
            throw new Error("element current target");
        const target = event.currentTarget;
        if (target)
            target.addEventListener(
                "pointerup",
                () => {
                    button.setAttribute("data-up", "yes");
                },
                { once: true },
            );
        record("P");
        event.preventDefault();
        if (!event.defaultPrevented) throw new Error("target cancellation");
    },
    options,
);
button.addEventListener("mousedown", () => {
    record("M");
});
window.addEventListener("pointerdown", (event) => {
    if (event.currentTarget !== window)
        throw new Error("window current target");
    record("W");
});
const removed = () => {
    record("X");
};
button.addEventListener("pointerdown", removed, { capture: true });
button.removeEventListener("pointerdown", removed, true);
button.addEventListener(
    "click",
    () => {
        record("C");
    },
    { once: true },
);
button.addEventListener("pointerout", (event) => {
    const related: EventTarget | null = event.relatedTarget;
    button.setAttribute("data-left", String(related === null));
});
window.addEventListener("keydown", (event) => {
    if (event.code === "Escape") {
        record("K");
        event.preventDefault();
    }
});

// The text control: a kept move is read by the release that follows it.
const text = document.createElement("input");
text.id = "physical";
document.body.appendChild(text);
const retained: PointerEvent[] = [];
function keep(event: PointerEvent): void {
    retained.push(event);
}
text.addEventListener(
    "pointermove",
    function collect(event: PointerEvent): void {
        keep(event);
    },
);
text.addEventListener("pointerup", () => {
    const event = retained[0]!;
    if (
        event.clientX !== 77 ||
        event.pointerId !== 15 ||
        event.target !== text ||
        event.currentTarget !== null
    )
        throw new Error("retained physical payload after dispatch");
    if (!event.isTrusted || retained[0] !== event)
        throw new Error("retained physical trust and identity");
    text.setAttribute("data-retained", "yes");
});
let physical = "";
document.addEventListener(
    "input",
    (event: Event) => {
        if (event.target !== text || text.value !== "native")
            throw new Error("physical state before capture");
        physical += "D";
    },
    true,
);
text.addEventListener("input", (event: Event) => {
    physical += "I";
    event.preventDefault();
});
text.addEventListener("change", (event: Event) => {
    if (event.composed || !event.bubbles || event.cancelable)
        throw new Error("physical change flags");
    physical += "C";
    text.setAttribute("data-order", physical);
});
type Wheel = (event: WheelEvent) => boolean;
function createWheel(options: {
    rotate(steps: number): void;
    isActive(wheel: Wheel): boolean;
}): Wheel {
    const wheel: Wheel = (event) => {
        if (event.ctrlKey || event.shiftKey || event.deltaMode !== 0)
            return false;
        if (!options.isActive(wheel)) return true;
        options.rotate(event.deltaY > 0 ? 1 : -1);
        return true;
    };
    return wheel;
}
let turns = 0;
let activeWheel: Wheel | null = null;
const idleWheel = createWheel({
    rotate() {
        turns += 100;
    },
    isActive: (candidate) => activeWheel === candidate,
});
const armedWheel = createWheel({
    rotate(steps) {
        turns += steps;
    },
    isActive: (candidate) => activeWheel === candidate,
});
activeWheel = armedWheel;
text.addEventListener("wheel", (event) => {
    const wheel = activeWheel;
    if (event.deltaMode !== 0) throw new Error("pixel wheel delta");
    if (!wheel || !wheel(event) || !idleWheel(event))
        throw new Error("stored wheel callbacks");
    activeWheel = null;
    if (armedWheel(event) !== true) throw new Error("disarmed wheel callback");
    text.setAttribute("data-wheel", String(turns));
});

const field = document.createElement("input");
field.id = "field";
field.value = "hello";
document.body.appendChild(field);
field.focus();

document.addEventListener("visibilitychange", () => record("V"));
export {};
