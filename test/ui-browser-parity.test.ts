import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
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
