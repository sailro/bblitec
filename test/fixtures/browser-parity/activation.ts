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

/** `click()` inside an element that has an activation: the nearest one around it acts. */
export function ancestorActivation(): void {
    const host = document.createElement("div");
    document.body.append(host);
    const events: string[] = [];
    function flush(name: string): void {
        log(`click ${name}`, events.join(" "));
        events.length = 0;
    }
    function add<K extends keyof HTMLElementTagNameMap>(
        parent: HTMLElement,
        tag: K,
        text = "",
    ): HTMLElementTagNameMap[K] {
        const element = document.createElement(tag);
        if (text !== "") element.textContent = text;
        parent.append(element);
        return element;
    }
    function addButton(parent: HTMLElement, text = ""): HTMLButtonElement {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        parent.append(button);
        return button;
    }
    function addCheckbox(parent: HTMLElement): HTMLInputElement {
        const box = document.createElement("input");
        box.type = "checkbox";
        parent.append(box);
        return box;
    }
    function disclosure(): [HTMLDetailsElement, HTMLElement] {
        const details = add(host, "details");
        return [details, add(details, "summary")];
    }
    const [details, summary] = disclosure();
    const plain = add(add(summary, "span"), "b", "deep");
    plain.click();
    events.push(`open=${details.open}`);
    flush("text in a summary");
    plain.click();
    events.push(`open=${details.open}`);
    flush("text in an open summary");
    const stop = (event: Event): void => event.preventDefault();
    plain.addEventListener("click", stop);
    plain.click();
    events.push(`open=${details.open}`);
    flush("canceled text in a summary");
    const second = add(details, "summary");
    add(second, "span", "second").click();
    events.push(`open=${details.open}`);
    flush("text in a second summary");
    add(details, "span", "content").click();
    events.push(`open=${details.open}`);
    flush("text in the details");

    const [buttonDetails, buttonSummary] = disclosure();
    const button = addButton(buttonSummary);
    button.click();
    events.push(`open=${buttonDetails.open}`);
    flush("button in a summary");
    add(button, "span", "in").click();
    events.push(`open=${buttonDetails.open}`);
    flush("text of a button in a summary");
    const field = add(buttonSummary, "input");
    field.click();
    events.push(`open=${buttonDetails.open}`);
    flush("text field in a summary");
    add(buttonSummary, "textarea").click();
    events.push(`open=${buttonDetails.open}`);
    flush("text area in a summary");
    add(buttonSummary, "select").click();
    events.push(`open=${buttonDetails.open}`);
    flush("select in a summary");
    const box = addCheckbox(buttonSummary);
    box.addEventListener("change", () => events.push("change"));
    box.click();
    events.push(`checked=${box.checked} open=${buttonDetails.open}`);
    flush("checkbox in a summary");
    button.disabled = true;
    button.click();
    events.push(`open=${buttonDetails.open}`);
    flush("disabled button in a summary");

    const [labelDetails, labelSummary] = disclosure();
    const label = add(labelSummary, "label");
    const labelText = add(label, "span", "label");
    labelText.click();
    events.push(`open=${labelDetails.open}`);
    flush("label without a control in a summary");
    const labeled = addCheckbox(label);
    labeled.addEventListener("click", () =>
        events.push(`click=${labeled.checked}`),
    );
    labelText.click();
    events.push(`checked=${labeled.checked} open=${labelDetails.open}`);
    flush("label in a summary");
    labeled.disabled = true;
    labelText.click();
    events.push(`checked=${labeled.checked} open=${labelDetails.open}`);
    flush("label of a disabled control in a summary");

    const outer = add(host, "label");
    const nested = addButton(outer, "nested");
    nested.addEventListener("click", () => events.push("nested"));
    const target = addCheckbox(outer);
    outer.htmlFor = "ancestor-target";
    target.id = "ancestor-target";
    nested.click();
    events.push(`checked=${target.checked}`);
    flush("button in a label");
    add(outer, "i", "text").click();
    events.push(`checked=${target.checked}`);
    flush("text beside a button in a label");
    const inside = add(outer, "span", "changes");
    inside.addEventListener("click", () => inside.remove(), { once: true });
    inside.click();
    events.push(`checked=${target.checked}`);
    flush("text its click takes out of a label");
    host.remove();
}

/** `click()` on radio buttons: the group each listener reads, in order. */
export function radioActivation(): void {
    const host = document.createElement("div");
    document.body.append(host);
    const events: string[] = [];
    const boxes: HTMLInputElement[] = [];
    function group(): string {
        return boxes.map((box) => (box.checked ? "1" : "0")).join("");
    }
    function flush(name: string): void {
        log(`click ${name}`, `${events.join(" ")} after=${group()}`);
        events.length = 0;
    }
    function radio(
        parent: HTMLElement,
        name: string,
        value: string,
    ): HTMLInputElement {
        const box = document.createElement("input");
        box.type = "radio";
        if (name !== "") box.name = name;
        box.value = value;
        for (const type of ["click", "input", "change"])
            box.addEventListener(type, () =>
                events.push(`${value}.${type}=${group()}`),
            );
        boxes.push(box);
        parent.append(box);
        return box;
    }
    const a = radio(host, "one", "a");
    const b = radio(host, "one", "b");
    const other = radio(host, "two", "c");
    const form = document.createElement("form");
    host.append(form);
    const formed = radio(form, "one", "d");
    flush("no radio");
    a.click();
    flush("first radio");
    a.click();
    flush("checked radio");
    b.click();
    flush("other radio");
    other.click();
    flush("radio of another name");
    formed.click();
    flush("radio of a form");
    const stop = (event: Event): void => event.preventDefault();
    a.addEventListener("click", stop);
    a.click();
    flush("canceled radio");
    b.addEventListener("click", stop);
    b.click();
    flush("canceled checked radio");
    b.checked = false;
    a.click();
    flush("canceled radio of an empty group");
    a.removeEventListener("click", stop);
    a.disabled = true;
    a.click();
    flush("disabled radio");
    a.checked = true;
    flush("written radio");
    b.checked = true;
    flush("other written radio");
    a.checked = false;
    flush("unchecked radio written unchecked");
    const unnamed = radio(host, "", "e");
    const unnamedToo = radio(host, "", "f");
    unnamed.click();
    unnamedToo.click();
    flush("unnamed radios");
    const label = document.createElement("label");
    const text = document.createElement("span");
    text.textContent = "label";
    label.append(text);
    host.append(label);
    const labeled = radio(label, "one", "g");
    text.click();
    flush("text in a radio's label");
    labeled.remove();
    a.checked = true;
    flush("radio taken out of its group");
    label.append(labeled);
    flush("radio put back in its group");
    b.name = "two";
    b.checked = true;
    flush("renamed radio");
    b.name = "one";
    flush("checked radio renamed into a group");
    b.setAttribute("checked", "");
    a.setAttribute("checked", "");
    flush("written checked attributes");
    const detached = document.createElement("div");
    const first = radio(detached, "one", "h");
    const last = radio(detached, "one", "i");
    first.click();
    last.click();
    flush("detached radios");
    host.append(detached);
    flush("group put in another");
    host.remove();
}

/** `click()` on a color input without a press of the user: its listeners alone. */
export function colorActivation(): void {
    const events: string[] = [];
    const color = document.createElement("input");
    color.type = "color";
    color.value = "#123456";
    for (const type of ["click", "input", "change"])
        color.addEventListener(type, () =>
            events.push(`${type}=${color.value}`),
        );
    document.body.append(color);
    color.click();
    const label = document.createElement("label");
    label.textContent = "color";
    const text = document.createElement("span");
    label.append(text, color);
    document.body.append(label);
    text.click();
    log("click color", events.join(" "));
    label.remove();
}
