import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { runRmlUiFixture } from "./native-fixture.js";

function styleSheetSource(css: string): string {
    return `const style = document.createElement("style");\nstyle.textContent = ${JSON.stringify(css)};\ndocument.head.appendChild(style);\n`;
}

test("contain admits layout, paint and style containment and refuses size containment", () => {
    const sheet = (css: string) =>
        compileIrSource(styleSheetSource(css), { fileName: "containment.ts" });
    assert.match(
        sheet("div{contain:layout paint style}").cpp,
        /contain:layout paint style/,
    );
    assert.match(sheet("div{contain:content}").cpp, /contain:content/);
    assert.match(sheet("div{contain:paint}").cpp, /contain:paint/);
    assert.match(sheet("div{contain:style}").cpp, /contain:style/);
    for (const value of [
        "size",
        "inline-size layout",
        "strict",
        "layout layout",
        "paint blink",
    ])
        assert.throws(
            () => sheet(`div{contain:${value}}`),
            /Retained UI style property 'contain' is not lowered/,
            value,
        );
});

test("native containment positions, clips and stacks elements per CSS containment", (t) => {
    runRmlUiFixture(t, "ui-containment-layout", {
        macros: { BBLITE_HAS_DOM_INPUT: 1 },
    });
});
