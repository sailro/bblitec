import { activation } from "./activation.js";
import { focusTargets } from "./focus.js";
import { reloads } from "./images.js";
import { lines } from "./log.js";
import { markup } from "./markup.js";
import { resizes } from "./resize.js";

// Every line this program logs is Chromium's as well: the test runs it in both.
async function main(): Promise<void> {
    focusTargets();
    activation();
    markup();
    await reloads();
    await resizes();
    const log = document.createElement("div");
    log.id = "log";
    log.textContent = lines.join("\n");
    document.body.replaceChildren(log);
    globalThis.close();
}
void main();
