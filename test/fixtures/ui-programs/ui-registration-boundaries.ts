let reads = 0;
function name(): string { ++reads; return "owned-sheet"; }
const absent = document.getElementById(name());
if (absent !== null || reads !== 1) throw new Error("initial lookup");
if (document.querySelector(".not-created") !== null) throw new Error("initial selector");
if (document.querySelectorAll(".not-created").length !== 0) throw new Error("initial selector list");
function sheet(id: string): HTMLStyleElement {
    let value = document.getElementById(id) as HTMLStyleElement | null;
    if (!value) {
        value = document.createElement("style");
        value.id = id;
        document.head.appendChild(value);
    }
    return value;
}
const first = sheet("owned-sheet");
const retained: HTMLStyleElement[] = [sheet("owned-sheet")];
if (retained[0] !== first || absent !== null) throw new Error("lookup identity or snapshot");
const install: Array<(value: HTMLStyleElement) => void> = [value => {
    value.textContent = ".marked{color:rgb(255,0,0)}";
}];
install[0]!(retained[0]!);
function css(): string { return ".marked{color:rgb(0,0,255)}"; }
const replace: Array<(value: HTMLStyleElement) => void> = [value => {
    value.textContent = css();
}];
replace[0]!(retained[0]!);
const panel = document.createElement("div");
panel.id = "metadata-root";
panel.innerHTML = '<div id="metadata" ROLE="status" aria-live="polite" aria-hidden="false" DATA-mode="ready"><strong id="emphasis" class="marked">Ready</strong><button id="inactive" type="button" disabled data-action="wait">Wait</button><span id="concealed" hidden>Later</span><img id="hint" alt="" draggable="false" fetchpriority="high"/></div>';
const metadata = panel.querySelector("#metadata")!;
if (metadata.getAttribute("role") !== "status" || metadata.getAttribute("aria-live") !== "polite" || metadata.getAttribute("data-mode") !== "ready") throw new Error("metadata projection");
if (!panel.querySelector("#inactive")!.hasAttribute("disabled") || !panel.querySelector("#concealed")!.hasAttribute("hidden")) throw new Error("boolean attributes");
document.body.appendChild(panel);
first.remove();
if (document.getElementById("owned-sheet") !== null) throw new Error("lookup after removal");
document.head.appendChild(first);
if (sheet("owned-sheet") !== retained[0]) throw new Error("reattached lookup");
const missingButton = document.getElementById("absent-button") as HTMLButtonElement | null;
let clicked = 0;
if (missingButton) {
    missingButton.textContent = "unreachable";
    missingButton.addEventListener("click", () => { clicked++; });
}
missingButton?.click();
if ((missingButton ?? null) !== null) throw new Error("nullable lookup provenance");
const interactive = document.createElement("button");
interactive.id = "interactive";
panel.appendChild(interactive);
const button = document.getElementById("interactive") as HTMLButtonElement | null;
if (button) {
    button.textContent = "retained";
    button.setAttribute("aria-pressed", "true");
}
if (clicked !== 0 || !button || button.textContent !== "retained") throw new Error("nullable retained writes");
const coalescedButton = button ?? null;
if (coalescedButton !== button || coalescedButton?.textContent !== "retained")
    throw new Error("coalesced retained owner");
let order = "";
let selected: HTMLElement = panel;
function receiver(): HTMLElement { order += "T"; return selected; }
function phase(): string {
    order += "A";
    selected = metadata as HTMLElement;
    return "ready";
}
const copied = Object.assign(receiver().dataset, {phaseName: phase(), count: 9, enabled: false});
if (order !== "TA" || copied !== panel.dataset || panel.dataset.count !== "9" ||
    panel.dataset.enabled !== "false" || panel.dataset.phaseName !== "ready" ||
    metadata.getAttribute("data-count") !== null) throw new Error("dataset assign owner/order/coercion");
function failSource(): string { throw new Error("source failed"); }
try { Object.assign(panel.dataset, {beforeFailure: "bad", afterFailure: failSource()}); } catch (error) {
    if ((error as Error).message !== "source failed") throw error;
}
if (panel.dataset.beforeFailure !== undefined || panel.dataset.afterFailure !== undefined) throw new Error("dataset writes of a failed source");
Object.assign(panel.dataset, {count: 12});
if (panel.getAttribute("data-count") !== "12") throw new Error("dataset assign over a member");
globalThis.close();
export {};
