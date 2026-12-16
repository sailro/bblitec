import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { runRmlUiFixture } from "./native-fixture.js";

test("multiply survives stylesheet and inline lowering; unsupported modes refuse", () => {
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
    assert.doesNotThrow(() => sheet("normal", "initial"));
    assert.throws(
        () => sheet("normal", "screen"),
        /expected normal or multiply/,
    );
    assert.throws(() => sheet("screen"), /expected normal or multiply/);
});

test("multiply blends filtered groups into the nearest stacking context", (t) =>
    runRmlUiFixture(t, "ui-blend"));

test("backdrop masks clip geometry and preserve normalized blur weights", (t) =>
    runRmlUiFixture(t, "ui-backdrop"));

test("filter chains retain nested backdrop order and animate filter values", (t) =>
    runRmlUiFixture(t, "ui-filter"));

test("layers retain sampled textures and discard fully clipped images", (t) =>
    runRmlUiFixture(t, "ui-layer-textures"));

test("clip paths constrain retained layer coverage", (t) =>
    runRmlUiFixture(t, "ui-clip-path"));
