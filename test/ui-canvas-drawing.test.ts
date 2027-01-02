import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    transpileForBrowser,
    withBrowserPage,
} from "../src/browser-harness.js";
import { compileIrSource } from "../src/ir/compile.js";
import { htmlPageServer } from "./html-page-server.js";
import { runRmlUiFixtures } from "./native-fixture.js";

const name = "ui-canvas-drawing";

test("a program's Canvas2D drawing matches Chromium's", async (t) => {
    const path = resolve(`test/fixtures/ui-programs/${name}.ts`);
    const source = readFileSync(path, "utf8");
    const drawn = await withBrowserPage(
        htmlPageServer("<!doctype html><body></body>"),
        { serverName: "canvas drawing", headless: true },
        async (page, origin) => {
            await page.goto(origin);
            // The CPU raster, which every machine draws alike.
            await page.evaluate(() => {
                window.close = () => undefined;
                const canvas = HTMLCanvasElement.prototype;
                const getContext = Reflect.get(canvas, "getContext") as (
                    kind: string,
                    options: object,
                ) => unknown;
                Reflect.set(
                    canvas,
                    "getContext",
                    function (this: HTMLCanvasElement, kind: string) {
                        return getContext.call(this, kind, {
                            willReadFrequently: true,
                        });
                    },
                );
            });
            await page.addScriptTag({
                content: transpileForBrowser(source, path),
                type: "module",
            });
            return page.evaluate(() =>
                Array.from(document.querySelectorAll("canvas"), (canvas) => ({
                    id: canvas.id,
                    log: canvas.getAttribute("data-log") ?? "",
                    pixels: Array.from(
                        canvas
                            .getContext("2d")!
                            .getImageData(0, 0, canvas.width, canvas.height)
                            .data,
                    ),
                })),
            );
        },
    );
    assert.ok(drawn.length > 0);
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    for (const { id, log, pixels } of drawn) {
        writeFileSync(join(directory, `${id}.rgba`), Uint8Array.from(pixels));
        writeFileSync(join(directory, `${id}.log`), log);
    }
    writeFileSync(
        join(directory, "cases.txt"),
        drawn.map(({ id }) => `${id}\n`).join(""),
    );
    const { cpp, manifest } = compileIrSource(source, { fileName: path });
    await runRmlUiFixtures(
        t,
        `${name}-suite`,
        [{ name, program: { cpp, features: manifest.features } }],
        { macros: { BBLITE_WORKERS: 1 } },
    );
});
