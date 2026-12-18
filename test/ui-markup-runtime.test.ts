import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { runRmlUiFixture } from "./native-fixture.js";

test("retained RmlUi creation and updates decode markup entities and preserve literal text", (t) => {
    runRmlUiFixture(t, "ui-markup-runtime");
});

test("text shadows preserve CSS-wide keywords for the control cascade", () => {
    const { cpp } = compileIrSource(
        `const sheet = document.createElement("style");
sheet.textContent = "button{text-shadow:Inherit} input{text-shadow:unset} textarea{text-shadow:initial} select{text-shadow:revert-layer}";
document.head.append(sheet);`,
        { fileName: "shadow.ts" },
    );
    for (const keyword of ["inherit", "unset", "initial", "revert"])
        assert.ok(cpp.includes(`font-effect:${keyword};`), keyword);
});

test("plain text updates retain nodes and hidden text renders after reveal", (t) => {
    runRmlUiFixture(t, "ui-text-updates");
});

test("child and relative selectors track reparenting, sibling and hover changes", (t) => {
    runRmlUiFixture(t, "ui-child-selectors");
});
