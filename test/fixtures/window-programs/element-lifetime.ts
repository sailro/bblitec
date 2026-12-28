/** A card whose listener reaches the card: a cycle only a survey of the program's objects ends. */
function card(name: string): HTMLElement {
    const box = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = name;
    box.append(label);
    box.addEventListener("click", () => {
        box.classList.add("hit");
        label.textContent = `${name} hit`;
    });
    return box;
}
function click(target: HTMLElement): void {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
/** Several turns of the realm, in each of which its host collects. */
async function turns(): Promise<void> {
    for (let turn = 0; turn < 4; turn++)
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
function expect(actual: string | number | null, wanted: string | number): void {
    if (actual !== wanted) throw new Error(`${actual} instead of ${wanted}`);
}

const panel = document.createElement("div");
const outcomes: string[] = [];
let kept: HTMLElement | null = null;
let last: Event | null = null;

/** An image only its request still names fires its event. */
function loadUnreferenced(): void {
    const image = document.createElement("img");
    image.addEventListener("error", () => outcomes.push("error"));
    image.src = "missing.png";
}

async function main(): Promise<void> {
    document.body.append(panel);
    kept = card("kept");
    // Only a child of this one is named, whose parent the program can still read.
    const inner = card("parent").firstElementChild as HTMLElement;
    panel.addEventListener("click", (event) => {
        last = event;
    });
    loadUnreferenced();
    for (let round = 0; round < 40; round++) {
        panel.replaceChildren();
        for (let index = 0; index < 5; index++)
            panel.append(card(`card ${round}.${index}`));
        // The first card of a round is the target of an event the program keeps.
        click(panel.firstElementChild as HTMLElement);
        await turns();
    }
    expect(outcomes.join(), "error");
    expect(kept.textContent, "kept");
    click(kept);
    expect(kept.textContent, "kept hit");
    const parent = inner.parentElement;
    if (!parent) throw new Error("the parent has gone");
    click(parent);
    expect(inner.textContent, "parent hit");
    // A detached element the program put back takes input again.
    panel.replaceChildren(kept);
    await turns();
    expect(kept.className, "hit");
    const event = last as Event | null;
    expect((event?.target as HTMLElement).textContent, "card 39.0 hit");
    // Another element in a reused slot has none of the listeners of the first.
    const fresh = document.createElement("div");
    panel.append(fresh);
    click(fresh);
    expect(fresh.className, "");
    document.body.dataset.ready = "true";
    globalThis.close();
}
void main().catch((error) => {
    document.body.dataset.failure = String(error);
    globalThis.close();
});
