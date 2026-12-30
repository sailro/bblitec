import { log } from "./log.js";

const CSS = `
.prompt { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; min-height: 240px; text-align: center; padding: 28px 24px; }
.prompt-message { font: 600 14px/1.55 Arial; color: #6b5538; text-shadow: 0 1px 0 rgba(255, 248, 226, 0.5); max-width: 380px; }
.prompt-buttons { display: flex; gap: 16px; flex-wrap: wrap; justify-content: center; }
.prompt-button { white-space: nowrap; font: 800 12px/1 Arial; border: none; border-radius: 10px; padding: 9px 15px; }
.prompt-button-big { font-size: 14px; padding: 14px 26px; }
`;

function button(label: string): HTMLButtonElement {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "prompt-button prompt-button-big";
    element.textContent = label;
    return element;
}

/** A dialog's message above its choices: the gaps between them, whatever the fonts measure. */
export function prompt(): void {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.append(style);
    const panel = document.createElement("div");
    panel.style.width = "600px";
    document.body.append(panel);
    const show = (message: string, buttons: HTMLElement[]): void => {
        panel.innerHTML = "";
        const box = document.createElement("div");
        box.className = "prompt";
        const text = document.createElement("div");
        text.className = "prompt-message";
        text.textContent = message;
        const row = document.createElement("div");
        row.className = "prompt-buttons";
        for (const each of buttons) row.append(each);
        box.append(text);
        box.append(row);
        panel.append(box);
        const around = box.getBoundingClientRect();
        const above = text.getBoundingClientRect();
        const rects = buttons.map((each) => each.getBoundingClientRect());
        const first = rects[0]!;
        const last = rects[rects.length - 1]!;
        log(
            "prompt",
            [
                around.height,
                above.height,
                first.top - above.bottom,
                first.height,
                Math.abs(
                    above.top - around.top - (around.bottom - first.bottom),
                ) <= 1,
                Math.abs(
                    first.left - around.left - (around.right - last.right),
                ) <= 1,
                ...rects
                    .slice(1)
                    .map((rect, at) =>
                        Math.round(rect.left - rects[at]!.right),
                    ),
            ].join(),
        );
    };
    show("No saves folder is linked yet.", [button("Load a file")]);
    show("Pick the folder where your saves live to see them here. Any will do.", [
        button("Load a file"),
    ]);
    show(
        "Choose the folder your saves are in, or load a single file. The folder is remembered the next time you play.",
        [button("Select folder"), button("Load a file")],
    );
    panel.remove();
    style.remove();
}
