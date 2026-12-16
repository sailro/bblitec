import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { runRmlUiFixture } from "./native-fixture.js";

test("balanced columns admit counts, solid rules and unbreakable child blocks", () => {
    const sheet = (css: string) =>
        compileIrSource(
            `const style = document.createElement("style");
style.textContent = ${JSON.stringify(css)};
document.head.appendChild(style);`,
            { fileName: "columns.ts" },
        );
    const { cpp } = sheet(
        "section{columns:2;column-gap:16px;column-rule:1px solid #123456}article{break-inside:avoid}",
    );
    assert.match(cpp, /columns:2/);
    assert.match(cpp, /column-rule:1px solid #123456/);
    assert.match(cpp, /break-inside:avoid/);
    for (const declaration of [
        "columns:0",
        "columns:2.5",
        "columns:257",
        "columns:12em 2",
        "column-rule:1px dotted blue",
        "break-inside:avoid-page",
    ])
        assert.throws(
            () => sheet(`section{${declaration}}`),
            /Retained UI style property '(columns|column-rule|break-inside)' is not lowered/,
            declaration,
        );
});

test("native columns balance boxes, place rules and hit the moved children", (t) =>
    runRmlUiFixture(t, "ui-columns"));
