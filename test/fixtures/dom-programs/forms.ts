/** A form's controls, its entries, and a link written back from the document's URL. */
export function formControls(): void {
    const panel = document.createElement("div");
    panel.innerHTML = `<nav><a data-link="" href="/lite/page.html">Page</a></nav>
<form><label>View <select name="view"><option value="front">Front</option><option value="oblique" selected>Oblique</option></select></label>
<label>Depth <input name="depth" type="range" min="0" max="1" step="0.25" value="0.5"><output name="depthValue"></output></label>
<label>Flag <input name="flag" type="checkbox"></label>
<select name="off" disabled><option value="x">X</option></select></form>`;
    document.body.appendChild(panel);
    const form = panel.querySelector("form")!;
    const view = form.querySelector('[name="view"]') as HTMLSelectElement;
    const depth = form.querySelector('[name="depth"]') as HTMLInputElement;
    if (view.value !== "oblique" || depth.value !== "0.5")
        throw new Error("control values");
    const data = new FormData(form);
    if (data.get("view") !== "oblique" || data.get("depth") !== "0.5")
        throw new Error("entries");
    // An output is no entry, nor an unchecked box or a disabled select.
    if (data.get("depthValue") !== null || data.has("flag") || data.has("off"))
        throw new Error("controls without an entry");
    const link = panel.querySelector("[data-link]") as HTMLAnchorElement;
    const url = new URL(link.href);
    url.search = "view=front";
    link.href = url.href;
    if (!link.href.endsWith("/lite/page.html?view=front"))
        throw new Error(link.href);
}

/** A script element is retained, never run: async until the property is written. */
export function scripts(): void {
    const script = document.createElement("script");
    if (!script.async) throw new Error("a created script is async");
    script.async = false;
    if (script.async) throw new Error("the property written");
    script.async = true;
    script.dataset.tag = "T-1";
    document.head.appendChild(script);
    if (document.querySelector('script[data-tag="T-1"]') !== script)
        throw new Error("the script by its data attribute");
}
