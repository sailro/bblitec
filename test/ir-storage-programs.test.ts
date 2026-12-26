/**
 * Programs whose objects native code holds (src/ir/storage*.ts), one a
 * topic, in test/fixtures/storage-programs: each prints natively what it
 * prints in Node.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import {
    irRuntimeMacroFlags,
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgramAsync,
    withLocaleSupport,
} from "./native-fixture.js";
import { nodeSettled } from "./language-construct-programs.js";

const native = optionalNativeFixtureTools(false);
const folder = resolve("test/fixtures/storage-programs");

void test(
    "natively held objects behave as in Node",
    { concurrency: 4, skip: !native },
    async (t) => {
        await Promise.all(
            readdirSync(folder).map((file) =>
                t.test(basename(file, ".ts"), async () => {
                    const fileName = join(folder, file);
                    const source = readFileSync(fileName, "utf8");
                    const expected = await nodeSettled(source);
                    assert.equal(expected.uncaught, undefined);
                    const { cpp, manifest } = compileIrSource(source, {
                        fileName,
                    });
                    await runGeneratedProgramAsync(
                        native!,
                        `ir-storage-programs/${basename(file, ".ts")}`,
                        withLocaleSupport(cpp, manifest.features),
                        {
                            expectedOutput: expected.stdout,
                            flags: [
                                ...OBSERVE_CONSOLE_FLAGS,
                                ...irRuntimeMacroFlags(manifest.features),
                            ],
                        },
                    );
                }),
            ),
        );
    },
);
