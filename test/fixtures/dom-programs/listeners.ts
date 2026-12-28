/** A listener that paints the panel it belongs to, by a function that adds it. */
export function recursiveListeners(): void {
    interface Live {
        root: HTMLDivElement;
        rows: HTMLDivElement;
        selected?: string;
        byId: Map<string, HTMLDivElement>;
        copy: readonly string[];
    }
    const panels = new Map<number, Live>();
    const applyRow = (panel: Live, row: string): void => {
        let el = panel.byId.get(row);
        if (!el) {
            el = document.createElement("div");
            el.addEventListener("click", () => {
                panel.selected = row;
                paint(panel);
            });
            panel.rows.appendChild(el);
            panel.byId.set(row, el);
        }
        el.textContent = row + (panel.selected === row ? "*" : "");
    };
    const paint = (panel: Live): void => {
        for (const row of panel.copy) applyRow(panel, row);
    };
    function open(id: number): void {
        const root = document.createElement("div");
        const rows = document.createElement("div");
        root.append(rows);
        document.body.append(root);
        const panel: Live = { root, rows, byId: new Map(), copy: ["a", "b"] };
        panels.set(id, panel);
        paint(panel);
    }
    open(1);
    open(2);
    const second = panels.get(1)!.byId.get("b")!;
    second.click();
    const first = panels.get(2)!.byId.get("a")!;
    first.click();
    const status = [...panels.values()]
        .map((panel) =>
            panel.copy.map((row) => panel.byId.get(row)!.textContent).join(","),
        )
        .join("|");
    if (status !== "a,b*|a*,b") throw new Error("recursive listener " + status);
}

/** An element seen through a structural pointer-capture view. */
export function structuralCapture(): void {
    interface CaptureTarget {
        setPointerCapture(id: number): void;
        hasPointerCapture(id: number): boolean;
        dispatchEvent?(event: Event): boolean;
    }
    function capture(target: CaptureTarget | undefined, id: number): string {
        if (!target) return "none";
        if (typeof target.dispatchEvent !== "function") return "no-dispatch";
        try {
            target.setPointerCapture(id);
        } catch (error) {
            return error instanceof DOMException ? error.name : "other";
        }
        return target.hasPointerCapture(id) ? "captured" : "released";
    }
    const host = document.createElement("div");
    let pointer = 1;
    const held = pointer > 0 ? host : undefined;
    if (capture(held, pointer) !== "InvalidStateError")
        throw new Error("detached view capture");
    if (capture(undefined, pointer) !== "none") throw new Error("absent view");
    let captured = 0;
    const double: CaptureTarget = {
        setPointerCapture: (id) => {
            captured += id;
        },
        hasPointerCapture: () => captured > 0,
        dispatchEvent: () => true,
    };
    if (capture(double, 2) !== "captured" || captured !== 2)
        throw new Error("authored view");
}

/** Listener identity through factories, tables, helpers and named callbacks. */
export function callbackFactories(): Promise<void> {
    const target = document.createElement("button");
    document.body.appendChild(target);
    let calls = "";
    function wire(element: HTMLElement, callback: () => void): () => void {
        element.addEventListener("click", callback);
        element.addEventListener("click", callback);
        return () => element.removeEventListener("click", callback);
    }
    function install(element: HTMLElement, value: number): () => void {
        return wire(element, () => {
            calls += String(value);
        });
    }
    const removers: Array<() => void> = [];
    for (const value of [1, 2]) removers.push(install(target, value));
    const first = removers[0]!;
    const second = removers[1]!;
    target.click();
    if (calls !== "12")
        throw new Error("distinct creation, duplicate registration");
    first();
    target.click();
    if ((calls as string) !== "122") throw new Error("remove first identity");
    second();
    target.click();
    if ((calls as string) !== "122") throw new Error("remove second identity");
    const note = document.createElement("div");
    note.id = "void-note";
    document.body.appendChild(note);
    let labels = 0;
    function label(): string {
        labels++;
        return "label-" + labels;
    }
    const updates: Array<() => void> = [];
    function observe(callback: () => void): void {
        updates.push(callback);
        callback();
    }
    observe(() => (note.textContent = label()));
    updates[0]!();
    if (labels !== 2)
        throw new Error(
            "discarded assignment must evaluate its right side once per call",
        );
    target.id = "first-target";
    const other = document.createElement("button");
    other.id = "second-target";
    document.body.appendChild(other);
    let lookups = 0;
    function element<T extends HTMLElement>(id: string): T {
        lookups++;
        const found = document.getElementById(id);
        if (!found) throw new Error("missing element");
        return found as T;
    }
    const bindings: readonly [string, () => void][] = [
        [
            "first-target",
            () => {
                calls += "A";
            },
        ],
        [
            "second-target",
            () => {
                calls += "B";
            },
        ],
    ];
    for (const [id, callback] of bindings)
        element(id).addEventListener("click", callback);
    const remove = () => {
        for (const [id, callback] of bindings)
            element(id).removeEventListener("click", callback);
    };
    target.click();
    other.click();
    if ((calls as string) !== "122AB" || lookups !== 2)
        throw new Error("helper-return listeners");
    remove();
    target.click();
    other.click();
    if ((calls as string) !== "122AB" || (lookups as number) !== 4)
        throw new Error("helper-return cleanup");
    let selectedId = "first-target";
    let receiverCalls = 0;
    let argumentCalls = 0;
    const late = () => {
        calls += "L";
    };
    function receiver(): HTMLElement {
        receiverCalls++;
        return element(selectedId);
    }
    function callbackArgument(): () => void {
        argumentCalls++;
        selectedId = "second-target";
        return late;
    }
    receiver().addEventListener("click", callbackArgument(), { once: true });
    other.click();
    target.click();
    target.click();
    if (
        (calls as string) !== "122ABL" ||
        receiverCalls !== 1 ||
        argumentCalls !== 1
    )
        throw new Error("listener receiver snapshot");
    function optional(present: boolean): HTMLElement | null {
        receiverCalls++;
        return present ? target : null;
    }
    optional(false)?.addEventListener("click", callbackArgument());
    optional(false)?.removeEventListener("click", callbackArgument());
    if ((receiverCalls as number) !== 3 || argumentCalls !== 1)
        throw new Error("absent listener receiver");
    optional(true)?.addEventListener("click", late);
    target.click();
    optional(true)?.removeEventListener("click", late);
    target.click();
    if ((calls as string) !== "122ABLL" || (receiverCalls as number) !== 5)
        throw new Error("optional listener cleanup");
    let assignedCalls = 0;
    function assignedText(): string {
        assignedCalls++;
        selectedId = "first-target";
        return "assigned";
    }
    selectedId = "second-target";
    receiver().textContent = assignedText();
    if (assignedCalls !== 1 || (receiverCalls as number) !== 6)
        throw new Error("helper receiver assignment order");
    element("second-target").hidden = true;
    if (!other.hidden) throw new Error("helper hidden assignment");
    element("second-target").hidden = false;
    element("second-target").dataset.mode = "active";
    element("second-target").style.opacity = String(0.5);
    if (other.hidden || other.dataset.mode !== "active")
        throw new Error("helper DOM property assignment");
    let blurs = 0;
    const blurred = () => {
        blurs++;
    };
    target.addEventListener("blur", blurred);
    target.focus();
    other.focus();
    if (blurs !== 1) throw new Error("synchronous element blur");
    target.removeEventListener("blur", blurred);
    target.focus();
    other.focus();
    if (blurs !== 1) throw new Error("removed element blur");
    const canvas = document.createElement("canvas");
    function canvasTabIndex(value: HTMLCanvasElement): number {
        return value.tabIndex;
    }
    if (canvasTabIndex(canvas) !== 0)
        throw new Error("native canvas focus contract");
    let selfCalls = "";
    function installSelf(value: number): void {
        const remove = (): void => {
            selfCalls += String(value);
            target.removeEventListener("click", remove);
        };
        target.addEventListener("click", remove);
        target.addEventListener("click", remove);
    }
    for (const value of [1, 2]) installSelf(value);
    target.click();
    target.click();
    if (selfCalls !== "12") throw new Error("factory self-removal identity");
    let inlineCalls = "";
    function installInline(element: HTMLElement, value: number): void {
        element.addEventListener(
            "click",
            () => {
                inlineCalls += String(value);
            },
            { once: true },
        );
    }
    for (const value of [1, 2]) installInline(target, value);
    target.click();
    target.click();
    if (inlineCalls !== "12")
        throw new Error("inline factory evaluation identity");
    let namedInlineCalls = "";
    function installNamedInline(element: HTMLElement, value: number): void {
        element.addEventListener(
            "click",
            function once(event: MouseEvent): void {
                if (event.target !== element || event.button !== 0)
                    throw new Error("named mouse callback payload");
                event.preventDefault();
                namedInlineCalls += String(value);
                element.removeEventListener("click", once);
            },
        );
    }
    for (const value of [1, 2]) installNamedInline(target, value);
    target.click();
    target.click();
    if (namedInlineCalls !== "12")
        throw new Error("named inline self-removal identity");
    let namedEventCalls = "";
    function installNamedEvent(element: HTMLElement, value: number): void {
        element.addEventListener(
            "click",
            function record(event: Event): void {
                if (event.target !== element)
                    throw new Error("named event callback payload");
                event.preventDefault();
                namedEventCalls += String(value);
            },
            { once: true },
        );
    }
    for (const value of [1, 2]) installNamedEvent(target, value);
    target.click();
    target.click();
    if (namedEventCalls !== "12")
        throw new Error("named event callback identity");
    if (
        note.textContent !== "label-2" ||
        target.textContent !== "" ||
        other.textContent !== "assigned" ||
        other.style.opacity !== "0.5"
    )
        throw new Error("assignments through helpers");
    // The host changes the visibility and ends the transitions afterwards.
    const visibility = document.createElement("div");
    visibility.id = "visibility-log";
    document.body.appendChild(visibility);
    let visibleCalls = "";
    function installVisibility(value: number): void {
        const change = (): void => {
            visibleCalls += String(value);
            visibility.textContent = visibleCalls;
            document.removeEventListener("visibilitychange", change);
        };
        document.addEventListener("visibilitychange", change);
        document.addEventListener("visibilitychange", change);
    }
    for (const value of [1, 2]) installVisibility(value);
    const fading = document.createElement("div");
    fading.id = "transition-log";
    document.body.appendChild(fading);
    let transitions = "";
    function installTransition(value: number): void {
        const hide = (event?: TransitionEvent): void => {
            if (
                event &&
                (event.target !== fading || event.propertyName !== "opacity")
            )
                return;
            fading.removeEventListener("transitionend", hide);
            transitions += String(value);
            fading.textContent = transitions;
        };
        fading.addEventListener("transitionend", hide);
        fading.addEventListener("transitionend", hide);
        if (value === 3) setTimeout(() => hide(), 0);
    }
    for (const value of [1, 2, 3]) installTransition(value);

    return new Promise((resolve, reject) => {
        let frames = "";
        function follow(read: () => number): () => void {
            let count = 0;
            let ticket = requestAnimationFrame(function step(): void {
                frames += String(read());
                if (++count < 2) ticket = requestAnimationFrame(step);
                if (frames.length === 4) {
                    if (frames !== "1212")
                        reject(new Error("named frame closure ownership"));
                    resolve();
                }
            });
            return () => {
                cancelAnimationFrame(ticket);
                ticket = 0;
            };
        }
        const stops: Array<() => void> = [];
        for (const value of [1, 2, 3]) stops.push(follow(() => value));
        stops[2]!();
    });
}

/** Constructed events reach the targets their listeners narrow, store and compare. */
export function eventTargets(): void {
    const origin = document.createElement("div");
    origin.id = "origin";
    const button = document.createElement("button");
    button.id = "button";
    origin.appendChild(button);
    document.body.appendChild(origin);
    origin.addEventListener("click", (e) => {
        if (e.target instanceof Element && e.target !== e.currentTarget)
            e.target.setAttribute("aria-pressed", "true");
        if (e.currentTarget instanceof HTMLElement)
            e.currentTarget.dataset.last =
                e.target === e.currentTarget ? "self" : "bubbled";
    });
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    origin.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // A target a record keeps, read back through a function: a detached
    // node hands its event to the document.
    interface Capture {
        readonly pointerId: number;
        readonly target: EventTarget;
    }
    const captures = new Map<number, Capture>();
    function read(id: number): Capture | null {
        return captures.get(id) ?? null;
    }
    let pressedOn: EventTarget | null = null;
    captures.set(1, { pointerId: 1, target: document.createElement("span") });
    pressedOn = button;
    document.addEventListener("pointercancel", () => {
        origin.dataset.cancelled = "document";
    });
    const cancelPress = (id: number): string => {
        const downOn = read(id)?.target ?? pressedOn;
        if (!downOn) return "none";
        (downOn instanceof Node && !downOn.isConnected
            ? document
            : downOn
        ).dispatchEvent(new MouseEvent("pointercancel", { bubbles: true }));
        return String(downOn instanceof Node && downOn.isConnected);
    };
    origin.setAttribute("data-connected1", cancelPress(1));
    origin.setAttribute("data-connected2", cancelPress(2));
    // The same test kept in a name is the target's own answer too.
    const kept = (id: number): string => {
        const downOn = read(id)?.target ?? pressedOn;
        if (!downOn) return "none";
        const detached =
            typeof Node !== "undefined" &&
            downOn instanceof Node &&
            !downOn.isConnected;
        return detached ? "detached" : "attached";
    };
    origin.setAttribute("data-kept1", kept(1));
    origin.setAttribute("data-kept2", kept(2));
    // An element that may be absent falls back to another that may be.
    interface Layer {
        panel: HTMLElement;
    }
    const stacks = new Map<Window, Layer[]>();
    const topLayer = (stack: Layer[]): Layer | undefined =>
        stack[stack.length - 1];
    function topPanel(target: Window = window): HTMLElement | null {
        const stack = stacks.get(target);
        return stack ? (topLayer(stack)?.panel ?? null) : null;
    }
    function startScreen(): HTMLElement | null {
        const splash = document.getElementById("loading");
        return splash && splash.classList.contains("is-ready") ? splash : null;
    }
    let panels = "";
    const focused = (): void => {
        const panel = topPanel() ?? startScreen();
        panels += panel === null ? "none," : panel.id + ",";
    };
    focused();
    const splash = document.createElement("div");
    splash.id = "loading";
    splash.classList.add("is-ready");
    document.body.appendChild(splash);
    focused();
    stacks.set(window, [{ panel: button }]);
    focused();
    origin.setAttribute("data-panels", panels);
    // A binding every branch gives a constructed event owns that event.
    let downs = 0;
    button.addEventListener("pointerdown", () => {
        downs++;
    });
    const send = (target: EventTarget, pointer: boolean): void => {
        let event: Event;
        if (pointer)
            event = new PointerEvent("pointerdown", {
                bubbles: true,
                pointerId: 1,
            });
        else event = new MouseEvent("pointerdown", { bubbles: true });
        target.dispatchEvent(event);
    };
    send(button, true);
    send(button, false);
    origin.setAttribute("data-downs", String(downs));
    // A constructed event carries the target the pointer came from.
    const previous = document.createElement("div");
    origin.appendChild(previous);
    button.addEventListener("pointerover", (e) => {
        origin.setAttribute(
            "data-related",
            e.relatedTarget === previous
                ? "previous"
                : e.relatedTarget === null
                  ? "none"
                  : "other",
        );
    });
    const hover = (from: Element | null): void => {
        button.dispatchEvent(
            new PointerEvent("pointerover", {
                bubbles: true,
                relatedTarget: from,
            }),
        );
    };
    hover(null);
    origin.setAttribute(
        "data-related-first",
        origin.getAttribute("data-related") ?? "",
    );
    hover(previous);
    // An init typed as the platform's dictionary sets represented fields.
    button.addEventListener("pointermove", (e) => {
        origin.setAttribute("data-client", String(e.clientX));
    });
    const plain: MouseEventInit = { bubbles: true, clientX: 3 };
    button.dispatchEvent(new MouseEvent("pointermove", plain));
    // A table of handlers stored as listeners of every event registers
    // each as the listener of its own event class.
    let tabled = "";
    function onTableMove(e: PointerEvent): void {
        tabled += "move" + e.clientX + ",";
    }
    function onTableOver(e: PointerEvent): void {
        tabled += e.relatedTarget === previous ? "over," : "from,";
    }
    const table: [string, EventListener, AddEventListenerOptions?][] = [
        ["pointermove", onTableMove as EventListener],
        ["pointerover", onTableOver as EventListener, { passive: true }],
    ];
    for (const [type, handler, options] of table)
        button.addEventListener(type, handler, options);
    // An event's time stamp is the clock's reading when it was created.
    const before = performance.now();
    let stamped = "none";
    button.addEventListener(
        "pointermove",
        (e) => {
            stamped =
                e.timeStamp >= before && e.timeStamp <= performance.now()
                    ? "now"
                    : "off";
        },
        { once: true },
    );
    button.dispatchEvent(
        new MouseEvent("pointermove", { bubbles: true, clientX: 7 }),
    );
    origin.setAttribute("data-stamped", stamped);
    hover(previous);
    for (const [type, handler, options] of table)
        button.removeEventListener(type, handler, options);
    button.dispatchEvent(
        new MouseEvent("pointermove", { bubbles: true, clientX: 9 }),
    );
    origin.setAttribute("data-tabled", tabled);
    // A constructed wheel event carries its deltas and pointer position.
    button.addEventListener("wheel", (e) => {
        origin.setAttribute(
            "data-wheel",
            e.deltaY + "," + e.clientX + "," + e.deltaMode,
        );
    });
    button.dispatchEvent(
        new WheelEvent("wheel", {
            deltaY: -100,
            deltaMode: 0,
            clientX: 4,
            clientY: 5,
        }),
    );

    const expected: Record<string, string> = {
        last: "self",
        connected1: "false",
        connected2: "true",
        kept1: "detached",
        kept2: "attached",
        panels: "none,loading,button,",
        cancelled: "document",
        downs: "2",
        "related-first": "none",
        related: "previous",
        client: "9",
        stamped: "now",
        tabled: "move7,over,",
        wheel: "-100,4,0",
    };
    for (const [name, value] of Object.entries(expected))
        if (origin.getAttribute("data-" + name) !== value)
            throw new Error(
                "event target " +
                    name +
                    " " +
                    origin.getAttribute("data-" + name),
            );
    if (button.getAttribute("aria-pressed") !== "true")
        throw new Error("narrowed target attribute");
}

/** Constructed events keep identity, payload, routing and cancellation. */
export function eventValues(): void {
    const parent = document.createElement("div");
    const target = document.createElement("input");
    target.id = "target";
    parent.appendChild(target);
    document.body.appendChild(parent);
    type PickerWindow = Window & {
        showOpenFilePicker?: () => Promise<unknown>;
        showSaveFilePicker?: () => Promise<unknown>;
        showDirectoryPicker?: () => Promise<unknown>;
    };
    const pickerWindow = window as PickerWindow;
    const openPicker = pickerWindow.showOpenFilePicker;
    const savePicker = (window as PickerWindow).showSaveFilePicker;
    const directoryPicker = pickerWindow.showDirectoryPicker;
    if (
        openPicker ||
        savePicker ||
        directoryPicker ||
        typeof savePicker !== "undefined"
    )
        throw new Error("native file picker capability");
    function localPicker(): number {
        const window = { showSaveFilePicker: () => 3 };
        return window.showSaveFilePicker();
    }
    if (localPicker() !== 3) throw new Error("shadowed window capability");
    interface OptionalOwner {
        events?: EventTarget | null;
    }
    const optionalOwner: OptionalOwner = { events: target };
    let selectedCalls = 0;
    let argumentCalls = 0;
    let optionalCalls = 0;
    const optionalListener = () => {
        optionalCalls++;
    };
    const optionalListeners: Array<() => void> = [optionalListener];
    function select(): EventTarget | null | undefined {
        selectedCalls++;
        return optionalOwner.events;
    }
    function listenerArgument(): () => void {
        argumentCalls++;
        optionalOwner.events = null;
        return optionalListeners[0]!;
    }
    select()?.addEventListener("click", listenerArgument());
    target.dispatchEvent(new MouseEvent("click"));
    optionalOwner.events?.addEventListener("click", listenerArgument());
    optionalOwner.events?.removeEventListener("click", listenerArgument());
    if (selectedCalls !== 1 || argumentCalls !== 1 || optionalCalls !== 1)
        throw new Error("optional target evaluation and arguments");
    optionalOwner.events = target;
    select()?.removeEventListener("click", listenerArgument());
    target.dispatchEvent(new MouseEvent("click"));
    if (
        (selectedCalls as number) !== 2 ||
        (argumentCalls as number) !== 2 ||
        optionalCalls !== 1
    )
        throw new Error("optional target removal snapshot");
    const optionalOwners: OptionalOwner[] = [
        { events: window },
        {},
        { events: document },
        { events: target },
        { events: null },
    ];
    for (const owner of optionalOwners)
        owner.events?.addEventListener("pointerup", optionalListener);
    target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    if ((optionalCalls as number) !== 4)
        throw new Error("optional stored target routing");
    for (const owner of optionalOwners)
        owner.events?.removeEventListener("pointerup", optionalListener);
    target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    if ((optionalCalls as number) !== 4)
        throw new Error("optional stored target cleanup");
    interface ListenerView {
        addEventListener(type: "click", callback: () => void): void;
        removeEventListener(type: "click", callback: () => void): void;
    }
    function listenThroughView(options: {
        events?: ListenerView | null;
    }): () => void {
        options.events?.addEventListener("click", optionalListener);
        return () =>
            options.events?.removeEventListener("click", optionalListener);
    }
    const removeView = listenThroughView({ events: window });
    const removeAbsent = listenThroughView({});
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    if ((optionalCalls as number) !== 5)
        throw new Error("optional structural target view");
    removeView();
    removeAbsent();
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    if ((optionalCalls as number) !== 5)
        throw new Error("optional structural target cleanup");
    const seen = new WeakSet<Event>();
    let count = 0;
    let order = "";
    interface Owner {
        target: EventTarget;
    }
    const owners: Owner[] = [
        { target: window },
        { target: document },
        { target: parent },
        { target },
    ];
    function install(owner: Owner): () => void {
        const listener = (): void => {
            count++;
        };
        for (const type of [
            "pointerdown",
            "keydown",
            "beforeinput",
            "input",
            "change",
        ] as const)
            owner.target.addEventListener(type, listener, { capture: true });
        return () => {
            for (const type of [
                "pointerdown",
                "keydown",
                "beforeinput",
                "input",
                "change",
            ] as const)
                owner.target.removeEventListener(type, listener, {
                    capture: true,
                });
        };
    }
    const removers: Array<() => void> = [];
    for (const owner of owners) removers.push(install(owner));
    const original = new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: 12,
        clientY: 34,
        screenX: 56,
        screenY: 78,
        pointerId: 9,
        pointerType: "pen",
        isPrimary: true,
        pressure: 0.75,
        button: 0,
        buttons: 1,
        ctrlKey: true,
    });
    const stored: PointerEvent[] = [original];
    if (
        stored[0] !== original ||
        original.target !== null ||
        original.currentTarget !== null
    )
        throw new Error("fresh event identity and targets");
    function copy(event: PointerEvent): PointerEvent {
        return new PointerEvent(event.type, {
            bubbles: event.bubbles,
            cancelable: event.cancelable,
            composed: event.composed,
            clientX: event.clientX,
            clientY: event.clientY,
            screenX: event.screenX,
            screenY: event.screenY,
            pointerId: event.pointerId,
            pointerType: event.pointerType,
            isPrimary: event.isPrimary,
            pressure: event.pressure,
            button: 2,
            buttons: 2,
            ctrlKey: false,
        });
    }
    target.addEventListener("pointerdown", (event: PointerEvent) => {
        if (seen.has(event)) {
            order += "C";
            event.preventDefault();
            return;
        }
        if (
            event !== original ||
            event.target !== target ||
            event.currentTarget !== target ||
            event.clientX !== 12 ||
            event.clientY !== 34 ||
            event.screenX !== 56 ||
            event.screenY !== 78 ||
            event.pointerId !== 9 ||
            event.pointerType !== "pen" ||
            !event.isPrimary ||
            event.pressure !== 0.75
        )
            throw new Error("pointer payload or callback identity");
        order += "O";
        event.stopImmediatePropagation();
        const translated = copy(event);
        seen.add(translated);
        if (target.dispatchEvent(translated) || !translated.defaultPrevented)
            throw new Error("nested translated cancellation");
    });
    parent.addEventListener("pointerdown", () => {
        order += "P";
    });
    if (!target.dispatchEvent(original) || order !== "OCP" || count !== 8)
        throw new Error("nested routing and independent cancellation");
    for (const remove of removers) remove();
    seen.add(original);
    order = "";
    if (target.dispatchEvent(original) || order !== "CP" || count !== 8)
        throw new Error("cleanup, redispatch or retained cancellation");
    if (
        original.currentTarget !== null ||
        (original.target as EventTarget | null) !== target ||
        original.eventPhase !== 0
    )
        throw new Error("dispatch state cleanup");
    let inputs = 0;
    const input = new Event("beforeinput", {
        bubbles: true,
        cancelable: true,
    });
    target.addEventListener(
        "beforeinput",
        (event: Event) => {
            inputs++;
            if (event !== input) throw new Error("input identity");
            event.preventDefault();
        },
        { once: true },
    );
    if (
        target.dispatchEvent(input) ||
        inputs !== 1 ||
        target.dispatchEvent(input) ||
        inputs !== 1
    )
        throw new Error("input once and redispatch cancellation");
    const passive = new Event("change", { cancelable: true });
    target.addEventListener("change", (event) => event.preventDefault(), {
        passive: true,
    });
    if (!target.dispatchEvent(passive) || passive.defaultPrevented)
        throw new Error("passive event");
    let receiver: EventTarget = target;
    const other = document.createElement("div");
    let fabricated = false;
    other.addEventListener("click", (event) => {
        try {
            fabricated = event.clientX === 0;
        } catch {
            fabricated = false;
        }
    });
    other.dispatchEvent(new Event("click"));
    if (fabricated) throw new Error("base event mouse view");
    let targetReads = 0;
    function argument(): PointerEvent {
        receiver = other;
        return new PointerEvent("pointerup");
    }
    target.addEventListener("pointerup", () => {
        targetReads++;
    });
    receiver.dispatchEvent(argument());
    if (targetReads !== 1) throw new Error("dispatch receiver snapshot");
    const children: HTMLElement[] = [target];
    for (const child of children) {
        const ancestor = child.parentElement;
        if (
            !ancestor ||
            ancestor.firstElementChild !== child ||
            ancestor.lastElementChild?.parentElement !== ancestor
        )
            throw new Error("stored nullable tree projection");
    }
    target.remove();
    if (target.parentElement !== null) throw new Error("removed tree parent");
    parent.appendChild(target);
    // An element that may be absent compares with an event's target as
    // the target it is.
    let overlay: HTMLElement | null = null;
    let backdrop = "";
    function openOverlay(): void {
        overlay = document.createElement("div");
        const inner = document.createElement("span");
        overlay.appendChild(inner);
        overlay.addEventListener("click", (event) => {
            backdrop += event.target === overlay ? "O" : "";
            backdrop += event.target !== overlay ? "i" : "";
        });
        document.body.appendChild(overlay);
        overlay.dispatchEvent(new Event("click", { bubbles: true }));
        inner.dispatchEvent(new Event("click", { bubbles: true }));
    }
    openOverlay();
    if (backdrop !== "Oi")
        throw new Error("nullable overlay target " + backdrop);
    // A recursive pair takes a listener's event as an optional runtime
    // argument: present from the release, absent from the stored terminal.
    const handle = document.createElement("div");
    document.body.appendChild(handle);
    let dragging = false;
    let released = -1;
    let ends = 0;
    const terminals: Array<() => void> = [];
    const commit = (terminal: () => void, release?: PointerEvent): void => {
        ends++;
        if (release) released = release.clientX;
        terminal();
    };
    const endDrag = (release?: PointerEvent): void => {
        if (!dragging) return;
        dragging = false;
        commit(dragTerminal, release);
    };
    const dragTerminal = (): void => endDrag();
    handle.addEventListener("pointerdown", () => {
        dragging = true;
        terminals.push(dragTerminal);
    });
    handle.addEventListener("pointerup", (event) => endDrag(event));
    handle.dispatchEvent(new PointerEvent("pointerdown"));
    handle.dispatchEvent(new PointerEvent("pointerup", { clientX: 21 }));
    if (ends !== 1 || released !== 21 || dragging)
        throw new Error("released drag");
    released = -1;
    handle.dispatchEvent(new PointerEvent("pointerdown"));
    terminals[1]!();
    if ((ends as number) !== 2 || released !== -1 || dragging)
        throw new Error("optional event through a recursive pair");
    // The pair's terminal is one function object: the one a listener
    // pushes is the one each listener's pair removes by identity.
    let holding = false;
    let removals = 0;
    const held: Array<() => void> = [];
    const removeHeld = (terminal: () => void): void => {
        removals++;
        const at = held.indexOf(terminal);
        if (at >= 0) held.splice(at, 1);
    };
    const endHold = (_release?: number): void => {
        if (!holding) return;
        holding = false;
        removeHeld(holdTerminal);
    };
    const holdTerminal = (): void => endHold();
    handle.addEventListener("pointerdown", () => {
        holding = true;
        held.push(holdTerminal);
    });
    handle.addEventListener("pointercancel", (event) => endHold(event.clientX));
    handle.dispatchEvent(new PointerEvent("pointerdown"));
    handle.dispatchEvent(new PointerEvent("pointercancel", { clientX: 21 }));
    handle.dispatchEvent(new PointerEvent("pointerdown"));
    held[0]!();
    if (removals !== 2 || held.length !== 0 || holding)
        throw new Error(
            "recursive pair terminal identity " + removals + " " + held.length,
        );
}

/** Frames run once each, in order, with an advancing time; a canceled one never runs. */
export function animationFrames(): Promise<void> {
    return new Promise((resolve, reject) => {
        let count = 0;
        let lastTime = 0;
        let pending = 0;
        const canceled = window.requestAnimationFrame(() => {
            reject(new Error("canceled before repaint"));
        });
        globalThis.cancelAnimationFrame(canceled);
        window.cancelAnimationFrame(NaN);
        cancelAnimationFrame(-1);
        function frame(now: number): void {
            if (now <= lastTime) reject(new Error("timestamp did not advance"));
            lastTime = now;
            count++;
            if (count === 1) {
                queueMicrotask(() => cancelAnimationFrame(pending));
                requestAnimationFrame(frame);
            } else if (count === 2) {
                resolve();
            } else {
                reject(new Error("repeated one-shot frame"));
            }
        }
        const first = requestAnimationFrame(frame);
        pending = window.requestAnimationFrame(() => {
            reject(new Error("canceled during repaint"));
        });
        if (first <= 0 || pending <= first || count !== 0)
            reject(new Error("RAF registration"));
    });
}

/** Listeners the run selects, held with functions of other parameters: only one that takes the event is given it. */
export function selectedListeners(): void {
    const calls: string[] = [];
    const watchers: ((on: boolean) => string | void)[] = [];
    const watch = (watcher: (on: boolean) => string | void): void => {
        watchers.push(watcher);
    };
    const make = (name: string, available: boolean): HTMLElement => {
        const button = document.createElement("div");
        const refresh = available ? (): void => void calls.push(name) : undefined;
        if (refresh) {
            watch(refresh);
            button.addEventListener("pointerenter", refresh);
            button.addEventListener("click", refresh);
        }
        document.body.append(button);
        return button;
    };
    watch((on) => (on ? "on" : "off"));
    const available = make("available", true);
    make("other", false).click();
    available.click();
    available.dispatchEvent(new PointerEvent("pointerenter"));
    // A listener whose type hides its parameter is given the event there.
    const close = (immediate = false): void => {
        calls.push(immediate ? "event" : "none");
    };
    const onClose: () => void = close;
    onClose();
    available.addEventListener("click", onClose);
    available.click();
    const said = watchers.map((watcher) => watcher(true) ?? "-").join();
    if (
        said !== "on,-" ||
        calls.join() !== "available,available,none,available,event,available"
    )
        throw new Error(`selected listeners ${said} ${calls.join()}`);
}

/** Events of any kind a page dispatches on its window and its document. */
export function dispatchedOnThePage(): void {
    const calls: string[] = [];
    const onWindowKey = (event: KeyboardEvent): void => {
        calls.push(`window ${event.type} ${event.key}`);
        event.preventDefault();
    };
    const onResize = (event: Event): void => {
        calls.push(`window ${event.type}`);
    };
    const onDocument = (event: KeyboardEvent): void => {
        calls.push(`document ${event.type} ${event.key}`);
        event.preventDefault();
    };
    window.addEventListener("keydown", onWindowKey);
    window.addEventListener("resize", onResize);
    document.addEventListener("keydown", onDocument);
    const press = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
    });
    const answers = [
        document.dispatchEvent(press),
        window.dispatchEvent(new Event("resize")),
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })),
    ];
    window.removeEventListener("keydown", onWindowKey);
    window.removeEventListener("resize", onResize);
    document.removeEventListener("keydown", onDocument);
    const said = `${calls.join()} ${answers.join()}`;
    if (
        said !==
        "document keydown Escape,window keydown Escape,window resize,window keydown a false,true,true"
    )
        throw new Error(said);
}
