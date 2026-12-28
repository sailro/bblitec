import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { basename, join, resolve } from "node:path";
import test from "node:test";
import {
    transpileForBrowser,
    withBrowserPage,
} from "../src/browser-harness.js";
import { compileIrSource } from "../src/ir/compile.js";
import { emitUpstreamGenerated } from "../src/upstream-lower.js";
import { runRmlUiFixture } from "./native-fixture.js";

const program = resolve("test/fixtures/browser-parity");

/** A page whose module is the program, each of its files transpiled as it is asked for. */
function programServer(): Server {
    return createServer((request, response) => {
        const path = new URL(request.url ?? "/", "http://page").pathname;
        if (!path.endsWith(".js")) {
            response.writeHead(200, { "Content-Type": "text/html" });
            response.end(
                '<!doctype html><html lang="en"><body><script type="module" src="/index.js"></script></body></html>',
            );
            return;
        }
        const name = `${basename(path, ".js")}.ts`;
        response.writeHead(200, { "Content-Type": "text/javascript" });
        response.end(
            transpileForBrowser(
                readFileSync(join(program, name), "utf8"),
                name,
            ),
        );
    });
}

/** What the program logs in Chromium. */
function browserLog(): Promise<string> {
    return withBrowserPage(
        programServer(),
        { serverName: "browser parity server", headless: true },
        async (page, origin) => {
            const errors: string[] = [];
            page.on("pageerror", (error) => errors.push(error.message));
            await page.goto(origin);
            const text = await page
                .locator("#log")
                .textContent({ timeout: 20_000 })
                .catch((error: unknown) => {
                    throw new Error(
                        `The page logged nothing. ${errors.join(" ")}`,
                        { cause: error },
                    );
                });
            return text ?? "";
        },
    );
}

test("DOM operations have Chromium's effects in the native Window", async (t) => {
    const directory = resolve("artifacts/browser-parity");
    mkdirSync(directory, { recursive: true });
    const expected = await browserLog();
    writeFileSync(join(directory, "expected.txt"), expected);
    const fileName = join(program, "index.ts");
    const { cpp } = compileIrSource(readFileSync(fileName, "utf8"), {
        fileName,
    });
    writeFileSync(join(directory, "program.hpp"), cpp);
    emitUpstreamGenerated(directory, ["core", "backend:sdl"]);
    runRmlUiFixture(t, "browser-parity", {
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
});
