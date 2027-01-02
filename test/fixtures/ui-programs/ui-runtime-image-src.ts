declare global {
    interface ImportMeta { readonly env: { readonly BASE_URL: string } }
}
const BASE = import.meta.env.BASE_URL;
const appUrl = (path: string): string => BASE + path.replace(/^\/+/, "");
const sheet = document.createElement("style");
sheet.textContent = "img{position:absolute;top:0;width:10px;height:10px}" +
    "#a{left:0}#c0{left:20px}#c1{left:40px}#d0{left:60px}#d1{left:80px}" +
    "#f0{left:100px}#f1{left:120px}#g0{left:140px}#g1{left:160px}#g2{left:180px}" +
    "#f2{left:200px}#d2{left:220px}#g3{left:240px}";
document.head.append(sheet);
const log = document.createElement("div");
log.id = "log";
document.body.append(log);
let order = "";
let events = 0;
function record(value: string): void {
    order += value;
    log.textContent = order;
    if (++events === 4) globalThis.close();
}
function place(img: HTMLImageElement, id: string): void {
    img.id = id;
    document.body.append(img);
}
// A helper call with a literal path.
const a = document.createElement("img");
a.addEventListener("load", () => record(a.complete && a.naturalWidth === 4 ? "A" : "x"));
a.src = appUrl("/assets/ui/red.png");
place(a, "a");
// A record field read from a descriptor table.
const DEFS = [{ id: "c0", icon: "/assets/ui/green.png" }, { id: "c1", icon: "/assets/ui/blue.png" }];
for (const def of DEFS) {
    const img = document.createElement("img");
    img.src = appUrl(def.icon);
    place(img, def.id);
}
// A frozen table looked up by a key parameter.
const ICONS = Object.freeze({ play: appUrl("/assets/ui/red.png"), stop: appUrl("/assets/ui/blue.png") });
function icon(name: keyof typeof ICONS, id: string): void {
    const img = document.createElement("img");
    img.src = ICONS[name];
    place(img, id);
}
icon("play", "d0");
icon("stop", "d1");
// An interface method's optional icon overrides its kind's default.
type Kind = "red" | "green";
interface Fx { burst(kind: Kind, id: string, icon?: string): void }
function createFx(): Fx {
    const iconUrl = (kind: Kind): string => appUrl(`/assets/ui/${kind}.png`);
    return {
        burst(kind: Kind, id: string, icon?: string): void {
            const img = document.createElement("img");
            img.src = icon ?? iconUrl(kind);
            place(img, id);
        },
    };
}
const fx = createFx();
fx.burst("green", "f0");
fx.burst("red", "f1", appUrl("/assets/ui/blue.png"));
// An optional image tested truthy, else the empty source.
function toast(id: string, image?: string): HTMLImageElement {
    const img = document.createElement("img");
    const chosen = image ?? "";
    img.src = chosen ? appUrl(chosen) : "";
    place(img, id);
    return img;
}
toast("g0", "/assets/ui/blue.png");
const empty = toast("g1");
empty.onerror = () => record("E");
// The empty source already failed: a handler set afterwards still runs (a task).
const missing = toast("g2", "/assets/ui/missing.png");
missing.addEventListener("error", (event) => {
    event.preventDefault();
    record(event.type === "error" && event.target === missing ? "M" : "x");
});
// Selections a run-time value decides.
const night = performance.now() < 0;
fx.burst(night ? "red" : "green", "f2");
icon(night ? "play" : "stop", "d2");
toast("g3", night ? undefined : "/assets/ui/red.png");
const preload = new Image();
preload.onload = (event) => {
    event.stopPropagation();
    record(event.target === preload && preload.naturalHeight === 4 ? "P" : "x");
};
preload.onerror = () => record("x");
// An absolute URL on the deployment's origin loads its path, however its scheme and host are spelled.
preload.src = " " + location.origin.toUpperCase() + appUrl(night ? "/assets/ui/red.png" : "/assets/ui/green.png");
export {};
