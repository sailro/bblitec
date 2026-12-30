import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    transpileForBrowser,
    withBrowserPage,
} from "../src/browser-harness.js";
import { compileIrSource } from "../src/ir/compile.js";
import { htmlPageServer } from "./html-page-server.js";
import {
    HEADLESS_REALM_FLAGS,
    headlessRealmHost,
    irRuntimeMacroFlags,
    nativeFixtureVcpkgRoot,
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const native = optionalNativeFixtureTools(false);

test(
    "compression streams give Chromium's bytes and errors",
    { skip: !native },
    async () => {
        const path = resolve("test/fixtures/compression-streams/program.ts");
        const source = readFileSync(path, "utf8");
        const lines = await withBrowserPage(
            htmlPageServer("<!doctype html>"),
            { serverName: "compression streams", headless: true },
            async (page, origin) => {
                const logged: string[] = [];
                page.on("console", (message) => logged.push(message.text()));
                await page.goto(origin);
                const closed = page.evaluate(
                    () =>
                        new Promise<void>((done) => {
                            window.close = () => done();
                        }),
                );
                await page.addScriptTag({
                    content: transpileForBrowser(source, path),
                    type: "module",
                });
                await closed;
                return logged;
            },
        );
        const { cpp, manifest } = compileIrSource(source, { fileName: path });
        assert.ok(manifest.features.includes("platform:compression"));
        const posix = (file: string): string => file.replaceAll("\\", "/");
        const library = (name: string): string =>
            `#pragma comment(lib, "${posix(join(nativeFixtureVcpkgRoot, "lib", name))}")\n`;
        runGeneratedProgram(
            native!,
            "compression-streams",
            `${cpp}${headlessRealmHost({ timeoutMs: 30000 })}
${library("z.lib")}${library("deflate.lib")}#include "${posix(resolve("native/src/pal_compression.cpp"))}"
`,
            {
                flags: [
                    ...irRuntimeMacroFlags(manifest.features),
                    ...HEADLESS_REALM_FLAGS.filter(
                        (flag) => !flag.includes("BBLITE_HAS_UI"),
                    ),
                    ...OBSERVE_CONSOLE_FLAGS,
                ],
                timeoutMs: 60000,
                expectedOutput: `${lines.join("\n")}\n`,
            },
        );
    },
);
