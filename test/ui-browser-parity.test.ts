import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type { Page } from "playwright-core";
import { compileIrSource } from "../src/ir/compile.js";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import { browserLog, playGestures } from "./browser-parity.js";
import { runRmlUiFixture } from "./native-fixture.js";

/** Runs a program of `test/fixtures` in Chromium, then natively: its check compares the logs. */
async function sameLog(
    t: TestContext,
    name: string,
    drive?: (page: Page) => Promise<void>,
    macros: Readonly<Record<string, number>> = {},
): Promise<void> {
    const program = resolve("test/fixtures", name);
    const directory = resolve("artifacts", name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "expected.txt"),
        await browserLog(program, drive),
    );
    const fileName = join(program, "index.ts");
    const { cpp } = compileIrSource(readFileSync(fileName, "utf8"), {
        fileName,
    });
    writeFileSync(join(directory, "program.hpp"), cpp);
    emitUpstreamGenerated(directory, ["core", "backend:sdl"]);
    runRmlUiFixture(t, name, {
        imageDecoder: true,
        macros: {
            BBLITE_WORKERS: 1,
            BBLITE_OFFSCREEN_SURFACES: 1,
            BBLITE_HAS_DOM_INPUT: 1,
            BBLITE_UI_INLINE_SVG: 1,
            BBLITE_WEB_OBJECTS: 1,
            BBLITE_HAS_PBR_RENDERER: 0,
            BBLITE_HAS_SDL_GPU: 1,
            BBLITE_HAS_DAWN: 0,
            ...macros,
        },
        includeDirectories: [join(directory, "upstream/include")],
    });
}

test("DOM operations have Chromium's effects in the native Window", (t) =>
    sameLog(t, "browser-parity"));

test("a mouse and a keyboard have Chromium's effects in the native Window", (t) =>
    sameLog(t, "browser-input", (page) =>
        playGestures(
            page,
            readFileSync("test/fixtures/browser-input/gestures.txt", "utf8"),
        ),
    ));

/** The folder both hosts give the picker: each file's path and text. */
const SAVES = [
    ["first.txt", "first\n"],
    ["second.txt", "é"],
    ["nested/deep.txt", "deep"],
] as const;

test("a picked folder's handles have Chromium's effects in the native Window", (t) => {
    const folder = resolve("artifacts/browser-files/saves");
    rmSync(folder, { recursive: true, force: true });
    for (const [path, text] of SAVES) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    return sameLog(
        t,
        "browser-files",
        async (page) => {
            // No test can answer the browser's own dialog: its picker gives a folder of the origin's.
            await page.evaluate(async (files) => {
                const root = await navigator.storage.getDirectory();
                const saves = await root.getDirectoryHandle("saves", {
                    create: true,
                });
                for (const [path, text] of files) {
                    const names = path.split("/");
                    let parent = saves;
                    for (const name of names.slice(0, -1))
                        parent = await parent.getDirectoryHandle(name, {
                            create: true,
                        });
                    const file = await parent.getFileHandle(names.at(-1)!, {
                        create: true,
                    });
                    const stream = await file.createWritable();
                    await stream.write(text);
                    await stream.close();
                }
                Object.assign(window, {
                    showDirectoryPicker: () => Promise.resolve(saves),
                });
            }, SAVES);
            await page.mouse.click(10, 10);
        },
        { BBLITE_HAS_BROWSER_FILE: 1, BBLITE_HAS_FILE_SYSTEM: 1 },
    );
});
