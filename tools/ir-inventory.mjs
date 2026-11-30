// Inventory of what the IR pipeline refuses over a program, without compiling
// its C++: each entry runs through every IR stage, emission included, in
// collect mode (compileIrSource's "collect"), which records each refusal and
// skips the smallest unit holding it, so the stages go on over the rest.
// Writes <out>/inventory.json (every refusal, the classes ranked, the lines
// reached, lowered and skipped, time and memory) and <out>/inventory.md.
// Usage, from the repository root after `npm run build`:
//   node --max-old-space-size=16384 tools/ir-inventory.mjs [--out <dir>] [--root <dir>] [--previous <inventory.json>] <entry.ts>...
//   node --max-old-space-size=16384 tools/ir-inventory.mjs --registry [--out <dir>] [--previous <inventory.json>]
// `--out` defaults to artifacts/inventory; site files are named relative to
// `--root` (default: the working directory); `--previous` adds each class's
// and the lines' change since an earlier inventory. `--registry` takes every
// registry scene instead, with its registry options the IR pipeline takes
// (TAKEN_OPTIONS; the others, a host page's, are counted as not taken), and
// ranks the classes by the scenes they block (the first refusal of each). An
// entry the stages crash on (anything but a refusal) is reported and makes the
// exit code 1.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readAssetBytesSync } from "../dist/src/compiler/asset-bytes-sync.js";
import {
    compileIrSource,
    IrRefusals,
    TAKEN_OPTIONS,
} from "../dist/src/ir/compile.js";
import { pinnedLabPublicUrl } from "../dist/src/pinned-lab-public.js";
import {
    registrySceneCompileOptions,
    sceneReferencePage,
    scenes,
} from "../dist/src/scene-registry.js";
import { RefusalInventory } from "../dist/src/ir/inventory.js";

const { values, positionals } = parseArgs({
    options: {
        out: { type: "string", default: "artifacts/inventory" },
        root: { type: "string", default: "." },
        previous: { type: "string" },
        registry: { type: "boolean", default: false },
    },
    allowPositionals: true,
});
if ((positionals.length === 0) === !values.registry)
    throw new Error(
        "Usage: node tools/ir-inventory.mjs [--out <dir>] [--root <dir>] (<entry.ts>... | --registry)",
    );
const out = resolve(values.out);
/** @typedef {{ construct: string, group: string, occurrences: number, weight: number }} PreviousClass */
/** @type {{ lines: { skipped: number }, classes: PreviousClass[] } | undefined} */
const previous = values.previous
    ? JSON.parse(readFileSync(values.previous, "utf8"))
    : undefined;
/** @type {Map<string, PreviousClass & { rank: number }>} */
const before = new Map(
    (previous?.classes ?? [])
        .filter((each) => each.group !== "cascade")
        .map((each, index) => [each.construct, { ...each, rank: index + 1 }]),
);
const inventory = new RefusalInventory(resolve(values.root));

/**
 * An entry to compile: its name, its source file, the compile options it
 * takes, and the registry options the IR pipeline does not take.
 * @typedef {{ entry: string, file: string, options: () => import("../dist/src/compiler/types.js").CompileOptions, dropped: () => string[] }} Target
 */
/** @type {Target[]} */
const targets = values.registry
    ? scenes.map((scene) => {
          const file = resolve(scene.source);
          const registered = () =>
              Object.entries(registrySceneCompileOptions(scene));
          return {
              entry: scene.id,
              file,
              // A page's public directory is its scene's, which the page
              // options the IR does not take would carry; root-relative
              // assets resolve on the lab's public URL, as `scene` compiles.
              options: () => ({
                  publicUrl: pinnedLabPublicUrl(),
                  ...Object.fromEntries(
                      registered().filter(([option]) =>
                          TAKEN_OPTIONS.has(option),
                      ),
                  ),
                  ...(sceneReferencePage(scene).publicDir === undefined
                      ? {}
                      : { publicDir: sceneReferencePage(scene).publicDir }),
                  readAssetBytes: readAssetBytesSync,
              }),
              dropped: () =>
                  registered()
                      .filter(
                          ([option, value]) =>
                              value !== undefined && !TAKEN_OPTIONS.has(option),
                      )
                      .map(([option]) => option),
          };
      })
    : positionals.map((path) => {
          const file = resolve(path);
          return {
              entry: relative(resolve(values.root), file).replace(/\\/g, "/"),
              file,
              options: () => ({
                  fileName: file,
                  readAssetBytes: readAssetBytesSync,
              }),
              dropped: () => [],
          };
      });
/** @typedef {{ entry: string, seconds: number, outcome: "refused" | "compiled" | "crashed", dropped: string[], output?: string, crash?: string }} EntryRun */
/** @type {EntryRun[]} */
const runs = [];
const started = performance.now();
for (const target of targets) {
    const entryStarted = performance.now();
    /** @type {EntryRun["outcome"]} */
    let outcome = "compiled";
    /** @type {string | undefined} */
    let crash;
    /** @type {string[]} */
    let dropped = [];
    /** @type {string | undefined} */
    let output;
    try {
        dropped = target.dropped();
        const result = compileIrSource(
            readFileSync(target.file, "utf8"),
            target.options(),
            "collect",
        );
        // What a compiled entry generates: its C++ files and manifest.
        const digest = createHash("sha256");
        for (const [name, cpp] of [...result.cppFiles].sort(([left], [right]) =>
            left.localeCompare(right),
        ))
            digest.update(name).update(cpp);
        output = digest
            .update(JSON.stringify(result.manifest))
            .digest("hex")
            .slice(0, 16);
    } catch (error) {
        if (error instanceof IrRefusals) {
            outcome = "refused";
            inventory.add(target.entry, error);
        } else {
            outcome = "crashed";
            crash =
                error instanceof Error
                    ? (error.stack ?? error.message)
                    : String(error);
        }
    }
    const seconds = (performance.now() - entryStarted) / 1000;
    runs.push({
        entry: target.entry,
        seconds,
        outcome,
        dropped,
        ...(output ? { output } : {}),
        ...(crash ? { crash } : {}),
    });
    console.error(`${target.entry}: ${outcome} in ${seconds.toFixed(1)} s`);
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

/**
 * A count's change since the previous inventory, when there is one.
 * @param {number} now
 * @param {number | undefined} then
 */
function delta(now, then) {
    if (!previous) return "";
    if (then === undefined) return " | new";
    const change = now - then;
    return ` | ${change > 0 ? "+" : ""}${change}`;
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
    // The registry's classes rank by the scenes they block; a program's by weight.
    const ranked = report.classes
        .filter((each) => each.group !== "cascade")
        .sort((a, b) =>
            values.registry
                ? b.blocks - a.blocks ||
                  b.entries - a.entries ||
                  b.weight - a.weight
                : 0,
        );
    /** @type {Map<string, number>} */
    const dropped = new Map();
    for (const run of runs)
        for (const option of run.dropped)
            dropped.set(option, (dropped.get(option) ?? 0) + 1);
    const outcomes = ["compiled", "refused", "crashed"].map(
        (outcome) =>
            `${runs.filter((run) => run.outcome === outcome).length} ${outcome}`,
    );
    return [
        "# IR refusal inventory",
        "",
        values.registry
            ? `Registry scenes: ${runs.length} (${outcomes.join(", ")}). ${measured.seconds.toFixed(0)} s, peak RSS ${measured.peakRssMiB.toFixed(0)} MiB.`
            : `Entries: ${positionals.join(", ")}. ${measured.seconds.toFixed(0)} s, peak RSS ${measured.peakRssMiB.toFixed(0)} MiB.`,
        "",
        ...(dropped.size > 0
            ? [
                  `Registry options the IR pipeline does not take, by scenes: ${[...dropped].map(([option, scenes]) => `${option} ${scenes}`).join(", ")}.`,
                  "",
              ]
            : []),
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
                (each) => each.entry === run.entry,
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
        values.registry
            ? "## Classes, ranked by the entries they block"
            : "## Classes, ranked by weight",
        "",
        "Blocks: entries whose first refusal (where a compile stops) is the class. Weight: lines of the units skipped for the class, cascades included, each line counted once.",
        "",
        ...(previous
            ? [
                  `Changes since ${values.previous}: skipped lines ${delta(report.lines.skipped, previous.lines.skipped).slice(3)}.`,
                  "",
                  "| # | Was | Construct | Group | Blocks | Entries | Occurrences | Δ | Sites | Weight | Δ |",
                  "| ---: | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
              ]
            : [
                  "| # | Construct | Group | Blocks | Entries | Occurrences | Sites | Weight |",
                  "| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |",
              ]),
        ...ranked.map((each, index) => {
            const then = before.get(each.construct);
            return previous
                ? `| ${index + 1} | ${then?.rank ?? ""} | ${cell(each.construct)} | ${each.group} | ${each.blocks} | ${each.entries} | ${each.occurrences}${delta(each.occurrences, then?.occurrences)} | ${each.sites} | ${each.weight}${delta(each.weight, then?.weight)} |`
                : `| ${index + 1} | ${cell(each.construct)} | ${each.group} | ${each.blocks} | ${each.entries} | ${each.occurrences} | ${each.sites} | ${each.weight} |`;
        }),
        ...(previous
            ? [
                  "",
                  "Gone since the previous inventory:",
                  "",
                  ...[...before.values()]
                      .filter(
                          (each) =>
                              !ranked.some(
                                  (now) => now.construct === each.construct,
                              ),
                      )
                      .map(
                          (each) =>
                              `- ${cell(each.construct)} (was #${each.rank}: ${each.occurrences} occurrences, weight ${each.weight})`,
                      ),
              ]
            : []),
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
