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
// registry scene instead, as its build compiles it: its registry options
// (registrySceneCompileOptions; one the IR pipeline does not take refuses),
// under its import conditions (a scene of other conditions than this
// process's compiles in a child process built under them, --part), and ranks
// the classes by the scenes they block (the first refusal of each). An entry
// the stages crash on (anything but a refusal) is reported and makes the exit
// code 1.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { readAssetBytesSync } from "../dist/src/compiler/asset-bytes-sync.js";
import {
    buildConditionsEnvironment,
    pinnedBuildConditions,
} from "../dist/src/compiler-node-flags.js";
import { holdDistLock } from "../dist/src/dist-lock.js";
import {
    hostPageCompileOptions,
    isHostPagePath,
    readHostPage,
} from "../dist/src/host-page.js";
import { compileIrSource, IrRefusals } from "../dist/src/ir/compile.js";
import {
    registrySceneCompileOptions,
    scenes,
} from "../dist/src/scene-registry.js";
import { RefusalInventory } from "../dist/src/ir/inventory.js";
import { artifactDirectory } from "../dist/src/tooling/artifacts.js";
import {
    hasHelpFlag,
    parseFlags,
    usageFromSpec,
} from "../dist/src/tooling/flags.js";
import { writeJsonRecord } from "../dist/src/tooling/records.js";
import { writeReport } from "../dist/src/tooling/reports.js";

/** @type {import("../src/tooling/flags.js").FlagSpec} */
const FLAGS = {
    // `--part` / `--part-out`: a child's share of the registry under another condition set.
    value: [
        "--out",
        "--root",
        "--previous",
        "--part",
        "--part-out",
        "--public-dir",
        "--public-url",
        "--site-root",
        "--site-public-dir",
    ],
    boolean: ["--registry"],
    positionals: Number.MAX_SAFE_INTEGER,
};
const USAGE = `Usage: node tools/ir-inventory.mjs ${usageFromSpec(FLAGS)} (<entry.ts>... | --registry)`;

const rawArgs = process.argv.slice(2);
if (hasHelpFlag(rawArgs, FLAGS)) {
    console.log(USAGE);
    process.exit(0);
}
const parsed = parseFlags(rawArgs, FLAGS, "ir-inventory");
const positionals = parsed.positionals;
const registry = parsed.flags.has("--registry");
if ((positionals.length === 0) === !registry) {
    throw new Error(USAGE);
}
holdDistLock("ir-inventory");
const outDir = parsed.values.get("--out") ?? artifactDirectory("inventory");
const rootDir = parsed.values.get("--root") ?? ".";
const previousPath = parsed.values.get("--previous");
const partValue = parsed.values.get("--part");
const partOutPath = parsed.values.get("--part-out");
const publicDir = parsed.values.get("--public-dir");
const publicUrl = parsed.values.get("--public-url");
const siteRoot = parsed.values.get("--site-root");
const sitePublicDir = parsed.values.get("--site-public-dir");
const out = resolve(outDir);
/** @typedef {{ construct: string, group: string, occurrences: number, weight: number }} PreviousClass */
/** @type {{ lines: { skipped: number }, classes: PreviousClass[] } | undefined} */
const previous = previousPath
    ? JSON.parse(readFileSync(previousPath, "utf8"))
    : undefined;
/** @type {Map<string, PreviousClass & { rank: number }>} */
const before = new Map(
    (previous?.classes ?? [])
        .filter((each) => each.group !== "cascade")
        .map((each, index) => [each.construct, { ...each, rank: index + 1 }]),
);
const inventory = new RefusalInventory(resolve(rootDir));

/**
 * An entry to compile: its name, its source file, the compile options it
 * takes, and the import conditions its build runs under.
 * @typedef {{ entry: string, file: string, options: () => import("../dist/src/compiler/types.js").CompileOptions, conditions: readonly string[] }} Target
 */
const part =
    partValue === undefined ? undefined : new Set(partValue.split(","));
/** @type {Target[]} */
const targets = registry
    ? scenes
          .filter((scene) => !part || part.has(scene.id))
          .map((scene) => ({
              entry: scene.id,
              file: resolve(scene.source),
              options: () => ({
                  ...registrySceneCompileOptions(scene),
                  readAssetBytes: readAssetBytesSync,
              }),
              conditions: scene.conditions ?? [],
          }))
    : positionals.map((path) => {
          const file = resolve(path);
          if (isHostPagePath(file)) {
              const pagePublicDir = sitePublicDir ?? publicDir;
              const page = readHostPage({
                  path: file,
                  ...(siteRoot !== undefined ? { root: siteRoot } : {}),
                  ...(pagePublicDir !== undefined
                      ? { publicDir: pagePublicDir }
                      : {}),
              });
              return {
                  entry: relative(resolve(rootDir), file).replace(/\\/g, "/"),
                  file: page.entry,
                  options: () => ({
                      ...hostPageCompileOptions(page),
                      ...(publicDir !== undefined ? { publicDir } : {}),
                      ...(publicUrl !== undefined ? { publicUrl } : {}),
                      readAssetBytes: readAssetBytesSync,
                  }),
                  conditions: pinnedBuildConditions(),
              };
          }
          return {
              entry: relative(resolve(rootDir), file).replace(/\\/g, "/"),
              file,
              options: () => ({
                  fileName: file,
                  ...(publicDir !== undefined ? { publicDir } : {}),
                  ...(publicUrl !== undefined ? { publicUrl } : {}),
                  readAssetBytes: readAssetBytesSync,
              }),
              conditions: pinnedBuildConditions(),
          };
      });
/** @typedef {{ entry: string, seconds: number, outcome: "refused" | "compiled" | "crashed", output?: string, crash?: string }} EntryRun */
/** @typedef {{ run: EntryRun, refused?: import("../dist/src/ir/inventory.js").RefusedEntry }} EntryResult */
/** @type {Map<string, EntryResult>} */
const results = new Map();
const started = performance.now();
const own = targets.filter((target) =>
    isDeepStrictEqual([...target.conditions], [...pinnedBuildConditions()]),
);
// Each other set of conditions: its scenes in a child process built under
// them, which runs while this process compiles its own.
/** @type {Map<string, Target[]>} */
const others = new Map();
for (const target of targets)
    if (!own.includes(target)) {
        const key = JSON.stringify(target.conditions);
        others.set(key, [...(others.get(key) ?? []), target]);
    }
/** @type {Promise<Record<string, EntryResult>>[]} */
const parts = [...others].map(([key, group]) => {
    const scratch = mkdtempSync(join(tmpdir(), "ir-inventory-"));
    const partOut = join(scratch, "part.json");
    const child = spawn(
        process.execPath,
        [
            ...process.execArgv,
            fileURLToPath(import.meta.url),
            "--registry",
            "--root",
            rootDir,
            "--part",
            group.map((target) => target.entry).join(","),
            "--part-out",
            partOut,
        ],
        {
            env: buildConditionsEnvironment(JSON.parse(key)),
            stdio: ["ignore", "inherit", "inherit"],
        },
    );
    return new Promise((resolvePart, reject) => {
        child.on("error", reject);
        child.on("exit", (status) => {
            if (status !== 0 && status !== 1) {
                reject(
                    new Error(
                        `The inventory of the scenes built under ${key} exited ${status}.`,
                    ),
                );
                return;
            }
            /** @type {Record<string, EntryResult>} */
            const written = JSON.parse(readFileSync(partOut, "utf8"));
            rmSync(scratch, { recursive: true, force: true });
            resolvePart(written);
        });
    });
});
for (const target of own) results.set(target.entry, compileTarget(target));
for (const written of await Promise.all(parts))
    for (const [entry, result] of Object.entries(written))
        results.set(entry, result);
if (partOutPath !== undefined) {
    writeJsonRecord(partOutPath, Object.fromEntries(results));
    process.exit(0);
}
// Tallied in the targets' order, wherever each compiled.
/** @type {EntryRun[]} */
const runs = targets.map((target) => {
    const result = results.get(target.entry);
    if (!result) throw new Error(`No inventory of ${target.entry}.`);
    if (result.refused) inventory.addRefused(target.entry, result.refused);
    return result.run;
});

/**
 * Compiles one entry in collect mode: its run, and its refusals as plain data.
 * @param {Target} target
 * @returns {EntryResult}
 */
function compileTarget(target) {
    const entryStarted = performance.now();
    /** @type {EntryRun["outcome"]} */
    let outcome = "compiled";
    /** @type {string | undefined} */
    let crash;
    /** @type {string | undefined} */
    let output;
    /** @type {EntryResult["refused"]} */
    let refused;
    try {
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
            refused = inventory.refused(error);
        } else {
            outcome = "crashed";
            crash =
                error instanceof Error
                    ? (error.stack ?? error.message)
                    : String(error);
        }
    }
    const seconds = (performance.now() - entryStarted) / 1000;
    console.error(`${target.entry}: ${outcome} in ${seconds.toFixed(1)} s`);
    return {
        run: {
            entry: target.entry,
            seconds,
            outcome,
            ...(output ? { output } : {}),
            ...(crash ? { crash } : {}),
        },
        ...(refused ? { refused } : {}),
    };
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
writeReport(
    join(out, "inventory.json"),
    { tool: "ir-inventory" },
    { measured, ...report },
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
            registry
                ? b.blocks - a.blocks ||
                  b.entries - a.entries ||
                  b.weight - a.weight
                : 0,
        );
    const outcomes = ["compiled", "refused", "crashed"].map(
        (outcome) =>
            `${runs.filter((run) => run.outcome === outcome).length} ${outcome}`,
    );
    return [
        "# IR refusal inventory",
        "",
        registry
            ? `Registry scenes: ${runs.length} (${outcomes.join(", ")}). ${measured.seconds.toFixed(0)} s, peak RSS ${measured.peakRssMiB.toFixed(0)} MiB.`
            : `Entries: ${positionals.join(", ")}. ${measured.seconds.toFixed(0)} s, peak RSS ${measured.peakRssMiB.toFixed(0)} MiB.`,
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
        registry
            ? "## Classes, ranked by the entries they block"
            : "## Classes, ranked by weight",
        "",
        "Blocks: entries whose first refusal (where a compile stops) is the class. Weight: lines of the units skipped for the class, cascades included, each line counted once.",
        "",
        ...(previous
            ? [
                  `Changes since ${previousPath}: skipped lines ${delta(report.lines.skipped, previous.lines.skipped).slice(3)}.`,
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
