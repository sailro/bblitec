/** What the dynamic runtime refuses at run time, where JavaScript answers something else. */
import assert from "node:assert/strict";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import {
    OBSERVE_CONSOLE_FLAGS,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    runHeaderFixture,
} from "./native-fixture.js";

const native = optionalNativeFixtureTools(false);

void test(
    "the runtime names the construct it does not represent",
    { skip: !native },
    () => {
        runHeaderFixture(native!, "ir-refusals-check", [
            "/DBBLITE_WORKERS=1",
            "/DBBLITE_OFFSCREEN_SURFACES=1",
            "/DBBLITE_WEB_OBJECTS=1",
        ]);
    },
);

void test("a write at an index that is no array index throws and leaves the elements", (t) => {
    const { cpp } = compileIrSource(
        `
const attempt = (run: () => void): void => {
    try { run(); console.log("written"); } catch (error) { console.log((error as Error).message); }
};
const at = (index: number): number => (Math.random() > 2 ? 0 : index);
const numbers = [1, 2, 3];
for (const index of [1.5, -1, NaN, 2 ** 32 - 1, -0, 3])
    attempt(() => { numbers[at(index)] = 9; });
console.log(numbers.join());
const rows = [{ a: 1 }, { a: 2 }];
attempt(() => { rows[at(0.5)] = { a: 9 }; });
console.log(rows.map((row) => row.a).join());
const either = (list: number[] | Float32Array): void => { attempt(() => { list[at(0.5)] = 9; }); console.log(list.join()); };
either([1, 2]);
either(new Float32Array([1, 2]));
`,
        { fileName: "write-index.ts" },
    );
    assert.doesNotMatch(cpp, /array_index_write\(.*\barray_index\(/);
    if (!native) {
        t.skip("Requires the Windows native fixture compiler.");
        return;
    }
    runGeneratedProgram(native, "ir-refusals/write-index", cpp, {
        expectedOutput: [
            ...["1.5", "-1", "NaN", "4294967295"].map(
                (index) => `Array index write out of range: ${index}.`,
            ),
            "written",
            "written",
            "9,2,3,9",
            "Array index write out of range: 0.5.",
            "1,2",
            "Array index write out of range: 0.5.",
            "1,2",
            "written",
            "1,2",
            "",
        ].join("\n"),
        flags: OBSERVE_CONSOLE_FLAGS,
    });
});
