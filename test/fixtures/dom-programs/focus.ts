/** The active element narrowed to an element's class list. */
export function activeClasses(): void {
    const pill = document.createElement("button");
    pill.className = "pill";
    const plain = document.createElement("button");
    document.body.append(pill, plain);
    const focused = (): string =>
        document.activeElement instanceof HTMLElement &&
        document.activeElement.classList.contains("pill")
            ? "pill"
            : "other";
    pill.focus();
    const first = focused();
    plain.focus();
    if (first !== "pill" || focused() !== "other")
        throw new Error("active element classes");
}

/** focus() reads focusVisible once, absent options meaning the heuristic. */
export function focusOptions(): void {
    interface Options {
        focusVisible?: boolean | undefined;
        preventScroll?: boolean;
        ignored?: boolean;
    }
    const input = document.createElement("input");
    document.body.appendChild(input);
    let shown = "";
    function focus(options?: Options): void {
        input.blur();
        input.focus(options as FocusOptions);
        shown += input.matches(":focus-visible") ? "V" : "-";
    }
    focus();
    const stored: Options = { focusVisible: false, preventScroll: true };
    focus(stored);
    stored.focusVisible = true;
    focus(stored);
    stored.focusVisible = undefined;
    focus(stored);
    let effects = 0;
    function absent(): undefined {
        effects++;
        return undefined;
    }
    focus(absent());
    const choices = new Map<string, Options>();
    choices.set("hidden", { focusVisible: false });
    focus(choices.get("missing"));
    focus(choices.get("hidden"));
    let visible = input.isConnected;
    function change(): boolean {
        effects++;
        visible = false;
        return true;
    }
    focus({ focusVisible: visible, preventScroll: change() });
    focus({ focusVisible: absent() });
    focus({ ignored: change(), focusVisible: false });
    if (shown !== "V-VVVV-VV-" || visible)
        throw new Error("focus visibility " + shown);
    if (effects !== 4) throw new Error("option effects");
    document.querySelector<HTMLElement>("#missing")?.focus(absent());
    if (effects !== 4) throw new Error("absent receiver evaluated options");
}

/** Selector text built at run time, the states it reads and the errors it throws. */
export function runtimeSelectors(): void {
    let log = "";
    let order = "";
    function note(text: string): void {
        log += text;
    }
    const panel = document.createElement("div");
    panel.id = "panel";
    document.body.appendChild(panel);
    const holder = document.createElement("div");
    function runtime(value: string): string {
        holder.setAttribute("data-value", value);
        return holder.getAttribute("data-value") ?? "";
    }
    const alpha = document.createElement("button");
    alpha.className = "row";
    alpha.setAttribute("data-row", "alpha");
    const quoted = document.createElement("button");
    quoted.className = "row secondary";
    quoted.setAttribute("data-row", "it's");
    const page = document.createElement("span");
    page.className = "page";
    page.dataset.pageStep = "2";
    const off = document.createElement("button");
    off.disabled = true;
    off.setAttribute("data-shortcut", "7");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    panel.appendChild(alpha);
    panel.appendChild(quoted);
    panel.appendChild(page);
    panel.appendChild(off);
    panel.appendChild(box);

    if (
        document.querySelector<HTMLElement>(
            `[data-row="${runtime("alpha")}"]`,
        ) === alpha
    )
        note("a");
    if (panel.querySelector(`button[data-row="${runtime("it's")}"]`) === quoted)
        note("b");
    const group = alpha.closest("#panel") as HTMLElement | null;
    if (
        group?.querySelector<HTMLElement>(
            `.page[data-page-step="${page.dataset.pageStep}"]`,
        ) === page
    )
        note("c");
    // An absent optional receiver evaluates no selector text.
    function counted(): string {
        order += "X";
        return "alpha";
    }
    const absent = alpha.closest(".missing") as HTMLElement | null;
    if (
        (absent?.querySelector(`[data-row="${counted()}"]`) ?? null) === null &&
        order === ""
    )
        note("d");
    // The receiver evaluates before the selector text, each once.
    function receiver(): HTMLElement {
        order += "R";
        return panel;
    }
    function text(): string {
        order += "T";
        return runtime("alpha");
    }
    if (
        receiver().querySelector(`[data-row="${text()}"]`) === alpha &&
        order === "RT"
    )
        note("e");
    const seven = Number(runtime("7"));
    if (
        panel.querySelector(
            `button:not([data-row='${runtime("alpha")}'])[data-shortcut="${seven}"]`,
        ) === off
    )
        note("f");
    if (panel.querySelector('[data-row="' + runtime("alpha") + '"]') === alpha)
        note("g");
    const both = panel.querySelectorAll(
        `.row[data-row="${runtime("alpha")}"], .row[data-row="${runtime("it's")}"]`,
    );
    if (both.length === 2 && both[0] === alpha && both[1] === quoted) note("h");
    if (
        alpha.matches(`[data-row="${runtime("alpha")}"]`) &&
        alpha.closest(`div[id="${runtime("panel")}"]`) === panel
    )
        note("i");

    function fails(query: () => unknown, name: string, mark: string): void {
        try {
            query();
        } catch (error) {
            if (error instanceof DOMException && error.name === name)
                note(mark);
        }
    }
    fails(
        () => panel.querySelector(`[data-row="${runtime("a\nb")}"]`),
        "SyntaxError",
        "S",
    );
    fails(
        () => panel.matches(`[data-row="${runtime("a\fb")}"]`),
        "SyntaxError",
        "S",
    );
    fails(
        () => panel.querySelectorAll(`[data-row="${runtime('a"b')}"]`),
        "SyntaxError",
        "S",
    );
    fails(
        () => panel.querySelector(`[data-row='${runtime("it's")}']`),
        "SyntaxError",
        "S",
    );
    fails(
        () => panel.querySelector(`[data-row="${runtime('a"\n')}"]`),
        "SyntaxError",
        "S",
    );
    fails(
        () => panel.querySelector(runtime(".row::before")),
        "NotSupportedError",
        "N",
    );
    // `\b` is the escape of U+000B, and a tab is a value's character.
    const odd = document.createElement("i");
    panel.appendChild(odd);
    odd.setAttribute("data-row", "a\u000b");
    if (odd.matches(`[data-row="${runtime("a\\b")}"]`)) note("E");
    odd.setAttribute("data-row", "a\tb");
    if (panel.querySelector(`[data-row="${runtime("a\tb")}"]`) === odd)
        note("T");
    odd.remove();
    if (panel.querySelector(runtime(".x") as ".row" | ".page") === null)
        note("C");
    if (panel.querySelector(runtime(".page") as ".row" | ".page") === page)
        note("x");

    const secondary = quoted.hasAttribute("data-secondary");
    alpha.classList.add("is-active");
    quoted.classList.add("is-active");
    quoted.classList.add("is-active");
    const scope = secondary
        ? ".row.secondary.is-active"
        : ".row:not(.secondary).is-active";
    panel
        .querySelectorAll(scope)
        .forEach((el) => el.classList.remove("is-active"));
    if (
        !alpha.classList.contains("is-active") &&
        quoted.classList.contains("is-active") &&
        quoted.className.split("is-active").length === 2
    )
        note("j");

    if (
        off.matches(":disabled") &&
        !alpha.matches(":disabled") &&
        !panel.matches(":disabled") &&
        panel.querySelectorAll("button:not(:disabled)").length === 2
    )
        note("k");
    if (box.matches(":checked") && !alpha.matches(":checked")) {
        box.checked = false;
        if (!box.matches(":checked")) note("l");
    }
    alpha.focus();
    if (
        alpha.matches(":focus") &&
        alpha.matches(":focus-visible") &&
        panel.matches(":focus-within") &&
        !panel.matches(":focus") &&
        document.querySelector(":focus") === alpha &&
        !quoted.matches(":focus-within")
    )
        note("m");
    quoted.focus({ focusVisible: false });
    if (
        quoted.matches(":focus") &&
        !quoted.matches(":focus-visible") &&
        !alpha.matches(":focus")
    )
        note("n");
    quoted.blur();
    if (
        !panel.matches(":focus-within") &&
        document.querySelector(":focus") === null
    )
        note("o");
    // No UI projection has hovered or pressed anything.
    if (
        !alpha.matches(":hover") &&
        !(panel.querySelector(".row")?.matches(":hover") ?? false) &&
        !(panel as HTMLElement).matches(":active") &&
        document.querySelectorAll(":hover").length === 0
    )
        note("p");
    const targets = Array.from(
        panel.querySelectorAll<HTMLElement>("button, input"),
    ).filter(
        (element) =>
            !(
                element.tabIndex < 0 ||
                element.matches(":disabled") ||
                element.closest("[hidden], [inert]")
            ),
    );
    if (targets.length === 3 && targets[2] === box) note("q");
    // An optional chain reads a found element's dataset; an absent one is undefined.
    const found = [...panel.querySelectorAll<HTMLElement>(".row")].find(
        (element) => element.dataset["row"] === runtime("it's"),
    )?.dataset["row"];
    const missing =
        panel.querySelector<HTMLElement>(".missing")?.dataset.pageStep;
    if (
        found === "it's" &&
        missing === undefined &&
        panel.querySelector<HTMLElement>(".page")?.dataset.pageStep === "2"
    )
        note("r");

    if (log !== "abcdefghiSSSSSNETCxjklmnopqr")
        throw new Error("runtime selectors " + log);
}
