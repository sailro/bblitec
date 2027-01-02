import { log } from "./log.js";

/** A constructed click dispatched at an element: the state each listener reads and what it leaves. */
export function dispatchedActivation(): void {
    const host = document.createElement("div");
    document.body.append(host);
    const events: string[] = [];
    const flush = (name: string): void => {
        log(`dispatch ${name}`, events.join(" "));
        events.length = 0;
    };
    const click = (): MouseEvent =>
        new MouseEvent("click", { bubbles: true, cancelable: true });
    const stop = (event: Event): void => event.preventDefault();
    const input = (radio: boolean, name: string): HTMLInputElement => {
        const box = document.createElement("input");
        if (radio) box.type = "radio";
        else box.type = "checkbox";
        for (const heard of ["click", "input", "change"])
            box.addEventListener(heard, (event) =>
                events.push(
                    `${name}.${heard}=${box.checked},${event.isTrusted}`,
                ),
            );
        host.append(box);
        return box;
    };

    const box = input(false, "box");
    events.push(`kept=${box.dispatchEvent(click())} after=${box.checked}`);
    flush("on a checkbox");
    box.dispatchEvent(new PointerEvent("click", { bubbles: true }));
    events.push(`after=${box.checked}`);
    flush("of a pointer event");
    box.dispatchEvent(new Event("click", { bubbles: true, cancelable: true }));
    events.push(`after=${box.checked}`);
    flush("of a plain event");
    box.dispatchEvent(new MouseEvent("click"));
    events.push(`after=${box.checked}`);
    flush("that does not bubble");
    box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    box.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    events.push(`after=${box.checked}`);
    flush("of a press alone");
    box.dispatchEvent(new WheelEvent("click", { bubbles: true }));
    events.push(`after=${box.checked}`);
    flush("of a wheel event");
    box.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 2 }));
    events.push(`after=${box.checked}`);
    flush("of another button");
    box.addEventListener("click", stop);
    events.push(`kept=${box.dispatchEvent(click())} after=${box.checked}`);
    flush("canceled on a checkbox");
    box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    events.push(`after=${box.checked}`);
    flush("that cannot be canceled");
    box.removeEventListener("click", stop);
    box.disabled = true;
    box.dispatchEvent(click());
    events.push(`after=${box.checked}`);
    flush("on a disabled checkbox");
    box.dispatchEvent(new Event("click", { bubbles: true }));
    events.push(`after=${box.checked}`);
    flush("of a plain event on a disabled checkbox");

    const first = input(true, "first");
    const second = input(true, "second");
    first.name = second.name = "dispatched";
    const group = (): string => `${first.checked},${second.checked}`;
    first.dispatchEvent(click());
    events.push(`after=${group()}`);
    flush("on a radio");
    second.addEventListener("click", stop);
    second.dispatchEvent(click());
    events.push(`after=${group()}`);
    flush("canceled on a radio");

    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const text = document.createElement("span");
    text.textContent = "summary";
    summary.append(text);
    details.append(summary);
    host.append(details);
    summary.dispatchEvent(click());
    events.push(`open=${details.open}`);
    flush("on a summary");
    text.dispatchEvent(click());
    events.push(`open=${details.open}`);
    flush("on text in a summary");
    text.dispatchEvent(new MouseEvent("click"));
    events.push(`open=${details.open}`);
    flush("that does not bubble on text in a summary");
    summary.dispatchEvent(new MouseEvent("click", { button: 2 }));
    events.push(`open=${details.open}`);
    flush("of another button that does not bubble on a summary");
    text.addEventListener("click", (event) => event.stopPropagation());
    text.dispatchEvent(click());
    events.push(`open=${details.open}`);
    flush("stopped on text in a summary");

    const label = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = "label";
    const labeled = input(false, "labeled");
    label.append(caption, labeled);
    host.append(label);
    label.dispatchEvent(click());
    events.push(`after=${labeled.checked}`);
    flush("on a label");
    caption.dispatchEvent(click());
    events.push(`after=${labeled.checked}`);
    flush("on text in a label");
    caption.dispatchEvent(new Event("click", { bubbles: true }));
    events.push(`after=${labeled.checked}`);
    flush("of a plain event on text in a label");

    label.click();
    events.push(`after=${labeled.checked}`);
    flush("by click() on a label");

    const link = document.createElement("a");
    link.href = "#dispatched";
    link.textContent = "link";
    host.append(link);
    link.addEventListener("click", stop);
    link.dispatchEvent(click());
    events.push(`hash=${location.hash}`);
    flush("canceled on a link");
    link.removeEventListener("click", stop);
    link.dispatchEvent(new Event("click", { bubbles: true }));
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 2 }));
    events.push(`hash=${location.hash}`);
    flush("of a plain event and of another button on a link");

    const button = document.createElement("button");
    button.type = "button";
    button.addEventListener("click", () => events.push("button"));
    host.append(button);
    button.dispatchEvent(click());
    button.disabled = true;
    button.dispatchEvent(click());
    button.dispatchEvent(new Event("click"));
    flush("on a button, then disabled");
    host.remove();
}
