const element = document.createElement("div");
const state = { count: 0, value: "" };
const other = document.createElement("div");
if ((element.dataset.progress ?? "missing") !== "missing")
    throw new Error("missing dataset");
element.dataset.progress = "";
if ((element.dataset.progress ?? "missing") !== "")
    throw new Error("empty dataset");
element.removeAttribute("data-progress");
if (element.dataset.progress !== undefined) throw new Error("removed dataset");
const observer = new MutationObserver(() => {
    state.count++;
    state.value = element.dataset.progress ?? "missing";
});
// A subtree observer sees its descendants' class writes, a classList one included.
function observeSubtree(): void {
    const parent = document.createElement("div");
    const child = document.createElement("span");
    parent.appendChild(child);
    const tree = { count: 0 };
    const own = { count: 0 };
    const deep = new MutationObserver(() => {
        tree.count++;
    });
    const shallow = new MutationObserver(() => {
        own.count++;
    });
    deep.observe(parent, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
    });
    shallow.observe(parent, {
        attributes: true,
        attributeFilter: ["class"],
        subtree: false,
    });
    child.classList.add("open");
    setTimeout(() => {
        if (tree.count !== 1 || own.count !== 0)
            throw new Error("subtree class observation");
        child.classList.toggle("open");
        // Without a class attribute, removing an absent token changes nothing.
        parent.classList.remove("absent");
        setTimeout(() => {
            if (tree.count !== 2 || own.count !== 0)
                throw new Error("token update steps");
            parent.classList.add("x");
            setTimeout(() => {
                if (tree.count !== 3 || own.count !== 1)
                    throw new Error("observed target");
                deep.disconnect();
                shallow.disconnect();
                globalThis.close();
            }, 0);
        }, 0);
    }, 0);
}
observer.observe(element, { attributeFilter: ["data-progress"] });
element.dataset.unrelated = "ignored";
other.dataset.progress = "ignored";
element.dataset.progress = "one";
element.dataset.progress = "two";
if (state.count !== 0) throw new Error("synchronous observer");
setTimeout(() => {
    if (state.count !== 1 || state.value !== "two")
        throw new Error("coalesced observation");
    element.dataset.progress = "cancelled";
    observer.disconnect();
    setTimeout(() => {
        if (state.count !== 1) throw new Error("disconnect queued observation");
        observer.observe(element, { attributes: true, attributeFilter: [] });
        element.dataset.progress = "filtered";
        setTimeout(() => {
            if (state.count !== 1) throw new Error("empty filter");
            observer.observe(element, { attributes: true });
            element.removeAttribute("data-progress");
            setTimeout(() => {
                if (state.count !== 2 || state.value !== "missing")
                    throw new Error("reobserve and removal");
                observer.disconnect();
                observeSubtree();
            }, 0);
        }, 0);
    }, 0);
}, 0);

export {};
