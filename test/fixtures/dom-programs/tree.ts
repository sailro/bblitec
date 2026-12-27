/** Queries, closest and matches over live, detached and optional roots. */
export function queries(): void {
    const root = document.createElement("div");
    root.id = "panel";
    const first = document.createElement("button");
    first.id = "query-leaf";
    first.className = "entry";
    const second = document.createElement("button");
    second.className = "entry last";
    const third = document.createElement("div");
    third.id = "other";
    root.appendChild(first);
    root.appendChild(second);
    document.body.appendChild(root);
    document.body.appendChild(third);
    if (root.querySelector(".entry") !== first) throw new Error("first match");
    if (root.querySelector("#panel") !== null)
        throw new Error("scope excludes root");
    if (root.querySelector(".absent") !== null)
        throw new Error("missing match");
    if (root.querySelectorAll(".absent").length !== 0)
        throw new Error("empty snapshot");
    if (document.querySelector("body > #panel > button.entry") !== first)
        throw new Error("document query");
    const snapshot = root.querySelectorAll(".last, .entry");
    if (
        snapshot.length !== 2 ||
        snapshot[0] !== first ||
        snapshot[1] !== second
    )
        throw new Error("ordered unique snapshot");
    const copied = Array.from(root.querySelectorAll(".entry"));
    if (copied.length !== 2 || copied[1] !== second)
        throw new Error("NodeList Array.from");
    if (!second.matches("button.entry:nth-child(2):not(.missing)"))
        throw new Error("compound match");
    if (
        second.closest("#panel") !== root ||
        second.closest("button") !== second
    )
        throw new Error("closest includes self");
    if (!root.matches("div:has(> button.last)"))
        throw new Error("relative match");
    // :scope is the element a query runs on; the root for the document.
    if (
        root.querySelector(":scope > .last") !== second ||
        root.querySelectorAll(":scope > button").length !== 2
    )
        throw new Error(":scope children");
    if (
        root.querySelector(":scope") !== null ||
        !root.matches(":scope") ||
        second.closest(":scope") !== second
    )
        throw new Error(":scope self");
    if (document.querySelector(":scope > body") === null)
        throw new Error(":scope document root");
    function find(parent: HTMLElement): Element | null {
        return parent.querySelector(".entry");
    }
    if (find(root) !== first) throw new Error("helper query");
    function documentQueries(doc: Document): void {
        if (doc.querySelector("#panel") !== root)
            throw new Error("stored document query");
        if (doc.querySelectorAll("button.entry").length !== 2)
            throw new Error("stored document list");
        if (doc.getElementById("panel") !== root)
            throw new Error("stored document id");
        const extra = doc.createElement("div");
        extra.id = "through-document";
        doc.body.appendChild(extra);
        if (doc.querySelector("#through-document") !== extra)
            throw new Error("stored document construction");
        const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.id = "through-svg";
        doc.body.appendChild(svg);
        if ((doc.getElementById("through-svg") as Element | null) !== svg)
            throw new Error("stored document namespace");
    }
    documentQueries(document);
    const documents: Array<Document | null> = [document, null];
    let receiverReads = 0;
    let idReads = 0;
    function selected(index: number): Document | null {
        receiverReads++;
        return documents[index]!;
    }
    function lookupId(): string {
        idReads++;
        return "panel";
    }
    if (selected(0)?.getElementById(lookupId()) !== root)
        throw new Error("optional document lookup");
    if ((selected(1)?.getElementById(lookupId()) ?? null) !== null)
        throw new Error("absent document lookup");
    if (receiverReads !== 2 || idReads !== 1)
        throw new Error("document receiver and argument effects");
    third.appendChild(first);
    second.classList.remove("entry");
    if (
        snapshot.length !== 2 ||
        snapshot[0] !== first ||
        snapshot[1] !== second
    )
        throw new Error("snapshot lifetime");
    if (
        root.querySelector(".entry") !== null ||
        third.querySelector(".entry") !== first
    )
        throw new Error("live tree");
    if (document.querySelectorAll("#panel, #other").length !== 2)
        throw new Error("document snapshot");
    const absent = document.getElementById("missing");
    const optional = absent?.querySelector(".entry") ?? null;
    if (optional !== null) throw new Error("optional root");
    const optionalList = absent?.querySelectorAll(".entry") ?? [];
    if (optionalList.length !== 0) throw new Error("optional snapshot");
    const chained = document.querySelector("#other")?.querySelector(".entry");
    if (chained !== first) throw new Error("chained query");
    third.remove();
    if (
        third.querySelector(".entry") !== first ||
        first.closest("#other") !== third
    )
        throw new Error("detached tree");
    if (document.querySelector("#other") !== null)
        throw new Error("detached document query");
    function ancestor(event: Event): Element | null {
        return (event.target as HTMLElement).closest("#other");
    }
    first.addEventListener("pointerdown", (event) => {
        if (
            ancestor(event) !== third ||
            (event.target as HTMLElement).closest("button") !== first
        )
            throw new Error("event target closest identity");
        if (
            !(event.target as HTMLElement).matches("button.entry") ||
            (event.target as HTMLElement).closest(".absent") !== null
        )
            throw new Error("event target selector semantics");
        first.setAttribute("data-event-query", "complete");
    });
}

/** Text nodes, insertion order, live counts and the markup no traversal represents. */
export function nodes(): void {
    const host = document.createElement("div");
    host.id = "host";
    document.body.append(host);
    const text = document.createTextNode("a");
    const stored: { text: Text } = { text };
    const update: Array<(value: string) => void> = [
        (value) => {
            stored.text.textContent = value;
        },
    ];
    const first = document.createElement("b");
    first.textContent = "b";
    host.append(text, first);
    update[0]!("A");
    if (
        host.textContent !== "Ab" ||
        host.childElementCount !== 1 ||
        host.children.length !== 1 ||
        host.childNodes.length !== 2
    )
        throw new Error("child counts");
    if (
        host.firstChild !== text ||
        host.lastChild !== first ||
        text.nextSibling !== first ||
        first.previousSibling !== text
    )
        throw new Error("node order");
    if (
        text.firstChild !== null ||
        text.childNodes.length !== 0 ||
        text instanceof Element ||
        !(text instanceof Node)
    )
        throw new Error("text kind");
    const second = document.createElement("i");
    second.textContent = "c";
    if (
        host.insertBefore(second, first) !== second ||
        (host.textContent as string) !== "Acb"
    )
        throw new Error("insert");
    host.insertBefore(second, second);
    if ((host.textContent as string) !== "Acb") throw new Error("self insert");
    const stranger = document.createElement("span");
    let caught = 0;
    try {
        host.insertBefore(first, stranger);
    } catch {
        caught++;
    }
    if (caught !== 1 || (host.textContent as string) !== "Acb")
        throw new Error("failed insert mutated tree");
    host.insertBefore(text, null);
    if ((host.textContent as string) !== "cbA" || host.lastChild !== text)
        throw new Error("append by null");
    host.insertBefore(text, host.firstChild);
    if (host.firstChild !== text) throw new Error("nullable reference");
    host.insertBefore(text, null);
    first.remove();
    if (host.children.length !== 1 || host.childNodes.length !== 2)
        throw new Error("live count");
    const leaf = document.createElement("span");
    leaf.textContent = "leaf";
    const selected = leaf.firstChild;
    if (
        selected !== leaf.firstChild ||
        leaf.childNodes.length !== 1 ||
        leaf.children.length !== 0
    )
        throw new Error("leaf text identity");
    const label = document.createElement("div");
    label.innerHTML =
        '<label class="caption">before<!-- ignored > <fake> -->after</label>';
    label.querySelector(".caption")!.textContent = "updated";
    document.body.append(label);
    const comment = document.createElement("div");
    comment.innerHTML = "<!-- retained as markup -->";
    let traversalCaught = 0;
    try {
        if (comment.childNodes.length >= 0) throw new Error("unexpected count");
    } catch (error) {
        if (!(error as Error).message.includes("innerHTML")) throw error;
        traversalCaught++;
    }
    if (traversalCaught !== 1 || comment.children.length !== 0)
        throw new Error("unrepresented markup traversal");
    comment.textContent = "text";
    if (comment.childNodes.length !== 1)
        throw new Error("replaced markup traversal");
    const caption = label.firstChild;
    if (
        caption !== label.querySelector(".caption") ||
        caption?.childNodes.length !== 1
    )
        throw new Error("markup traversal");
    if (
        !host.toggleAttribute("hidden") ||
        !host.hasAttribute("hidden") ||
        host.toggleAttribute("hidden", false)
    )
        throw new Error("toggle attribute");
    host.setAttribute("data-value", "kept");
    if (
        !host.toggleAttribute("data-value", true) ||
        host.getAttribute("data-value") !== "kept"
    )
        throw new Error("forced attribute preserved");
    let invalidAttribute = 0;
    try {
        host.toggleAttribute("", false);
    } catch (error) {
        if (
            !(error as Error).message.includes("attribute name cannot be empty")
        )
            throw error;
        invalidAttribute++;
    }
    if (invalidAttribute !== 1)
        throw new Error("unchanged attribute validation");
}

/** A conjunction through a parent that may be absent, each operand read once. */
export function optionalParent(): void {
    const element = document.createElement("span");
    const parent = document.createElement("div");
    let effects = 0;
    let reads = 0;
    function reached(): boolean {
        effects++;
        return true;
    }
    function readElement(): HTMLElement {
        reads++;
        return element;
    }
    function condition(el: HTMLElement): boolean {
        if (
            el.classList.contains("item") &&
            el.parentElement?.classList.contains("parent") &&
            el.parentElement.classList.contains("open") &&
            reached()
        )
            return true;
        return false;
    }
    function value(el: HTMLElement): boolean | undefined {
        return (
            el.classList.contains("item") &&
            el.parentElement?.classList.contains("parent") &&
            el.parentElement.classList.contains("open") &&
            reached()
        );
    }
    if (condition(element) || value(element) !== false || effects !== 0)
        throw new Error("false first operand evaluated the parent");
    element.classList.add("item");
    if (condition(element) || value(element) !== undefined || effects !== 0)
        throw new Error("detached element lost absence or reached the RHS");
    const missing =
        element.parentElement?.classList.contains("parent") && reached();
    if (missing !== undefined || effects !== 0)
        throw new Error("bound conjunction lost absence");
    if (
        readElement().parentElement?.classList.contains("parent") !==
            undefined ||
        reads !== 1
    )
        throw new Error("nullable receiver was evaluated twice");
    parent.appendChild(element);
    if (condition(element) || value(element) !== false || effects !== 0)
        throw new Error("missing parent class was not false");
    parent.classList.add("parent");
    if (condition(element) || value(element) !== false || effects !== 0)
        throw new Error("missing final class evaluated the RHS");
    parent.classList.add("open");
    if (
        !condition(element) ||
        value(element) !== true ||
        (effects as number) !== 2
    )
        throw new Error("detached subtree lost a present parent");
    document.body.appendChild(parent);
    if (
        !condition(element) ||
        value(element) !== true ||
        (effects as number) !== 4
    )
        throw new Error("attached tree conjunction");
    if (
        readElement().parentElement?.classList.contains("parent") !== true ||
        (reads as number) !== 2
    )
        throw new Error("present receiver was evaluated twice");
    element.remove();
    if (
        condition(element) ||
        value(element) !== undefined ||
        (effects as number) !== 4
    )
        throw new Error("removed parent was cached");
    function alternative(el: HTMLElement): boolean | undefined {
        return (
            el.parentElement?.classList.contains("parent") ||
            (reached() && el.parentElement?.classList.contains("open"))
        );
    }
    if (alternative(element) !== undefined || (effects as number) !== 5)
        throw new Error("false OR arm did not preserve undefined");
    parent.appendChild(element);
    if (alternative(element) !== true || (effects as number) !== 5)
        throw new Error("true OR arm evaluated its RHS");
}

/** append and replaceChildren of mixed, spread and mapped operands. */
export function childReplacement(): void {
    let steps = "";
    function record(value: string): void {
        steps += value;
    }
    const list = document.createElement("div");
    list.id = "list";
    document.body.appendChild(list);
    const items: HTMLElement[] = [];
    const rest: HTMLElement[] = [];
    for (const name of ["a", "b", "c"]) {
        const item = document.createElement("span");
        item.id = name;
        items.push(item);
        if (name !== "a") rest.push(item);
    }
    const first = items[0]!;
    list.append(...items);
    record(list.contains(items[2]!) ? "3" : "0");
    list.replaceChildren(first, "x", ...rest);
    record(list.contains(first) && list.contains(rest[1]!) ? "1x3" : "0");
    const icon = document.createElement("span");
    icon.id = "icon";
    list.replaceChildren(icon);
    record(!list.contains(first) && list.contains(icon) ? "1" : "0");
    const changing: HTMLElement[] = items.slice();
    function mutateItems(): string {
        changing.pop();
        return "tail";
    }
    list.replaceChildren(...changing, mutateItems());
    record(list.contains(rest[1]!) ? "S" : "s");
    list.replaceChildren(...items, icon);
    record(list.contains(first) && list.contains(icon) ? "4" : "0");
    const input = document.createElement("input");
    input.id = "input";
    document.body.appendChild(input);
    input.focus({ preventScroll: true });
    record(document.activeElement === input ? "F" : "f");
    input.blur();
    input.focus({ focusVisible: false });
    let visible = input.isConnected;
    function clearVisible(): boolean {
        visible = false;
        return true;
    }
    input.focus({ focusVisible: visible, preventScroll: clearVisible() });
    // Elements a record field keeps with their engine, mapped into an
    // array a binding takes: spread and `at` read their handles.
    interface Entry {
        readonly button: HTMLElement;
        readonly key: string;
    }
    const entries: Entry[] = [];
    for (const key of ["p", "q"]) {
        const button = document.createElement("span");
        button.id = key;
        entries.push({ button, key });
    }
    const buttons = entries.map((entry) => entry.button);
    let menu: HTMLElement[] = [];
    menu = buttons;
    const owned = document.createElement("div");
    owned.id = "owned";
    document.body.appendChild(owned);
    owned.replaceChildren(...menu);
    record(
        menu.at(-1)?.id === "q" && owned.contains(entries[0]!.button)
            ? "O"
            : "o",
    );

    if (
        Array.from(list.children)
            .map((child) => child.id)
            .join() !== "a,b,c,icon"
    )
        throw new Error("replaced order");
    if (!input.matches(":focus-visible"))
        throw new Error("focus option evaluated after the next one");
    if (steps !== "31x31S4FO") throw new Error("child replacement " + steps);
}

/** A receiver chosen by a conditional is evaluated once. */
export function selectedReceiver(): void {
    let picks = 0;
    const pick = (): boolean => {
        picks++;
        return picks === 1;
    };
    const a = document.createElement("div");
    a.id = "a";
    const b = document.createElement("div");
    b.id = "b";
    document.body.append(a, b);
    const c = document.createElement("span");
    c.id = "c";
    (pick() ? a : b).appendChild(c);
    const d = document.createElement("span");
    d.id = "d";
    (pick() ? a : b).appendChild(d);
    let head: HTMLElement | null = null;
    if (picks > 2) head = a;
    const e = document.createElement("span");
    e.id = "e";
    (head ?? b).appendChild(e);
    if (
        picks !== 2 ||
        c.parentElement !== a ||
        d.parentElement !== b ||
        e.parentElement !== b
    )
        throw new Error("selected receiver");
}

/** Parent, sibling, text, class-token and editability reads. */
export function treeReads(): void {
    const panel = document.createElement("div");
    panel.style.cssText =
        "position:absolute;left:0;top:0;width:400px;height:300px";
    const close = document.createElement("button");
    const label = document.createElement("span");
    label.textContent = "Close";
    close.append("x", label, "!");
    const note = document.createElement("p");
    note.textContent = "note";
    panel.append(close, note);
    document.body.appendChild(panel);
    if (close.parentElement !== panel || panel.parentElement !== document.body)
        throw new Error("parent");
    if (document.documentElement.parentElement !== null)
        throw new Error("root parent");
    if (close.firstElementChild !== label || close.lastElementChild !== label)
        throw new Error("children skip text");
    const detached = document.createElement("i");
    if (label.firstElementChild !== null || detached.parentElement !== null)
        throw new Error("absent");
    if (
        close.nextElementSibling !== note ||
        note.previousElementSibling !== close
    )
        throw new Error("siblings");
    if (
        close.previousElementSibling !== null ||
        note.nextElementSibling !== null
    )
        throw new Error("ends");
    if (close.textContent !== "xClose!" || panel.textContent !== "xClose!note")
        throw new Error("text");
    function topSurface(element: HTMLElement): HTMLElement {
        let surface = element;
        while (surface.parentElement && surface.parentElement !== document.body)
            surface = surface.parentElement;
        return surface;
    }
    if (topSurface(label) !== panel) throw new Error("walk");
    const rows: { label: string }[] = [];
    for (const name of ["a", "b"]) rows.push({ label: name.toUpperCase() });
    const list = document.createElement("div");
    for (const row of rows) {
        const value = document.createElement("b");
        value.textContent = "=";
        list.append(row.label, value);
    }
    if (list.textContent !== "A=B=") throw new Error("data text append");
    const strip = document.createElement("div");
    const first = document.createElement("i");
    const second = document.createElement("b");
    strip.append("tail");
    strip.prepend(first, "mid");
    if (strip.firstElementChild !== first || strip.textContent !== "midtail")
        throw new Error("prepend");
    strip.prepend(second, first);
    if (
        strip.firstElementChild !== second ||
        second.nextElementSibling !== first
    )
        throw new Error("prepend moves");
    strip.replaceChildren(first, "only");
    if (
        strip.lastElementChild !== first ||
        (strip.textContent as string) !== "only" ||
        second.parentElement !== null
    )
        throw new Error("replaceChildren");
    const pause = close.lastElementChild as HTMLElement;
    pause.textContent = "Pause";
    if ((close.textContent as string) !== "xPause!")
        throw new Error("asserted child");
    const up = document.createElement("button");
    up.disabled = true;
    const down = document.createElement("button");
    function blocked(direction: number): boolean {
        return (direction > 0 ? up : down).disabled;
    }
    if (!blocked(1) || blocked(-1)) throw new Error("conditional owner");
    // A maybe-absent element a nested callback re-points reads its presence from its slot.
    const picks: HTMLButtonElement[] = [];
    let picked: HTMLButtonElement | undefined = picks[0];
    const pick = (button: HTMLButtonElement): void => {
        picked = button;
    };
    if (picked || picked === up) throw new Error("absent pick");
    pick(up);
    if (!picked || picked !== up || picked === down)
        throw new Error("re-pointed pick");
    // classList tokens read at run time, validated as DOMTokenList validates them.
    const tokens = ["warm", "cold"];
    const box = document.createElement("div");
    for (const token of tokens) box.classList.add(token);
    box.classList.toggle(tokens[0]!, false);
    if (
        box.getAttribute("class") !== "cold" ||
        !box.classList.contains(tokens[1]!)
    )
        throw new Error("run-time class tokens");
    let refused = "";
    try {
        box.classList.add(String(Date.now() < 0 ? "x" : ""));
    } catch (error) {
        refused += (error as DOMException).name;
    }
    try {
        box.classList.toggle("a" + (Date.now() < 0 ? "" : " b"));
    } catch (error) {
        refused += (error as DOMException).name;
    }
    if (refused !== "SyntaxErrorInvalidCharacterError")
        throw new Error("class token errors " + refused);
    // An array binding a callback assigns an array of stored elements holds that one array.
    const owners = [{ button: up }, { button: down }];
    const stored = owners.map((owner) => owner.button);
    let shown: HTMLButtonElement[] = [];
    const show = (): void => {
        shown = stored;
    };
    show();
    if (shown !== stored || shown.length !== 2 || shown[1] !== down)
        throw new Error("one array");
    stored.pop();
    if ((shown.length as number) !== 1 || shown[0] !== up)
        throw new Error("shared array");
    const isNode = (target: EventTarget | null): boolean =>
        target instanceof Node;
    if (!isNode(panel) || isNode(null)) throw new Error("node");
}

/** The inline shapes the page keeps for the host to project. */
export function shapes(): void {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("id", "shapes");
    svg.setAttribute("viewBox", "0 0 40 40");
    svg.setAttribute("width", "80");
    svg.setAttribute("height", "80");
    for (const tag of ["line", "ellipse", "polyline", "polygon"] as const) {
        const shape = document.createElementNS(
            "http://www.w3.org/2000/svg",
            tag,
        );
        shape.setAttribute("fill", "none");
        shape.setAttribute("stroke", "#ff0000");
        if (tag === "line") {
            shape.setAttribute("x1", "2");
            shape.setAttribute("y1", "2");
            shape.setAttribute("x2", "30");
            shape.setAttribute("y2", "30");
        } else if (tag === "ellipse") {
            shape.setAttribute("cx", "20");
            shape.setAttribute("cy", "20");
            shape.setAttribute("rx", "10");
            shape.setAttribute("ry", "5");
        } else shape.setAttribute("points", "2,2 20,4 30,30");
        svg.append(shape);
    }
    if (svg.childElementCount !== 4) throw new Error("SVG children");
    document.body.append(svg);
}
