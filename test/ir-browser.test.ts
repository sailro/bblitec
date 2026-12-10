import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { compileIrSource, IrRefusals } from "../src/ir/compile.js";
import { RefusalInventory } from "../src/ir/inventory.js";
import { IrRefusal } from "../src/ir/refusal.js";
import {
    buildIrNative,
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";
import { engineProgram } from "./ir-fixture.js";

const native = optionalNativeFixtureTools(false);

// The browser host's operations through the IR pipeline, spelled by their
// owners.

test("requests and cancels an animation frame on the realm's loop in a program without an engine", () => {
    const { cpp } = compileIrSource(
        `const first = requestAnimationFrame((time) => console.log(time >= 0));
cancelAnimationFrame(first);
requestAnimationFrame(() => console.log("frame"));
`,
        { fileName: "animation-frame-page.ts" },
    );
    assert.match(cpp, /bbl::ir::request_animation_frame\(/);
    assert.match(cpp, /bbl::ir::cancel_animation_frame\(/);
});

test("performance.now reads the IR event loop's clock in a program without an engine", (t) => {
    const source = `const start = performance.now();
let sum = 0;
for (let i = 0; i < 1000; i++) sum += i;
const end = performance.now();
console.log(start >= 0, end >= start, sum);
`;
    const { cpp } = compileIrSource(source, { fileName: "performance-now.ts" });
    assert.ok(
        cpp.includes("g0_start.init(bbl::pal::EventLoop::current().now());"),
        cpp,
    );
    return t.test("runs natively", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-browser/performance-now", cpp, {
            expectedOutput: "true true 499500\n",
            flags: OBSERVE_CONSOLE_FLAGS,
        });
    });
});

test("performance.now reads the platform clock in an engine program", () => {
    const { cpp } = compileIrSource(
        engineProgram("    console.log(performance.now() >= 0);"),
        { fileName: "performance-now-engine.ts" },
    );
    assert.match(cpp, /bbl::pal::performance_milliseconds\(\) >= 0/);
});

test("creates, appends, writes attributes and class lists through the UI operations", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`    const panel = document.createElement("DIV");
    const label = document.createElement("span");
    panel.appendChild(label);
    panel.append("score: ", label);
    panel.setAttribute("data-mode", "edit");
    panel.classList.add("open", "wide");
    const shown = panel.classList.toggle("hidden");
    console.log(panel.classList.toggle("active", shown));`),
        { fileName: "dom-operations.ts" },
    );
    for (const pattern of [
        /bbl::UiElementHandle \w+panel = bbl::ui_create_element\((\w+), "div"\);/,
        /bbl::UiElementHandle \w+label = bbl::ui_create_element\(\w+, "span"\);/,
        /bbl::ui_append_child\(\w+, \w+panel, \w+label\)/,
        /bbl::ui_append_text\(\w+, parent, /,
        /bbl::ui_append_child\(\w+, parent, \w+label\)/,
        /bbl::ui_set_attribute\(\w+, \w+panel, "data-mode", /,
        /bbl::ui_set_class\(\w+, \w+panel, [^;]*"open"[^;]*, true\), bbl::ui_set_class\(\w+, \w+panel, [^;]*"wide"[^;]*, true\)/,
        /bool \w+shown = bbl::ui_toggle_class\(\w+, \w+panel, [^;]*"hidden"[^;]*\);/,
        /bbl::ui_toggle_class\(\w+, \w+panel, [^;]*"active"[^;]*, force\); return force;/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("ui:rml"));
    assert.match(cpp, /#include <bblite\/pal_ui\.hpp>/);
});

test("refuses the element operations that lower by what is known of the element", () => {
    for (const [body, message] of [
        [
            "document.createElement(String(Math.random()));",
            "A created element's tag is a string generation knows, or one of strings it knows.",
        ],
        [
            'document.createElement("bbl-grid-track");',
            "Native UI element tag 'bbl-grid-track' is reserved for the retained projection.",
        ],
        [
            'document.createElement("div").setAttribute("style", `color: ${String(Math.random())}`);',
            "The attribute 'style', which lowers by what is known of the element, is not spelled yet.",
        ],
        [
            'document.createElement("div").classList.add("2x");',
            "Native UI class name '2x' is not valid.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(engineProgram(`    ${body}`), {
                    fileName: "dom-refusals.ts",
                }),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.endsWith(message),
            body,
        );
});

test("reads a form control's checkedness, selectedness and value through the UI operations", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const toggle = document.getElementById("toggle") as HTMLInputElement;
    const quality = document.getElementById("quality") as HTMLSelectElement;
    const option = document.getElementById("high") as HTMLOptionElement;
    console.log(toggle.checked, option.selected, Number(quality.value));`),
        { fileName: "dom-form-reads.ts" },
    );
    for (const pattern of [
        /bbl::ui_get_checked\(\w+, \w+toggle\)/,
        /bbl::ui_get_selected\(\w+, \w+option\)/,
        /bbl::ui_get_form_value\(\w+, \w+quality\)/,
    ])
        assert.match(cpp, pattern);
    for (const [body, message] of [
        [
            'const box = document.createElement("div");\n    console.log((box as unknown as HTMLInputElement).checked);',
            "UI checked requires an input element.",
        ],
        [
            'const input = document.createElement("input");\n    input.type = "file";\n    console.log(input.value);',
            "A file input's value is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(engineProgram(`    ${body}`), {
                    fileName: "dom-form-refusals.ts",
                }),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.endsWith(message),
            body,
        );
});

test("stores a form control's state and boolean attributes through the UI operations", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const toggle = document.getElementById("toggle") as HTMLInputElement;
    const option = document.getElementById("high") as HTMLOptionElement;
    const panel = document.getElementById("panel")!;
    const on: boolean = toggle.checked;
    toggle.disabled = !on;
    toggle.checked = false;
    option.selected = on;
    panel.hidden = on;`),
        { fileName: "dom-form-stores.ts" },
    );
    for (const pattern of [
        /bbl::ui_set_boolean_attribute\(\w+, \w+toggle, "disabled", /,
        /bbl::ui_set_checked\(\w+, \w+toggle, false\);/,
        /bbl::ui_set_selected\(\w+, \w+option, /,
        /bbl::ui_set_boolean_attribute\(\w+, \w+panel, "hidden", /,
    ])
        assert.match(cpp, pattern);
    for (const [body, message] of [
        [
            'const box = document.createElement("div");\n    (box as unknown as HTMLInputElement).disabled = true;',
            "UI disabled requires a supported form control.",
        ],
        [
            'const toggle = document.getElementById("toggle") as HTMLInputElement;\n    toggle.checked = Math.random() as unknown as boolean;',
            "A store of a value not held as a boolean to the DOM property checked is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(engineProgram(`    ${body}`), {
                    fileName: "dom-form-store-refusals.ts",
                }),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.endsWith(message),
            body,
        );
});

test("calls a pointer listener reading its event with a record of the members it reads and the methods it calls", () => {
    const listen = (listener: string) =>
        engineProgram(`    const panel = document.getElementById("panel")!;
    panel.addEventListener("pointerdown", ${listener});`);
    const { cpp } = compileIrSource(
        listen(
            "(e) => { console.log(e.clientX, e.pointerId, e.shiftKey); e.preventDefault(); }",
        ),
        { fileName: "dom-event-reading.ts" },
    );
    for (const pattern of [
        /bbl::ir::event_reading_listener<bbl::PlatformMouseEvent>\(listener, \[\]\(const bbl::PlatformMouseEvent& event\) \{ static const bbl::ir::Shape& shape = bbl::ir::Shape::literal\(\{"clientX", "pointerId", "shiftKey", "preventDefault"\}\);/,
        // A member another payload's event lacks reads undefined.
        /\(event\.has_mouse_payload\(\) \? bbl::ir::Value\(event\.client_x\) : bbl::ir::Value\(\)\), \(event\.payload_kind == bbl::DomInputEventKind::Pointer \? bbl::ir::Value\(event\.pointer_id\) : bbl::ir::Value\(\)\), \(event\.has_mouse_payload\(\) \? bbl::ir::Value\(event\.shift_key\) : bbl::ir::Value\(\)\), bbl::ir::event_method\(event, \+\[\]\(const bbl::PlatformMouseEvent& dispatched\) \{ dispatched\.prevent_default\(\); \}\)/,
        /bbl::ir::call_event_method\([^;]*"preventDefault"\)/,
    ])
        assert.match(cpp, pattern);
    // `currentTarget` is spelled through `domEventTargetCpp`.
    assert.match(
        compileIrSource(listen("(e) => { console.log(e.currentTarget); }"), {
            fileName: "dom-event-current-target.ts",
        }).cpp,
        /current_target/,
    );
    // A listener passing its event on gives every member of its record
    // and the native event (`passedEventUse`).
    assert.match(
        compileIrSource(listen("(e) => { console.log(e); }"), {
            fileName: "dom-event-passed-on.ts",
        }).cpp,
        /Shape::literal\(\{"target", [^}]*"clientX"[^}]*, bbl::ir::native_event_key\}\)/,
    );
    // A program function the listener passes its event to, reading it,
    // reads the record; one calling its methods too, where the listener's
    // own body is its sole caller, during the dispatch.
    const passed = (helper: string, call = "pan(e);", rest = "") =>
        engineProgram(`    const panel = document.getElementById("panel")!;
    function pan(e: PointerEvent): void { ${helper} }
    panel.addEventListener("pointerdown", (e) => { console.log(e.button); ${call} });${rest}`);
    assert.match(
        compileIrSource(passed("console.log(e.clientY);"), {
            fileName: "dom-event-passed.ts",
        }).cpp,
        /Shape::literal\(\{"button", "clientY"\}\)/,
    );
    const prevented = compileIrSource(
        passed("console.log(e.clientY); e.preventDefault();"),
        { fileName: "dom-event-passed.ts" },
    ).cpp;
    assert.match(
        prevented,
        /Shape::literal\(\{"button", "clientY", "preventDefault"\}\)/,
    );
    assert.match(
        prevented,
        /bbl::ir::call_event_method\([^;]*"preventDefault"\)/,
    );
    // Events passed to helpers called later or from multiple listeners carry
    // the passed-on event record with live-guarded dispatch methods.
    for (const [call, rest] of [
        ["setTimeout(() => pan(e), 0);", ""],
        [
            "pan(e);",
            '\n    panel.addEventListener("pointerup", (e) => { pan(e); });',
        ],
    ] as const)
        assert.match(
            compileIrSource(passed("e.preventDefault();", call, rest), {
                fileName: "dom-event-passed.ts",
            }).cpp,
            /bbl::ir::call_event_method\([^;]*"preventDefault"\)/,
            call + rest,
        );
    // Stored as a field no read names, the event holds no member.
    const stored = (read: string) =>
        passed(
            `const payload = { x: e.clientX, raw: e }; console.log(payload.x${read});`,
        );
    assert.match(
        compileIrSource(stored(""), { fileName: "dom-event-stored.ts" }).cpp,
        /Shape::literal\(\{"button", "clientX"\}\)/,
    );
    // Read back, it is the passed-on record (`passedEventUse`).
    assert.match(
        compileIrSource(stored(", payload.raw"), {
            fileName: "dom-event-stored.ts",
        }).cpp,
        /bbl::ir::native_event_key\}\)/,
    );
    // A method of its class the listener passes it to, which no class
    // extending it overrides.
    const method = (extra: string) =>
        engineProgram(`    class Drag {
        private readonly onKey = (e: KeyboardEvent): void => { this.handle(e); };
        constructor() { window.addEventListener("keydown", this.onKey); }
        handle(e: KeyboardEvent): void { if (e.code === "KeyR") e.preventDefault(); }
    }${extra}
    void new Drag();`);
    const handled = compileIrSource(method(""), {
        fileName: "dom-event-method.ts",
    }).cpp;
    assert.match(
        handled,
        /bbl::ir::event_reading_listener<bbl::PlatformKeyboardEvent>\(listener, [^;]*Shape::literal\(\{"code", "preventDefault"\}\)/,
    );
    assert.match(
        handled,
        /bbl::ir::call_event_method\([^;]*"preventDefault"\)/,
    );
    // Overridden method calling `preventDefault()` compiles with the passed-on
    // event record and live-guarded `call_event_method`.
    assert.match(
        compileIrSource(
            method(`
    class Spin extends Drag {
        handle(e: KeyboardEvent): void { console.log(e.key); }
    }
    void new Spin();`),
            { fileName: "dom-event-method.ts" },
        ).cpp,
        /bbl::ir::call_event_method\([^;]*"preventDefault"\)/,
    );
    // An async listener may call after the dispatch.
    assert.throws(
        () =>
            compileIrSource(
                `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    const panel = document.getElementById("panel")!;
    panel.addEventListener("pointerdown", async (e) => { await Promise.resolve(); e.preventDefault(); });
    await registerScene(scene);
    await startEngine(engine);
    canvas.dataset.ready = "true";
}
main().catch(console.error);
`,
                { fileName: "dom-event-reading-async.ts" },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.endsWith(
                "An async DOM listener calling its event's methods, which may run after the dispatch, is not spelled yet.",
            ),
    );
    // A listener also held elsewhere compiles with live-guarded `call_event_method`.
    assert.match(
        compileIrSource(
            engineProgram(`    const panel = document.getElementById("panel")!;
    const onDown = (e: PointerEvent): void => { e.preventDefault(); };
    panel.addEventListener("pointerdown", onDown);
    const kept = onDown;
    console.log(typeof kept);`),
            { fileName: "dom-event-method-unserved.ts" },
        ).cpp,
        /bbl::ir::call_event_method\([^;]*"preventDefault"\)/,
    );
});

test("calls a keyboard or touch listener reading its event with its record, and refuses an event no record serves", (t) => {
    const listen = (type: string, listener: string) =>
        engineProgram(`    const panel = document.getElementById("panel")!;
    panel.addEventListener("${type}", ${listener});`);
    const { cpp } = compileIrSource(
        listen(
            "keydown",
            "(e) => { console.log(e.key, e.location, e.repeat); e.preventDefault(); }",
        ),
        { fileName: "dom-keyboard-reading.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::event_reading_listener<bbl::PlatformKeyboardEvent>\(listener, \[\]\(const bbl::PlatformKeyboardEvent& event\) \{ static const bbl::ir::Shape& shape = bbl::ir::Shape::literal\(\{"key", "location", "repeat", "preventDefault"\}\); return bbl::ir::make_object\(shape, \{bbl::ir::Value\(event\.key\), bbl::ir::Value\(static_cast<double>\(event\.location\)\), bbl::ir::Value\(event\.repeat\), bbl::ir::event_method\(event, \+\[\]\(const bbl::PlatformKeyboardEvent& dispatched\) \{ dispatched\.prevent_default\(\); \}\)\}\); \}\)/,
    );
    // A touch event's list, each Touch a record of its numbers.
    const touch = compileIrSource(
        listen(
            "touchmove",
            "(e) => { const first = e.touches[0]; if (first) console.log(first.clientX, first.pageY, e.shiftKey); }",
        ),
        { fileName: "dom-touch-reading.ts" },
    );
    assert.match(
        touch.cpp,
        /bbl::ir::event_reading_listener<bbl::PlatformTouchEvent>\(listener, \[\]\(const bbl::PlatformTouchEvent& event\) \{ static const bbl::ir::Shape& shape = bbl::ir::Shape::literal\(\{"touches", "shiftKey"\}\); return bbl::ir::make_object\(shape, \{\[&\]\(\) \{ static const bbl::ir::Shape& touch_shape = bbl::ir::Shape::literal\(\{"identifier", "clientX", "clientY", "pageX", "pageY", "screenX", "screenY", "force"\}\); bbl::js::Array<bbl::ir::Value> touches; for \(const auto& touch : bbl::dom_touch_list\(event, bbl::DomTouchListKind::Touches\)\) /,
    );
    buildIrNative(
        t,
        "ir-browser-native/touch-reading",
        touch.cpp,
        touch.manifest.features,
    );
    // A listener a field holds, each class's own: every store of the field
    // on its class one closure, removed as itself.
    const held = compileIrSource(
        engineProgram(`    class Keys {
        private readonly onKey: (e: KeyboardEvent) => void;
        constructor() {
            this.onKey = (e: KeyboardEvent): void => { console.log(e.key); };
            window.addEventListener("keydown", this.onKey);
        }
        dispose(): void { window.removeEventListener("keydown", this.onKey); }
    }
    class Other {
        private readonly onKey = (): void => { console.log("other"); };
        constructor() { window.addEventListener("keyup", this.onKey); }
    }
    new Keys().dispose();
    void new Other();`),
        { fileName: "dom-field-listener.ts" },
    );
    assert.match(
        held.cpp,
        /bbl::ir::event_reading_listener<bbl::PlatformKeyboardEvent>\(listener, /,
    );
    assert.match(held.cpp, /bbl::off_dom_keyboard\(/);
    // A page lifecycle listener on the window: the pointer family's Window
    // path.
    const unload = compileIrSource(
        engineProgram(`    const save = (): void => { console.log("saved"); };
    window.addEventListener("beforeunload", save);
    window.removeEventListener("beforeunload", save);`),
        { fileName: "dom-page-lifecycle.ts" },
    ).cpp;
    assert.match(
        unload,
        /bbl::on_dom_pointer\([^;]*bbl::DomEventTarget::window\(\), "beforeunload"/,
    );
    assert.match(
        unload,
        /bbl::off_dom_pointer\([^;]*bbl::DomEventTarget::window\(\), "beforeunload"/,
    );
    for (const [type, listener, message] of [
        [
            "touchmove",
            "(e) => { const first = e.touches[0]; if (first) console.log(first.radiusX); }",
            "A touch listener's read of a Touch's radiusX is not spelled yet.",
        ],
        [
            "drop",
            "(e) => { console.log(e.dataTransfer); }",
            "A drag listener reading its event is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(listen(type, listener), {
                    fileName: "dom-event-reading-refusals.ts",
                }),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.endsWith(message),
            listener,
        );
});

test("groups an element property the IR does not spell as browser work", () => {
    let refused: IrRefusals | undefined;
    try {
        compileIrSource(
            engineProgram(`    const label = document.createElement("span");
    label.scrollTop = 2;`),
            { fileName: "dom-property.ts" },
            "collect",
        );
    } catch (error) {
        if (!(error instanceof IrRefusals)) throw error;
        refused = error;
    }
    assert.ok(refused);
    const inventory = new RefusalInventory(".");
    inventory.add("dom-property.ts", refused);
    assert.deepEqual(
        inventory.report().classes.map((each) => [each.construct, each.group]),
        [
            [
                "A store to the DOM property scrollTop of an element is not spelled yet.",
                "browser/DOM",
            ],
        ],
    );
});

test("calls localStorage's methods, a missing key reading null", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`    localStorage.setItem("world", JSON.stringify({ parts: 1 }));
    const saved = localStorage.getItem("world");
    console.log(saved === null ? "none" : saved);
    localStorage.removeItem("world");`),
        { fileName: "web-storage.ts" },
    );
    for (const pattern of [
        /\(bbl::js::local_storage_object\(\)\)->set_item\(/,
        /\(bbl::js::local_storage_object\(\)\)->get_item\(/,
        /bbl::ir::Value\(bbl::js::Null\{\}\)/,
        /\(bbl::js::local_storage_object\(\)\)->remove_item\(/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("storage:local"));
});

test("reads an element's layout extents, a canvas's client box its window element's", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const panel = document.createElement("div");
    const pad = document.createElement("canvas");
    console.log(panel.offsetWidth, panel.clientHeight, pad.clientWidth);`),
        { fileName: "dom-layout-extents.ts" },
    );
    for (const pattern of [
        /std::round\(bbl::ui_get_client_rect\([^;]*panel[^;]*\)\.unzoomed\(\)\.offset_width\)/,
        /std::round\(bbl::ui_get_client_rect\([^;]*panel[^;]*\)\.unzoomed\(\)\.height\)/,
        /bbl::pal::window_element_size\([^;]*pad[^;]*\)\.width/,
    ])
        assert.match(cpp, pattern);
});

test("stores and reads an element's tabIndex, a canvas keeping its own", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const label = document.createElement("span");
    label.tabIndex = -1;
    const pad = document.createElement("canvas");
    pad.tabIndex = 0;
    console.log(label.tabIndex, pad.tabIndex);`),
        { fileName: "dom-tab-index.ts" },
    );
    assert.match(cpp, /bbl::ui_set_tab_index\([^;]*label[^;]*\);/);
    assert.doesNotMatch(cpp, /bbl::ui_set_tab_index\([^;]*pad/);
    assert.match(cpp, /bbl::ui_tab_index\([^;]*label/);
    assert.doesNotMatch(cpp, /bbl::ui_tab_index\([^;]*pad/);
    for (const [body, message] of [
        [
            'const pad = document.createElement("canvas");\n    pad.tabIndex = 1;',
            "A native canvas keeps tabIndex 0: keyboard focus targets the SDL surface.",
        ],
        [
            'const label = document.createElement("span");\n    label.tabIndex = 3;',
            "Positive tabIndex values are not supported: native sequential focus navigation follows tree order.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(engineProgram(`    ${body}`), {
                    fileName: "dom-tab-index.ts",
                }),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.endsWith(message),
            body,
        );
});

test("writes an element's text and the string attributes it reflects through the UI operations", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const image = document.createElement("img");
    const score: string = String(42);
    image.textContent = score;
    image.className = "badge";
    image.alt = "score " + score;`),
        { fileName: "dom-properties.ts" },
    );
    for (const pattern of [
        /bbl::ui_set_text\(\w+, \w+image, \w+score\);/,
        /bbl::ui_set_attribute\(\w+, \w+image, "class", [^;]*"badge"[^;]*\);/,
        /bbl::ui_set_declared_attribute\(\w+, \w+image, \{"img", "input", "area"\}, "alt", "alt", [^;]*\);/,
    ])
        assert.match(cpp, pattern);
});

test("lowers a created <style> element's sheet and an element's click listener", () => {
    const page = (
        body: string,
    ) => `const sheet = document.createElement("style");
${body}
document.head.append(sheet);
const button = document.createElement("button");
button.className = "toggle";
button.addEventListener("click", () => {
    button.textContent = "pressed";
});
document.body.append(button);
`;
    const { cpp } = compileIrSource(
        page(`sheet.textContent = \`.toggle { color: #102030; }\`;`),
        { fileName: "dom-sheet.ts" },
    );
    for (const pattern of [
        /bbl::ui_clear_style_rules\([\w:]+\(\), \w+sheet[^;]*\); bbl::ui_add_class_style\([\w:]+\(\), \w+sheet[^;]*, "toggle", "color:#102030;"\);/,
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\.value\), "click", bbl::ir::listener_identity\(listener\), bbl::ir::event_listener<std::remove_cvref_t<const bbl::PlatformMouseEvent&>>\(listener\), false, false, /,
    ])
        assert.match(cpp, pattern);
    for (const [body, message] of [
        [
            "sheet.textContent = String(Math.random());",
            "A <style> element's text is a sheet generation knows here, stored whole.",
        ],
        [
            "sheet.textContent = `.toggle { orphans: 2; }`;",
            "Retained UI style property 'orphans' is not lowered",
        ],
    ] as const)
        assert.throws(
            () => compileIrSource(page(body), { fileName: "dom-sheet.ts" }),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.includes(message),
            body,
        );
    assert.throws(
        () =>
            compileIrSource(
                page("").replace(
                    "() => {",
                    "(event: MouseEvent, extra: number) => { void event; void extra;",
                ),
                { fileName: "dom-sheet.ts" },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.endsWith(
                "A DOM listener other than a program function declaring at most its event is not spelled yet.",
            ),
    );
    // A field every store of which creates a <style> element, or clears it.
    const palette = (other: string) => `class Palette {
    private sheet: HTMLStyleElement | null = null;
    build(): void {
        this.sheet = document.createElement("style");
        this.sheet.textContent = \`.toggle { color: #102030; }\`;
        document.head.append(this.sheet);
    }
    dispose(): void {
        this.sheet?.remove();
        this.sheet = null;
    }
}
${other}
const palette = new Palette();
palette.build();
`;
    const field = compileIrSource(palette(""), {
        fileName: "dom-sheet-field.ts",
    });
    assert.match(
        field.cpp,
        /bbl::ui_add_class_style\([^;]*, "toggle", "color:#102030;"\);/,
    );
    assert.throws(
        () =>
            compileIrSource(
                palette(`class Other { sheet = document.createElement("div"); }
void new Other();`),
                { fileName: "dom-sheet-field-mixed.ts" },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.endsWith(
                "A created <style> element held other than in a local from its creation is not reached yet.",
            ),
    );
    // A function a local holds listens as itself.
    const named = compileIrSource(
        page("").replace(
            'button.addEventListener("click", () => {\n    button.textContent = "pressed";\n});',
            'const press = (): void => {\n    button.textContent = "pressed";\n};\nbutton.addEventListener("click", press);\nbutton.removeEventListener("click", press);',
        ),
        { fileName: "dom-sheet-named.ts" },
    );
    assert.match(
        named.cpp,
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\.value\), "click", bbl::ir::listener_identity\(listener\), /,
    );
    assert.match(
        named.cpp,
        /bbl::off_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\.value\), "click", bbl::ir::listener_identity\(listener\), false\)/,
    );
    // A query of a created element no lowered markup is inside walks the
    // retained tree at run time, in a program storing markup elsewhere.
    const swatches = (extra: string) => `class Bar {
    private root: HTMLElement | null = null;
    build(): void {
        this.root = document.createElement("div");
        const tool = document.createElement("button");
        tool.innerHTML = "<span>1</span>";
        this.root.appendChild(tool);
        document.body.appendChild(this.root);
    }
}
class Swatches {
    private root: HTMLElement | null = null;
    build(): void {
        this.root = document.createElement("div");
        for (const name of ["red", "blue"]) {
            const swatch = document.createElement("button");
            swatch.className = "swatch " + name;
            this.root.appendChild(swatch);
        }
        document.body.appendChild(this.root);
        this.root.querySelectorAll(".swatch").forEach((el, k) => {
            el.classList.toggle("active", k === 0);
        });
    }${extra}
}
new Bar().build();
new Swatches().build();
`;
    assert.match(
        compileIrSource(swatches(""), { fileName: "dom-query-retained.ts" })
            .cpp,
        /bbl::ir::array_for_each\(bbl::ir::engine_array\(bbl::ui_query_elements\(/,
    );
    // An element inserted that the program may not know: it may hold markup.
    assert.throws(
        () =>
            compileIrSource(
                swatches(
                    "\n    adopt(other: HTMLElement): void { this.root?.appendChild(other); }",
                ),
                { fileName: "dom-query-retained.ts" },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.includes(
                "An element query in a program storing innerHTML markup",
            ),
    );
    // An element's focus and blur on a node.
    const blurred = compileIrSource(
        page("").replace(
            'button.addEventListener("click", () => {',
            'button.addEventListener("blur", () => {',
        ),
        { fileName: "dom-sheet-blur.ts" },
    );
    assert.match(
        blurred.cpp,
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\.value\), "blur", /,
    );
    // Options generation knows: a boolean, its capture; a literal, its flags.
    const optioned = compileIrSource(
        page("").replace(
            'button.addEventListener("click", () => {\n    button.textContent = "pressed";\n});',
            'const press = (): void => {\n    button.textContent = "pressed";\n};\nbutton.addEventListener("wheel", press, { passive: true, once: true });\nbutton.addEventListener("click", press, true);\nbutton.removeEventListener("click", press, { capture: true });',
        ),
        { fileName: "dom-sheet-options.ts" },
    );
    assert.match(
        optioned.cpp,
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\.value\), "wheel", bbl::ir::listener_identity\(listener\), bbl::ir::event_listener<.+?>\(listener\), false, true, true\)/,
    );
    assert.match(
        optioned.cpp,
        /"click", bbl::ir::listener_identity\(listener\), bbl::ir::event_listener<.+?>\(listener\), true, false, bbl::dom_listener_passive_default\(/,
    );
    assert.match(
        optioned.cpp,
        /bbl::off_dom_pointer\([^;]+"click", bbl::ir::listener_identity\(listener\), true\)/,
    );
    // Runtime-computed options object spells through `listener_option_*`.
    assert.match(
        compileIrSource(
            page("").replace(
                'button.textContent = "pressed";\n});',
                'button.textContent = "pressed";\n}, { passive: Math.random() > 0.5 });',
            ),
            { fileName: "dom-sheet-options.ts" },
        ).cpp,
        /bbl::ir::listener_option_passive\(listener_options, /,
    );
    assert.throws(
        () =>
            compileIrSource(
                page("").replace(
                    'button.textContent = "pressed";\n});',
                    'button.textContent = "pressed";\n}, { once: 1 as unknown as boolean });',
                ),
                { fileName: "dom-sheet-options.ts" },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.endsWith(
                "A DOM listener's once option is a boolean.",
            ),
    );
});

test("refuses the element writes that lower by what is known of the element", () => {
    for (const [body, message] of [
        [
            'document.createElement("style").textContent = "p {}";',
            "A created <style> element held other than in a local from its creation is not reached yet.",
        ],
        [
            'const box = document.createElement("div");\n    box.className += " open";',
            "A compound store to the DOM property className is not spelled yet.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(engineProgram(`    ${body}`), {
                    fileName: "dom-writes.ts",
                }),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.endsWith(message),
            body,
        );
});

test("writes a known style attribute", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const base = "position:absolute;bottom:12px;";
    const button = document.createElement("button");
    button.setAttribute("style", base + "left:10px;");
    document.body.appendChild(button);`),
        { fileName: "style-attribute.ts" },
    );
    assert.match(cpp, /bbl::ui_set_attribute\(.*"style", ".*left:10px/);
});

test("stores a value's ToString to an element's DOMString property", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const label = document.createElement("span");
    const parts: (string | number)[] = ["a", 2];
    label.className = parts[1]!;`),
        { fileName: "dom-tostring.ts" },
    );
    assert.match(cpp, /bbl::ir::to_string\(/);
});

test("stores null and undefined to textContent, a nullable DOMString, as empty text", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const label = document.createElement("span");
    const parts: (string | null)[] = ["a", null];
    label.textContent = parts[1]!;
    label.textContent = null;`),
        { fileName: "dom-nullable-text.ts" },
    );
    assert.match(cpp, /bbl::ui_set_text\([^;]*bbl::ir::nullable_dom_string\(/);
});

test("writes an element's style through the style rules", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const box = document.createElement("div");
    const shade: string = String(0.5);
    box.style.color = "red";
    box.style.opacity = shade;
    box.style.borderTop = "solid 1px red";
    box.style.border = shade;
    box.style.background = "none";
    box.style.background = shade;
    box.style.filter = "brightness(0.5) drop-shadow(2px 2px red)";`),
        { fileName: "dom-style.ts" },
    );
    for (const pattern of [
        // A known value, audited at generation.
        /bbl::ui_set_style_property\(\w+, \w+box, "filter", std::string\("brightness\(0\.5\) drop-shadow\(2px 2px red\)"\)\);/,
        /bbl::ui_set_style_property\(\w+, \w+box, "color", std::string\("red"\)\);/,
        /bbl::ui_set_style_property\(\w+, \w+box, "opacity", \w+shade\);/,
        // A known border line, rewritten in RmlUi's width, style, color order.
        /bbl::ui_set_style_property\(\w+, \w+box, "border-top", "1px solid red"\);/,
        // A shorthand resets what it omits, once its value is evaluated.
        /\[&\]\(const std::string& value\) \{ bbl::ui_set_style_property\(\w+, \w+box, "border-image", "none"\); bbl::ui_set_style_property\(\w+, \w+box, "border", value\); \}\(\w+shade\);/,
        /bbl::ui_set_background\(\w+, \w+box, std::string\("none"\)\);/,
        /\[&\]\(const std::string& background\) \{ [^}]*bbl::ui_background_longhand\(background, "[^"]*"\)[^}]*bbl::ui_set_background\(\w+, \w+box, background\); \}\(\w+shade\);/,
    ])
        assert.match(cpp, pattern);
});

test("refuses the style writes generation audits, packages or degrades", () => {
    for (const [body, message] of [
        [
            'box.style.backdropFilter = "blur(2px)";',
            "The style property backdrop-filter, which the retained UI accepts degraded, is not spelled yet.",
        ],
        [
            'box.style.filter = "url(#glow)";',
            "Retained UI style property 'filter' is not lowered",
        ],
        [
            'box.style.borderImage = "url(a.png) 30";',
            "A style write of border-image, whose image is packaged, is not spelled yet.",
        ],
        [
            'box.style.textIndent = "2px";',
            "The style property text-indent is outside the reviewed retained-UI surface.",
        ],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(
                    engineProgram(
                        `    const box = document.createElement("div");\n    ${body}`,
                    ),
                    { fileName: "dom-style-refusals.ts" },
                ),
            (error: unknown) =>
                error instanceof IrRefusal && error.message.includes(message),
            body,
        );
});

test("reads and writes an element's dataset as its data attributes", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const card = document.createElement("div");
    card.dataset.playerName = "ada";
    console.log(card.dataset.playerName);`),
        { fileName: "dom-dataset.ts" },
    );
    for (const pattern of [
        /bbl::ui_set_attribute\(\w+, \w+card, "data-player-name", std::string\("ada"\)\);/,
        /bbl::ui_dataset_value\(\w+, \w+card, "data-player-name"\); if \(!found\.has_value\(\)\) return bbl::ir::Value\(\); return bbl::ir::Value\(\*found\);/,
    ])
        assert.match(cpp, pattern);
});

test("unboxes an element held in a dynamic place, checked, for an element operation", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    let current: HTMLElement | null = null;
    current = document.createElement("div");
    current.setAttribute("data-x", "1");`),
        { fileName: "dom-boxed.ts" },
    );
    assert.match(
        cpp,
        /bbl::ui_set_attribute\(\w+, bbl::ir::unbox_engine<bbl::UiElementHandle>\(\w+current, "[^"]*"\), "data-x", /,
    );
});

test("sets, reads and removes style properties by name through the style rules", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const box = document.createElement("div");
    box.style.setProperty("Color", "red");
    box.style.setProperty("opacity", "0.5", "important");
    box.style.setProperty("--accent", "blue");
    console.log(box.style.getPropertyValue("color"), box.style.removeProperty("opacity"));`),
        { fileName: "dom-style-properties.ts" },
    );
    for (const pattern of [
        /bbl::ui_set_style_property\(\w+, \w+box, "color", std::string\("red"\)\);/,
        /bbl::ui_set_important_style_property\(\w+, \w+box, "opacity", std::string\("0\.5"\)\);/,
        /bbl::ui_set_style_property\(\w+, \w+box, "--accent", std::string\("blue"\)\);/,
        /bbl::ui_get_style_property\(\w+, \w+box, "color"\)/,
        /bbl::ui_remove_style_property\(\w+, \w+box, "opacity"\)/,
    ])
        assert.match(cpp, pattern);
    assert.throws(
        () =>
            compileIrSource(
                engineProgram(
                    `    document.createElement("div").style.setProperty("color", "red", "high");`,
                ),
                { fileName: "dom-style-priority.ts" },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.endsWith(
                "Native UI setProperty priority requires an empty string or 'important'.",
            ),
    );
});

test("looks an element up by id as the element or null, held boxed", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`    const status = document.getElementById("status");
    status?.setAttribute("data-state", "ready");`),
        { fileName: "dom-lookup.ts" },
    );
    assert.match(
        cpp,
        /bbl::ir::Value \w+status = bbl::ir::nullable_engine\(bbl::ui_find_element_by_id\(\w+, std::string\("status"\)\)\);/,
    );
    assert.match(
        cpp,
        /bbl::ui_set_attribute\(\w+, bbl::ir::unbox_engine<bbl::UiElementHandle>\(/,
    );
    assert.ok(manifest.features.includes("ui:rml"));
    assert.throws(
        () =>
            compileIrSource(
                'console.log(document.getElementById("status"));\n',
                {
                    fileName: "dom-lookup-without-engine.ts",
                },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.endsWith(
                "A DOM operation in a program without its engine is not spelled yet.",
            ),
    );
});

test("queries the document and elements by literal selectors as retained queries parse them", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const panel = document.createElement("div");
    const first = document.querySelector(".card > span");
    const inner = panel.querySelector("[data-x='1']");
    const near = panel.closest("section");
    console.log(panel.matches(".open"), first, inner, near);`),
        { fileName: "dom-queries.ts" },
    );
    for (const pattern of [
        /bbl::ir::Value \w+first = bbl::ir::nullable_engine\(bbl::ui_query_element\(\w+, \{\}, \{\{\{bbl::UiSelectorRelation::/,
        /bbl::ir::Value \w+inner = bbl::ir::nullable_engine\(bbl::ui_query_element\(\w+, \w+panel, \{/,
        /bbl::ui_query_element\(\w+, \w+panel, \{[^;]*"section"[^;]*, bbl::UiQueryMode::Closest\)/,
        /bbl::ui_matches_element\(\w+, \w+panel, \{[^;]*"open"/,
    ])
        assert.match(cpp, pattern);
    const runtimeQuery = compileIrSource(
        engineProgram(`    const selector: string = String(".x");
    console.log(document.querySelector(selector));`),
        { fileName: "dom-query-runtime.ts" },
    );
    assert.match(
        runtimeQuery.cpp,
        /bbl::ui_query_element\(\w+, \{\}, bbl::parse_ui_selector_list\(/,
    );
});

test("removes a node, or a parent's child", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const list = document.createElement("ul");
    const item = document.createElement("li");
    list.appendChild(item);
    list.removeChild(item);
    item.remove();`),
        { fileName: "dom-removal.ts" },
    );
    assert.match(cpp, /bbl::ui_remove_child\(\w+, \w+list, \w+item\)/);
    assert.match(cpp, /bbl::ui_remove\(\w+, \w+item\)/);
});

test("the window's timers are the IR's timers", (t) => {
    const { cpp } = compileIrSource(
        `const cancelled = window.setTimeout(() => console.log("cancelled"), 0);
window.clearTimeout(cancelled);
window.setTimeout(() => console.log("ran"), 0);
`,
        { fileName: "window-timers.ts" },
    );
    assert.match(cpp, /bbl::ir::set_timer\(/);
    return t.test("runs natively", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-browser/window-timers", cpp, {
            expectedOutput: "ran\n",
            flags: OBSERVE_CONSOLE_FLAGS,
        });
    });
});

test("appends to the document's body, and spread nodes in order", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`    const items = [document.createElement("li"), document.createElement("li")];
    const list = document.createElement("ul");
    list.append("items: ", ...items);
    document.body.appendChild(list);`),
        { fileName: "dom-body.ts" },
    );
    for (const pattern of [
        /for \(const auto& node : .*\) \{ if \(const auto\* text = node\.get_if<std::string>\(\)\) bbl::ui_append_text\(\w+, parent, \*text\); else static_cast<void>\(bbl::ui_append_child\(\w+, parent, bbl::ir::unbox_engine<bbl::UiElementHandle>\(node, "a DOM node"\)\)\); \} \}\(\w+list\)/,
        /bbl::ui_append_child\(\w+, bbl::ui_document_root\(\w+, bbl::UiDocumentPart::Body\), \w+list\)/,
    ])
        assert.match(cpp, pattern);
    assert.ok(manifest.features.includes("ui:rml"));
});

test("queries every element a literal selector matches, as an array of them boxed", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const panel = document.createElement("div");
    for (const card of document.querySelectorAll(".card")) card.remove();
    console.log(panel.querySelectorAll("span").length);`),
        { fileName: "dom-query-all.ts" },
    );
    for (const pattern of [
        /bbl::ir::engine_array\(bbl::ui_query_elements\(\w+, \{\}, \{/,
        /bbl::ir::engine_array\(bbl::ui_query_elements\(\w+, \w+panel, \{/,
    ])
        assert.match(cpp, pattern);
});

test("folds the page's query at generation in the engine stage", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const params = new URLSearchParams(window.location.search);
    const shouldFreeze = params.has("freeze");
    const seekTimeParam = parseFloat(params.get("seekTime") || "");
    const missing = params.get("missing");
    console.log(shouldFreeze, seekTimeParam, missing);`),
        { fileName: "search-fold.ts", search: "?seekTime=1.5&freeze" },
    );
    // The reads are their values, the query objects never built.
    assert.doesNotMatch(cpp, /SearchParams/);
    for (const pattern of [
        /bool \w+shouldFreeze = true;/,
        /double \w+seekTimeParam = 1\.5;/,
        /\w+missing = bbl::ir::Value\(bbl::js::Null\{\}\);/,
    ])
        assert.match(cpp, pattern);
    // A read of a query built in place from a known text folds as well,
    // its construction running no code.
    assert.doesNotMatch(
        compileIrSource(
            engineProgram(`    const literal = new URLSearchParams("a=1").get("a");
    console.log(literal);`),
            { fileName: "search-literal.ts", search: "?a=1" },
        ).cpp,
        /SearchParams|search_params/,
    );
    // A query object read otherwise is built at run time, over the
    // runtime's URLSearchParams.
    assert.match(
        compileIrSource(
            engineProgram(`    const params = new URLSearchParams(location.search);
    console.log(params.toString());`),
            { fileName: "search-runtime.ts", search: "?a=1" },
        ).cpp,
        /bbl::ir::search_params_string\(/,
    );
});

test("builds a URLSearchParams from a record, pairs or another one at run time", (t) => {
    const source = `const view = Date.now() > 0 ? "grazing" : "front";
const record = new URLSearchParams({ view, depth: String(0.06), ...(view === "front" ? { embed: "1" } : {}) });
const pairs = new URLSearchParams([["a", "1 2"], ["a", "x&y"]]);
const copy = new URLSearchParams(pairs);
copy.set("b", "3");
const mapped = new URLSearchParams(new Map([["m", "1"]]));
let refused = "";
try {
    new URLSearchParams([["a", "1", "2"]] as unknown as string[][]);
} catch (error) {
    refused = error instanceof TypeError ? "TypeError" : "other";
}
console.log(record.toString(), pairs.toString(), copy.toString(), pairs.has("b"), mapped.toString(), refused);
`;
    const { cpp } = compileIrSource(source, {
        fileName: "search-params-records.ts",
    });
    assert.doesNotMatch(cpp, /not supported/);
    return t.test("runs natively", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-browser/search-params-records", cpp, {
            expectedOutput:
                "view=grazing&depth=0.06 a=1+2&a=x%26y a=1+2&a=x%26y&b=3 false m=1 TypeError\n",
            flags: OBSERVE_CONSOLE_FLAGS,
        });
    });
});

test("erases a browser-only helper call, with its result's method calls", () => {
    const directory = resolve("artifacts/ir-browser-helpers");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "progress.ts"),
        `export interface Handle { done(): void }
function label(bytes: number): string { return (bytes / 1048576).toFixed(1) + " MB"; }
export function installProgress(canvas: HTMLElement, options: { estimatedBytes?: number } = {}): Handle {
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => original.call(globalThis, input, init);
    canvas.dataset.loadingSize = label(options.estimatedBytes ?? 0);
    return {
        done(): void {
            globalThis.fetch = original;
            canvas.dataset.progress = "100";
        },
    };
}
`,
    );
    const entry = (
        read: string,
    ) => `import { createEngine, createSceneContext, registerScene, startEngine } from "babylon-lite";
import { installProgress } from "./progress.js";

async function main(): Promise<void> {
    const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
    const progress = installProgress(canvas, { estimatedBytes: 1_900_000 });
    const engine = await createEngine(canvas);
    const scene = createSceneContext(engine);
    ${read}
    await registerScene(scene);
    await startEngine(engine);
}

main().catch(console.error);
`;
    const { cpp, manifest } = compileIrSource(entry("progress.done();"), {
        fileName: join(directory, "entry.ts"),
    });
    assert.doesNotMatch(cpp, /installProgress|fetch|loadingSize|toFixed/);
    // The adaptations count the call and the method call erased, and the
    // canvas lookup.
    assert.match(
        manifest.adaptations.find(
            (adaptation) => adaptation.id === "browser-setup-erasure",
        )?.sourceSemantics ?? "",
        /^3 DOM/,
    );
    // Any other read of the erased result refuses.
    assert.throws(
        () =>
            compileIrSource(entry("console.log(progress);"), {
                fileName: join(directory, "entry-read.ts"),
            }),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.includes(
                "a read of an erased browser helper's result",
            ),
    );
});

test("runs an engine program's window timers on the engine's queues, as its global ones", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    let ticks = 0;
    window.setTimeout(() => {
        ticks++;
    }, 0);
    const id = window.setTimeout(() => {
        ticks++;
    }, 16);
    window.clearTimeout(id);`),
        { fileName: "engine-window-timers.ts" },
    );
    assert.match(cpp, /bbl::defer_callback\(/);
    assert.match(cpp, /bbl::set_timeout\(/);
    assert.match(cpp, /bbl::clear_timeout\(/);
    assert.doesNotMatch(cpp, /bbl::ir::set_timer/);
});

test("registers image load/error listeners and reads natural dimensions and canvas image data", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const img = document.createElement("img");
    let loaded = 0;
    const onErr = () => {
        loaded = -1;
    };
    img.onload = () => {
        loaded = img.naturalWidth + img.naturalHeight;
    };
    img.onerror = onErr;
    const buffer = document.createElement("canvas");
    const ctx = buffer.getContext("2d");
    if (ctx) {
        const pixels = ctx.getImageData(0, 0, 2, 2);
        console.log(loaded, pixels.data.length);
    }`),
        { fileName: "image-load-and-pixels.ts" },
    );
    assert.match(cpp, /bbl::on_dom_pointer\([^;]*, "load",/);
    assert.match(cpp, /bbl::on_dom_pointer\([^;]*, "error",/);
    assert.match(cpp, /bbl::ui_image_natural_width\(/);
    assert.match(cpp, /bbl::ui_image_natural_height\(/);
    assert.match(cpp, /bbl::ui_canvas_get_image_data\(/);
});

test("spells window storage listeners reading StorageEvent fields", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    let lastKey = "";
    window.addEventListener("storage", (event) => {
        if (event.key !== null && event.newValue !== event.oldValue) {
            lastKey = event.key + event.url;
        }
    });
    console.log(lastKey);`),
        { fileName: "window-storage-event.ts" },
    );
    assert.match(cpp, /bbl::PlatformStorageEvent/);
    assert.match(cpp, /event\.key\.has_value\(\)/);
    assert.match(cpp, /event\.new_value\.has_value\(\)/);
    assert.match(cpp, /event\.old_value\.has_value\(\)/);
});

test("Node.prototype.contains and HTMLElement focus/blur tolerate boxed DOM targets", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const dialog = document.createElement("div");
    let inside = false;
    window.addEventListener("pointerdown", (event) => {
        const target = event.target as Node | null;
        if (target && dialog.contains(target)) {
            inside = true;
        }
        const active = document.activeElement as HTMLElement | null;
        if (active) {
            active.focus();
            active.blur();
        }
    });
    console.log(inside);`),
        { fileName: "dom-target-contains-focus.ts" },
    );
    assert.match(cpp, /bbl::ir::is_engine<bbl::DomEventTargetValue>\(/);
    assert.match(cpp, /bbl::ui_contains\(/);
    assert.match(cpp, /bbl::ui_focus\(/);
    assert.match(cpp, /bbl::ui_blur\(/);
});

test("lowers CSS mask properties in retained stylesheets", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const style = document.createElement("style");
    style.textContent = ".badge { background-color: #ffffff; -webkit-mask: var(--img) center / contain no-repeat; mask: var(--img) center / contain no-repeat; }";
    document.head.appendChild(style);`),
        { fileName: "ui-css-mask.ts" },
    );
    assert.match(cpp, /mask:var\(--img\) center \/ contain no-repeat/);
    assert.match(cpp, /-webkit-mask:var\(--img\) center \/ contain no-repeat/);
});

test("folds aliased Object.freeze records and pure helper calls in retained stylesheet templates", () => {
    const { cpp } = compileIrSource(
        `
interface CardMetrics {
    readonly padding: number;
    readonly radius: number;
    readonly border: number;
    readonly minHeight: number;
}
const BASE_METRICS = Object.freeze({ padding: 8, radius: 5 });
const CARD_METRICS: Readonly<CardMetrics> = Object.freeze({
    ...BASE_METRICS,
    border: 14,
    minHeight: 72,
});
function singleLineHeight(metrics: Readonly<CardMetrics> = CARD_METRICS): number {
    return Math.max(metrics.minHeight, metrics.border * 2 + metrics.padding * 2);
}
const CARD = CARD_METRICS;
const BASE_URL = import.meta.env.BASE_URL;
function frameCss(opts: { border?: number; radius?: number } = {}): string {
    const border = opts.border ?? 16;
    const radius = opts.radius ?? 4;
    const prefix = BASE_URL.length > 0 ? "solid" : "dashed";
    return \`border: \${border}px \${prefix} transparent; border-radius: \${radius}px;\`;
}
const CARD_CSS = \`
.notice-card {
    min-height: \${CARD.minHeight}px;
    padding: \${CARD.padding}px \${Math.max(CARD.padding, 22 + 4)}px;
    \${frameCss({ border: CARD.border, radius: CARD.radius })}
    opacity: 0;
    visibility: hidden;
}
\`;
function installStyle(id: string, css: string, refresh = false): HTMLStyleElement {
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
console.log(singleLineHeight(), CARD_METRICS);
installStyle("plain", ".plain-card { color: #332211; }");
installStyle("notice", CARD_CSS);
`,
        { fileName: "ui-frozen-record-sheet.ts" },
    );
    assert.match(
        cpp,
        /ui_add_class_style\([^;]*, "plain-card", "color:#332211;"\)/,
    );
    assert.match(
        cpp,
        /ui_add_class_style\([^;]*, "notice-card", "min-height:72px;padding:8px 26px;/,
    );
    assert.match(cpp, /border:14px solid transparent;border-radius:5px;/);
    assert.match(cpp, /opacity:0;visibility:hidden;/);
});

test("does not fold Object.freeze over a previously mutated object literal", () => {
    assert.throws(
        () =>
            compileIrSource(
                `
const mutable = { border: 10 };
mutable.border = 24;
const frozen = Object.freeze(mutable);
const style = document.createElement("style");
style.textContent = \`.mut-card { border-width: \${frozen.border}px; }\`;
document.head.appendChild(style);
`,
                { fileName: "ui-mutated-before-freeze.ts" },
            ),
        /A <style> element's text is a sheet generation knows here/,
    );
});

test("passed-on DOM pointer listeners receive timeStamp, isTrusted and pointer record fields", () => {
    const { cpp } = compileIrSource(
        `
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
function onPointer(e: PointerEvent): void {
    console.log(e.timeStamp, e.isTrusted, e.defaultPrevented, e.currentTarget, e.relatedTarget);
}
function attach(target: EventTarget, name: string, handler: EventListener): void {
    target.addEventListener(name, handler);
}
attach(canvas, "pointerdown", onPointer as EventListener);
`,
        { fileName: "ui-passed-pointer-event.ts" },
    );
    assert.match(cpp, /"timeStamp"/);
    assert.match(cpp, /event\.dom->time_stamp/);
    assert.match(cpp, /"isTrusted"/);
    assert.match(cpp, /event\.dom->trusted/);
    assert.match(cpp, /"currentTarget"/);
    assert.match(cpp, /"defaultPrevented"/);
});
