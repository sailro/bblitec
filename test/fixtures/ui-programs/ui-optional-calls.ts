function expect(actual: unknown, expected: unknown, what: string): void {
    if (actual !== expected) throw new Error(what);
}
let classSelected: HTMLDivElement | null = null;
let classEffects = 0;
function forcedClass(): boolean { classEffects++; classSelected = null; return true; }
function classUnselected(): boolean { return classSelected === null; }
const updateClass = (): void => { classSelected?.classList.toggle("selected", forcedClass()); };
updateClass();
expect(classEffects, 0, "absent class argument");
const retained = document.createElement("div");
classSelected = retained;
updateClass();
expect(classEffects, 1, "selected class argument");
expect(classUnselected(), true, "selected class effect");
expect(retained.classList.contains("selected"), true, "selected class receiver");
const clearClass = (): void => { classSelected?.classList.remove("selected"); };
clearClass();
if (!retained.classList.contains("selected")) throw new Error("absent class removal");
classSelected = retained;
classSelected.classList.toggle("selected", forcedClass());
expect(classEffects, 2, "direct class argument");
if (!retained.classList.contains("selected"))
    throw new Error("direct class receiver");
const classMap = new Map<string, HTMLElement>();
let classMapKeys = 0;
let classMapEffects = 0;
function classMapKey(): string { classMapKeys++; return "selected"; }
function forcedMapClass(): boolean {
    classMapEffects++;
    classMap.clear();
    return true;
}
classMap.get(classMapKey())?.classList.toggle("selected", forcedMapClass());
expect(classMapKeys, 1, "absent Map class key");
expect(classMapEffects, 0, "absent Map class argument");
classMap.set("selected", retained);
retained.classList.remove("selected");
classMap.get(classMapKey())?.classList.toggle("selected", forcedMapClass());
expect(classMapKeys, 2, "present Map class key");
expect(classMapEffects, 1, "present Map class argument");
if (classMap.size !== 0 || !retained.classList.contains("selected"))
    throw new Error("Map class receiver survives argument clear");
document.getElementById("host")?.remove();
document.getElementById("host")?.remove();
const parent = document.createElement("div");
parent.id = "parent";
document.body.append(parent);
let calls = 0;
let lookups = 0;
interface View { node: HTMLElement | null; }
const view: View = {node: parent};
function child(): HTMLElement {
    calls++;
    view.node = null;
    const element = document.createElement("span");
    element.textContent = "child";
    return element;
}
function key(): string { lookups++; return "missing"; }
const missing = document.getElementById(key())?.appendChild(child());
expect(missing, undefined, "absent receiver");
expect(calls, 0, "absent receiver's argument");
expect(lookups, 1, "absent receiver's lookup");
const appended = view.node?.appendChild(child());
expect(calls, 1, "retained receiver's argument");
if (!appended || view.node !== null) throw new Error("retained receiver");
document.getElementById("missing")?.append(child());
expect(calls, 1, "lazy arguments");
document.getElementById("parent")?.remove();
document.getElementById("parent")?.remove();
if (document.getElementById("parent")) throw new Error("remove");
class Panel {
    node: HTMLElement | null = null;
    build(): void { this.node = document.createElement("div"); }
    child(): HTMLElement { this.node = null; return document.createElement("span"); }
    add(): void { this.node?.appendChild(this.child()); }
}
const panel = new Panel();
panel.build();
panel.add();
let visits = 0;
function visitor(element: Element, index: number): void {
    visits++;
    element.classList.toggle("active", index === 0);
}
class QueryPanel {
    node: HTMLElement | null = null;
    build(): void {
        this.node = document.createElement("div");
        const swatch = document.createElement("button");
        swatch.className = "swatch";
        this.node.appendChild(swatch);
    }
    visit(): void { this.node?.querySelectorAll(".swatch").forEach(visitor); }
}
const query = new QueryPanel();
query.build();
const selected = query.node?.querySelector(".swatch");
if (!selected) throw new Error("query lookup lost its result");
query.visit();
if (visits !== 1) throw new Error("query continuation");
query.node = null;
query.visit();
if (visits !== 1) throw new Error("absent query continuation");
globalThis.close();
export {};
