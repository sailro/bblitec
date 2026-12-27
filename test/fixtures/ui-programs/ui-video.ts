const log = document.createElement("div");
log.id = "log";
document.body.append(log);
let order = "";
function record(value: string): void { order += value; log.textContent = order; }
const video = document.createElement("video");
video.id = "clip";
video.preload = "none";
video.muted = true;
video.loop = true;
video.controls = true;
video.width = 160;
video.height = 90;
video.poster = "/poster.png";
video.src = "/clip.mp4";
document.body.append(video);
record(video.paused && !video.ended && video.currentTime === 0 && Number.isNaN(video.duration) ? "p" : "x");
// A read of the state it holds without a decoder still runs what finds the element.
let finds = 0;
const found = <T extends HTMLElement>(element: T): T => { finds++; return element; };
const zero = found(video).currentTime === 0 && !found(video).ended && Number.isNaN(found(video).duration);
found(document.createElement("input")).setCustomValidity("");
record(zero && finds === 4 ? "r" : "x");
// muted is the element's state, which its content attribute does not reflect.
record(video.muted && !video.hasAttribute("muted") && video.loop && video.controls && !video.autoplay ? "m" : "x");
record(video.preload === "none" && video.width === 160 && video.height === 90 ? "w" : "x");
record(video.src === "http://localhost/clip.mp4" && video.poster === "http://localhost/poster.png" ? "u" : "x");
video.addEventListener("error", () => record("E"));
// preload="none" fetches nothing until play() asks: its source fails as no decoder
// supports it, firing error before the promise rejects.
video.play().then(() => record("R"), (error: unknown) => {
    record(error instanceof DOMException && error.name === "NotSupportedError" ? "N" : "x");
    // Once the source failed, play() rejects at once and fires no second error.
    video.play().catch((again: unknown) => {
        record(again instanceof DOMException && again.name === "NotSupportedError" ? "n" : "x");
        video.pause();
        video.removeAttribute("src");
        video.load();
        record(video.src === "" && video.paused ? "l" : "x");
        globalThis.close();
    });
});
record("|");
export {};
