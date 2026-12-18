import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { runRmlUiFixture } from "./native-fixture.js";

const sheet = (css: string) =>
    compileIrSource(
        `const rules = document.createElement("style");
rules.textContent = ${JSON.stringify(css)};
document.head.append(rules);`,
        { fileName: "container.ts" },
    );

test("container rules preserve their conditions through emission", () => {
    const css = `.parent{container-type:inline-size}.reset{container-type:normal}
        .nested{container-type:inherit}.dynamic{container-type:var(--Kind, inline-size)}
        @media(max-width:800px){@container(max-width:320px){.row{display:grid;grid-template-columns:1fr}.row:hover{opacity:.5}}}
        @container(max-width:320px){@container(max-width:200px){.small{height:10px}}}
        @container(max-width:320px){@media(prefers-reduced-motion:reduce){.row{transition:none}}}`;
    const { cpp } = sheet(css);
    assert.match(cpp, /"parent", "container-type:inline-size"/);
    assert.match(cpp, /"reset", "container-type:normal"/);
    assert.match(cpp, /"nested", "container-type:inherit"/);
    assert.ok(
        cpp.includes('"dynamic", "container-type:var(--Kind, inline-size)"'),
    );
    assert.match(
        cpp,
        /"display:grid;grid-template-columns:1fr;--bbl-authored-display:1;", \.viewport = \{\.max_width = 800\.0\}, \.container_max_width = 320\.0\}\);/,
    );
    assert.match(cpp, /\.hover = true, \.container_max_width = 320\.0/);
    assert.match(
        cpp,
        /"small", \.style = "height:10px", \.container_max_width = 200\.0\}/,
    );
    assert.match(
        cpp,
        /\.container_max_width = 320\.0, \.media = \{\.reduced_motion = true\}\}\);/,
    );
});

test("container admission refuses unrepresented query forms and native implementation selectors", () => {
    for (const header of [
        "@container sidebar (max-width:320px)",
        "@container(min-width:320px)",
        "@container(max-height:320px)",
        "@container style(--theme:dark)",
        "@container(max-width:-1px)",
        "@container(max-width:2em)",
    ])
        assert.throws(
            () => sheet(`${header}{.row{height:20px}}`),
            /Retained stylesheet selector/,
        );
    for (const value of [
        "size",
        "scroll-state",
        "inline-size scroll-state",
        "var(--kind, size)",
    ])
        assert.throws(
            () => sheet(`.row{container-type:${value}}`),
            /container-type/,
        );
    assert.throws(
        () => sheet(".row:bbl-container-max-width(320){height:20px}"),
        /Retained stylesheet selector/,
    );
});

test("known container type writes use the same grammar as stylesheets", () => {
    const write = (value: string) =>
        compileIrSource(
            `const box = document.createElement("div");
document.body.appendChild(box);
box.style.setProperty("container-type", ${JSON.stringify(value)});`,
            { fileName: "container-write.ts" },
        );
    for (const value of [
        "initial",
        "inherit",
        "unset",
        "revert",
        "revert-layer",
        "var(--Kind)",
        "var(--Kind, normal)",
    ])
        assert.ok(write(value).cpp.includes(JSON.stringify(value)), value);
    assert.throws(() => write("size"), /container-type/);
});

test("native size queries settle nearest-container cascades and intrinsic containment", (t) =>
    runRmlUiFixture(t, "ui-container-queries"));
