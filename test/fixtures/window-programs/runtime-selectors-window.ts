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
const region = document.createElement("div");
place(region, "left:0px;top:0px;width:200px;height:150px;");
const container = document.createElement("div");
place(container, "left:300px;top:0px;width:2000px;height:150px;");
const target = document.createElement("div");
target.className = "target";
target.style.cssText =
    "position:absolute;left:0px;top:0px;width:2000px;height:150px;margin:0;";
container.append(target);
const done = document.createElement("div");
place(done, "left:0px;top:200px;width:200px;height:2000px;");
function states(): string {
    return (
        (region.matches(":hover") ? "R" : "r") +
        (target.matches(":hover") ? "T" : "t") +
        ((container as HTMLElement).matches(":hover") ? "H" : "h") +
        (target.matches(":active") ? "A" : "a") +
        ((document.body.querySelector(".target")?.matches(":hover") ?? false)
            ? "C"
            : "c")
    );
}
let pressed = false;
region.addEventListener("pointerdown", () => {
    note("P" + states());
});
target.addEventListener("pointerdown", () => {
    pressed = true;
    note("D" + states());
});
target.addEventListener("pointermove", () => {
    if (pressed) note("M" + states());
    pressed = false;
});
done.addEventListener("pointerdown", () => {
    note("E" + states());
    setTimeout(() => globalThis.close(), 0);
});

export {};
