import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
    ENGINE_PROPERTY_DISPATCH_PATH,
    renderEnginePropertyDispatch,
} from "../src/compiler/engine-property-dispatch.js";
import {
    UI_LAYOUT_EXTENTS,
    UI_REFLECTED_ATTRIBUTES,
    uiLayoutExtentCpp,
} from "../src/compiler/ui-operations.js";

test("committed ir_engine_property_dispatch.inl matches rendered output byte-for-byte", () => {
    const onDisk = readFileSync(ENGINE_PROPERTY_DISPATCH_PATH, "utf8");
    assert.equal(onDisk, renderEnginePropertyDispatch());
});

test("generated DOM property dispatch follows canonical UI_REFLECTED_ATTRIBUTES", () => {
    const rendered = renderEnginePropertyDispatch();
    for (const property of [
        "id",
        "className",
        "title",
        "placeholder",
        "alt",
        "name",
    ]) {
        const attr =
            UI_REFLECTED_ATTRIBUTES.get(property)?.attribute ?? property;
        assert.match(
            rendered,
            new RegExp(`key == "${property}"`),
            `expected UI property "${property}" in generated dispatch`,
        );
        assert.match(
            rendered,
            new RegExp(`ui_get_attribute\\(ui_engine, ui, "${attr}"\\)`),
            `expected reflected attribute "${attr}" for "${property}"`,
        );
    }
});

test("an element held as a value resolves its URLs as its typed reads do, on the tags that have them", () => {
    const rendered = renderEnginePropertyDispatch();
    for (const [name, tag] of [
        ["href", "a"],
        ["src", "img"],
    ])
        assert.match(
            rendered,
            new RegExp(
                `if \\(key == "${name}"\\)\\s+return element_has_tag\\(ui_engine, ui,\\s+\\{"${tag}"[^}]*\\}\\)\\s+\\? Value\\(element_url\\(ui_engine, ui, "${name}"\\)\\)\\s+: Value\\(\\);`,
            ),
        );
});

test("an element held as a value reads its layout extents as its typed reads do", () => {
    const rendered = renderEnginePropertyDispatch();
    for (const [name, field] of UI_LAYOUT_EXTENTS)
        assert.ok(
            rendered.includes(
                `if (key == "${name}")\n        return Value(${uiLayoutExtentCpp("ui_engine", "ui", field)});`,
            ),
            name,
        );
});
