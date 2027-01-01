import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { PNG } from "pngjs";
import { hostPageCompileOptions, readHostPage } from "../src/host-page.js";
import { reachedImageCodecs } from "../src/image-codecs.js";
import { compileIrSource, IrRefusals } from "../src/ir/compile.js";
import { eventRecordCpp } from "../src/ir/event-records.js";
import { RefusalInventory } from "../src/ir/inventory.js";
import { IrRefusal } from "../src/ir/refusal.js";
import {
    buildIrNative,
    HEADLESS_REALM_FLAGS,
    headlessRealmHost,
    irRuntimeMacroFlags,
    nativeFixtureVcpkgRoot,
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runFixtureExecutable,
    runGeneratedProgram,
    runHeaderFixture,
    runNativeFixtureCompiler,
    runRmlUiFixture,
} from "./native-fixture.js";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import { engineProgram } from "./ir-fixture.js";

const native = optionalNativeFixtureTools(false);

function runWindowUi(
    t: TestContext,
    name: string,
    cpp: string,
    macros: Readonly<Record<string, 0 | 1>> = {},
): void {
    const dir = resolve("artifacts", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
        join(dir, "program.hpp"),
        cpp + headlessRealmHost({ timeoutMs: 2000 }),
    );
    runRmlUiFixture(t, name, { macros: { BBLITE_WORKERS: 1, ...macros } });
}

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
    assert.match(cpp, /bbl::ir::request_animation_frame_callback\(/);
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
        /bbl::UiElementRef \w+panel = bbl::ui_create_element\((\w+), "div"\);/,
        /bbl::UiElementRef \w+label = bbl::ui_create_element\(\w+, "span"\);/,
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

test("Blob.arrayBuffer reads binary data instead of manufacturing an empty buffer", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const bytes = new Uint8Array([0, 128, 255]);
const blob = new Blob([bytes]);
const output = document.createElement("div");
blob.arrayBuffer().then(buffer => { output.textContent = String(new Uint8Array(buffer)[2]); });`,
        { fileName: "binary-blob.ts" },
    );
    assert.match(cpp, /bbl::ir::blob_array_buffer\(/);
    assert.ok(manifest.features.includes("browser:file"));
    buildIrNative(t, "ir-browser-native/binary-blob", cpp, manifest.features, {
        flags: HEADLESS_REALM_FLAGS,
    });
});

test("toDataURL encodes a retained canvas and reaches image codecs only on demand", (t) => {
    const source = `const canvas = document.createElement("canvas");
canvas.width = 3;
canvas.height = 2;
canvas.getContext("2d")!.fillRect(0, 0, 3, 2);`;
    const draw = compileIrSource(source, { fileName: "draw.ts" });
    assert.ok(!draw.manifest.features.includes("image:canvas-encode"));
    const { cpp, manifest } = compileIrSource(
        `${source}
console.log(canvas.toDataURL(), canvas.toDataURL("image/jpeg", 0.75));`,
        { fileName: "encode.ts" },
    );
    assert.ok(manifest.features.includes("image:canvas-encode"));
    assert.equal(cpp.match(/bbl::ui_canvas_to_data_url\(/g)?.length, 2);
    buildIrNative(t, "ir-browser-native/canvas-url", cpp, manifest.features, {
        flags: HEADLESS_REALM_FLAGS,
    });
});

test("canvas capture retains track identity, clone lifetimes and recorder exceptions without audio", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const canvas = document.createElement("canvas");
const stream = canvas.captureStream(0);
const first = stream.getTracks();
const track = first[0]!;
if (!stream.active || first.length !== 1 || track.kind !== "video" || !track.enabled ||
    track.readyState !== "live" || stream.getAudioTracks().length) throw new Error("initial");
if (first === stream.getTracks() || track !== stream.getVideoTracks()[0]) throw new Error("identity");
stream.addTrack(track);
if (stream.getTracks().length !== 1 || stream.getTrackById(track.id) !== track ||
    stream.getTrackById("missing") !== null) throw new Error("lookup");

track.enabled = false;
const copy = new MediaStream(stream);
const pair = new MediaStream([track, track]);
const clone = stream.clone();
const other = clone.getTracks()[0]!;
if (other === track || other.enabled || other.id === track.id || clone.id === stream.id ||
    copy.getTracks()[0] !== track || pair.getTracks().length !== 1) throw new Error("copies");
track.enabled = true;
if (other.enabled || !track.enabled) throw new Error("independent");
pair.removeTrack(track);
if (pair.active || pair.getTracks().length !== 0 || !stream.active) throw new Error("remove");
track.stop();
if (stream.active || copy.active || !clone.active || stream.getTracks()[0]!.readyState !== "ended")
    throw new Error("stop");
const fork = track.clone();
if (fork.readyState !== "live" || !fork.label || fork.label !== track.label) throw new Error("source");
fork.stop();
other.stop();
if (track.clone().readyState !== "ended") throw new Error("released source");

let failures = "";
for (const rate of [-1, NaN, Infinity]) {
    try { canvas.captureStream(rate); } catch (e) { failures += (e as Error).name + " "; }
}
let order = "";
try {
    new MediaRecorder(stream, {
        get videoBitsPerSecond() { order += "V"; return 3000; },
        get audioBitsPerSecond() { order += "A"; return 1200; },
        get mimeType() { order += "M"; return "video/x-unsupported"; },
    });
} catch (e) { failures += (e as Error).name + " "; }
try { new MediaRecorder(stream); } catch (e) { failures += (e as Error).name; }
if (order !== "AMV" || failures !== "NotSupportedError TypeError TypeError NotSupportedError NotSupportedError")
    throw new Error(order + failures);
globalThis.close();`,
        { fileName: "capture.ts" },
    );
    assert.ok(manifest.features.includes("platform:media-stream"));
    assert.ok(
        !manifest.features.some((feature) => feature.startsWith("audio:")),
    );
    runWindowUi(t, "ui-media-stream", cpp);
});

test("media support queries need neither a Window nor an encoder", (t) => {
    const { cpp, manifest } = compileIrSource(
        `function unused() { return new MediaStream(); }
console.log(MediaRecorder.isTypeSupported("video/mp4"));`,
        { fileName: "media-support.ts" },
    );
    assert.deepEqual(manifest.features, ["core", "platform:media-stream"]);
    assert.doesNotMatch(cpp, /run_window_application|ir_media_stream.hpp/);
    if (!native) return t.skip("Native compiler unavailable.");
    runGeneratedProgram(native, "ir-browser/media-support", cpp, {
        flags: OBSERVE_CONSOLE_FLAGS,
        expectedOutput: "false\n",
    });
});

test("a standalone MediaStream starts inactive without an audio graph", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const empty = new MediaStream();
console.log(empty.active, empty.getTracks().length);
globalThis.close();`,
        { fileName: "empty-stream.ts" },
    );
    assert.ok(manifest.features.includes("platform:media-stream"));
    assert.ok(!manifest.features.includes("audio:engine"));
    if (!native) return t.skip("Native compiler unavailable.");
    runGeneratedProgram(
        native,
        "ir-browser/empty-stream",
        cpp + headlessRealmHost({ timeoutMs: 2000 }),
        {
            flags: ["/DBBLITE_WORKERS=1", ...OBSERVE_CONSOLE_FLAGS],
            expectedOutput: "false 0\n",
            timeoutMs: 5000,
        },
    );
});

test("cloneNode copies the authored node and insertAdjacentElement places the detached clone", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const row = document.createElement("div");
row.appendChild(document.createElement("span"));
const shallow = row.cloneNode() as Element;
const deep = row.cloneNode(true) as Element;
console.log(row.insertAdjacentElement("afterend", shallow) === null);
document.body.appendChild(row);
row.insertAdjacentElement("afterend", deep);`,
        { fileName: "copy.ts" },
    );
    assert.match(cpp, /ui_clone_node\([^;]+, false\)/);
    assert.match(cpp, /ui_clone_node\([^;]+, true\)/);
    assert.match(cpp, /optional_engine\(bbl::ui_insert_adjacent_element\(/);
    buildIrNative(t, "ir-browser-native/copy", cpp, manifest.features, {
        flags: HEADLESS_REALM_FLAGS,
    });
    runRmlUiFixture(t, "ui-clone-node");
});

test("SVG fragments retain child nodes and package every image alternative", (t) => {
    const dir = resolve("artifacts/ui-svg-image");
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const [name, color] of [
        ["red", 0xff0000ff],
        ["green", 0x00ff00ff],
        ["sand", 0xdfbe61ff],
        ["leaf", 0x00ff00ff],
    ] as const) {
        const image = new PNG({ width: 2, height: 2 });
        for (let i = 0; i < 4; i++) image.data.writeUInt32BE(color, i * 4);
        writeFileSync(
            join(dir, "assets", name + ".png"),
            PNG.sync.write(image),
        );
    }
    const stripes = new PNG({ width: 64, height: 64 });
    for (let y = 0; y < stripes.height; y++)
        for (let x = 0; x < stripes.width; x++)
            stripes.data.writeUInt32BE(
                Math.floor(x / 4) % 2 ? 0x00ff00ff : 0xff0000ff,
                4 * (y * stripes.width + x),
            );
    writeFileSync(join(dir, "assets", "stripes.png"), PNG.sync.write(stripes));
    const { cpp, manifest } = compileIrSource(
        `const host = document.createElement('div');
host.style.cssText='position:absolute;left:0;top:0;width:40px;height:40px';
host.innerHTML='<svg viewBox="0 0 40 40" width="40" height="40">' +
    '<image href="assets/red.png" x="10" y="5" width="20" height="10" preserveAspectRatio="none"/>' +
    '<image href="assets/green.png" x="10" y="20" width="20" height="10"/>' +
    '<rect x="0" y="32" width="5" height="5" fill="#0000ff"/></svg>';
document.body.appendChild(host);
const retained = document.createElement("div");
retained.style.cssText="position:absolute;left:100px;top:0;width:40px;height:40px";
const icon: Element = document.createElementNS("http://www.w3.org/2000/svg","svg");
icon.setAttribute("viewBox", "0 0 40 40");
icon.setAttribute("width", "40");
icon.setAttribute("height", "40");
icon.setAttribute("stroke", "#0000ff");
icon.setAttribute("stroke-width", "4");
const source = performance.now() < 0 ? "assets/sand.png" : "assets/leaf.png";
icon.innerHTML = \`<image href="\${source}" x="10" y="5" width="20" height="10" preserveAspectRatio="none"/>\` +
    '<line x1="0" y1="34" x2="40" y2="34"/>';
retained.appendChild(icon);
document.body.appendChild(retained);
if (icon.childNodes.length !== 2 || (icon.lastChild as Element).getAttribute("y2") !== "34") throw new Error("children");
const list = document.createElement("div");
list.innerHTML = "before<span>inside</span>";
if (list.childNodes.length !== 2 || list.children.length !== 1 ||
    list.childNodes[1] !== list.children[0]) throw new Error("markup collections");
const other = document.createElement("div");
other.innerHTML = "before<span>inside</span>";
const choice = performance.now() < 0 ? "children" : "childNodes";
if (other[choice].length !== 2) throw new Error("computed collection");
list.textContent = "prefix";
if (list.childNodes.length !== 1 || list.children.length !== 0) throw new Error("text node");
const tail = document.createElement("span");
list.appendChild(tail);
const keys: ("children" | "childNodes")[] = ["children", "childNodes"];
for (let i = 0; i < keys.length; i++) {
    const snapshot = list[keys[i]];
    if (snapshot.length !== i + 1 || snapshot[i] !== tail) throw new Error("child collections");
}
const style = document.createElement("style");
style.textContent = ".filtered image { filter: drop-shadow(10px 0 #0000ff) drop-shadow(0 10px #00ff00); }" +
    ".outside { filter: drop-shadow(6px 0 #00ff00); }";
document.head.appendChild(style);
const filtered = document.createElementNS("http://www.w3.org/2000/svg", "svg");
filtered.setAttribute("class", "filtered");
filtered.setAttribute("style", "position:absolute;left:160px;top:0;width:32px;height:32px");
filtered.setAttribute("viewBox", "0 0 32 32");
filtered.innerHTML = '<image id="effect-source" href="assets/red.png" x="10" y="10" width="6" height="6"/>' +
    '<rect x="10" y="26" width="6" height="5" fill="#ff0000"/>' +
    '<rect x="13" y="21" width="3" height="3" fill="#ff0000"/>' +
    '<rect class="outside" x="-5" y="2" width="4" height="4" fill="#ff0000"/>';
document.body.appendChild(filtered);
globalThis.close();`,
        { fileName: join(dir, "entry.ts") },
    );
    assert.ok(manifest.features.includes("ui:svg-image"));
    assert.deepEqual(manifest.assets.map((asset) => asset.output).sort(), [
        "assets/green.png",
        "assets/leaf.png",
        "assets/red.png",
        "assets/sand.png",
    ]);
    assert.match(cpp, /ui_set_inner_html\(/);
    const macros = {
        BBLITE_WORKERS: 1,
        BBLITE_HAS_DOM_INPUT: 1,
        BBLITE_OFFSCREEN_SURFACES: 1,
        BBLITE_UI_INLINE_SVG: 1,
        BBLITE_UI_SVG_IMAGES: 1,
    } as const;
    runWindowUi(t, "ui-svg-image", cpp, macros);
    runRmlUiFixture(t, "ui-svg-image", { macros, imageDecoder: true });
});

test("CSS math resolves after variable substitution and follows viewport changes", (t) => {
    const { cpp } = compileIrSource(
        `const sheet = document.createElement("style");
    sheet.textContent = \`
        body { --scale: 1.25; --vw: calc(1vw / var(--scale)); --unit: 1vh; }
        .bar { height: 4px; width: calc(var(--n) * 10px); }
        .viewport { height: calc(20 * var(--unit)); width: min(300px, calc(50 * var(--vw))); margin: calc(10 * var(--vw)); }
        .inset { width: 20px; height: 10px; padding: var(--gap); }
        .night { width: 4px; height: 4px; opacity: calc(1 - var(--night) * 0.5); color: rgba(10, 20, 30, calc(var(--night) * 0.5)); }
        .key { width: 4px; height: 4px; opacity: 0; transition: opacity 100ms linear; transition-delay: calc(var(--i, 0) * 18ms); }
        .key.on { opacity: 1; }
        .pull { --pad: 6px; height: 4px; margin-left: calc(var(--pad) * 2); margin-right: calc(0px - var(--pad)); padding-right: calc(10px + var(--pad)); padding-left: calc(2px - var(--pad)); }
    \`;
    document.head.appendChild(sheet);
    const make = (id: string): HTMLDivElement => {
        const element = document.createElement("div");
        element.id = id;
        element.className = id;
        document.body.appendChild(element);
        return element;
    };
    const bar = make("bar");
    bar.style.setProperty("--n", "3");
    make("viewport");
    make("inset").style.setProperty("--gap", "7px");
    const night = make("night");
    night.style.setProperty("--night", "0.6");
    const key = make("key");
    key.style.setProperty("--i", String(2));
    make("pull");
    globalThis.close();`,
        { fileName: "variables.ts" },
    );
    runWindowUi(t, "ui-variable-math", cpp);
});

test("math over var() with unresolvable units refuses at generation", () => {
    const prefix = `const panel = document.createElement("div");`;
    for (const [declaration, unit] of [
        ["width: calc(var(--x) * 2em)", /'em'/],
        [
            "letter-spacing: calc(100% - var(--x))",
            /a percentage outside a layout length/,
        ],
        ["--size: min(4ch, var(--x))", /'ch'/],
    ] as const)
        assert.throws(
            () =>
                compileIrSource(
                    `${prefix}panel.style.cssText = ${JSON.stringify(declaration)};`,
                    { fileName: "variables.ts" },
                ),
            unit,
        );
    assert.doesNotThrow(() =>
        compileIrSource(
            `${prefix}panel.style.cssText = "width: calc(94 * var(--dvh)); height: calc(var(--b2b) * 1dvh); max-width: calc(100% - var(--x)); transform-origin: calc(100% - var(--x)) 0";`,
            { fileName: "variables.ts" },
        ),
    );
});

test("retained markup preserves query identity, listener isolation and operand grouping", (t) => {
    const { cpp } = compileIrSource(
        `function choices(id: string, reverse: boolean) {
    const panel = document.createElement("div");
    panel.id = id;
    panel.innerHTML = reverse
        ? '<button class="choice go">Go</button><button class="choice cancel">Cancel</button>'
        : '<button class="choice cancel">Cancel</button><button class="choice go">Go</button>';
    document.body.appendChild(panel);
    const all = panel.querySelectorAll(".choice");
    const go = panel.querySelector(".go") as HTMLElement;
    const cancel = panel.querySelector(".cancel") as HTMLElement;
    if (all.length !== 2 || go !== all[reverse ? 0 : 1] || go !== panel.querySelector(".go"))
        throw new Error("markup order or identity");
    go.className = "choice cancel";
    cancel.className = "choice go";
    if (panel.querySelector(".go") !== cancel || panel.querySelectorAll(".go").length !== 1)
        throw new Error("stale markup class query");
}
choices("forward", false);
choices("reverse", true);
function sums(a: number, b: number) {
    const box = document.createElement("div");
    box.id = "sums";
    box.style.cssText = "width:" + (a + b) + "px;height:" + (a + b + 1) + "px";
    box.innerHTML = "<span>" + (a + b) + ":" + a + b + \`:\${a++ + b}:\${a}</span>\`;
    document.body.appendChild(box);
}
sums(12, 3);
function presence(stored: boolean) {
    const early = document.createElement("div");
    if (early.querySelector(".late") !== null) throw new Error("markup found before its store");
    early.innerHTML = '<b class="late">late</b>';
    const cleared = document.createElement("div");
    cleared.innerHTML = '<b class="gone">gone</b>';
    cleared.innerHTML = "";
    if (cleared.querySelector(".gone") !== null || cleared.querySelectorAll(".gone").length !== 0)
        throw new Error("cleared markup found");
    const chosen = document.createElement("div");
    if (stored) chosen.innerHTML = '<b class="some">some</b>';
    const found = chosen.querySelector(".some");
    if ((found !== null) !== stored || chosen.querySelector(".none") !== null)
        throw new Error("conditional markup");
    if (found) {
        found.className = "none";
        if (chosen.querySelector(".none") !== found) throw new Error("changed class");
    }
}
presence(false);
presence(true);
globalThis.close();`,
        { fileName: "choices.ts" },
    );
    assert.match(cpp, /ui_query_markup_first\(/);
    assert.match(cpp, /ui_query_markup_all\(/);
    runWindowUi(t, "ui-markup-values", cpp);
});

test("a static markup query refuses a root with two innerHTML assignments", () => {
    assert.throws(
        () =>
            compileIrSource(
                `const panel = document.createElement("div");
panel.innerHTML = '<span class="old"></span>';
panel.innerHTML = '<span class="new"></span>';
panel.querySelector(".old");`,
                { fileName: "replaced.ts" },
            ),
        (error: unknown) =>
            error instanceof IrRefusal &&
            error.message.endsWith(
                "Retained UI markup queries require innerHTML owned directly by the queried root.",
            ),
    );
});

test("a standalone document keeps identity and exposes later title changes without DOM input", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const page = document;
document.title = "Updated";
console.log(page === document, page.title, document.title.length);
document.title += "!";
console.log(document.title);`,
        { fileName: "document-value.ts" },
    );
    assert.ok(!manifest.features.includes("ui:rml"));
    assert.ok(!manifest.features.includes("input:dom"));
    return t.test("runs natively", { skip: !native }, () => {
        runGeneratedProgram(native!, "ir-browser/document-value", cpp, {
            expectedOutput: "true Updated 7\nUpdated!\n",
            flags: OBSERVE_CONSOLE_FLAGS,
        });
    });
});

test("a forwarded Window listener reaches a realm independently of earlier uses", () => {
    const hook = "(window as Window & {sample?: number}).sample = 5;";
    const listener = `function attach(options: { target: EventTarget }) {
    options.target.addEventListener("resize", () => {});
}
attach({ target: window });`;
    assert.throws(
        () =>
            compileIrSource(
                "function wrong(t: Window) { return t.screen; } wrong(window);",
                { fileName: "forwarded-window-property.ts" },
            ),
        /library property read on a forwarded Window/,
    );
    for (const prefix of ["", hook]) {
        for (const body of [
            listener,
            listener + hook,
            listener.replace(
                "EventTarget",
                "Pick<EventTarget, 'addEventListener'>",
            ),
        ]) {
            const { cpp, manifest } = compileIrSource(prefix + body, {
                fileName: "forwarded-target.ts",
            });
            assert.ok(manifest.features.includes("input:dom"));
            assert.ok(manifest.features.includes("platform:window"));
            assert.match(cpp, /bbl::ir::window_object\(\)/);
        }
        for (const value of [
            "Object.keys(window);",
            "function take(value: object) { return value; } take(window);",
        ])
            assert.throws(
                () =>
                    compileIrSource(prefix + value, {
                        fileName: "unknown-window-use.ts",
                    }),
                /The Window .* read as a value other than an identity comparison/,
            );
    }
});

test("custom dispatch alone reaches a Window and declines unknown event names", () => {
    const { cpp, manifest } = compileIrSource(
        'document.dispatchEvent(new CustomEvent("ping"));',
        { fileName: "custom-only.ts" },
    );
    assert.match(cpp, /bbl::pal::run_window_application\(/);
    assert.ok(manifest.features.includes("input:dom"));
    assert.ok(manifest.features.includes("platform:web-objects"));
    const dynamic =
        "document.dispatchEvent(new CustomEvent(String(performance.now())));";
    for (const source of [dynamic, engineProgram(dynamic)])
        assert.throws(
            () => compileIrSource(source, { fileName: "custom-type.ts" }),
            /A dispatched CustomEvent's type is a custom event name generation knows/,
        );
});

test("nested custom events keep their targets, path, detail and cancellation", (t) => {
    const { cpp } = compileIrSource(
        `let calls = 0;
function receiver() { calls++; return document.body; }
const owner = receiver().ownerDocument;
if (calls !== 1 || owner !== document || owner.body !== document.body) throw new Error("owner");
if (document.getElementById("missing") !== null) throw new Error("missing target");
let n = 0;
interface Detail { value: number; self?: Detail; }
const data: Detail = { value: 1 };
data.self = data;
let entered = false;
window.addEventListener("inner", e => {
    if (e.composedPath().length !== 1) throw new Error("window path");
    if (e.target !== window || e.currentTarget !== window || e.composedPath()[0] !== window) throw new Error("window target");
    entered = true;
});
let reads = "";
document.addEventListener("ping", e => {
    n++;
    const custom = e as CustomEvent<typeof data>;
    if (custom.detail !== data || custom.detail.self !== data || custom.detail.value !== 1)
        throw new Error("identity");
    custom.detail.value++;
    if (e.composedPath().length !== 2) throw new Error("path");
    if (e.target !== document || e.currentTarget !== document) throw new Error("document target");
    const path = e.composedPath();
    if (path[0] !== document || path[1] !== window) throw new Error("path identities");
    window.dispatchEvent(new CustomEvent("inner"));
    if (!entered || e.composedPath().length !== 2) throw new Error("nested dispatch");
    e.preventDefault();
    if (!e.defaultPrevented) throw new Error("preventDefault");
});
const init = {
    get detail() { reads += "d"; return data; },
    get cancelable() { reads += "c"; return true; },
    get composed() { reads += "o"; return true; },
    get bubbles() { reads += "b"; return true; },
    get unrelated() { throw new Error("unrelated getter"); }
};
const sent = document.dispatchEvent(new CustomEvent("ping", init));
if (sent || n !== 1 || data.value !== 2 || reads !== "bcod") throw new Error("dispatch: " + reads);
let clicks = 0;
interface Target {
    addEventListener(type: string, listener: (event: Event) => void): void;
    removeEventListener(type: string, listener: (event: Event) => void): void;
}
function install(options: { target: Target }) {
    function listen(event: Event) {
        if (event.currentTarget !== window || event.target !== document.body)
            throw new Error("forwarded target");
        clicks++;
    }
    options.target.addEventListener("click", listen);
    return () => options.target.removeEventListener("click", listen);
}
if (owner.defaultView !== window) throw new Error("default view");
function put(o: Record<string, unknown>) { o.seen = 7; }
const own = window as unknown as Record<string, unknown>;
put(own);
if (own.seen !== 7) throw new Error("forwarded properties");
const remove = install({ target: window });
document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
remove();
document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
if (clicks !== 1) throw new Error("forwarded listener");
function resize(target: EventTarget) { target.addEventListener("resize", () => {}); }
let invalid = 0;
try { resize({} as EventTarget); } catch { invalid++; }
try { install({target: {} as EventTarget}); } catch { invalid++; }
if (invalid !== 2) throw new Error("invalid receiver became a Window listener");
globalThis.close();`,
        { fileName: "custom-dispatch.ts" },
    );
    runWindowUi(t, "ui-custom-dispatch", cpp, {
        BBLITE_HAS_DOM_INPUT: 1,
        BBLITE_WEB_OBJECTS: 1,
    });
});

test("element dispatch delivers the constructed event synchronously, including nested dispatch", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const parent = document.createElement("section");
const child = document.createElement("button");
parent.appendChild(child);
const change = new Event("change", { bubbles: true, cancelable: true });
const key = new KeyboardEvent("keydown", { key: "End", bubbles: true });
const seen = new WeakSet<Event>();
seen.add(change);
let log = "";
child.addEventListener("keydown", e => {
    if (e.key === "End" && !e.isTrusted) log += "K";
});
child.addEventListener("change", e => {
    log += seen.has(e) ? "C" : "L";
    child.dispatchEvent(key);
    e.preventDefault();
});
parent.addEventListener("change", e => {
    if (e === change && e.defaultPrevented && !e.isTrusted) log += "P";
});
if (child.dispatchEvent(change) || !change.defaultPrevented || log !== "CKP")
    throw new Error("Missing synchronous canceled change");
if (!child.dispatchEvent(new Event("change")) || log !== "CKPLK")
    throw new Error("Unexpected bubbling or cancellation");
const pointer = new PointerEvent("pointerdown", { bubbles:true, pointerId: 7, clientX: 24 });
const motion = new PointerEvent("pointermove", { clientX: 57 });
if (motion.getCoalescedEvents().length || pointer.getCoalescedEvents().length)
    throw new Error("Constructed pointer events have no device samples");
child.addEventListener("pointermove", e => {
    if (typeof e.getCoalescedEvents !== "function" || e.getCoalescedEvents().length)
        throw new Error("Dispatch added a device sample to a constructed event");
});
child.dispatchEvent(motion);
const group = [motion, pointer, motion];
let sequenceReads = "";
const grouped = new PointerEvent("pointermove", {
    get clientX() { sequenceReads += "x"; return 18; },
    get coalescedEvents() { sequenceReads += "s"; return group; },
    get pointerId() { sequenceReads += "i"; return 8; },
});
if (sequenceReads !== "xsi") throw new Error("Incorrect event dictionary read order");
group.length = 0;
const samples = grouped.getCoalescedEvents();
if (samples.length !== 3 || samples[0] !== motion || samples[1] !== pointer ||
    samples[2] !== motion || samples === grouped.getCoalescedEvents())
    throw new Error("Explicit samples must preserve order and identity");
samples.length = 0;
if (grouped.getCoalescedEvents().length !== 3)
    throw new Error("The returned list aliases the event's snapshot");
const invalid = new MouseEvent("mousemove");
let refused = false;
try {
    new PointerEvent("pointermove", { coalescedEvents: [invalid as PointerEvent] });
} catch (error) {
    refused = (error as Error).name === "TypeError";
}
if (!refused) throw new Error("Expected rejection of a non-pointer sample");
child.addEventListener("pointerdown", e => {
    if (e.pointerId === 7 && e.clientX === 24) log += "D";
    e.stopPropagation();
});
parent.addEventListener("pointerdown", () => { log += "bad"; });
child.dispatchEvent(pointer);
child.addEventListener("wheel", e => {
    if (e.deltaY === -12) log += "W";
});
child.dispatchEvent(new WheelEvent("wheel", {deltaY:-12}));
if (log !== "CKPLKDW") throw new Error("Incorrect pointer or wheel event");
const init = { relatedTarget: parent, detail: 3, bubbles: true,
    get deltaMode() { throw new Error("MouseEvent read a wheel-only option"); } };
const over = new MouseEvent("mouseover", init);
if (over.relatedTarget !== parent || over.target !== null || over.currentTarget !== null)
    throw new Error("Incorrect targets before dispatch");
parent.addEventListener("mouseover", e => {
    if (e.currentTarget === parent && e.target === child && e.relatedTarget === parent) log += "A";
}, true);
child.addEventListener("mouseover", e => {
    if (e === over && e.currentTarget === child && e.detail === 3) log += "B";
});
child.dispatchEvent(over);
if (log !== "CKPLKDWAB" || over.target !== child || over.currentTarget !== null)
    throw new Error("Incorrect targets after dispatch");
globalThis.close();`,
        { fileName: "dispatch.ts" },
    );
    assert.match(cpp, /bbl::ir::dispatch_event\(/);
    assert.ok(manifest.features.includes("platform:web-objects"));
    assert.ok(manifest.features.includes("input:dom"));
    runWindowUi(t, "ui-event-dispatch", cpp, {
        BBLITE_HAS_DOM_INPUT: 1,
        BBLITE_WEB_OBJECTS: 1,
    });
});

test("a listener's options are read from the native object holding them", (t) => {
    const { cpp } = compileIrSource(
        `interface Target {
    addEventListener(type: string, listener: (event: Event) => void, options?: AddEventListenerOptions): void;
    removeEventListener(type: string, listener: (event: Event) => void, options?: AddEventListenerOptions): void;
}
let log = "";
function listen(target: Target, name: string, signal?: AbortSignal, once = false): () => void {
    const options: AddEventListenerOptions = { capture: true, ...(once ? { once } : {}), ...(signal ? { signal } : {}) };
    const up = (): void => { log += name; };
    target.addEventListener("pointerup", up, options);
    return () => target.removeEventListener("pointerup", up, options);
}
const child = document.createElement("div");
document.body.append(child);
child.addEventListener("pointerup", (event) => { log += "."; event.stopPropagation(); });
const fire = (): void => { child.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); };
const stop = listen(window, "captured");
fire();
stop();
fire();
const controller = new AbortController();
listen(window, "signalled", controller.signal);
fire();
controller.abort();
fire();
listen(window, "once", undefined, true);
fire();
fire();
if (log !== "captured..signalled..once..") throw new Error("Listeners heard " + log);
globalThis.close();`,
        { fileName: "listener-options.ts" },
    );
    runWindowUi(t, "ui-listener-options", cpp, {
        BBLITE_HAS_DOM_INPUT: 1,
        BBLITE_WEB_OBJECTS: 1,
    });
});

function runWindowDisplay(t: TestContext, name: string, cpp: string): void {
    const dir = resolve("artifacts", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "program.hpp"), cpp);
    emitUpstreamGenerated(dir, ["core", "backend:sdl"]);
    runRmlUiFixture(t, name, {
        macros: {
            BBLITE_WORKERS: 1,
            BBLITE_OFFSCREEN_SURFACES: 1,
            BBLITE_HAS_DOM_INPUT: 1,
            BBLITE_HAS_PBR_RENDERER: 0,
            BBLITE_HAS_SDL_GPU: 1,
            BBLITE_HAS_DAWN: 0,
        },
        includeDirectories: [join(dir, "upstream/include")],
    });
}

test("centered flex rules preserve authored display and inherited line boxes", (t) => {
    const { cpp } = compileIrSource(
        `const sheet = document.createElement("style");
sheet.textContent = ".action { display:flex; align-items:center; justify-content:center; height:36px;" +
    "height:auto; padding:0; border:none; font:700 20px/1.1 Consolas; }" +
    ".copy { display:grid; gap:4px; } .note { font:400 12px/1 Consolas; }";
document.body.appendChild(sheet);
const item = document.createElement("button");
item.className = "action";
const copy = document.createElement("span");
copy.className = "copy";
const title = document.createElement("span");
title.textContent = "Title";
const note = document.createElement("span");
note.className = "note";
note.textContent = "Note";
copy.append(title, note);
item.appendChild(copy);
const badge = document.createElement("span");
badge.style.cssText = "display:inline-flex;height:40px;align-items:center;justify-content:center;";
badge.textContent = "Label";
const log = document.createElement("div");
log.id = "log";
document.body.append(item, badge, log);
log.textContent = title.offsetHeight + ":" + note.offsetHeight + ":" + copy.offsetHeight +
    ":" + item.offsetHeight + ":" + getComputedStyle(badge).display;
setTimeout(() => globalThis.close(), 0);`,
        { fileName: "centered-flex.ts" },
    );
    runWindowDisplay(t, "window-centered-flex", cpp);
});

test("forwarded keyboard events expose their flags before deciding the Tab default", (t) => {
    const { cpp } = compileIrSource(
        `const log = document.createElement("div");
log.id = "log";
const first = document.createElement("button");
const next = document.createElement("button");
document.body.append(first, next, log);
first.focus();
const seen = new WeakSet<Event>();
function intercept(e: Event) {
    if (seen.has(e)) return;
    if (e.cancelable) e.preventDefault();
    log.textContent = [e.bubbles, e.cancelable, e.composed, e.defaultPrevented].join(":");
}
function listen(target: EventTarget) {
    for (const name of ["keydown", "pointerdown"])
        target.addEventListener(name, intercept, { capture: true });
}
listen(window);
window.addEventListener("keyup", () => {
    log.textContent = log.textContent + (document.activeElement === first ? ":kept" : ":moved");
    globalThis.close();
});`,
        { fileName: "keyboard-flags.ts" },
    );
    runWindowDisplay(t, "window-keyboard-flags", cpp);
});

test("summary clicks toggle details on the Window realm before the listener reads its state", (t) => {
    const { cpp } = compileIrSource(
        `let trace = "";
const log = document.createElement("div");
log.id = "log";
document.body.append(log);
const details = document.createElement("details");
details.style.cssText = "position:absolute;left:0px;top:0px;width:400px;margin:0;";
const summary = document.createElement("summary");
summary.textContent = "Pose";
summary.style.cssText = "display:block;height:200px;";
const value = document.createElement("output");
value.value = "0.00";
const status = document.createElement("p");
status.hidden = true;
status.textContent = "Unavailable";
details.append(summary, value, status);
document.body.append(details);
let toggles = 0;
const update = (): void => {
    toggles++;
    if (details.open) {
        value.value = \`\${toggles}.00\`;
        status.textContent = \`toggle \${toggles}\`;
        status.hidden = toggles > 1;
        trace += "o" + value.value + (status.hidden ? "h" : "s");
    } else trace += "c";
    log.textContent = trace;
    if (toggles === 3) setTimeout(() => globalThis.close(), 0);
};
details.addEventListener("toggle", update);
document.addEventListener("toggle", () => { trace += "!"; });`,
        { fileName: "disclosure.ts" },
    );
    runWindowDisplay(t, "window-details-toggle", cpp);
});

test("observer callbacks see a published Window layout once per change", (t) => {
    const { cpp } = compileIrSource(
        `const root = document.createElement("section");
document.body.appendChild(root);
let resizes = 0;
let changes = 0;
const Observer = window.ResizeObserver;
const first = new Observer(() => { resizes++; });
const second = new ResizeObserver(() => { resizes++; });
first.observe(root);
second.observe(root);
const mutation = new MutationObserver(() => { changes++; });
mutation.observe(root, { attributes: true });
root.setAttribute("title", "updated");
setTimeout(() => {
    if (resizes !== 2 || changes !== 1) throw new Error("observer delivery");
    first.disconnect();
    second.disconnect();
    mutation.disconnect();
    globalThis.close();
}, 0);`,
        { fileName: "observer.ts" },
    );
    runWindowDisplay(t, "observer-constructor-values", cpp);
});

test("computed box sizing and edges use the native style of the element", (t) => {
    const { cpp } = compileIrSource(
        `const item = document.createElement("div");
const css = getComputedStyle(item);
console.log(css.boxSizing, css.paddingTop, css.paddingBottom, css.borderTopWidth, css.borderBottomWidth, css.transform);`,
        { fileName: "box-edges.ts" },
    );
    for (const [member, property] of [
        ["boxSizing", "box-sizing"],
        ["paddingTop", "padding-top"],
        ["paddingBottom", "padding-bottom"],
        ["borderTopWidth", "border-top-width"],
        ["borderBottomWidth", "border-bottom-width"],
        ["transform", "transform"],
    ]) {
        assert.ok(
            cpp.includes(
                `define_accessor(style, "${member}", reader("${property}")`,
            ),
            member,
        );
    }
    runRmlUiFixture(t, "ui-computed-box-edges");
});

test("computed style reads only the requested properties and retains live getters", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const panel = document.createElement("div");
const style = getComputedStyle(panel);
console.log(style.getPropertyValue("--gap"), style.backgroundColor);
panel.style.backgroundColor = "red";
console.log(style.backgroundColor);`,
        { fileName: "computed-style.ts" },
    );
    assert.match(
        cpp,
        /define_accessor\(style, "backgroundColor", reader\("background-color"\)/,
    );
    assert.doesNotMatch(cpp, /ui_computed_style\([^;]*, "/);
    buildIrNative(
        t,
        "ir-browser-native/computed-style",
        cpp,
        manifest.features,
        {
            flags: HEADLESS_REALM_FLAGS,
        },
    );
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
        /bbl::ir::native_event_reading_listener<bbl::PlatformMouseEvent>\(bbl::js::make_closure\(.+?\), \[\]\(const bbl::PlatformMouseEvent& event\) \{ static const bbl::ir::Shape& shape = bbl::ir::Shape::literal\(\{"clientX", "pointerId", "shiftKey", "preventDefault"\}\);/,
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
        /bbl::ir::native_event_reading_listener<bbl::PlatformKeyboardEvent>\(bbl::js::make_closure\(.+?\), \[\]\(const bbl::PlatformKeyboardEvent& event\) \{ static const bbl::ir::Shape& shape = bbl::ir::Shape::literal\(\{"key", "location", "repeat", "preventDefault"\}\); return bbl::ir::make_object\(shape, \{bbl::ir::Value\(event\.key\), bbl::ir::Value\(static_cast<double>\(event\.location\)\), bbl::ir::Value\(event\.repeat\), bbl::ir::event_method\(event, \+\[\]\(const bbl::PlatformKeyboardEvent& dispatched\) \{ dispatched\.prevent_default\(\); \}\)\}\); \}\)/,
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
        /bbl::ir::native_event_reading_listener<bbl::PlatformTouchEvent>\(bbl::js::make_closure\(.+?\), \[\]\(const bbl::PlatformTouchEvent& event\) \{ static const bbl::ir::Shape& shape = bbl::ir::Shape::literal\(\{"touches", "shiftKey"\}\); return bbl::ir::make_object\(shape, \{\[&\]\(\) \{ static const bbl::ir::Shape& touch_shape = bbl::ir::Shape::literal\(\{"identifier", "clientX", "clientY", "pageX", "pageY", "screenX", "screenY", "force"\}\); bbl::js::Array<bbl::ir::Value> touches; for \(const auto& touch : bbl::dom_touch_list\(event, bbl::DomTouchListKind::Touches\)\) /,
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
    // One another store of the field's name may replace is any function,
    // whatever type the store names its object by: its listener reads the
    // whole event.
    const second =
        '(e) => { e.preventDefault(); console.log("second", e.code); }';
    const keyboardRecord = (program: string): string | undefined =>
        /event_reading_listener<bbl::PlatformKeyboardEvent>\([^\n]*?Shape::literal\(\{([^}]*)\}/.exec(
            compileIrSource(
                engineProgram(
                    `    interface Slot { onKey: (e: KeyboardEvent) => void; }\n${program}`,
                ),
                { fileName: "dom-field-listener.ts" },
            ).cpp,
        )?.[1];
    const reads = (after: string, declared = ""): string | undefined =>
        keyboardRecord(`    class Keys {
        onKey: (e: KeyboardEvent) => void = (e) => { console.log("first", e.key); };
        listen(): void { window.addEventListener("keydown", this.onKey); }
    }
    ${declared}
    const install = (keys: Keys): void => { ${after} };
    const keys = new Keys();
    install(keys);
    keys.listen();`);
    assert.equal(reads("void keys;"), '"key"');
    // Each function the program stores is known: the event has what any reads.
    assert.equal(
        reads(`keys.onKey = ${second};`),
        '"key", "code", "preventDefault"',
    );
    const twin = (type: string): string =>
        `class Twin { onKey: ${type}; more = 1; } void new Twin();`;
    const listener =
        '(e: KeyboardEvent) => void = (e) => { console.log("twin", e.key); }';
    const method =
        '(e: KeyboardEvent): void { e.preventDefault(); console.log("method", e.code); }';
    const short = '(e) => { console.log("short", e.key); }';
    for (const [after, declared] of [
        [`const slot: Slot = keys; slot.onKey = ${second};`],
        [`Object.assign(keys, { onKey: ${second} });`],
        [
            `(keys as unknown as Record<string, unknown>)[["onKey"][0]!] = ${second};`,
        ],
        [`Object.defineProperty(keys, "onKey", { value: ${second} });`],
        [`Object.defineProperties(keys, { onKey: { value: ${second} } });`],
        [`Object.defineProperty(keys, "onKey", { get: () => ${second} });`],
        // Another class: of the same members, wider, or by a cast.
        [
            `const same: Same = keys; same.onKey = ${second};`,
            `class Same { onKey: ${listener}; listen(): void {} } void new Same();`,
        ],
        [
            `const wide: Wide = keys; wide.onKey = ${second};`,
            "class Wide { onKey: ((e: KeyboardEvent) => void) | null = null; } void new Wide();",
        ],
        [
            `const cast = keys as unknown as Twin; cast.onKey = ${second};`,
            twin(listener),
        ],
        // What another class gives the name: a method of its instances or of
        // itself, inherited too, an accessor, a static field.
        ...[
            [`class Other { onKey${method} }`, "new Other()"],
            [
                `class Base { onKey${method} } class Other extends Base {}`,
                "new Other()",
            ],
            [
                `class Other { get onKey(): Slot["onKey"] { return ${second}; } }`,
                "new Other()",
            ],
            [`class Other { static onKey${method} }`, "Other"],
            [`class Other { static onKey = ${second}; }`, "Other"],
            [
                `class Base { static onKey${method} } class Other extends Base {}`,
                "Other",
            ],
        ].map(
            ([declared, other]) =>
                [
                    `const slots: Slot[] = [keys, ${other}]; for (const slot of slots) window.addEventListener("keydown", slot.onKey);`,
                    declared!,
                ] as const,
        ),
        [
            `const other = new Shown(); other.onKey = ${short}; for (const slot of [new Shown(), other]) window.addEventListener("keydown", slot.onKey);`,
            `class Shown { onKey${method} }`,
        ],
        // An object that is no instance runs the method.
        [
            `const other = { onKey: ${second}, listen: keys.listen }; other.listen();`,
        ],
        [
            `const other = { onKey: ${second}, listen(): void {} }; keys.listen.call(other);`,
        ],
    ] as const) {
        const whole = reads(
            after.replaceAll("(e) =>", "(e: KeyboardEvent) =>"),
            declared,
        );
        assert.ok(
            whole?.includes('"code"') && whole.includes('"preventDefault"'),
            `${after}: ${whole}`,
        );
    }
    // A field of the literal each call passes, which a store may change
    // through any name of it.
    const passed = (written: string): string | undefined =>
        keyboardRecord(`    const change = (slot: Slot): void => { slot.onKey = ${second}; };
    const take = (slot: Slot): void => { ${written} window.addEventListener("keydown", slot.onKey); };
    take({ onKey: ${short} });
    change({ onKey: ${short} });`);
    assert.equal(passed(""), '"key"');
    for (const written of [
        `slot.onKey = ${second};`,
        `const other = slot; other.onKey = ${second};`,
        "change(slot);",
        `Object.assign(slot, { onKey: ${second} });`,
        `Object.defineProperty(slot, "onKey", { value: ${second} });`,
        `for (const each of [slot]) each.onKey = ${second};`,
    ])
        assert.match(
            passed(written.replaceAll("(e) =>", "(e: KeyboardEvent) =>")) ?? "",
            /"code".*"preventDefault"/,
            written,
        );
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
            "SDL finger events report no contact geometry or stylus state, so Touch.radiusX is not lowered.",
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
    label.outerHTML = "<span>x</span>";`),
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
                "A store to the DOM property outerHTML of an element is not spelled yet.",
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

test("reads an element's layout extents, a created canvas's client box its UI rect", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const panel = document.createElement("div");
    const pad = document.createElement("canvas");
    console.log(panel.offsetWidth, panel.clientHeight, pad.clientWidth, panel.getBoundingClientRect().width);`),
        { fileName: "dom-layout-extents.ts" },
    );
    for (const pattern of [
        /bbl::ir::dom_rect_of_box\(bbl::ui_get_client_rect\(\w+, \w+_panel\)\)/,
        /std::round\(bbl::ui_get_client_rect\([^;]*panel[^;]*\)\.unzoomed\(\)\.offset_width\)/,
        /std::round\(bbl::ui_get_client_rect\([^;]*panel[^;]*\)\.unzoomed\(\)\.height\)/,
        /std::round\(bbl::ui_get_client_rect\([^;]*pad[^;]*\)\.unzoomed\(\)\.width\)/,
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

test("positioned overflow reaches Window scroll extents and clamps offsets after inset changes", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const box = document.createElement("div");
box.style.cssText = "position:absolute;left:0;top:0;width:40px;height:20px;overflow:hidden";
const inner = document.createElement("div");
inner.style.cssText = "width:10px;height:50px";
box.appendChild(inner);
const fit = document.createElement("div");
fit.style.cssText = "position:absolute;left:100px;top:0;width:40px;height:30px";
const viewport = document.createElement("div");
viewport.style.cssText = "position:absolute;left:150px;top:0;width:120px;height:76px;overflow:hidden";
const tile = document.createElement("div");
tile.style.cssText = "position:absolute;left:160px;top:400px;width:24px;height:26px";
viewport.append(tile);
document.body.append(box, fit, viewport);
box.id = "box";
fit.id = "fit";
tile.id = "tile";
viewport.id = "viewport";
void [box.scrollWidth, box.scrollHeight, fit.scrollHeight, viewport.scrollWidth, viewport.scrollHeight];
viewport.scrollLeft = 500;
viewport.scrollTop = 500;
globalThis.close();`,
        { fileName: "dom-scroll-extent.ts" },
    );
    for (const field of ["scroll_width", "scroll_height"])
        assert.ok(cpp.includes(`.unzoomed().${field}`));
    assert.ok(!manifest.features.includes("input:dom"));
    runWindowUi(t, "dom-scroll-extent", cpp);
});

test("optional element scrolling reaches the document without enabling input", () => {
    const body = `function scroll(node: HTMLElement | null) { node?.scrollIntoView?.({ block: "end" }); }
scroll(null);`;
    for (const source of [body, engineProgram(body)]) {
        const { cpp, manifest } = compileIrSource(source, {
            fileName: "optional-scroll.ts",
        });
        assert.ok(manifest.features.includes("ui:rml"));
        assert.ok(!manifest.features.includes("input:dom"));
        assert.match(cpp, /bbl::ir::scroll_into_view\(/);
    }
});

test("sibling changes, scroll options, event paths and Tab order run in a live Window", (t) => {
    const { cpp } = compileIrSource(
        `const log = document.createElement("div");
log.id = "log";
document.body.appendChild(log);
let steps = "";
function record(value: string): void { steps += value; log.textContent = steps; }
function item(id: string): HTMLElement {
    const node = document.createElement("span");
    node.id = id;
    return node;
}
const list = document.createElement("div");
list.id = "list";
document.body.appendChild(list);
const a = item("a"), b = item("b"), c = item("c"), x = item("x");
list.append(a, b, c);
b.replaceWith(x);
x.replaceWith(c, x);
const kept = item("kept");
list.append(kept);
const detached = item("detached");
detached.replaceWith(kept);
record(kept.parentElement === list ? "R" : "r");
a.insertAdjacentElement("beforebegin", item("d"));
const e = item("e");
record(a.insertAdjacentElement("afterend", e) === e ? "A" : "a");
list.insertAdjacentElement("afterBegin", item("f"));
list.insertAdjacentElement("beforeend", item("g"));
a.before(item("p"), item("q"));
kept.after(item("y"), x);
const loose = item("loose");
loose.after(item("z"));
const orphan = item("orphan");
record(orphan.insertAdjacentElement("afterend", item("h")) === null ? "N" : "n");
try { a.insertAdjacentElement("middle", item("i")); } catch { record("S"); }
try { list.insertAdjacentElement("afterbegin", list); } catch { record("H"); }
const text = item("text");
const marker = item("marker");
text.appendChild(marker);
marker.before("A", "B");
marker.after("C");
if (text.textContent !== "ABC") throw new Error("sibling text");
const first = document.createElement("button");
first.id = "first";
first.textContent = "1";
const panel = document.createElement("div");
panel.id = "panel";
panel.textContent = "2";
const skipped = document.createElement("button");
skipped.id = "skipped";
skipped.textContent = "3";
const last = document.createElement("div");
last.id = "last";
last.textContent = "4";
document.body.append(first, panel, skipped, last);
record(first.tabIndex === 0 && panel.tabIndex === -1 ? "D" : "d");
panel.tabIndex = 0;
skipped.tabIndex = 4294967295;
record(skipped.tabIndex === -1 && skipped.getAttribute("tabindex") === "-1" ? "W" : "w");
let order = "";
function selected(): HTMLElement { order += "r"; return last; }
function index(): number { order += "v"; return 0; }
selected().tabIndex = index();
// Positive tab order is explicitly unsupported by the native focus model.
try { last.tabIndex = steps.length; } catch { record("Q"); }
record(order === "rv" && last.getAttribute("tabindex") === "0" ? "O" : "o");
window.addEventListener("keydown", (event) => {
    if (event.key === "Tab") record(event.composedPath().includes(panel) ? "P" : "p");
}, { capture: true });
first.focus();
const scroller = document.createElement("div");
scroller.id = "scroller";
scroller.style.cssText = "position:absolute;left:300px;top:0;width:100px;height:40px;overflow-y:scroll;";
const rows: HTMLElement[] = [];
for (const id of ["row0", "row1", "row2", "row3", "row4"]) {
    const row = document.createElement("div");
    row.id = id;
    row.style.cssText = "height:30px;";
    scroller.append(row);
    rows.push(row);
}
document.body.append(scroller);
let reads = "";
function target(): HTMLElement { reads += "r"; return rows[1]!; }
function options() {
    reads += "a";
    return {
        get inline(): ScrollLogicalPosition { reads += "i"; return "end"; },
        get container(): string { reads += "c"; return "nearest"; },
        get block(): ScrollLogicalPosition { reads += "b"; return "center"; },
        get behavior(): ScrollBehavior { reads += "h"; return "instant"; },
    };
}
target().scrollIntoView(options());
if (reads !== "rahbci") throw new Error("scroll options: " + reads);
rows[0]!.scrollIntoView();
rows[1]!.scrollIntoView(false);
function absent(node: HTMLElement | null): void { node?.scrollIntoView?.(options()); }
absent(null);
if (reads !== "rahbci") throw new Error("evaluated skipped argument");
function motion(): boolean { return steps.length < 0; }
rows[2]!.scrollIntoView?.({ block: "center", behavior: motion() ? "smooth" : "auto" });
rows[3]!.scrollIntoView({ block: "end" });
log.scrollIntoView(false);
function bad(): ScrollLogicalPosition { return (steps.length > 0 ? "middle" : "start") as ScrollLogicalPosition; }
try { rows[0]!.scrollIntoView({ inline: bad() }); } catch { record("T"); }
document.addEventListener("ping", (event) => record(event.composedPath().length === 2 ? "C" : "c"));
if (!document.dispatchEvent(new CustomEvent("ping"))) throw new Error("uncanceled event");
first.addEventListener("click", (event) => record(event.composedPath().includes(first) ? "M" : "m"));
first.dispatchEvent(new MouseEvent("click", { bubbles: true }));`,
        { fileName: "dom-element-order.ts" },
    );
    runWindowUi(t, "dom-element-order", cpp, {
        BBLITE_HAS_DOM_INPUT: 1,
        BBLITE_WEB_OBJECTS: 1,
    });
});

test("Window controls reflect IDL keywords, form state and scroll offsets", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const log = document.createElement("div");
log.id = "log";
document.body.append(log);
let order = "";
function record(value: string): void { order += value; log.textContent = order; }
const sheet = document.createElement("style");
sheet.textContent = ".box{width:100px;height:100px;overflow:auto}.tall{width:300px;height:400px}";
document.head.appendChild(sheet);
// draggable: images (and links with an href) drag by default.
const img = document.createElement("img");
record(img.draggable ? "1" : "x");
img.alt = "";
img.draggable = false;
record(img.draggable || img.alt !== "" ? "x" : "2");
const link = document.createElement("a");
const plain = document.createElement("div");
record(!link.draggable && !plain.draggable ? "3" : "x");
// maxLength: -1 when absent; a negative write throws IndexSizeError.
const name = document.createElement("input");
name.id = "name";
record(String(name.maxLength));
name.maxLength = 5;
try { name.maxLength = -1; } catch { record("M"); }
record(String(name.maxLength));
name.placeholder = "Name";
name.autocomplete = "off";
name.pattern = "[a-z]+";
record(name.placeholder + name.pattern + (name.getAttribute("autocomplete") ?? ""));
// inputMode is limited to its keywords.
record(name.inputMode === "" ? "i" : "x");
name.inputMode = "NUMERIC";
record(name.inputMode);
name.setAttribute("inputmode", "bogus");
record(name.inputMode === "" ? "b" : "x");
name.inputMode = "numeric";
// spellcheck inherits; the document default checks.
const field = document.createElement("div");
record(field.spellcheck ? "d" : "x");
field.spellcheck = false;
field.append(name);
record(name.spellcheck ? "x" : "c");
name.spellcheck = true;
record(name.spellcheck ? "C" : "x");
name.spellcheck = false;
const check = document.createElement("input");
check.type = "checkbox";
check.id = "check";
const label = document.createElement("label");
label.id = "label";
label.htmlFor = "check";
label.textContent = "Toggle";
record(label.htmlFor);
// type is limited to its element's keywords; a missing or invalid
// value is the default state's.
const typed = document.createElement("input");
record(typed.type + check.type);
typed.type = "range";
record(typed.type);
const send = document.createElement("button");
record(send.type);
send.type = "button";
record(send.type);
function keyword(control: HTMLInputElement | HTMLButtonElement, key: "type" | "inputMode"): string {
    return control[key];
}
send.setAttribute("TYPE", "RESET");
if (keyword(send, "type") !== "reset" || send.getAttribute("type") !== "RESET")
    throw new Error("button type");
if (keyword(name, "inputMode") !== "numeric" || keyword(check, "type") !== "checkbox")
    throw new Error("computed keyword");
send.setAttribute("type", "bogus");
record(send.type);
const box = document.createElement("div");
box.id = "box";
box.className = "box";
const tall = document.createElement("div");
tall.className = "tall";
box.append(tall);
document.body.append(img, link, plain, field, check, label, box);
box.scrollTop = 50;
box.scrollLeft = 1000;
globalThis.close();`,
        { fileName: "ui-idl-attributes.ts" },
    );
    assert.ok(manifest.features.includes("ui:rml"));
    assert.ok(!manifest.features.includes("input:dom"));
    runWindowUi(t, "ui-idl-attributes", cpp);
});

test("setting a button type does not admit projected input or unknown control types", () => {
    for (const receiver of [
        'document.createElement("input")',
        'document.createElement("div")',
        "document.body",
    ]) {
        const statement = `${receiver}.setAttribute("type", "file");`;
        for (const source of [statement, engineProgram(statement)])
            assert.throws(
                () =>
                    compileIrSource(source, { fileName: "projected-type.ts" }),
                /The attribute 'type', which lowers by what is known of the element/,
            );
    }
});

test("a boxed stylesheet stays live across suspension", (t) => {
    const { cpp, manifest } = compileIrSource(
        `async function install(css: string, refresh: boolean) {
    let sheet = document.getElementById("sheet") as HTMLStyleElement | null;
    if (!sheet) {
        sheet = document.createElement("style");
        sheet.textContent = css;
    }
    await Promise.resolve();
    if (refresh) sheet.innerText = css;
}
install(".a{color:red}", true);
install(".b{color:blue}", false);`,
        { fileName: "async-styles.ts" },
    );
    assert.equal(cpp.match(/bbl::ui_set_text\(/g)?.length, 1);
    assert.match(
        cpp,
        /\[\]\(const std::optional<bbl::UiElementRef>& bbl_target,.*const auto bbl_style_el = bbl::ir::present_optional\(bbl_target,/,
    );
    assert.match(
        cpp,
        /bbl_sheet_0\(\w+_sheet, \w+_css, "[^"]+"\);[\s\S]*co_await[\s\S]*bbl_sheet_0\(\w+_sheet, \w+_css, "[^"]+"\);/,
    );
    buildIrNative(t, "ir-browser-native/async-styles", cpp, manifest.features, {
        flags: HEADLESS_REALM_FLAGS,
    });
});

test("dynamic stylesheet writes share code, not targets or applications", (t) => {
    const source = `let calls = 0;
function choose() { return ++calls === 1; }
function apply(css: string, side: boolean) {
    const first = document.createElement("style");
    const second = document.createElement("style");
    if (side) {
        first.textContent = css;
    } else {
        second.textContent = css;
    }
    first.textContent = choose() ? ".a{color:red}.c{color:green}" : ".b{color:blue}";
}
apply(".a{color:red}.c{color:green}", true);
apply(".b{color:blue}", false);
console.log(calls);
globalThis.close();`;
    const { cpp } = compileIrSource(source, { fileName: "styles.ts" });
    assert.throws(
        () =>
            compileIrSource(source + "\napply(String(calls), true);", {
                fileName: "styles.ts",
            }),
        /A <style> element's text is a sheet generation knows here/,
    );
    assert.equal(cpp.match(/bbl::ui_clear_style_rules\(/g)?.length, 2);
    assert.equal(cpp.match(/bbl::ui_add_class_style\(/g)?.length, 3);
    assert.equal(cpp.match(/bbl::ui_set_text\(/g)?.length, 1);
    return t.test(
        "applies every rule in order at each write",
        { skip: !native },
        () => {
            const host =
                headlessRealmHost({ timeoutMs: 2000 }) +
                `
namespace bbl {
UiElementRef ui_create_element(Engine&, std::string_view) {
    static std::uint32_t id = 0;
    return UiElementRef{UiElementHandle{++id, 1}};
}
void ui_clear_style_rules(Engine&, UiElementHandle h) { std::cout << h.value << ":"; }
void ui_add_class_style(Engine&, UiElementHandle h, std::string name, std::string) {
    std::cout << h.value << name;
}
void ui_set_text(Engine&, UiElementHandle h, std::string text) {
    std::cout << h.value << text << "\\n";
}
}
`;
            const output = runGeneratedProgram(
                native!,
                "ir-browser/styles",
                cpp + host,
                {
                    flags: ["/DBBLITE_WORKERS=1", ...OBSERVE_CONSOLE_FLAGS],
                    timeoutMs: 5000,
                },
            );
            assert.deepEqual(output.trim().split(/\r?\n/), [
                "1:1a1c1.a{color:red}.c{color:green}",
                "1:1a1c1.a{color:red}.c{color:green}",
                "4:4b4.b{color:blue}",
                "3:3b3.b{color:blue}",
                "2",
            ]);
        },
    );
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
        // The sheet's element is read once for its rules and its text.
        /\{ const auto bbl_style_el = \w+sheet[^;]*; bbl::ui_clear_style_rules\([\w:]+\(\), bbl_style_el\); bbl::ui_add_class_style\([\w:]+\(\), bbl_style_el, "toggle", "color:#102030;"\);/,
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\), "click", listener_id, bbl::js::make_closure\(.+?\), false, false, /,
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
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\), "click", bbl::ir::listener_identity\(listener\), /,
    );
    assert.match(
        named.cpp,
        /bbl::off_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\), "click", bbl::ir::listener_identity\(listener\), false\)/,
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
    // An element inserted that the program may not know still queries the retained tree at run time.
    assert.match(
        compileIrSource(
            swatches(
                "\n    adopt(other: HTMLElement): void { this.root?.appendChild(other); }",
            ),
            { fileName: "dom-query-retained.ts" },
        ).cpp,
        /bbl::ir::array_for_each\(bbl::ir::engine_array\(bbl::ui_query_elements\(/,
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
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\), "blur", /,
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
        /bbl::on_dom_pointer\([\w:]+\(\), bbl::DomEventTarget::node\(element\), "wheel", bbl::ir::listener_identity\(listener\), bbl::ir::event_listener<.+?>\(listener\), false, true, true\)/,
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

test("passes font shorthands intact to the same parser as live declarations", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const sheet = document.createElement("style");
    sheet.textContent = ".key{font:700 10.5px/1.2 var(--face);}";
    const item = document.createElement("div");
    item.setAttribute("style", "font:italic 11px/1.5 monospace;");
    document.body.appendChild(item);`),
        { fileName: "font-shorthand.ts" },
    );
    assert.match(
        cpp,
        /ui_add_class_style\(.*font:700 10\.5px\/1\.2 var\(--face\)/,
    );
    assert.match(
        cpp,
        /ui_set_attribute\(.*"style", "font:italic 11px\/1\.5 monospace/,
    );
});

test("stores a value's ToString to an element's DOMString property", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const label = document.createElement("span");
    const parts: (string | number)[] = ["a", 2];
    label.className = parts[1]!;`),
        { fileName: "dom-tostring.ts" },
    );
    assert.match(cpp, /bbl::ir::variant_to_string\(/);
});

test("DOM assignments snapshot the receiver and return the unconverted RHS", (t) => {
    const { cpp } = compileIrSource(
        `const first = document.createElement("span");
const second = document.createElement("span");
let target = first;
let reads = 0;
const names: Record<string, string> = { present: "ready" };
function choose() {
    target = second;
    return names[++reads === 1 ? "present" : "missing"];
}
const update = () => (target.textContent = choose());
if (update() !== "ready" || first.textContent !== "ready" || second.textContent !== "")
    throw new Error("text written to the wrong receiver");
second.textContent = "previous";
if (update() !== undefined || second.textContent !== "" || Number(reads) !== 2)
    throw new Error("missing text was converted before observing the assignment");
document.body.appendChild(second);
const writeHtml = () => (second.innerHTML = choose());
if (writeHtml() !== undefined || second.textContent !== "undefined" || Number(reads) !== 3)
    throw new Error("HTML conversion changed the assignment result");
const setName = () => (second.className = choose());
if (setName() !== undefined || second.className !== "undefined" || Number(reads) !== 4)
    throw new Error("attribute conversion changed the assignment result");
if (document.body.querySelector("span") !== second) throw new Error("missing element");
target = first;
function swap() { target = second; return "written"; }
target.textContent = swap();
if (first.textContent !== "written" || second.textContent !== "undefined")
    throw new Error("statement wrote to the wrong receiver");
target = first;
const result = (target.textContent = swap());
if (result !== "written" || second.textContent !== "undefined")
    throw new Error("string assignment wrote to the wrong receiver");
globalThis.close();`,
        { fileName: "text-result.ts" },
    );
    assert.match(cpp, /bbl::ui_set_text\([^;]*bbl::ir::nullable_dom_string\(/);
    runWindowUi(t, "ui-text-result", cpp);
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
            'box.style.columnCount = "2";',
            "The style property column-count is outside the reviewed retained-UI surface.",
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
        /bbl::ir::found_text\(bbl::ui_dataset_value\(\w+, \w+card, "data-player-name"\)\)/,
    ])
        assert.match(cpp, pattern);
});

test("unboxes an element held in an optional or dynamic place, checked, for an element operation", () => {
    const optional = compileIrSource(
        engineProgram(`    let current: HTMLElement | null = null;
    current = document.createElement("div");
    current.setAttribute("data-x", "1");`),
        { fileName: "dom-optional.ts" },
    );
    assert.match(
        optional.cpp,
        /std::optional<bbl::UiElementRef> \w+current = std::optional<bbl::UiElementRef>\(\);/,
    );
    assert.match(
        optional.cpp,
        /bbl::ui_set_attribute\(\w+, bbl::ir::present_optional\(\w+current, "[^"]*"\), "data-x", /,
    );
    const dynamic = compileIrSource(
        engineProgram(`    let current: HTMLElement | null | undefined = null;
    current = document.createElement("div");
    current.setAttribute("data-x", "1");`),
        { fileName: "dom-boxed.ts" },
    );
    assert.match(
        dynamic.cpp,
        /bbl::ui_set_attribute\(\w+, bbl::ir::unbox_engine<bbl::UiElementRef>\(\w+current, "[^"]*"\), "data-x", /,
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

test("looks an element up by id as an optional handle or null", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`    const status = document.getElementById("status");
    status?.setAttribute("data-state", "ready");`),
        { fileName: "dom-lookup.ts" },
    );
    assert.match(
        cpp,
        /std::optional<bbl::UiElementRef> \w+status = bbl::ir::optional_engine\(bbl::ui_find_element_by_id\(\w+, std::string\("status"\)\)\);/,
    );
    assert.match(cpp, /bbl::ui_set_attribute\(\w+, \(\*\w+\), "data-state", /);
    assert.doesNotMatch(cpp, /unbox_engine<bbl::UiElementRef>/);
    assert.ok(manifest.features.includes("ui:rml"));
    const page = compileIrSource(
        'console.log(document.getElementById("status"));\n',
        { fileName: "dom-lookup-without-engine.ts" },
    );
    assert.match(page.cpp, /bbl::pal::run_window_application\(/);
    assert.match(
        page.cpp,
        /bbl::ir::optional_engine\(bbl::ui_find_element_by_id\(bbl::pal::window_document_engine\(\),/,
    );
    assert.ok(page.manifest.features.includes("ui:rml"));
    assert.ok(!page.manifest.features.includes("input:dom"));
});

test("language ranges refuse unsupported lists and quoted selector syntax", () => {
    for (const range of ['"fr, es"', '"fr):first-child("', '"*"', "fr, es"]) {
        const selector = `:lang(${range})`;
        assert.throws(
            () =>
                compileIrSource(
                    `const sheet = document.createElement("style");
sheet.textContent = ${JSON.stringify(selector + "{width:1px}")};
document.head.appendChild(sheet);`,
                    { fileName: "language.ts" },
                ),
            /Retained stylesheet selector/,
        );
    }
});

test("language selectors follow the closest declared language in CSS and DOM queries", (t) => {
    const directory = resolve("artifacts/ir-browser");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "language-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = join(root, "index.html");
    writeFileSync(
        path,
        `<!doctype html><html lang="fR-CA"><body>
<script type="module" src="./entry.ts"></script>
</body></html>`,
    );
    writeFileSync(join(root, "entry.ts"), "");
    const options = hostPageCompileOptions(readHostPage({ path }));
    const standalone = compileIrSource("console.log(1);", options);
    assert.ok(!standalone.manifest.features.includes("ui:rml"));
    assert.doesNotMatch(standalone.cpp, /ui_set_attribute/);

    const { cpp } = compileIrSource(
        `if (document.documentElement.lang !== "fR-CA")
    throw new Error("Missing host language");
const style = document.createElement("style");
style.textContent = \`
:root { --ink: #123456; }
:root:lang(fr) { --ink: #654321; }
.block { color: var(--ink); width: 20px; height: 18px; }
.block:lang(fr) { width: 40px; }
.block:lang("fr-CA") { height: 30px; }
.block:is(:lang(es), :lang(pt)) { width: 60px; }\`;
document.head.appendChild(style);
const group = document.createElement("div");
group.id = "group";
const child = document.createElement("div");
child.id = "sample";
child.className = "block";
group.appendChild(child);
document.body.appendChild(group);
if (!child.matches(":lang(fr)") || !child.matches(":lang(fr-ca)"))
    throw new Error("Missing inherited language");
globalThis.close();`,
        options,
    );
    runWindowUi(t, "ui-language", cpp);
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
        /std::optional<bbl::UiElementRef> \w+first = bbl::ir::optional_engine\(bbl::ui_query_element\(\w+, \{\}, \{\{\{bbl::UiSelectorRelation::/,
        /std::optional<bbl::UiElementRef> \w+inner = bbl::ir::optional_engine\(bbl::ui_query_element\(\w+, \w+panel, \{/,
        /bbl::ui_query_element\(\w+, \w+panel, \{[^;]*"section"[^;]*, bbl::UiQueryMode::Closest\)/,
        /bbl::ui_matches_element\(\w+, \w+panel, \{[^;]*"open"/,
    ])
        assert.match(cpp, pattern);
    const runtimeQuery = compileIrSource(
        engineProgram(`    const selector: string = Math.random() < 2 ? ".x" : ".y";
    console.log(document.querySelector(selector));`),
        { fileName: "dom-query-runtime.ts" },
    );
    assert.match(
        runtimeQuery.cpp,
        /bbl::ui_query_element\(\w+, \{\}, bbl::parse_ui_selector_list\(/,
    );
});

test("starts a query of a dynamic receiver at the element or document it holds, and focuses with its options", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const roots: ParentNode[] = [document, document.body];
    const button = document.createElement("button");
    button.focus({ focusVisible: roots.length > 1 });
    console.log(roots[0]!.querySelector("a"), roots[1]!.querySelectorAll("b"));`),
        { fileName: "dom-dynamic-query-root.ts" },
    );
    assert.match(cpp, /bbl::ui_query_element\(\w+, bbl::ir::query_root\(/);
    assert.match(cpp, /bbl::ui_query_elements\(\w+, bbl::ir::query_root\(/);
    assert.match(cpp, /bbl::ir::focus_element\(\w+, bbl_target, /);
    assert.doesNotMatch(cpp, /bbl::ui_focus\(/);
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

test("split programs include browser operation headers only in their consumers", (t) => {
    const directory = resolve("artifacts/ir-browser");
    mkdirSync(directory, { recursive: true });
    const root = mkdtempSync(join(directory, "unit-headers-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(
        join(root, "store.ts"),
        'export function openStore() { indexedDB.open("records"); }',
    );
    writeFileSync(
        join(root, "paint.ts"),
        `export function paint(ctx: OffscreenCanvasRenderingContext2D) {
    ctx.fillStyle = "#ff8800";
    ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[0];
}`,
    );
    writeFileSync(
        join(root, "files.ts"),
        `export function files() {
    const input = document.createElement("input");
    input.type = "file";
    console.log(input.files!.length);
}`,
    );
    writeFileSync(
        join(root, "streams.ts"),
        `export function streams(blob: Blob) {
    const stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
    console.log(stream.locked);
}`,
    );
    const { cppFiles, cpp } = compileIrSource(
        `import { openStore } from "./store";
import { paint } from "./paint";
import { files } from "./files";
import { streams } from "./streams";
openStore();
files();
const blob = new Blob(["data"]);
URL.revokeObjectURL(URL.createObjectURL(blob));
streams(blob);
console.log(paint(new OffscreenCanvas(2, 2).getContext("2d")!));`,
        { fileName: join(root, "main.ts") },
    );
    const owners = (name: string): string[] =>
        [...cppFiles]
            .filter(([, text]) =>
                text.includes(`#include <bblite/${name}.hpp>`),
            )
            .map(([path]) => path)
            .sort();
    assert.deepEqual(owners("js_indexed_db"), []);
    assert.deepEqual(owners("ir_indexed_db"), ["sources/store.cpp"]);
    assert.deepEqual(owners("ir_canvas"), ["main.cpp", "sources/paint.cpp"]);
    assert.deepEqual(owners("ir_web_files"), ["main.cpp", "sources/files.cpp"]);
    assert.deepEqual(owners("ir_web_compression"), ["sources/streams.cpp"]);
    assert.match(cpp, /#include <bblite\/ir_canvas\.hpp>/);
    assert.match(cpp, /#include <bblite\/ir_indexed_db\.hpp>/);
});

test("opening a database alone reaches the storage service and its application realm", () => {
    const { cpp, manifest } = compileIrSource('indexedDB.open("records");', {
        fileName: "open.ts",
    });
    assert.ok(manifest.features.includes("storage:indexeddb"));
    assert.match(cpp, /#include <bblite\/ir_indexed_db\.hpp>/);
    const plain = compileIrSource("console.log(42);", { fileName: "plain.ts" });
    assert.ok(!plain.manifest.features.includes("storage:indexeddb"));
    assert.doesNotMatch(plain.cpp, /ir_indexed_db/);
});

test("MessageChannel delivers a transferred buffer on the realm loop without a worker module", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const channel = new MessageChannel();
const bytes = new Uint8Array([5, 4, 3]);
channel.port1.onmessage = (event: MessageEvent<{bytes: Uint8Array; view: DataView}>) => {
    const value = event.data;
    console.log(value === event.data, value.bytes.buffer === value.view.buffer, value.view.getUint8(0));
    channel.port1.close();
    channel.port2.close();
    globalThis.close();
};
channel.port2.postMessage({bytes, view: new DataView(bytes.buffer, 1, 2)}, [bytes.buffer]);
console.log(bytes.byteLength);`,
        { fileName: "channel.ts" },
    );
    assert.ok(manifest.features.includes("platform:workers"));
    assert.match(cpp, /#include <bblite\/ir_worker.hpp>/);
    assert.match(cpp, /run_window_application/);
    const unused = compileIrSource(
        "function unused() { return new MessageChannel(); } console.log(1);",
        { fileName: "unused-channel.ts" },
    );
    assert.doesNotMatch(unused.cpp, /ir_worker.hpp|run_window_application/);
    return t.test(
        "the sender detaches before the message task",
        { skip: !native },
        () => {
            runGeneratedProgram(
                native!,
                "ir-browser/channel",
                cpp + headlessRealmHost({ timeoutMs: 2000 }),
                {
                    flags: [
                        ...irRuntimeMacroFlags(manifest.features),
                        "/DBBLITE_WORKERS=1",
                        ...OBSERVE_CONSOLE_FLAGS,
                    ],
                    timeoutMs: 5000,
                    expectedOutput: "0\ntrue true 4\n",
                },
            );
        },
    );
});

test("messages are read as the native objects their type says, typed arrays shared", (t) => {
    const { cpp, manifest } = compileIrSource(
        `// Messages of several kinds, read by the type their handler is given: typed arrays shared, objects typed.
interface Spec { x: number; z: number; pace?: number; name: string }
interface InitMessage { type: "init"; ids: Uint32Array; specs: Spec[]; tuning: { rate: number; bonus?: number } }
interface MoveMessage { type: "move"; index: number; to: { x: number; z: number } | null }
interface StateMessage { type: "state"; buffer: ArrayBuffer; tick: number }
type Profile = readonly ({ readonly seconds: number } | null)[];
interface ProfilesMessage { type: "profiles"; profiles: Profile[] }
type InMessage = InitMessage | MoveMessage | StateMessage | ProfilesMessage;
interface Ctx { ids: Uint32Array; specs: Spec[]; rate: number; seen: number }
const ctx: Ctx = { ids: new Uint32Array(0), specs: [], rate: 0, seen: 0 };
function init(ctx: Ctx, data: InitMessage): void {
    ctx.ids = data.ids;
    ctx.specs = data.specs.map((s) => ({ ...s, x: s.x + 1 }));
    ctx.rate = data.tuning.rate + (data.tuning.bonus ?? 0);
}
function handle(ctx: Ctx, data: InMessage | null | undefined): string {
    if (!data) return "nothing";
    ctx.seen++;
    if (data.type === "init") {
        init(ctx, data);
        return \`init \${ctx.ids.length} \${ctx.ids[1]} \${ctx.specs.map((s) => \`\${s.name}:\${s.x + s.z}:\${s.pace ?? "-"}\`).join()} \${ctx.rate}\`;
    }
    if (data.type === "move") {
        const spec = ctx.specs[data.index];
        if (spec && data.to) { spec.x = data.to.x; spec.z = data.to.z; }
        return \`move \${data.index} \${spec ? spec.x : "none"}\`;
    }
    if (data.type === "profiles") return \`profiles \${data.profiles.map(paces).join("/")}\`;
    const view = new Float32Array(data.buffer);
    return \`state \${data.tick} \${view[0]! + view[1]!}\`;
}
// \`Array.isArray\` leaves a readonly array's elements of any type.
function paces(profile: Profile): string {
    if (!Array.isArray(profile)) throw new Error("no profile");
    return Array.from({ length: 3 }, (_, slot) => {
        const row = profile[slot];
        return row == null ? "none" : String(row.seconds);
    }).join();
}
const channel = new MessageChannel();
const outputs: string[] = [];
channel.port2.onmessage = (ev: MessageEvent) => {
    outputs.push(handle(ctx, ev.data as InMessage | null | undefined));
    if (outputs.length === 6) { console.log(outputs.join("\\n")); channel.port1.close(); channel.port2.close(); globalThis.close(); }
};
const post = (message: InMessage | null) => channel.port1.postMessage(message);
post({ type: "init", ids: new Uint32Array([4, 5]), specs: [{ x: 1, z: 2, name: "a" }, { x: 3, z: 4, pace: 2, name: "b" }], tuning: { rate: 2, bonus: 1 } });
post({ type: "move", index: 1, to: { x: 9, z: 8 } });
post({ type: "move", index: 0, to: null });
post({ type: "state", buffer: new Float32Array([1.5, 2]).buffer, tick: 7 });
post({ type: "profiles", profiles: [[{ seconds: 1 }, null], [null, { seconds: 2 }, { seconds: 3 }]] });
post(null);`,
        { fileName: "messages.ts" },
    );
    // What the handler is given names no dynamic value.
    assert.doesNotMatch(cpp, /bbl::ir::Value l\d+_data/);
    // An element read as one of any type is null as its message says, undefined past the end.
    assert.match(
        cpp,
        /std::optional<bbl::js::Ref<native_\d+>> l\d+_row = bbl::ir::native_element_optional\(/,
    );
    assert.match(cpp, /read_native<[^;]*"messages\.ts:\d+"\)/);
    return t.test("as they arrive", { skip: !native }, () => {
        runGeneratedProgram(
            native!,
            "ir-browser/messages",
            cpp + headlessRealmHost({ timeoutMs: 2000 }),
            {
                flags: [
                    ...irRuntimeMacroFlags(manifest.features),
                    "/DBBLITE_WORKERS=1",
                    ...OBSERVE_CONSOLE_FLAGS,
                ],
                timeoutMs: 5000,
                expectedOutput:
                    "init 2 5 a:4:-,b:8:2 3\nmove 1 9\nmove 0 2\nstate 7 3.5\nprofiles 1,none,none/none,2,3\nnothing\n",
            },
        );
    });
});

test("an event's methods act on its dispatch, whichever target it has", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const log = (...values: unknown[]): void => console.log(values.join(" "));
const channel = new MessageChannel();
channel.port2.onmessage = (event: MessageEvent) => {
    const target = event.target === channel.port2;
    event.preventDefault();
    event.stopPropagation();
    log("message", event.type, String(event.data), target, event.composedPath().length);
    if (event.data === "last") {
        channel.port1.close();
        channel.port2.close();
        setTimeout(() => globalThis.close(), 0);
    }
};
const controller = new AbortController();
controller.signal.addEventListener("abort", (event) => {
    log("abort", event.type, event.target === controller.signal, event.composedPath().length);
    event.stopImmediatePropagation();
});
controller.signal.addEventListener("abort", () => log("not after stopImmediatePropagation"));
controller.abort();
const other = new AbortController();
let kept: Event | undefined;
other.signal.addEventListener("abort", (event) => {
    event.stopPropagation();
    event.preventDefault();
    kept = event;
});
other.signal.addEventListener("abort", () => log("second abort listener"));
other.abort();
log("after the dispatch", kept!.composedPath().length);
let errors = 0;
window.addEventListener("error", (event) => {
    errors++;
    log("error", event.type, event.message.includes("failure"), event.composedPath().length);
    event.preventDefault();
    if (errors === 1) event.stopImmediatePropagation();
});
window.addEventListener("error", (event) => {
    event.stopPropagation();
    log("second error listener", errors);
});
window.addEventListener("unhandledrejection", (event) => {
    event.preventDefault();
    log("rejection", event.type, (event.reason as Error).message);
    channel.port1.postMessage("last");
});
channel.port1.postMessage("first");
setTimeout(() => { throw new Error("failure one"); }, 0);
setTimeout(() => { throw new Error("failure two"); }, 1);
setTimeout(() => { void Promise.reject(new Error("rejected")); }, 5);
const bare = {} as Event;
try { bare.preventDefault(); } catch (error) { log((error as Error).name); }
try { bare.composedPath(); } catch (error) { log((error as Error).name); }
const absent = [undefined as unknown as Event];
try { absent[0]!.stopPropagation(); } catch (error) { log((error as Error).name); }
absent[0]?.preventDefault();
log("optional");`,
        { fileName: "event-methods.ts" },
    );
    if (!native) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    runGeneratedProgram(
        native,
        "ir-browser/event-methods",
        cpp + headlessRealmHost({ errors: true, timeoutMs: 2000 }),
        {
            flags: [
                ...irRuntimeMacroFlags(manifest.features),
                "/DBBLITE_WORKERS=1",
                ...OBSERVE_CONSOLE_FLAGS,
            ],
            timeoutMs: 5000,
            // As Chrome prints it.
            expectedOutput: [
                "abort abort true 1",
                "second abort listener",
                "after the dispatch 0",
                "TypeError",
                "TypeError",
                "TypeError",
                "optional",
                "message message first true 1",
                "error error true 1",
                "error error true 1",
                "second error listener 2",
                "rejection unhandledrejection rejected",
                "message message last true 1",
                "",
            ].join("\n"),
        },
    );
});

test(
    "a worker's error and a request's failure obey their event's methods",
    { skip: !native },
    () => {
        runHeaderFixture(native!, "ir-event-methods-check", [
            "/DBBLITE_WORKERS=1",
            "/DBBLITE_OFFSCREEN_SURFACES=1",
            "/DBBLITE_WEB_OBJECTS=1",
        ]);
    },
);

test("the idle callback functions are the Window's, however they are read", (t) => {
    const { cpp, manifest } = compileIrSource(
        `type Idle = Window & { requestIdleCallback?: typeof requestIdleCallback };
const held = window as Idle;
console.log("requestIdleCallback" in window, "cancelIdleCallback" in window);
console.log(typeof (window as { requestIdleCallback?: unknown }).requestIdleCallback, typeof (window as any).requestIdleCallback, typeof held.requestIdleCallback);
console.log(!!held.requestIdleCallback, typeof globalThis.requestIdleCallback);
console.log(held.requestIdleCallback === requestIdleCallback);
console.log(typeof (window as { requestIdleCallback?: (work: () => void) => number }).requestIdleCallback?.(() => console.log("called through a cast")));
(window as any).cancelIdleCallback((window as any).requestIdleCallback(() => console.log("cancelled")));
const run = held.requestIdleCallback;
if (run) run(() => { console.log("ran"); globalThis.close(); });
else console.log("no idle");`,
        { fileName: "idle-functions.ts" },
    );
    if (!native) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    runGeneratedProgram(
        native,
        "ir-browser/idle-functions",
        cpp + headlessRealmHost({ timeoutMs: 2000 }),
        {
            flags: [
                ...irRuntimeMacroFlags(manifest.features),
                "/DBBLITE_WORKERS=1",
                ...OBSERVE_CONSOLE_FLAGS,
            ],
            timeoutMs: 5000,
            // As Chrome prints it.
            expectedOutput: [
                "true true",
                "function function function",
                "true function",
                "true",
                "number",
                "called through a cast",
                "ran",
                "",
            ].join("\n"),
        },
    );
});

test("a busy loop runs an idle callback at its timeout, one without when it has time", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const TIMEOUT_MS = 100;
const BUSY_MS = 400;
const started = Date.now();
let busy = true;
let waiting = 3;
const { port1, port2 } = new MessageChannel();
port1.onmessage = () => {
    const from = Date.now();
    while (Date.now() - from < 10);
    busy = Date.now() - started < BUSY_MS;
    if (busy) port2.postMessage(0);
};
port2.postMessage(0);
function report(name: string, ...facts: unknown[]): void {
    console.log(name, ...facts);
    waiting -= 1;
    if (waiting === 0) globalThis.close();
}
const idleSave = (): void => {
    const ric = (window as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) {
        ric(() => report("save", "idle callback", Date.now() - started >= TIMEOUT_MS, busy), { timeout: TIMEOUT_MS });
    } else {
        report("save", "at once", busy);
    }
};
const browserIdle = (work: (remainingMs: number) => void, urgent: boolean): void => {
    if (typeof requestIdleCallback === "function") {
        requestIdleCallback((deadline) => work(deadline.timeRemaining()), urgent ? { timeout: TIMEOUT_MS } : undefined);
    } else {
        setTimeout(() => work(urgent ? 0 : Number.POSITIVE_INFINITY), urgent ? 0 : TIMEOUT_MS);
    }
};
idleSave();
browserIdle((left) => report("urgent", left, Date.now() - started >= TIMEOUT_MS, busy), true);
browserIdle((left) => report("prebake", left > 0 && left <= 50, busy), false);`,
        { fileName: "idle-timeouts.ts" },
    );
    if (!native) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    runGeneratedProgram(
        native,
        "ir-browser/idle-timeouts",
        cpp + headlessRealmHost({ timeoutMs: 4000 }),
        {
            flags: [
                ...irRuntimeMacroFlags(manifest.features),
                "/DBBLITE_WORKERS=1",
                ...OBSERVE_CONSOLE_FLAGS,
            ],
            timeoutMs: 8000,
            // As Chrome prints it.
            expectedOutput: [
                "save idle callback true true",
                "urgent 0 true true",
                "prebake true false",
                "",
            ].join("\n"),
        },
    );
});

test("a worker's global has no member of the Window alone", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "bblite-worker-globals-"));
    try {
        writeFileSync(
            join(directory, "globals-worker.ts"),
            `const answers: unknown[] = [];
const thrown = (run: () => unknown): string => {
    try {
        return String(run());
    } catch (error) {
        return (error as Error).name;
    }
};
answers.push(typeof requestIdleCallback, typeof cancelIdleCallback, typeof self.requestIdleCallback, typeof globalThis.requestIdleCallback);
answers.push("requestIdleCallback" in self, "cancelIdleCallback" in self, "requestIdleCallback" in globalThis);
answers.push(String(self.requestIdleCallback), String((self as { requestIdleCallback?: unknown }).requestIdleCallback));
answers.push(thrown(() => requestIdleCallback), thrown(() => requestIdleCallback(() => {})), thrown(() => self.requestIdleCallback(() => {})));
answers.push(thrown(() => (self as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback?.(() => {})));
answers.push(typeof localStorage, typeof AudioContext, typeof window, thrown(() => localStorage.getItem("a")));
answers.push(typeof navigator, typeof performance, "navigator" in self);
self.postMessage(answers.join());`,
        );
        const { cppFiles, manifest } = compileIrSource(
            `const worker = new Worker(new URL("./globals-worker.ts", import.meta.url), { type: "module" });
worker.addEventListener("message", (event: MessageEvent<string>) => {
    console.log(event.data);
    console.log(typeof requestIdleCallback, "requestIdleCallback" in window);
    globalThis.close();
});`,
            { fileName: join(directory, "main.ts") },
        );
        if (!native) {
            t.skip("Requires the Windows native fixture compiler.");
            return;
        }
        const module = [...cppFiles].find(([path]) =>
            path.startsWith("sources/workers/"),
        )![1];
        runGeneratedProgram(
            native,
            "ir-browser/worker-globals",
            [
                module,
                cppFiles.get("main.cpp")!,
                headlessRealmHost({ timeoutMs: 4000 }),
            ].join("\n"),
            {
                flags: [
                    ...irRuntimeMacroFlags(manifest.features),
                    "/DBBLITE_WORKERS=1",
                    ...OBSERVE_CONSOLE_FLAGS,
                ],
                timeoutMs: 8000,
                // As Chrome prints it.
                expectedOutput: [
                    [
                        "undefined,undefined,undefined,undefined",
                        "false,false,false",
                        "undefined,undefined",
                        "ReferenceError,ReferenceError,TypeError",
                        "undefined",
                        "undefined,undefined,undefined,ReferenceError",
                        "object,object,true",
                    ].join(),
                    "function true",
                    "",
                ].join("\n"),
            },
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test("an object store cursor keeps its primary key and finishes before the transaction", (t) => {
    const { cpp, manifest } = compileIrSource(
        `const open = indexedDB.open("records", 2);
open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains("items")) db.createObjectStore("items");
    console.log("upgrade");
};
open.onsuccess = () => {
    const db = open.result;
    const tx = db.transaction("items", "readwrite");
    const store = tx.objectStore("items");
    const read = store.get("a");
    read.onsuccess = () => {
        const saved = read.result as {label: string; data: Blob; again: Blob; view: DataView; bytes: Uint8Array} | undefined;
        if (!saved) {
            const bytes = new Uint8Array([0,255,42]);
            const view = new DataView(bytes.buffer, 1, 2);
            const data = new Blob([bytes], {type:"application/octet-stream"});
            const record = {label: "first", data, again: data, view, bytes};
            store.put(record, "a");
            bytes[1] = 0;
            record.label = "changed";
            store.put({label: "second"}, 3);
            return;
        }
        console.log(saved.label, saved.data.type, saved.data.size);
        console.log(saved.data === saved.again, saved.bytes.buffer === saved.view.buffer, saved.view.getUint8(0));
        void saved.data.arrayBuffer().then(buffer => console.log(new Uint8Array(buffer)[1]));
        const request = store.openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) { console.log("end"); return; }
            console.log(cursor.key, cursor.primaryKey, cursor.value.label);
            store.delete(cursor.primaryKey);
            cursor.continue();
        };
    };
    tx.oncomplete = () => {
        console.log("complete");
        db.close();
        const older = indexedDB.open("records", 1);
        older.onerror = (event) => {
            event.preventDefault();
            console.log(older.error?.name, event.type, event.target === older, event.composedPath().length);
            globalThis.close();
        };
    };
};`,
        { fileName: "cursor.ts" },
    );
    assert.match(cpp, /bbl::ir::idb_cursor_continue/);
    assert.ok(manifest.features.includes("storage:indexeddb"));
    const tools = optionalNativeFixtureTools();
    return t.test(
        "persists cloned records and Blobs across processes",
        { skip: !tools },
        () => {
            const directory = resolve("artifacts/ir-browser/cursor");
            mkdirSync(directory, { recursive: true });
            const source = join(directory, "check.cpp");
            const executable = join(directory, "check.exe");
            writeFileSync(
                source,
                cpp +
                    headlessRealmHost({ timeoutMs: 5000 }) +
                    '\nconst char* bbl::pal::bblite_build_stamp() { return "cursor"; }\n',
            );
            runNativeFixtureCompiler(tools!, [
                ...OBSERVE_CONSOLE_FLAGS,
                ...irRuntimeMacroFlags(manifest.features),
                "/DBBLITE_WORKERS=1",
                source,
                "native/src/js_gc.cpp",
                "native/src/pal_indexed_db.cpp",
                "native/src/pal.cpp",
                `/Fo:${directory}/`,
                `/Fe:${executable}`,
                join(nativeFixtureVcpkgRoot, "lib/sqlite3.lib"),
                join(nativeFixtureVcpkgRoot, "lib/SDL3.lib"),
            ]);
            const root = mkdtempSync(join(directory, "storage-"));
            const run = () =>
                runFixtureExecutable(executable, {
                    timeoutMs: 15000,
                    env: {
                        ...tools!.environment,
                        BBLITE_LOCAL_STORAGE_ROOT: root,
                        PATH: `${join(nativeFixtureVcpkgRoot, "bin")};${tools!.environment.PATH ?? ""}`,
                    },
                }).replaceAll("\r\n", "\n");
            try {
                assert.equal(
                    run(),
                    "upgrade\ncomplete\nVersionError error true 1\n",
                );
                assert.equal(
                    run(),
                    "first application/octet-stream 3\ntrue true 255\n255\n3 3 second\na a first\nend\ncomplete\nVersionError error true 1\n",
                );
                assert.equal(run(), "complete\nVersionError error true 1\n");
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        },
    );
});

test("an SVG client point maps through the inverse screen matrix without changing the source", (t) => {
    const { cpp } = compileIrSource(
        `const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
const m = svg.getScreenCTM()!;
const p = svg.createSVGPoint();
p.x = 22;
p.y = 34;
const user = p.matrixTransform(m.inverse());
const back = user.matrixTransform(m);
console.log(user.x, user.y, user === p, back.x, back.y, p.x, p.y, user.w);
globalThis.close();`,
        { fileName: "svg-points.ts" },
    );
    assert.match(cpp, /bbl::ui_svg_screen_ctm/);
    return t.test("runs natively", { skip: !native }, () => {
        const host =
            headlessRealmHost({ timeoutMs: 2000 }) +
            `
namespace bbl {
UiElementRef ui_create_svg_element(Engine&, std::string_view) { return UiElementRef{UiElementHandle{1, 1}}; }
js::Nullable<js::DomMatrixHandle> ui_svg_screen_ctm(Engine&, UiElementHandle) {
    return js::make_ref<js::DomMatrix>(js::DomMatrix{0, 2, -2, 0, 30, 20});
}
}
`;
        const output = runGeneratedProgram(
            native!,
            "ir-browser/svg-point",
            cpp + host,
            {
                flags: ["/DBBLITE_WORKERS=1", ...OBSERVE_CONSOLE_FLAGS],
                timeoutMs: 5000,
            },
        );
        assert.equal(output.trim(), "7 4 false 22 34 22 34 1");
    });
});

test("the window's timers are the IR's timers", (t) => {
    const { cpp } = compileIrSource(
        `const cancelled = window.setTimeout(() => console.log("cancelled"), 0);
window.clearTimeout(cancelled);
window.setTimeout(() => console.log("ran"), 0);
`,
        { fileName: "window-timers.ts" },
    );
    assert.match(cpp, /bbl::ir::set_timer_callback\(/);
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
        /(?:const auto& parent = \w+list;|parent = \w+list)[^]*for \(const auto& node : .*\) \{ if \(const auto\* text = node\.get_if<std::string>\(\)\) bbl::ui_append_text\(\w+, parent, \*text\); else static_cast<void>\(bbl::ui_append_child\(\w+, parent, bbl::ir::unbox_engine<bbl::UiElementRef>\(node, "a DOM node"\)\)\); \}/,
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
        // A parameter the query lacks is null: no string, boxed as null.
        /std::optional<std::string> \w+missing = std::optional<std::string>\(\);/,
        /bbl::ir::box_optional\(\w+missing, true\)/,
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

test("a dynamic image source reaches Blob decoders, an object URL alone does not", () => {
    const source = `
const image = document.createElement("img");
const url = URL.createObjectURL(new Blob(["bytes"]));
`;
    const codecs = (body: string) => {
        const { manifest } = compileIrSource(source + body, {
            fileName: "object-image.ts",
        });
        return reachedImageCodecs(".", [], manifest.features);
    };
    assert.deepEqual(
        codecs("image.src = url; document.body.appendChild(image);"),
        ["png", "jpeg", "webp"],
    );
    assert.deepEqual(codecs("console.log(url); URL.revokeObjectURL(url);"), []);
});

test("registers image load/error handlers and listeners and reads natural dimensions and canvas image data", (t) => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`    const img = document.createElement("img");
    let loaded = 0;
    const onErr = () => {
        loaded = -1;
    };
    img.onload = () => {
        loaded = img.naturalWidth + img.naturalHeight;
    };
    img.onerror = onErr;
    img.addEventListener("load", onErr);
    img.onload = null;
    const buffer = document.createElement("canvas");
    const ctx = buffer.getContext("2d");
    if (ctx) {
        const pixels = ctx.getImageData(0, 0, 2, 2);
        console.log(loaded, pixels.data.length);
    }`),
        { fileName: "image-load-and-pixels.ts" },
    );
    // A handler is one slot, which each store replaces and null empties.
    assert.equal(
        cpp.match(/bbl::set_dom_pointer_handler\([^;]*, "load",/g)?.length,
        2,
    );
    assert.match(cpp, /bbl::set_dom_pointer_handler\([^;]*, "error",/);
    assert.equal(cpp.match(/bbl::on_dom_pointer\([^;]*, "load",/g)?.length, 1);
    assert.match(cpp, /bbl::ui_image_natural_width\(/);
    assert.match(cpp, /bbl::ui_image_natural_height\(/);
    assert.match(cpp, /bbl::ui_canvas_get_image_data\(/);
    buildIrNative(
        t,
        "ir-browser-native/image-handlers",
        cpp,
        manifest.features,
        { flags: HEADLESS_REALM_FLAGS },
    );
});

test("a media element's members are its video's", () => {
    const compile = (body: string): string =>
        compileIrSource(
            engineProgram(`    const video = document.createElement("video");
    const media: HTMLMediaElement = video;
${body}`),
            { fileName: "media-members.ts" },
        ).cpp;
    const cpp =
        compile(`    const quiet = (each: HTMLMediaElement): void => { each.muted = true; };
    media.loop = true;
    quiet(media);
    console.log(media.loop, media.duration, media.muted);`);
    assert.match(cpp, /bbl::ui_set_boolean_attribute\([^;]*, "loop", true\)/);
    assert.match(cpp, /bbl::ui_video_set_muted\(/);
    assert.match(cpp, /quiet_NaN\(\)/);
    for (const name of ["volume", "currentTime"])
        assert.throws(
            () => compile(`    media.${name} = 0.5;`),
            /writes are not lowered: a video element without a decoder/,
        );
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

test("retains transform hints in projected image rules", () => {
    const { cpp } = compileIrSource(
        engineProgram(`    const style = document.createElement("style");
    style.textContent = ".badge { image-rendering: pixelated; will-change: opacity, transform; }";
    document.head.appendChild(style);`),
        { fileName: "image-layers.ts" },
    );
    assert.match(
        cpp,
        /ui_add_class_style\([^;]*"badge", "image-rendering:pixelated;will-change:opacity, transform;"/,
    );
});

test("keeps CSS mask images separate from native mask decorators", () => {
    const { cpp, manifest } = compileIrSource(
        engineProgram(`    const style = document.createElement("style");
    style.textContent = \`
        .badge { background-color: #ffffff; -webkit-mask: var(--img) center / contain no-repeat; mask: var(--img) center / contain no-repeat; }
        .icon { mask-image: var(--art); }
        .hint { -webkit-mask-image: var(--other); }
        .stamp { mask-image: url(images/mark.png); }
        .outline { -webkit-mask-image: url(images/outline.svg); }
    \`;
    document.head.appendChild(style);
    const tile = document.createElement("div");
    tile.style.maskImage = "url(icon.png)";
    tile.style.setProperty("-webkit-mask-image", "none");
    console.log(tile.style.getPropertyValue("mask-image"), tile.style.removeProperty("-webkit-mask-image"));`),
        { fileName: "ui-css-mask.ts" },
    );
    assert.ok(manifest.features.includes("ui:inline-svg"));
    for (const source of ["images/mark.png", "images/outline.svg"]) {
        const mask = manifest.assets.find((asset) => asset.source === source);
        assert.ok(mask && mask.kind === "texture");
        assert.ok(cpp.includes(`bbl-mask-image:url(\\"${mask.output}\\")`));
    }
    assert.match(cpp, /mask:var\(--img\) center \/ contain no-repeat/);
    assert.match(cpp, /-webkit-mask:var\(--img\) center \/ contain no-repeat/);
    assert.match(cpp, /bbl-mask-image:var\(--art\)/);
    assert.match(cpp, /bbl-mask-image:var\(--other\)/);
    assert.match(
        cpp,
        /ui_set_style_property\(\w+, \w+tile, "bbl-mask-image", std::string\("url\(icon\.png\)"\)/,
    );
    assert.match(
        cpp,
        /ui_set_style_property\(\w+, \w+tile, "bbl-mask-image", std::string\("none"\)/,
    );
    assert.match(
        cpp,
        /ui_get_style_property\(\w+, \w+tile, "bbl-mask-image"\)/,
    );
    assert.match(
        cpp,
        /ui_remove_style_property\(\w+, \w+tile, "bbl-mask-image"\)/,
    );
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

test(
    "a retained capture listener record observes later keyboard cancellation",
    { skip: !native },
    () => {
        const convert = eventRecordCpp(
            "keyboard",
            {
                members: ["defaultPrevented", "currentTarget"],
                methods: [],
                async: false,
                touchMembers: [],
            },
            "listener",
            (message) => assert.fail(message),
        );
        runGeneratedProgram(
            native!,
            "ir-browser/retained-event",
            `
#include <bblite/runtime.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/pal_dom_events.hpp>

int main() {
    const bbl::js::RealmScope realm;
    bbl::Engine engine;
    bbl::ir::PropertyCache canceled, target;
    bbl::ir::Value retained;
    const auto prevented = [&] { return bbl::ir::truthy(bbl::ir::get(retained, "defaultPrevented", canceled)); };
    const auto active = [&] { return bbl::ir::truthy(bbl::ir::get(retained, "currentTarget", target)); };
    const auto window = bbl::DomEventTarget::window();
    bbl::DomEventListeners<bbl::PlatformKeyboardEvent> listeners;
    listeners.add(window, "keydown", 1, [&](const auto& event) {
        retained = ${convert}(event);
        std::printf("%d %d;", prevented(), active());
    }, true);
    listeners.add(window, "keydown", 2, [](const auto& event) { event.prevent_default(); });
    listeners.dispatch(bbl::dom_event(bbl::PlatformKeyboardEvent{}, "keydown", {window}), &engine);
    std::printf("%d %d", prevented(), active());
}
`,
            { expectedOutput: "0 1;1 0" },
        );
    },
);

test(
    "a delivered pointer move retains its sample independently of the dispatch",
    { skip: !native },
    () => {
        const convert = eventRecordCpp(
            "pointer",
            {
                members: ["clientX", "target"],
                methods: ["getCoalescedEvents"],
                async: false,
                touchMembers: [],
            },
            "listener",
            (message) => assert.fail(message),
        );
        runGeneratedProgram(
            native!,
            "ir-browser/pointer-samples",
            `
#include <bblite/runtime.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/pal_dom_events.hpp>

int main() {
    using namespace bbl::ir;
    const bbl::js::RealmScope realm;
    bbl::Engine engine;
    Value retained;
    const auto window = bbl::DomEventTarget::window();
    bbl::DomEventListeners<bbl::PlatformMouseEvent> listeners;
    const auto samples = [](const Value& record) {
        return call_named_method(record, "getCoalescedEvents");
    };
    for (const char* type : {"pointerdown", "pointermove", "pointerup"}) {
        listeners.add(window, type, 1, [&](const auto& event) {
            const auto record = ${convert}(event);
            std::printf("%.0f;", length_of(samples(record)));
            if (event.dom->type == "pointermove")
                retained = record;
        });
        auto event = bbl::dom_event(
            bbl::PlatformMouseEvent{.buttons = 1, .client_x = 57, .client_y = 68}, type, {window});
        event.dom->time_stamp = 32;
        listeners.dispatch(event, &engine);
    }
    const auto first = samples(retained), second = samples(retained);
    if (length_of(first) != 1 || first == second)
        return 1;
    const auto point = element(first, 0.0);
    if (point == retained || !(point == element(second, 0.0)) ||
        !(get(point, "target") == get(retained, "target")) ||
        !(get(point, "currentTarget") == Value(bbl::js::Null{})) ||
        !(get(point, "clientX") == Value(57.0)) || !(get(point, "clientY") == Value(68.0)) ||
        !(get(point, "buttons") == Value(1.0)) || !(get(point, "timeStamp") == Value(32.0)) ||
        !truthy(get(point, "isTrusted")) || truthy(get(point, "bubbles")) ||
        truthy(get(point, "cancelable")) || truthy(get(point, "composed")) ||
        length_of(samples(point)) != 0)
        return 2;
}
`,
            { expectedOutput: "0;1;0;" },
        );
    },
);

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

test("DOM append preserves text, element order, argument evaluation and nullable dataset writes", (t) => {
    const { cpp } = compileIrSource(
        `
const panel = document.createElement("div");
panel.id = "panel";
panel.textContent = "prefix";
const child = document.createElement("span");
child.textContent = "child";
let text = "first";
function last(): string { text = "changed"; return "last"; }
panel.append(text, child, last());
document.body.append("root", panel);
const ordered = document.createElement("div");
ordered.id = "ordered";
const other = document.createElement("div");
other.id = "other";
const first = document.createElement("span");
first.textContent = "A";
const second = document.createElement("span");
second.textContent = "B";
let selected = first;
let destination = ordered;
function chooseNext(): HTMLElement { selected = second; destination = other; return second; }
destination.append(selected, chooseNext());
document.body.append(ordered, other);
type Direction = "east" | "west";
const directions: (Direction | null)[] = ["east", null, "west"];
for (const direction of directions) {
    child.dataset.direction = direction ?? "";
    if (child.dataset.direction !== (direction ?? "")) throw new Error("nullable dataset text");
    if (direction !== null) {
        child.setAttribute("data-label", direction);
        if (child.dataset.label !== direction) throw new Error("stored tag attribute text");
    }
}
console.log(panel.textContent, ordered.textContent, other.childElementCount, child.dataset.direction, child.dataset.label);
globalThis.close();
`,
        { fileName: "ui-append-order.ts" },
    );
    assert.equal((cpp.match(/ui_append_text\(/g) ?? []).length, 3);
    runWindowUi(t, "ui-append-order", cpp);
});

test("innerHTML runtime operands build retained trees, package resolved img src assets and refuse unpackageable src", (t) => {
    const dir = resolve("artifacts", "ui-markup-operands-runtime");
    const publicDir = join(dir, "public");
    mkdirSync(join(publicDir, "assets/ui"), { recursive: true });
    for (const name of ["red", "green", "blue"]) {
        const raster = new PNG({ width: 4, height: 4 });
        writeFileSync(
            join(publicDir, `assets/ui/${name}.png`),
            PNG.sync.write(raster),
        );
    }
    const imgMarkup = (src: string) =>
        compileIrSource(
            `
const BASE = import.meta.env.BASE_URL;
const appUrl = (path: string): string => BASE + path.replace(/^\\/+/, "");
const shade = performance.now() > 1 ? "red" : "green";
const root = document.createElement("div");
root.innerHTML = \`<img src="${src}" alt="">\`;
document.body.append(root);
`,
            { fileName: join(dir, "img.ts"), publicDir },
        );
    const packaged = imgMarkup("${appUrl(`/assets/ui/${shade}.png`)}");
    const outputs = packaged.manifest.assets.map((asset) => asset.output);
    assert.ok(outputs.includes("assets/ui/red.png"));
    assert.ok(outputs.includes("assets/ui/green.png"));
    assert.ok(!outputs.includes("assets/ui/blue.png"));
    assert.throws(
        () => imgMarkup("${String(performance.now())}"),
        /img src that is static or one runtime operand as a whole/,
    );
    const { cpp } = compileIrSource(
        `
const BASE = import.meta.env.BASE_URL;
const appUrl = (path: string): string => BASE + path.replace(/^\\/+/, "");
type Shade = "red" | "green";
const ICON: Record<Shade, string> = { red: "/assets/ui/red.png", green: "/assets/ui/green.png" };
function iconPath(shade: Shade): string { return ICON[shade]; }
interface Card { id: string; shade: Shade; locked: boolean; loud: boolean; note: string }
function render(list: readonly Card[]): void {
    for (const card of list) {
        const lock = card.locked ? "Locked: " + card.note : "";
        const iconHtml = \`<div class="icon"><img src="\${appUrl(iconPath(card.shade))}" alt=""></div>\`;
        const button = document.createElement("button");
        button.id = card.id;
        button.innerHTML =
            iconHtml +
            \`<div class="name">\${card.shade}</div>\` +
            \`<div class="note">\${card.note}</div>\` +
            (lock ? \`<div class="lock\${card.loud ? " lock--loud" : ""}">\${lock}</div>\` : "");
        document.body.appendChild(button);
    }
}
const now = performance.now();
render([
    { id: "a", shade: now >= 0 ? "green" : "red", locked: now >= 0, loud: now >= 0, note: "1 &lt; 2 &amp; 3 " + String(now >= 0) },
    { id: "b", shade: now < 0 ? "green" : "red", locked: now >= 0, loud: now < 0, note: "plain" },
    { id: "c", shade: now < 0 ? "green" : "red", locked: now < 0, loud: false, note: "open" },
]);
globalThis.close();
`,
        { fileName: join(dir, "cards.ts"), publicDir },
    );
    writeFileSync(
        join(dir, "program.hpp"),
        cpp + headlessRealmHost({ timeoutMs: 2000 }),
    );
    runRmlUiFixture(t, "ui-markup-operands-runtime", {
        imageDecoder: true,
        macros: { BBLITE_WORKERS: 1 },
    });
});

test("innerHTML parses a run-time text that may hold markup, and escapes one that cannot", (t) => {
    const store = (setup: string, markup: string) =>
        compileIrSource(
            `${setup}
const host = document.createElement("div");
document.body.appendChild(host);
host.innerHTML = ${markup};`,
            { fileName: "runtime-markup.ts" },
        );
    const icon = "<svg width='4' height='4'><rect width='4' height='4'/></svg>";
    for (const [setup, markup, svg] of [
        [
            `function icon(n: number): string { return "${icon}" + n; }`,
            "icon(Math.random())",
            true,
        ],
        [
            `const ICONS: Record<string, string> = { a: "${icon}", b: "<b>x</b>" };`,
            'ICONS[Math.random() > 0.5 ? "a" : "b"]!',
            true,
        ],
        [
            `const parts: string[] = [];
parts.push("${icon}");
if (Math.random() > 0.5) parts.push("<b>x</b>");`,
            'parts.join("")',
            true,
        ],
        [
            'const name = localStorage.getItem("name") ?? "you";',
            '"<b>" + name + "</b>"',
            false,
        ],
    ] as const) {
        const { cpp, manifest } = store(setup, markup);
        assert.match(
            cpp,
            /if \(bbl::ui_holds_markup\(markup_text_0\)\) bbl::ui_set_inner_html\(.*; else bbl::ui_set_inner_rml\(/,
            markup,
        );
        assert.equal(manifest.features.includes("ui:inline-svg"), svg, markup);
    }
    for (const [setup, markup] of [
        ["", '"<b>" + Math.random() + "</b>"'],
        [
            "const ms = (n: number): string => `${n.toFixed(1)} ms`;",
            "`<b>${ms(performance.now())}</b>`",
        ],
        ["", '"<b>" + String(performance.now()).slice(0, 4) + "</b>"'],
    ] as const)
        assert.match(
            store(setup, markup).cpp,
            /^(?!.*ui_holds_markup).*bbl::ui_set_inner_rml\(.*bbl::ui_escape_rml\(/m,
            markup,
        );
    runWindowUi(
        t,
        "ui-runtime-markup",
        compileIrSource(
            `function show(id: string, markup: string): void {
    const host = document.createElement("div");
    host.id = id;
    document.body.appendChild(host);
    host.innerHTML = "<b>" + markup + "</b>";
}
const now = performance.now();
show("plain", now >= 0 ? "plain" : String(now));
show("parsed", now >= 0 ? "<i>a</i> &amp; b" : String(now));
globalThis.close();`,
            { fileName: "runtime-markup-window.ts" },
        ).cpp,
    );
});

test("tells whether an element's innerHTML is the empty string", (t) => {
    const { cpp } = compileIrSource(
        `const report = (label: string, value: boolean, expected: boolean): void => {
    if (value !== expected) throw new Error(label);
};
const icon = document.createElement("span");
document.body.appendChild(icon);
let stores = 0;
const set = (on: boolean): void => {
    if (icon.classList.contains("on") === on && icon.innerHTML !== "") return;
    icon.className = on ? "i on" : "i";
    icon.innerHTML = on ? "<svg><path d='M0 0h4v4z'/></svg>" : "<span></span>";
    stores++;
};
set(false);
set(false);
set(true);
set(true);
report("stores", stores === 2, true);
const host = document.createElement("div");
document.body.appendChild(host);
report("new", host.innerHTML === "", true);
host.textContent = "text";
report("text", host.innerHTML === "", false);
host.textContent = "";
report("no text", "" == host.innerHTML, true);
host.appendChild(document.createTextNode(""));
report("empty text node", host.innerHTML === "", true);
host.appendChild(document.createElement("b"));
report("empty element", host.innerHTML != "", true);
host.innerHTML = "";
report("cleared", host.innerHTML !== "", false);
globalThis.close();`,
        { fileName: "empty-markup.ts" },
    );
    assert.match(cpp, /bbl::ui_markup_empty\(/);
    runWindowUi(t, "ui-empty-markup", cpp);
});

test("reads of a measure of the Window give what the program puts in its place", (t) => {
    const { cpp } = compileIrSource(
        `const report = (label: string, value: unknown, expected: unknown): void => {
    if (value !== expected) throw new Error(label + ": " + String(value));
};
const page: any = window;
const wide = (): number => window.innerWidth;
report("host", wide() + page.innerHeight, 1120);
Object.defineProperties(window, {
    innerWidth: { configurable: true, writable: true, value: 1024 },
    innerHeight: { configurable: true, value: 800 },
});
report("defined", wide(), 1024);
report("bare", innerWidth + innerHeight, 1824);
report("another type", (window as any).innerHeight, 800);
(window as any).innerWidth = 7;
report("stored", wide(), 7);
page.innerWidth = 8;
report("alias", page.innerWidth + wide(), 16);
Object.assign(window, { innerWidth: 9 });
report("assigned", innerWidth, 9);
Object.defineProperty(window, "innerHeight", { get: () => wide() + 1 });
report("getter", window.innerHeight, 10);
globalThis.close();`,
        { fileName: "window-measures.ts" },
    );
    runWindowUi(t, "ui-window-measures", cpp);
});

test("refuses a write to a host property of the Window, an innerHTML read and a stream source's start", () => {
    const refusal = (source: string, message: RegExp) =>
        assert.throws(
            () => compileIrSource(source, { fileName: "host-refusal.ts" }),
            (error: unknown) =>
                error instanceof IrRefusal && message.test(error.message),
            source,
        );
    const own = /write to the Window's own property (?:innerWidth|onresize)/;
    for (const source of [
        "(window as any).innerWidth += 3;",
        "const page: any = window; page.innerWidth++;",
        "delete (window as any).innerWidth;",
        "window.onresize = () => { document.title = 'resized'; };",
        "Object.assign(window, { onresize: null });",
    ])
        refusal(source, own);
    // A property of the program's own is the program's.
    compileIrSource(
        "(window as any).hook = 3; document.title = String((window as any).hook);",
        { fileName: "window-hook.ts" },
    );
    const page = `const host = document.createElement("div");
document.body.append(host);`;
    refusal(
        `${page}
host.innerHTML = "<b>x</b>";
document.title = host.innerHTML;`,
        /DOM property innerHTML of an element is not spelled yet/,
    );
    for (const member of ["start() {}", "type: undefined"])
        refusal(
            `${page}
const stream = new ReadableStream<Uint8Array>({ ${member}, pull(controller) { controller.close(); } });
void stream.cancel();`,
            /A ReadableStream source's (?:start|type) is not spelled yet/,
        );
});

test("static innerHTML form controls own state, listeners, label activation and maxlength", (t) => {
    const { cpp, manifest } = compileIrSource(
        `
function setup(): void {
    const panel = document.createElement("div");
    panel.id = "panel";
    const hint = \`Up to \${panel.childElementCount + 5} letters\`;
    panel.innerHTML = \`
        <div class="title">Look &amp; feel</div>
        <div class="drop">Drop <b>.cube</b> files</div>
        <div class="list"><span>old</span></div>
        <label class="row"><span>Strength</span><input class="strength" type="range" min="0" max="1" step="0.25" value="0.5"><span class="readout"></span></label>
        <div class="keep-row">
            <select class="slot"><option value="a.cube">first</option><option value="b.cube" selected>second</option></select>
            <button class="keep" type="button" style="position:absolute;left:0;top:200px;width:80px;height:30px">Keep</button>
            <input class="flag" type="checkbox" checked>
            <label id="note-label" class="note-label" for="note" style="position:absolute;left:100px;top:200px;width:80px;height:30px">Note</label>
            <textarea id="note" class="note" rows="2" maxlength="5" placeholder="\${hint}" style="position:absolute;left:0;top:260px"></textarea>
        </div>
        <div class="status"></div>\`;
    document.body.appendChild(panel);
    const list = panel.querySelector(".list") as HTMLElement;
    const strength = panel.querySelector(".strength") as HTMLInputElement;
    const readout = panel.querySelector(".readout") as HTMLElement;
    const slot = panel.querySelector(".slot") as HTMLSelectElement;
    const keep = panel.querySelector(".keep") as HTMLButtonElement;
    const flag = panel.querySelector(".flag") as HTMLInputElement;
    const status = panel.querySelector(".status") as HTMLElement;
    let steps = "";
    function record(value: string): void { steps += value; status.textContent = steps; }
    record(strength.value === "0.5" && slot.value === "b.cube" && flag.checked ? "D" : "d");
    strength.id = "strength";
    keep.id = "keep";
    strength.addEventListener("input", () => {
        readout.textContent = Number(strength.value).toFixed(2);
        record("I");
    });
    keep.addEventListener("click", () => { keep.disabled = true; record("K"); });
    list.innerHTML = "";
    const entry = document.createElement("button");
    entry.textContent = "entry";
    list.appendChild(entry);
    record(list.childElementCount === 1 && entry.parentElement === list ? "L" : "l");
    slot.value = "a.cube";
    flag.checked = false;
    record(slot.value === "a.cube" && !flag.checked ? "W" : "w");
    strength.focus();
}
setup();
`,
        { fileName: "ui-authored-markup.ts" },
    );
    assert.ok(manifest.features.includes("ui:rml"));
    assert.ok(manifest.features.includes("input:dom"));
    assert.match(cpp, /ui_set_inner_html\(/);
    runWindowUi(t, "ui-authored-markup", cpp, { BBLITE_HAS_DOM_INPUT: 1 });
});
