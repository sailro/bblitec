// Inventory of what the IR pipeline refuses over a program, without compiling
// its C++: each entry runs through every IR stage, emission included, in
// collect mode (compileIrSource's "collect"), which records each refusal and
// skips the smallest unit holding it, so the stages go on over the rest.
// Writes <out>/inventory.json (every refusal, the classes ranked, the lines
// reached, lowered and skipped, time and memory) and <out>/inventory.md.
// Usage, from the repository root after `npm run build`:
//   node --max-old-space-size=16384 tools/ir-inventory.mjs [--out <dir>] [--root <dir>] <entry.ts>...
// `--out` defaults to artifacts/inventory; site files are named relative to
// `--root` (default: the working directory). An entry the stages crash on
// (anything but a refusal) is reported and makes the exit code 1.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readAssetBytesSync } from "../dist/src/compiler/asset-bytes-sync.js";
import { compileIrSource, IrRefusals } from "../dist/src/ir/compile.js";
import { RefusalInventory } from "../dist/src/ir/inventory.js";

const { values, positionals } = parseArgs({
    options: {
        out: { type: "string", default: "artifacts/inventory" },
        root: { type: "string", default: "." },
    },
    allowPositionals: true,
});
if (positionals.length === 0)
    throw new Error(
        "Usage: node tools/ir-inventory.mjs [--out <dir>] [--root <dir>] <entry.ts>...",
    );
const out = resolve(values.out);
const inventory = new RefusalInventory(resolve(values.root));

/** @typedef {{ entry: string, seconds: number, outcome: "refused" | "compiled" | "crashed", crash?: string }} EntryRun */
/** @type {EntryRun[]} */
const runs = [];
const started = performance.now();
for (const path of positionals) {
    const entry = resolve(path);
    const entryStarted = performance.now();
    /** @type {EntryRun["outcome"]} */
    let outcome = "compiled";
    /** @type {string | undefined} */
    let crash;
    try {
        compileIrSource(
            readFileSync(entry, "utf8"),
            { fileName: entry, readAssetBytes: readAssetBytesSync },
            "collect",
        );
    } catch (error) {
        if (error instanceof IrRefusals) {
            outcome = "refused";
            inventory.add(entry, error);
        } else {
            outcome = "crashed";
            crash =
                error instanceof Error
                    ? (error.stack ?? error.message)
                    : String(error);
        }
    }
    const seconds = (performance.now() - entryStarted) / 1000;
    runs.push({ entry: path, seconds, outcome, ...(crash ? { crash } : {}) });
    console.error(`${path}: ${outcome} in ${seconds.toFixed(1)} s`);
}

const report = inventory.report();
const usage = process.resourceUsage();
const measured = {
    seconds: (performance.now() - started) / 1000,
    // Peak resident set size of the process, every entry's run included.
    peakRssMiB: usage.maxRSS / 1024,
    runs,
};
mkdirSync(out, { recursive: true });
writeFileSync(
    join(out, "inventory.json"),
    JSON.stringify({ measured, ...report }, null, 1),
);
writeFileSync(join(out, "inventory.md"), markdown());
console.log(
    JSON.stringify({
        lines: report.lines,
        classes: report.classes.length,
        seconds: Math.round(measured.seconds),
        peakRssMiB: Math.round(measured.peakRssMiB),
    }),
);
process.exitCode = runs.some((run) => run.outcome === "crashed") ? 1 : 0;

/** @param {number | undefined} value */
function count(value) {
    return value === undefined ? "unknown" : value.toLocaleString("en-US");
}

/** @param {string} text */
function cell(text) {
    return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function markdown() {
    /** @type {Map<string, { classes: number, occurrences: number, weight: number }>} */
    const groups = new Map();
    for (const each of report.classes) {
        const group = groups.get(each.group) ?? {
            classes: 0,
            occurrences: 0,
            weight: 0,
        };
        group.classes++;
        group.occurrences += each.occurrences;
        group.weight += each.weight;
        groups.set(each.group, group);
    }
    const ranked = report.classes.filter((each) => each.group !== "cascade");
    return [
        "# IR refusal inventory",
        "",
        `Entries: ${positionals.join(", ")}. ${measured.seconds.toFixed(0)} s, peak RSS ${measured.peakRssMiB.toFixed(0)} MiB.`,
        "",
        "| Lines | Reached | Lowered | Skipped |",
        "| --- | ---: | ---: | ---: |",
        `| All entries | ${count(report.lines.reached)} | ${count(report.lines.lowered)} | ${count(report.lines.skipped)} |`,
        ...report.entries.map(
            (entry) =>
                `| ${cell(entry.entry)} | ${count(entry.lines.reached)} | ${count(entry.lines.lowered)} | ${count(entry.lines.skipped)} |`,
        ),
        "",
        "| Entry | Outcome | Seconds | Refusals | Stopped at |",
        "| --- | --- | ---: | ---: | --- |",
        ...runs.map((run) => {
            const entry = report.entries.find(
                (each) =>
                    resolve(values.root, each.entry) === resolve(run.entry),
            );
            const stopped = entry?.stopped;
            return `| ${cell(run.entry)} | ${run.outcome} | ${run.seconds.toFixed(1)} | ${entry?.refusals.length ?? 0} | ${stopped ? cell(`${stopped.file}:${stopped.line} ${stopped.message}`) : run.crash ? cell(run.crash.split("\n")[0] ?? "") : ""} |`;
        }),
        "",
        "| Group | Classes | Occurrences | Weight |",
        "| --- | ---: | ---: | ---: |",
        ...[...groups].map(
            ([group, tally]) =>
                `| ${group} | ${tally.classes} | ${tally.occurrences} | ${tally.weight} |`,
        ),
        "",
        "## Classes, ranked by weight",
        "",
        "Weight: lines of the units skipped for the class, cascades included, each line counted once.",
        "",
        "| # | Construct | Group | Occurrences | Sites | Weight |",
        "| ---: | --- | --- | ---: | ---: | ---: |",
        ...ranked.map(
            (each, index) =>
                `| ${index + 1} | ${cell(each.construct)} | ${each.group} | ${each.occurrences} | ${each.sites} | ${each.weight} |`,
        ),
        "",
        "## First sites",
        "",
        ...ranked.flatMap((each, index) => [
            `${index + 1}. ${cell(each.construct)}`,
            ...each.first.map(
                (site) =>
                    `   - \`${site.file}:${site.line}:${site.column}\` in \`${site.function}\`: ${cell(site.message)}`,
            ),
        ]),
        "",
    ].join("\n");
}
