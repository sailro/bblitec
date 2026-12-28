import { log } from "./log.js";

/** `focus()` on each kind of element while an input has focus. */
export function focusTargets(): void {
    const field = document.createElement("input");
    document.body.append(field);
    const events: string[] = [];
    field.addEventListener("blur", () => events.push("blur"));
    function focus(name: string, target: HTMLElement): void {
        document.body.append(target);
        field.focus();
        events.length = 0;
        target.focus();
        const active = document.activeElement;
        log(
            `focus ${name}`,
            `${active === target ? "target" : active === field ? "field" : "other"} ${events.join()}`,
        );
        target.remove();
    }
    const plain = document.createElement("div");
    plain.textContent = "plain";
    focus("div", plain);
    const tabbed = document.createElement("div");
    tabbed.textContent = "tabbed";
    tabbed.tabIndex = 0;
    focus("div tabindex=0", tabbed);
    const programmatic = document.createElement("div");
    programmatic.textContent = "programmatic";
    programmatic.tabIndex = -1;
    focus("div tabindex=-1", programmatic);
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.textContent = "editable";
    focus("div contenteditable", editable);
    const anchor = document.createElement("a");
    anchor.textContent = "anchor";
    focus("a", anchor);
    const link = document.createElement("a");
    link.href = "https://example.com/";
    link.textContent = "link";
    focus("a href", link);
    const label = document.createElement("label");
    label.textContent = "label";
    focus("label", label);
    const button = document.createElement("button");
    button.textContent = "button";
    focus("button", button);
    const disabled = document.createElement("button");
    disabled.textContent = "disabled";
    disabled.disabled = true;
    focus("button disabled", disabled);
    const select = document.createElement("select");
    select.append(new Option("a", "a"));
    focus("select", select);
    focus("textarea", document.createElement("textarea"));
    const stray = document.createElement("summary");
    stray.textContent = "stray";
    focus("summary outside details", stray);
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "summary";
    details.append(summary);
    document.body.append(details);
    field.focus();
    summary.focus();
    log("focus summary", String(document.activeElement === summary));
    details.remove();
    const video = document.createElement("video");
    video.width = 40;
    video.height = 30;
    focus("video", video);
    video.controls = true;
    focus("video controls", video);
    field.remove();
}
