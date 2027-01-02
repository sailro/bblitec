import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { InventoryReport } from "../src/ir/inventory.js";
import { surveyRefusals } from "../src/refusal-survey.js";

test("a survey collects each program's refusals in a child process", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-refusal-survey-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const refusing = join(root, "refusing.ts");
    writeFileSync(
        refusing,
        "const kept = [1, 2, 3].length;\nconsole.log(kept);\neval('1');\n",
    );
    const compiling = join(root, "compiling.ts");
    writeFileSync(compiling, "console.log([1, 2, 3].length);\n");
    const directory = join(root, "out");
    const inventory = () =>
        JSON.parse(
            readFileSync(join(directory, "inventory.json"), "utf8"),
        ) as InventoryReport & {
            measured: { runs: { entry: string; outcome: string }[] };
        };
    const survey = (previousPath?: string): Promise<readonly string[]> =>
        surveyRefusals({
            programs: [refusing, compiling],
            adHoc: {},
            directory,
            rank: "weight",
            ...(previousPath === undefined ? {} : { previousPath }),
        });

    assert.deepEqual(await survey(), []);
    const { classes, entries, measured } = inventory();
    assert.deepEqual(
        measured.runs.map(({ entry, outcome }) => [entry, outcome]),
        [
            [refusing, "refused"],
            [compiling, "compiled"],
        ],
    );
    assert.equal(classes.length, 1);
    // Sites are named from the folder of a program outside the repository.
    assert.equal(entries[0]?.refusals[0]?.file, "refusing.ts");
    assert.equal(entries[0]?.refusals[0]?.line, 3);
    const markdown = (): string =>
        readFileSync(join(directory, "inventory.md"), "utf8");
    assert.doesNotMatch(markdown(), /Changes since/);

    await survey(join(directory, "inventory.json"));
    assert.match(markdown(), /Changes since .*: skipped lines 0\./);
});
