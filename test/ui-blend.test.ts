import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { runRmlUiFixture } from "./native-fixture.js";

test("multiply and difference survive stylesheet and inline lowering; unsupported modes refuse", () => {
    const sheet = (mode: string, inline = "normal") =>
        compileIrSource(
            `const style = document.createElement("style");
style.textContent = "div{mix-blend-mode:${mode}}";
document.head.appendChild(style);
const node = document.createElement("div");
node.style.mixBlendMode = "${inline}";
document.body.appendChild(node);`,
            { fileName: "blend.ts" },
        );
    const { cpp } = sheet("multiply");
    assert.match(cpp, /\.style = "mix-blend-mode:multiply"/);
    assert.match(cpp, /"mix-blend-mode", std::string\("normal"\)/);
    const difference = sheet("difference", "difference").cpp;
    assert.match(difference, /\.style = "mix-blend-mode:difference"/);
    assert.match(difference, /"mix-blend-mode", std::string\("difference"\)/);
    assert.doesNotThrow(() => sheet("normal", "initial"));
    assert.throws(
        () => sheet("normal", "screen"),
        /expected normal or multiply or difference/,
    );
    assert.throws(
        () => sheet("screen"),
        /expected normal or multiply or difference/,
    );
});

test("multiply and difference blend filtered groups into the nearest stacking context", (t) =>
    runRmlUiFixture(t, "ui-blend"));

test("backdrop masks clip geometry and preserve normalized blur weights", (t) =>
    runRmlUiFixture(t, "ui-backdrop"));

test("filter chains retain nested backdrop order and animate filter values", (t) =>
    runRmlUiFixture(t, "ui-filter"));

test("layers retain sampled textures and discard fully clipped images", (t) =>
    runRmlUiFixture(t, "ui-layer-textures"));

test("clip paths constrain retained layer coverage", (t) =>
    runRmlUiFixture(t, "ui-clip-path"));
