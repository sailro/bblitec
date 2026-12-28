import { log } from "./log.js";

/** `click()` on controls and labels: the state each listener reads, in order. */
export function activation(): void {
    const host = document.createElement("div");
    document.body.append(host);
    const events: string[] = [];
    function checkbox(name: string): HTMLInputElement {
        const box = document.createElement("input");
        box.type = "checkbox";
        box.id = name;
        for (const type of ["click", "input", "change"])
            box.addEventListener(type, () =>
                events.push(`${name}.${type}=${box.checked}`),
            );
        return box;
    }
    function flush(name: string): void {
        log(`click ${name}`, events.join(" "));
        events.length = 0;
    }
    const box = checkbox("box");
    host.append(box);
    box.click();
    box.click();
    flush("checkbox twice");
    const cancel = (event: Event): void => event.preventDefault();
    box.addEventListener("click", cancel);
    box.click();
    events.push(`after=${box.checked}`);
    flush("canceled checkbox");
    box.removeEventListener("click", cancel);
    box.disabled = true;
    box.click();
    events.push(`after=${box.checked}`);
    flush("disabled checkbox");
    const detached = checkbox("detached");
    detached.click();
    events.push(`after=${detached.checked}`);
    flush("detached checkbox");
    const outer = checkbox("outer");
    outer.addEventListener("change", () => outer.remove(), { once: true });
    host.append(outer);
    outer.click();
    flush("removed by its change");

    const named = checkbox("named");
    const label = document.createElement("label");
    label.htmlFor = "named";
    label.textContent = "for";
    label.addEventListener("click", () => events.push("label"));
    host.append(named, label);
    label.click();
    flush("label for");
    const stop = (event: Event): void => event.preventDefault();
    label.addEventListener("click", stop);
    label.click();
    flush("canceled label");
    label.removeEventListener("click", stop);
    named.disabled = true;
    label.click();
    flush("label of a disabled checkbox");

    const nested = checkbox("nested");
    const around = document.createElement("label");
    const text = document.createElement("span");
    text.textContent = "around";
    around.append(text, nested);
    around.addEventListener("click", () => events.push("around"));
    host.append(around);
    text.click();
    flush("text in a label");
    nested.click();
    flush("checkbox in a label");

    const pressed = document.createElement("button");
    pressed.type = "button";
    pressed.id = "pressed";
    pressed.textContent = "button";
    pressed.addEventListener("click", () => events.push("pressed"));
    const forButton = document.createElement("label");
    forButton.htmlFor = "pressed";
    forButton.textContent = "button's";
    host.append(pressed, forButton);
    forButton.click();
    flush("label for a button");

    const field = document.createElement("input");
    field.id = "field";
    field.addEventListener("click", () => events.push("field"));
    field.addEventListener("focus", () => events.push("focus"));
    const forField = document.createElement("label");
    forField.htmlFor = "field";
    forField.textContent = "field's";
    host.append(field, forField);
    forField.click();
    flush("label for a text field");

    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "summary";
    details.append(summary);
    host.append(details);
    summary.click();
    events.push(`open=${details.open}`);
    flush("summary");
    const missing = document.createElement("label");
    missing.htmlFor = "nothing";
    host.append(missing);
    missing.click();
    flush("label for nothing");
    host.remove();
}
