import { log } from "./log.js";

/** An element held without its class, so its members are read by name. */
function held(element: unknown): Record<string, unknown> {
    return element as Record<string, unknown>;
}

/** `href` and `src` read from a value: the URL resolved against the document's, on the elements that have one. */
export function urls(): void {
    const link = document.createElement("a");
    const image = document.createElement("img");
    const heldLink = held(link);
    const heldImage = held(image);
    const heldBox = held(document.createElement("div"));
    log("href absent", JSON.stringify(heldLink["href"]));
    link.setAttribute("href", "guide/page?q=1#top");
    log(
        "href",
        String(
            heldLink["href"] ===
                new URL("guide/page?q=1#top", location.href).href &&
                heldLink["href"] === link.href,
        ),
    );
    link.setAttribute("href", "HTTPS://Example.com:443/a/../b");
    log("href absolute", String(heldLink["href"]));
    link.setAttribute("href", "http://[bad");
    log("href unparsable", String(heldLink["href"]));
    image.src = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    log("src", String(heldImage["src"]));
    log("div", `${String(heldBox["href"])} ${String(heldBox["src"])}`);
    log("in", `${String("href" in heldBox)} ${String("href" in heldLink)}`);
}
