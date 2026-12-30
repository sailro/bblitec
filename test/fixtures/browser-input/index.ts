// The mouse and the keyboard on controls, played by gestures.txt in Chromium and in the native
// Window: each listener reads the state the press gives, and canceling a click takes it back.
const lines: string[] = [];
let events: string[] = [];

function put(
    element: HTMLElement,
    x: number,
    y: number,
    width: number,
    height: number,
    parent: HTMLElement = document.body,
): void {
    element.style.position = "absolute";
    element.style.left = `${x}px`;
    element.style.top = `${y}px`;
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
    element.style.margin = "0";
    parent.append(element);
}
function place<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    x: number,
    y: number,
    width: number,
    height: number,
    text = "",
    parent: HTMLElement = document.body,
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    if (text !== "") element.textContent = text;
    put(element, x, y, width, height, parent);
    return element;
}
function placeButton(
    x: number,
    y: number,
    width: number,
    text: string,
    parent: HTMLElement = document.body,
): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    put(button, x, y, width, 24, parent);
    return button;
}

const controls: HTMLInputElement[] = [];
function control(
    type: "checkbox" | "radio",
    name: string,
    x: number,
    y: number,
    parent: HTMLElement = document.body,
): HTMLInputElement {
    const box = document.createElement("input");
    if (type === "radio") box.type = "radio";
    else box.type = "checkbox";
    box.id = name;
    for (const kind of ["click", "input", "change"])
        box.addEventListener(kind, (event) =>
            events.push(`${name}.${kind}=${box.checked}/${event.isTrusted}`),
        );
    put(box, x, y, 20, 20, parent);
    controls.push(box);
    return box;
}
const cancel = (event: Event): void => event.preventDefault();

control("checkbox", "free", 20, 20);
control("checkbox", "kept", 20, 60).addEventListener("click", cancel);

const label = place("label", 20, 100, 100, 20, "label");
label.htmlFor = "named";
label.addEventListener("click", () => events.push("label"));
control("checkbox", "named", 140, 100);

const refused = place("label", 20, 140, 100, 20, "refused");
refused.htmlFor = "named";
refused.addEventListener("click", cancel);

const group = [control("radio", "a", 20, 180), control("radio", "b", 60, 180)];
const canceledRadio = control("radio", "c", 100, 180);
canceledRadio.addEventListener("click", cancel);
for (const radio of [...group, canceledRadio]) radio.name = "group";

const details = place("details", 20, 220, 120, 24);
const summary = document.createElement("summary");
summary.style.height = "24px";
const text = document.createElement("span");
text.textContent = "summary text";
summary.append(text);
details.append(summary);
summary.addEventListener("click", () => events.push(`open=${details.open}`));

const around = place("label", 20, 260, 240, 24, "around");
around.addEventListener("click", () => events.push("around"));
control("checkbox", "nested", 130, 0, around);
const button = placeButton(180, 0, 50, "in", around);
button.addEventListener("click", () => events.push("in"));

const pressed = placeButton(20, 300, 100, "press");
pressed.addEventListener("click", () => events.push("pressed"));

const field = place("input", 160, 340, 100, 20);
field.id = "field";
field.addEventListener("focus", () => events.push("focus"));
field.addEventListener("click", () => events.push("field"));
const fieldLabel = place("label", 20, 340, 100, 20, "field");
fieldLabel.htmlFor = "field";

const disabled = control("checkbox", "disabled", 160, 380);
disabled.disabled = true;
const disabledLabel = place("label", 20, 380, 100, 20, "disabled");
disabledLabel.htmlFor = "disabled";
disabledLabel.addEventListener("click", () => events.push("label"));

const note = place("textarea", 320, 100, 160, 60);
note.style.boxSizing = "border-box";
note.addEventListener("keydown", (event) =>
    events.push(`${event.key}/${event.code}`),
);
note.addEventListener("input", () =>
    events.push(`note=${JSON.stringify(note.value)}`),
);
const digits = place("input", 320, 260, 100, 20);
digits.addEventListener("keydown", (event) => {
    events.push(`digits.${event.key}`);
    if (/^[a-z]$/i.test(event.key)) event.preventDefault();
});
digits.addEventListener("input", () => events.push(`digits=${digits.value}`));
const wide = place("textarea", 320, 300, 80, 40);
wide.style.resize = "horizontal";

/** The page as the next gesture finds it. */
function flush(): void {
    const states = controls.map((box) => (box.checked ? "1" : "0")).join("");
    const sizes = [note, wide]
        .map(({ style }) => `${style.width}x${style.height}`)
        .join(" ");
    lines.push(
        `${lines.length}: ${events.join(" ")} [${states} open=${details.open} ${sizes}]`,
    );
    events = [];
}
window.addEventListener("pointerdown", flush, true);
window.addEventListener("keydown", flush, true);

const done = placeButton(280, 20, 60, "done");
done.addEventListener("click", () => {
    const log = document.createElement("div");
    log.id = "log";
    log.textContent = lines.join("\n");
    document.body.append(log);
    globalThis.close();
});
