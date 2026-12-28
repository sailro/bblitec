// What the IR pipeline refuses over programs, without compiling their C++.
//
// Each program runs through every IR stage, emission included, in collect
// mode (`compileIrSource`'s "collect"), which records each refusal and skips
// the smallest unit holding it, so the stages go on over the rest. Programs
// compile in child processes started under their import conditions, one per
// set of conditions; `scene -- survey` runs this over an external entry or
// over every registered scene.
import { spawn } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readAssetBytesSync } from "./compiler/asset-bytes-sync.js";
import {
    buildConditionsEnvironment,
    execArgvWithoutConditions,
} from "./compiler-node-flags.js";
import { compileIrSource, IrRefusals } from "./ir/compile.js";
import {
    type InventoryClass,
    type InventoryReport,
    RefusalInventory,
    type RefusedEntry,
} from "./ir/inventory.js";
import {
    type AdHocSceneOptions,
    configureAdHocScenes,
    registrySceneCompileOptions,
    resolveScene,
    type SceneDefinition,
} from "./scene-registry.js";
import { AD_HOC_SOURCE_FLAGS, runCli } from "./tooling/flags.js";
import { writeJsonRecord } from "./tooling/records.js";
import { writeReport } from "./tooling/reports.js";

/** Collecting over a large program keeps every stage's state alive at once. */
const HEAP_FLAG = "--max-old-space-size=16384";

interface ProgramRun {
    entry: string;
    seconds: number;
    outcome: "refused" | "compiled" | "crashed";
    /** A digest of a compiled program's C++ files and manifest. */
    output?: string;
    crash?: string;
}

interface ProgramResult {
    run: ProgramRun;
    refused?: RefusedEntry;
}

/** One child's programs, as it writes them. */
interface ChildResult {
    peakRssMiB: number;
    programs: ProgramResult[];
}

/** The folder a program's sites are named from: the repository, or its own outside of it. */
function siteRoot(scene: SceneDefinition): string {
    const inside = relative(resolve("."), resolve(scene.source));
    return inside.startsWith(`..${sep}`) || isAbsolute(inside)
        ? dirname(resolve(scene.source))
        : resolve(".");
}

function collectProgram(name: string): ProgramResult {
    const scene = resolveScene(name);
    const started = performance.now();
    const finish = (
        outcome: Omit<ProgramRun, "entry" | "seconds">,
        refused?: RefusedEntry,
    ): ProgramResult => {
        const seconds = (performance.now() - started) / 1000;
        console.error(`${name}: ${outcome.outcome} in ${seconds.toFixed(1)} s`);
        return {
            run: { entry: name, seconds, ...outcome },
            ...(refused ? { refused } : {}),
        };
    };
    try {
        const result = compileIrSource(
            readFileSync(scene.source, "utf8"),
            {
                ...registrySceneCompileOptions(scene),
                readAssetBytes: readAssetBytesSync,
            },
            "collect",
        );
        const digest = createHash("sha256");
        for (const [file, cpp] of [...result.cppFiles].sort(([left], [right]) =>
            left.localeCompare(right),
        ))
            digest.update(file).update(cpp);
        return finish({
            outcome: "compiled",
            output: digest
                .update(JSON.stringify(result.manifest))
                .digest("hex")
                .slice(0, 16),
        });
    } catch (error) {
        if (error instanceof IrRefusals)
            return finish(
                { outcome: "refused" },
                new RefusalInventory(siteRoot(scene)).refused(error),
            );
        return finish({
            outcome: "crashed",
            crash:
                error instanceof Error
                    ? (error.stack ?? error.message)
                    : String(error),
        });
    }
}

/** Collects `programs` in a child process that builds under `conditions`. */
async function collectInChild(
    programs: readonly string[],
    conditions: readonly string[],
    adHoc: AdHocSceneOptions,
): Promise<ChildResult> {
    const scratch = mkdtempSync(join(tmpdir(), "refusal-survey-"));
    const result = join(scratch, "result.json");
    try {
        await new Promise<void>((done, reject) => {
            const child = spawn(
                process.execPath,
                [
                    ...execArgvWithoutConditions(),
                    HEAP_FLAG,
                    fileURLToPath(import.meta.url),
                    ...programs,
                    "--result",
                    result,
                    ...(adHoc.siteRoot === undefined
                        ? []
                        : ["--site-root", adHoc.siteRoot]),
                    ...(adHoc.publicDir === undefined
                        ? []
                        : ["--public-dir", adHoc.publicDir]),
                ],
                {
                    env: buildConditionsEnvironment(conditions),
                    stdio: ["ignore", "inherit", "inherit"],
                },
            );
            child.on("error", reject);
            child.on("exit", (status) => {
                if (status === 0) done();
                else
                    reject(
                        new Error(
                            `The refusal survey under conditions [${conditions.join(", ")}] exited ${status}.`,
                        ),
                    );
            });
        });
        return JSON.parse(readFileSync(result, "utf8")) as ChildResult;
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}

/** An earlier `inventory.json`, as a new one is compared with it. */
interface PreviousInventory {
    path: string;
    report: Pick<InventoryReport, "lines" | "classes">;
}

/**
 * Surveys `programs` and writes `inventory.json` (every refusal, the classes,
 * the lines reached, lowered and skipped, time and memory) and
 * `inventory.md` into `directory`. `rank` orders the classes by the weight
 * of what they skip, or by the programs they block. Returns the programs a
 * stage crashed on: anything it threw but a refusal.
 */
export async function surveyRefusals(options: {
    /** Each program by scene id, TypeScript source or HTML page. */
    programs: readonly string[];
    adHoc: AdHocSceneOptions;
    directory: string;
    rank: "weight" | "blocks";
    previousPath?: string;
}): Promise<readonly string[]> {
    const previous =
        options.previousPath === undefined
            ? undefined
            : {
                  path: options.previousPath,
                  report: JSON.parse(
                      readFileSync(options.previousPath, "utf8"),
                  ) as PreviousInventory["report"],
              };
    const started = performance.now();
    const groups = new Map<
        string,
        { conditions: readonly string[]; programs: string[] }
    >();
    for (const program of options.programs) {
        const conditions = resolveScene(program).conditions ?? [];
        const key = JSON.stringify(conditions);
        const group = groups.get(key) ?? { conditions, programs: [] };
        group.programs.push(program);
        groups.set(key, group);
    }
    const children = await Promise.all(
        [...groups.values()].map((group) =>
            collectInChild(group.programs, group.conditions, options.adHoc),
        ),
    );
    const inventory = new RefusalInventory(resolve("."));
    const programs = children.flatMap((child) => child.programs);
    for (const { run, refused } of programs)
        if (refused) inventory.addRefused(run.entry, refused);
    const measured = {
        seconds: (performance.now() - started) / 1000,
        // The largest child's peak resident set, every program's run included.
        peakRssMiB: Math.max(...children.map((child) => child.peakRssMiB)),
        runs: programs.map(({ run }) => run),
    };
    const report = inventory.report();
    mkdirSync(options.directory, { recursive: true });
    writeReport(
        join(options.directory, "inventory.json"),
        { tool: "scene survey" },
        { measured, ...report },
    );
    writeFileSync(
        join(options.directory, "inventory.md"),
        inventoryMarkdown(report, measured, options.rank, previous),
    );
    return measured.runs
        .filter(({ outcome }) => outcome === "crashed")
        .map(({ entry }) => entry);
}

function count(value: number | undefined): string {
    return value === undefined ? "unknown" : value.toLocaleString("en-US");
}

/** A count's change since the previous inventory. */
function change(now: number, then: number | undefined): string {
    if (then === undefined) return "new";
    return `${now > then ? "+" : ""}${now - then}`;
}

function cell(text: string): string {
    return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function inventoryMarkdown(
    report: InventoryReport,
    measured: {
        seconds: number;
        peakRssMiB: number;
        runs: readonly ProgramRun[];
    },
    rank: "weight" | "blocks",
    previous?: PreviousInventory,
): string {
    const groups = new Map<
        string,
        { classes: number; occurrences: number; weight: number }
    >();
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
    const ranked = report.classes
        .filter((each) => each.group !== "cascade")
        .sort((a, b) =>
            rank === "blocks"
                ? b.blocks - a.blocks ||
                  b.entries - a.entries ||
                  b.weight - a.weight
                : 0,
        );
    const before = new Map<string, InventoryClass & { rank: number }>(
        (previous?.report.classes ?? [])
            .filter((each) => each.group !== "cascade")
            .map((each, index) => [
                each.construct,
                { ...each, rank: index + 1 },
            ]),
    );
    const { runs } = measured;
    const outcomes = (["compiled", "refused", "crashed"] as const).map(
        (outcome) =>
            `${runs.filter((run) => run.outcome === outcome).length} ${outcome}`,
    );
    return [
        "# IR refusal inventory",
        "",
        `Programs: ${runs.length} (${outcomes.join(", ")}). ${measured.seconds.toFixed(0)} s, peak RSS ${measured.peakRssMiB.toFixed(0)} MiB.`,
        "",
        "| Lines | Reached | Lowered | Skipped |",
        "| --- | ---: | ---: | ---: |",
        `| All programs | ${count(report.lines.reached)} | ${count(report.lines.lowered)} | ${count(report.lines.skipped)} |`,
        ...report.entries.map(
            (entry) =>
                `| ${cell(entry.entry)} | ${count(entry.lines.reached)} | ${count(entry.lines.lowered)} | ${count(entry.lines.skipped)} |`,
        ),
        "",
        "| Program | Outcome | Seconds | Refusals | Stopped at |",
        "| --- | --- | ---: | ---: | --- |",
        ...runs.map((run) => {
            const entry = report.entries.find(
                (each) => each.entry === run.entry,
            );
            const stopped = entry?.stopped
                ? `${entry.stopped.file}:${entry.stopped.line} ${entry.stopped.message}`
                : (run.crash?.split("\n")[0] ?? "");
            return `| ${cell(run.entry)} | ${run.outcome} | ${run.seconds.toFixed(1)} | ${entry?.refusals.length ?? 0} | ${cell(stopped)} |`;
        }),
        "",
        "| Group | Classes | Occurrences | Weight |",
        "| --- | ---: | ---: | ---: |",
        ...[...groups].map(
            ([group, tally]) =>
                `| ${group} | ${tally.classes} | ${tally.occurrences} | ${tally.weight} |`,
        ),
        "",
        rank === "blocks"
            ? "## Classes, ranked by the programs they block"
            : "## Classes, ranked by weight",
        "",
        "Blocks: programs whose first refusal (where a compile stops) is the class. Weight: lines of the units skipped for the class, cascades included, each line counted once.",
        "",
        ...(previous
            ? [
                  `Changes since ${previous.path}: skipped lines ${change(report.lines.skipped, previous.report.lines.skipped)}.`,
                  "",
                  "| # | Was | Construct | Group | Blocks | Programs | Occurrences | Δ | Sites | Weight | Δ |",
                  "| ---: | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
              ]
            : [
                  "| # | Construct | Group | Blocks | Programs | Occurrences | Sites | Weight |",
                  "| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |",
              ]),
        ...ranked.map((each, index) => {
            const then = before.get(each.construct);
            const cells = [
                index + 1,
                ...(previous ? [then?.rank ?? ""] : []),
                cell(each.construct),
                each.group,
                each.blocks,
                each.entries,
                each.occurrences,
                ...(previous
                    ? [change(each.occurrences, then?.occurrences)]
                    : []),
                each.sites,
                each.weight,
                ...(previous ? [change(each.weight, then?.weight)] : []),
            ];
            return `| ${cells.join(" | ")} |`;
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

runCli(
    import.meta.url,
    {
        name: "refusal-survey",
        invocation: "node dist/src/refusal-survey.js",
        argument: "<id|source.ts>...",
        flags: {
            value: ["--result", ...AD_HOC_SOURCE_FLAGS],
            positionals: Number.MAX_SAFE_INTEGER,
        },
        summary:
            "the child process of `scene -- survey`: collects the programs' refusals into --result",
    },
    ({ positionals, values }) => {
        const result = values.get("--result");
        if (result === undefined || positionals.length === 0)
            throw new Error("refusal-survey: name programs and --result.");
        const siteRootFlag = values.get("--site-root");
        const publicDir = values.get("--public-dir");
        configureAdHocScenes({
            ...(siteRootFlag === undefined ? {} : { siteRoot: siteRootFlag }),
            ...(publicDir === undefined ? {} : { publicDir }),
        });
        const programs = positionals.map(collectProgram);
        writeJsonRecord(result, {
            peakRssMiB: process.resourceUsage().maxRSS / 1024,
            programs,
        });
    },
);
