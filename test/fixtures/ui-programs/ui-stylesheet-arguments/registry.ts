export function installUiStyle(id: string, css: string, refresh = false): HTMLStyleElement {
    let style = document.getElementById(id) as HTMLStyleElement | null;
    if (!style) {
        style = document.createElement("style");
        style.id = id;
        style.textContent = css;
        document.head.appendChild(style);
    } else if (refresh) {
        style.textContent = css;
    }
    return style;
}
