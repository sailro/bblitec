import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { withBrowserPage } from "../src/browser-harness.js";
import { stringLiteral } from "../src/cpp-literals.js";
import { htmlPageServer } from "./html-page-server.js";
import { runRmlUiFixtures } from "./native-fixture.js";

const fonts = [
    "16px Arial",
    "bold 16px Arial",
    "700 64px Arial",
    "italic 12.5px Arial",
    "Bold ITALIC 12PX arial",
    "italic 350 12px/1.5 Arial, sans-serif",
    "normal normal 12px / 20px serif",
    '900 20px "Courier New", monospace',
    "  bold   14px   monospace  ",
    "12pt Arial",
    "1in Arial",
    "0px Arial",
    // Not a font: the context keeps the one it had.
    "",
    "16px",
    "Arial",
    "16 Arial",
    "-4px Arial",
    "bold",
    "bold bold 16px Arial",
    "italic italic 16px Arial",
    "1001 16px Arial",
    "loud 16px Arial",
    "16px Arial,",
    "16px , Arial",
    "bold16px Arial",
    "inherit",
];

/** Fonts Chromium takes and the retained text does not represent. */
const refused = [
    "2em Arial",
    "120% Arial",
    "large Arial",
    "calc(4px + 8px) Arial",
    "oblique 16px Arial",
    "small-caps 16px Arial",
    "condensed 16px Arial",
    "bolder 16px Arial",
    "caption",
];

test("a canvas font keeps what Chromium keeps of it and draws at its size", async (t) => {
    const kept = await withBrowserPage(
        htmlPageServer("<!doctype html><body></body>"),
        { serverName: "canvas font", headless: true },
        async (page, origin) => {
            await page.goto(origin);
            return page.evaluate((values) => {
                const ctx = document.createElement("canvas").getContext("2d")!;
                return values.map((value) => {
                    ctx.font = "11px serif";
                    ctx.font = value;
                    return ctx.font;
                });
            }, fonts);
        },
    );
    // Chromium names a weight of 700 and quotes with double quotes; the families' case and
    // quotes stay as the program wrote them.
    const directory = resolve("artifacts/ui-canvas-font");
    mkdirSync(directory, { recursive: true });
    const rows = [
        ...fonts.map((font, index) => {
            const text = kept[index]!.replace(/\bbold /, "700 ");
            return [font, text];
        }),
        ...refused.map((font) => [font, "refused"]),
    ];
    writeFileSync(
        join(directory, "cases.hpp"),
        `#pragma once
#include <array>
#include <string_view>
#include <utility>
inline const std::array<std::pair<std::string_view, std::string_view>, ${rows.length}> canvas_fonts{{
${rows.map((row) => `{${row.map(stringLiteral).join(", ")}}`).join(",\n")}
}};
`,
    );
    await runRmlUiFixtures(
        t,
        "ui-canvas-font-suite",
        [{ name: "ui-canvas-font" }],
        {
            macros: { BBLITE_WORKERS: 1 },
            includeDirectories: [directory],
        },
    );
});
