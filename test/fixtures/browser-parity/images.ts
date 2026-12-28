import { log } from "./log.js";

const pixel =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const pause = (): Promise<void> =>
    new Promise<void>((resolve) => setTimeout(resolve, 60));

/** Waits for the load's event, then for one that should not come, and ends the step. */
async function loaded(events: string[]): Promise<void> {
    const count = events.length;
    for (let turn = 0; turn < 50 && events.length === count; turn++)
        await pause();
    await pause();
    events.push("|");
}

/** Writing the source an element has starts its load again. */
export async function reloads(): Promise<void> {
    const image = document.createElement("img");
    const events: string[] = [];
    image.addEventListener("load", () => events.push("load"));
    image.addEventListener("error", () => events.push("error"));
    image.src = pixel;
    await loaded(events);
    image.src = pixel;
    await loaded(events);
    // Two writes in one turn load once.
    image.src = pixel;
    image.src = pixel;
    await loaded(events);
    image.alt = "same";
    image.alt = "same";
    await pause();
    log("image src", events.join(" "));

    const video = document.createElement("video");
    const failures: string[] = [];
    video.addEventListener("error", () => failures.push("error"));
    video.src = "data:video/mp4;base64,AAAA";
    await loaded(failures);
    video.src = "data:video/mp4;base64,AAAA";
    await loaded(failures);
    log("video src", failures.join(" "));
}
