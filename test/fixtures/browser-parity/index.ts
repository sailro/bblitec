import {
    activation,
    ancestorActivation,
    colorActivation,
    radioActivation,
} from "./activation.js";
import { dispatchedActivation } from "./dispatched.js";
import { focusTargets } from "./focus.js";
import { reloads } from "./images.js";
import { lines } from "./log.js";
import { markup } from "./markup.js";
import { prompt } from "./prompt.js";
import { resizes } from "./resize.js";
import { urls } from "./urls.js";

// Every line this program logs is Chromium's as well: the test runs it in both.
async function main(): Promise<void> {
    focusTargets();
    activation();
    ancestorActivation();
    radioActivation();
    colorActivation();
    dispatchedActivation();
    markup();
    urls();
    prompt();
    await reloads();
    await resizes();
    const log = document.createElement("div");
    log.id = "log";
    log.textContent = lines.join("\n");
    document.body.replaceChildren(log);
    globalThis.close();
}
void main();
