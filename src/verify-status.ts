#!/usr/bin/env node

// Check the published parity table against the reports the matrix wrote.
//
// `docs/status.md` carries two measured columns per scene, a coverage
// cell, and for the UI-dominated applications a canvas-only pair. A
// number only changes when someone edits the table by hand, so a row can
// keep claiming a value the code does not produce. This turns the table
// into data the pipeline checks rather than prose it trusts:
//
//   * every measured cell against the newest parity report (a backend
//     that matches its reference exactly reads `pixel-perfect`, and one
//     that does not never does, however small its MAD), except the
//     cells of the scenes `scene-neutrality.ts` measures as wobbling —
//     those are printed with their newest value instead, so the owner can
//     mark them, and only their severity colour is checked (the wobble is
//     one level, never a band);
//   * every numbered row's coverage cell against the registry `name`,
//     which is how a reader finds a scene; a cell may carry commentary
//     after the name, separated by `;` or `.`;
//   * every published "canvas-only MAD" pair against the canvas lane's
//     own report (`artifacts/parity-canvas/<id>/report-canvas.json`),
//     a wobbling backend's pair printed instead, like the cells above.
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type {
    DifferentialReportSummary,
    ParityReportSummary,
} from "./parity-scene.js";
import { isWobblingCell } from "./scene-neutrality.js";
import { scenes } from "./scene-registry.js";

/**
 * Scenes whose full page carries live text the registry partitions out
 * (`neutralityPartition`, compared separately): their published values move
 * with that text from run to run.
 */
const liveTextScenes: ReadonlySet<string> = new Set(
    scenes
        .filter((scene) => scene.parity?.neutralityPartition)
        .map((scene) => scene.id),
);
import { type ParsedFlags, runCli } from "./tooling/flags.js";
import {
    artifactDirectory,
    parityCanvasReportPath,
    parityReportPath,
} from "./tooling/artifacts.js";
import { readReport } from "./tooling/reports.js";
import { computeBuildStamp } from "./build-stamp.js";

interface PublishedRow {
    sceneId: string;
    line: number;
    values: string[];
    colors: string[];
    /** The coverage cell, verbatim. */
    coverage: string;
    /** The published canvas-only pair per backend, when the cell carries one. */
    canvas?: Record<"sdl_gpu" | "dawn", [string, string]>;
    /** The backends whose measured cell is not written the table's way. */
    misspelled: string[];
}

const GREEN = "#1a7f37";
const YELLOW = "#9a6700";
const RED = "#cf222e";

/** A backend whose capture matches its reference exactly publishes this. */
const PIXEL_PERFECT = "pixel-perfect";

/**
 * How a measured cell is written, so that it reads like a colored one and
 * stays on one line: a pair is `full/foreground` without spaces (a math
 * span drops them, and a browser never breaks inside a number), and an
 * exact match is `pixel-perfect` with a no-break hyphen (U+2011). GitHub
 * sizes the columns and strips any CSS that could forbid the break, so the
 * long coverage notes squeeze the narrow columns.
 */
const CELL_PIXEL_PERFECT = "pixel\u2011perfect";

/**
 * How the table spells one backend's measured pair: `pixel-perfect` when
 * both MADs are exactly zero, else each to three decimals -- so a MAD
 * below 0.0005 still prints 0.000 rather than claiming an exact match.
 */
export function publishedPair(
    fullMad: number,
    foregroundMad: number,
): [string, string] {
    return fullMad === 0 && foregroundMad === 0
        ? [PIXEL_PERFECT, PIXEL_PERFECT]
        : [fullMad.toFixed(3), foregroundMad.toFixed(3)];
}

/** A published pair as the table writes it. */
function pairText(pair: readonly [string, string]): string {
    return pair[0] === PIXEL_PERFECT ? PIXEL_PERFECT : pair.join("/");
}

/** One backend's published pair: `pixel-perfect` or `full/foreground`. */
const PAIR = `${PIXEL_PERFECT}|\\d+\\.\\d+ ?\\/ ?\\d+\\.\\d+`;

function parsePair(text: string): [string, string] {
    if (text === PIXEL_PERFECT) return [PIXEL_PERFECT, PIXEL_PERFECT];
    const [full, foreground] = text.split(/ ?\/ ?/);
    return [full!, foreground!];
}

/** The severity bands documented above the table. */
export function severityColor(value: number): string {
    if (value >= 1) return RED;
    if (value >= 0.5) return YELLOW;
    return GREEN;
}

/**
 * The canvas-only pair a coverage cell publishes, in either of the two
 * forms the table uses: one pair per backend, or one pair "on both
 * backends". A pair is `full/foreground` or `pixel-perfect`, and the
 * `MAD` after "canvas-only" is optional (it reads oddly before
 * `pixel-perfect`).
 */
export function parseCanvasCell(
    coverage: string,
): PublishedRow["canvas"] | undefined {
    const perBackend = new RegExp(
        `canvas-only(?: MAD)?: SDL_GPU (${PAIR}), Dawn (${PAIR})`,
    ).exec(coverage);
    if (perBackend) {
        return {
            sdl_gpu: parsePair(perBackend[1]!),
            dawn: parsePair(perBackend[2]!),
        };
    }
    const both = new RegExp(
        `canvas-only(?: MAD)?: (${PAIR}) on both backends`,
    ).exec(coverage);
    if (both) {
        const pair = parsePair(both[1]!);
        return { sdl_gpu: pair, dawn: pair };
    }
    return undefined;
}

export function parsePublishedRows(status: string): PublishedRow[] {
    const rows: PublishedRow[] = [];
    const lines = status.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index]!;
        if (!line.startsWith("|")) continue;
        const sceneId = /images\/scenes\/([A-Za-z0-9-]+)\.png/.exec(line)?.[1];
        if (!sceneId) continue;
        // Three cell forms: an exact match prints `pixel-perfect`, a value
        // in the green band prints plain, and a cell holding any
        // yellow/red value keeps the colored math span. (GitHub stops
        // rendering math expressions after a few hundred per page, so the
        // table cannot colour its default state.) The first two are read
        // in any spelling, so a misspelled one is reported, not skipped.
        const colors: string[] = [];
        const values: string[] = [];
        const misspelled: string[] = [];
        for (const cell of line.matchAll(
            /\| (?:(?<perfect>pixel[-\u2011]perfect)|(?<full>[0-9.]+)(?<separator>[ \u00a0]*\/[ \u00a0]*)(?<foreground>[0-9.]+)|\$\\color\{(?<fullColor>#[0-9a-f]{6})\}\{\\textsf\{(?<fullMath>[0-9.]+)\}\} \/ \\color\{(?<foregroundColor>#[0-9a-f]{6})\}\{\\textsf\{(?<foregroundMath>[0-9.]+)\}\}\$)(?= \|)/g,
        )) {
            const group = cell.groups!;
            const backend = values.length === 0 ? "SDL_GPU" : "Dawn";
            if (group.perfect !== undefined) {
                colors.push(GREEN, GREEN);
                values.push(PIXEL_PERFECT, PIXEL_PERFECT);
                if (group.perfect !== CELL_PIXEL_PERFECT)
                    misspelled.push(backend);
            } else if (group.full !== undefined) {
                colors.push(GREEN, GREEN);
                values.push(group.full, group.foreground!);
                if (group.separator !== "/") misspelled.push(backend);
            } else {
                colors.push(group.fullColor!, group.foregroundColor!);
                values.push(group.fullMath!, group.foregroundMath!);
            }
        }
        if (values.length !== 4) continue;
        const cells = line.split("|").map((cell) => cell.trim());
        const coverage = cells[cells.length - 2] ?? "";
        const canvas = parseCanvasCell(coverage);
        rows.push({
            sceneId,
            line: index + 1,
            colors,
            values,
            coverage,
            misspelled,
            ...(canvas !== undefined ? { canvas } : {}),
        });
    }
    return rows;
}

/** The measured cells not written the way the table writes them. */
export function spellingProblems(
    rows: readonly PublishedRow[],
    statusPath = "docs/status.md",
): string[] {
    return rows.flatMap((row) =>
        row.misspelled.map(
            (backend) =>
                `${statusPath}:${row.line} ${row.sceneId} ${backend}: write the cell full/foreground without spaces, or pixel-perfect with a no-break hyphen (U+2011), as the colored cells read and so that it cannot wrap.`,
        ),
    );
}

/**
 * The curated table reads in scene order, and a row inserted in the wrong
 * place is the mistake this catches. It is invisible in review — hundreds
 * of rows of identical shape, and the diff of an integration shows only
 * the row being added — but the number is how a reader finds a scene, so
 * a stray one costs every later lookup. The project-owned gates below the
 * curated table carry names rather than numbers and keep their own order.
 */
export function outOfOrderRows(
    rows: readonly PublishedRow[],
    statusPath = "docs/status.md",
): string[] {
    const problems: string[] = [];
    const numbered = rows.flatMap((row) => {
        const id = /^scene([0-9]+)$/.exec(row.sceneId)?.[1];
        return id === undefined ? [] : [{ row, id: Number(id) }];
    });
    for (let index = 1; index < numbered.length; index++) {
        const previous = numbered[index - 1]!;
        const current = numbered[index]!;
        if (current.id === previous.id) {
            problems.push(
                `${statusPath}:${current.row.line} scene ${current.id} is published twice.`,
            );
        } else if (current.id < previous.id) {
            problems.push(
                `${statusPath}:${current.row.line} scene ${current.id} is published after scene ${previous.id}; the curated table reads in scene order.`,
            );
        }
    }
    return problems;
}

/** The registry name a numbered row's coverage cell is derived from:
 *  the entry's `name` without its `Scene N - ` prefix. */
function expectedCoverage(name: string): string {
    return name.replace(/^Scene [0-9]+ - /, "");
}

/**
 * Whether a numbered row's coverage cell carries the registry name: the
 * name itself, or the name followed by `;` or `.` and commentary.
 */
export function coverageMatches(cell: string, name: string): boolean {
    const expected = expectedCoverage(name);
    return (
        cell === expected ||
        cell.startsWith(`${expected};`) ||
        cell.startsWith(`${expected}.`)
    );
}

/**
 * The numbered rows whose coverage cell does not carry the registry
 * name, with the text the cell should start with.
 */
export function coverageProblems(
    rows: readonly PublishedRow[],
    statusPath = "docs/status.md",
    registry: ReadonlyMap<string, string> = new Map(
        scenes.map((scene) => [scene.id, scene.name]),
    ),
): string[] {
    const problems: string[] = [];
    for (const row of rows) {
        if (!/^scene[0-9]+$/.test(row.sceneId)) continue;
        const name = registry.get(row.sceneId);
        if (name === undefined) continue;
        if (!coverageMatches(row.coverage, name)) {
            problems.push(
                `${statusPath}:${row.line} ${row.sceneId} coverage: published '${row.coverage}', registry name '${expectedCoverage(name)}' (the cell must be the name, or the name followed by ';' or '.' and commentary)`,
            );
        }
    }
    return problems;
}

function measured(
    parityRoot: string,
    sceneId: string,
):
    | { values: number[]; source: string; stamps: (string | undefined)[] }
    | undefined {
    const directory = resolve(parityRoot, sceneId);
    const differentialPath = parityReportPath(directory, "differential");
    const gpuPath = parityReportPath(directory, "gpu");
    const dawnPath = parityReportPath(directory, "dawn");
    // A differential report is preferred only while it is at least as fresh
    // as the single-backend reports: a fresh single-backend rerun must not
    // be shadowed by a stale differential from an earlier sweep.
    const mtime = (path: string): number =>
        existsSync(path) ? statSync(path).mtimeMs : -1;
    const singlesFresh =
        existsSync(gpuPath) &&
        existsSync(dawnPath) &&
        Math.max(mtime(gpuPath), mtime(dawnPath)) > mtime(differentialPath);
    if (existsSync(differentialPath) && !singlesFresh) {
        // An unreadable differential reads as unmeasured, never as a
        // silent step down to older single-backend reports.
        const differential =
            readReport<DifferentialReportSummary>(differentialPath);
        if (differential === undefined) return undefined;
        return {
            source: differentialPath,
            stamps: [differential.generatedStamp],
            values: [
                differential.goldenVersusSdlGpu.fullMad,
                differential.goldenVersusSdlGpu.foregroundMad,
                differential.goldenVersusDawn.fullMad,
                differential.goldenVersusDawn.foregroundMad,
            ],
        };
    }
    // Without a differential report the two columns come from the two
    // single-backend runs, and a missing Dawn report is a gap rather than
    // a pass: the column is published, so it has to be measured.
    const gpu = readReport<ParityReportSummary>(gpuPath);
    const dawn = readReport<ParityReportSummary>(dawnPath);
    if (gpu === undefined || dawn === undefined) {
        return undefined;
    }
    return {
        source: `${gpuPath} + ${dawnPath}`,
        stamps: [gpu.generatedStamp, dawn.generatedStamp],
        values: [gpu.full.mad, gpu.region.mad, dawn.full.mad, dawn.region.mad],
    };
}

/** The canvas lane's report shape, per backend. */
interface CanvasReport {
    backends?: Record<string, { fullMad?: number; foregroundMad?: number }>;
}

/**
 * The published canvas-only pairs against the canvas lane's own report.
 */
export function canvasProblems(
    rows: readonly PublishedRow[],
    canvasRoot: string,
    statusPath = "docs/status.md",
    /** Receives the wobbling cells, which are printed rather than compared. */
    exempt: string[] = [],
    /** Why a report measured another build than the current one, if it did. */
    staleness: (
        sceneId: string,
        stamps: readonly (string | undefined)[],
    ) => string | undefined = () => undefined,
): string[] {
    const problems: string[] = [];
    for (const row of rows) {
        if (row.canvas === undefined) continue;
        const reportPath = parityCanvasReportPath(
            resolve(canvasRoot, row.sceneId),
        );
        const report = readReport<CanvasReport>(reportPath);
        if (report === undefined) {
            problems.push(
                `${statusPath}:${row.line} ${row.sceneId} canvas-only: no canvas report at ${reportPath}; run 'scene -- parity ${row.sceneId}' before verifying.`,
            );
            continue;
        }
        const stale = staleness(row.sceneId, [report.generatedStamp]);
        if (stale !== undefined) {
            problems.push(
                `${statusPath}:${row.line} ${row.sceneId} canvas-only: ${stale}`,
            );
            continue;
        }
        for (const backend of ["sdl_gpu", "dawn"] as const) {
            const label = backend === "dawn" ? "Dawn" : "SDL_GPU";
            const measuredPair = report.backends?.[backend];
            if (
                measuredPair?.fullMad === undefined ||
                measuredPair.foregroundMad === undefined
            ) {
                problems.push(
                    `${statusPath}:${row.line} ${row.sceneId} canvas-only ${label}: the canvas report carries no ${backend} measurement.`,
                );
                continue;
            }
            const rendered = publishedPair(
                measuredPair.fullMad,
                measuredPair.foregroundMad,
            );
            const published = row.canvas[backend];
            const differs =
                rendered[0] !== published[0] || rendered[1] !== published[1];
            if (isWobblingCell(row.sceneId, `canvas-only ${label}`)) {
                exempt.push(
                    `${statusPath}:${row.line} ${row.sceneId} canvas-only ${label}: wobble-exempt, published ${pairText(published)}, newest ${pairText(rendered)}` +
                        (differs ? " (differs)" : ""),
                );
            } else if (differs) {
                problems.push(
                    `${statusPath}:${row.line} ${row.sceneId} canvas-only ${label}: published ${pairText(published)}, measured ${pairText(rendered)}`,
                );
            }
        }
    }
    return problems;
}

interface VerifyStatusOptions {
    statusPath?: string;
    /** The parity reports root (`artifacts/parity`). */
    parityRoot?: string;
    /** The canvas lane root (`artifacts/parity-canvas`). */
    canvasRoot?: string;
    /**
     * The generated trees the reports measured (`generated`): a report
     * whose build stamp is not its tree's current one measured another
     * build, so its values are not this build's. Defaults to `generated`
     * with the default report roots; unchecked otherwise.
     */
    generatedRoot?: string;
    /** Check this scene's rows alone, without the table's own order and format. */
    sceneId?: string;
}

interface StatusVerdict {
    problems: string[];
    /**
     * The wobble-exempt cells, one line each with the published and the
     * newest measured value, so the owner can mark them in the table.
     */
    exempt: string[];
}

export function verifyStatus(options: VerifyStatusOptions = {}): StatusVerdict {
    const statusPath = options.statusPath ?? "docs/status.md";
    const parityRoot = options.parityRoot ?? artifactDirectory("parity");
    const canvasRoot = options.canvasRoot ?? artifactDirectory("parity-canvas");
    const problems: string[] = [];
    const exempt: string[] = [];
    const generatedRoot =
        options.generatedRoot ??
        (options.parityRoot === undefined ? resolve("generated") : undefined);
    const currentStamps = new Map<string, string | undefined>();
    const staleness = (
        sceneId: string,
        stamps: readonly (string | undefined)[],
    ): string | undefined => {
        if (generatedRoot === undefined) return undefined;
        const tree = resolve(generatedRoot, sceneId);
        if (!currentStamps.has(sceneId))
            currentStamps.set(
                sceneId,
                existsSync(tree) ? computeBuildStamp(tree).stamp : undefined,
            );
        const current = currentStamps.get(sceneId);
        if (current === undefined) return undefined;
        const index = stamps.findIndex((stamp) => stamp !== current);
        if (index < 0) return undefined;
        const stale = stamps[index]?.slice(0, 12) ?? "unstamped";
        return `measured another build of ${tree} (report ${stale}, tree ${current.slice(0, 12)}); run 'npm run scene -- parity ${sceneId}' before verifying.`;
    };
    const { sceneId: selected } = options;
    const table = parsePublishedRows(readFileSync(statusPath, "utf8"));
    const rows =
        selected === undefined
            ? table
            : table.filter((row) => row.sceneId === selected);
    if (selected === undefined) {
        if (rows.length === 0)
            problems.push(
                `${statusPath}: no measured rows found; the table format changed.`,
            );
        problems.push(...outOfOrderRows(rows, statusPath));
    }
    problems.push(...coverageProblems(rows, statusPath));
    problems.push(...spellingProblems(rows, statusPath));
    problems.push(
        ...canvasProblems(rows, canvasRoot, statusPath, exempt, staleness),
    );
    const columns = [
        "SDL_GPU full",
        "SDL_GPU foreground",
        "Dawn full",
        "Dawn foreground",
    ];
    for (const row of rows) {
        const result = measured(parityRoot, row.sceneId);
        if (!result) {
            problems.push(
                `${statusPath}:${row.line} ${row.sceneId}: no parity report; run 'npm run scene -- parity all' before verifying.`,
            );
            continue;
        }
        const stale = staleness(row.sceneId, result.stamps);
        if (stale !== undefined) {
            problems.push(`${statusPath}:${row.line} ${row.sceneId}: ${stale}`);
            continue;
        }
        const [sdlFull, sdlForeground, dawnFull, dawnForeground] =
            result.values;
        const renderedCells = [
            ...publishedPair(sdlFull!, sdlForeground!),
            ...publishedPair(dawnFull!, dawnForeground!),
        ];
        result.values.forEach((value, index) => {
            const rendered = renderedCells[index]!;
            const column = columns[index]!;
            if (
                isWobblingCell(row.sceneId, column) ||
                liveTextScenes.has(row.sceneId)
            ) {
                exempt.push(
                    `${statusPath}:${row.line} ${row.sceneId} ${column}: wobble-exempt, published ${row.values[index]}, newest ${rendered}` +
                        (rendered !== row.values[index] ? " (differs)" : ""),
                );
            } else if (rendered !== row.values[index]) {
                problems.push(
                    `${statusPath}:${row.line} ${row.sceneId} ${column}: published ${row.values[index]}, measured ${rendered}`,
                );
            }
            const color = severityColor(value);
            if (color !== row.colors[index]) {
                problems.push(
                    `${statusPath}:${row.line} ${row.sceneId} ${column}: severity colour ${row.colors[index]} does not match ${rendered}`,
                );
            }
        });
    }
    return { problems, exempt };
}

function main(parsed: ParsedFlags): void {
    const artifacts = parsed.values.get("--artifacts");
    const status = parsed.values.get("--status");
    const canvas = parsed.values.get("--canvas");
    const { problems, exempt } = verifyStatus({
        ...(status !== undefined ? { statusPath: status } : {}),
        ...(artifacts !== undefined
            ? {
                  parityRoot: resolve(artifacts, "parity"),
                  canvasRoot: resolve(
                      canvas ?? resolve(artifacts, "parity-canvas"),
                  ),
              }
            : canvas !== undefined
              ? { canvasRoot: canvas }
              : {}),
    });
    if (exempt.length > 0) {
        console.log(
            `${exempt.length} wobble-exempt cell(s) (value not compared; see scene-neutrality.ts):`,
        );
        for (const line of exempt) console.log(`  ${line}`);
    }
    if (problems.length > 0) {
        for (const problem of problems) console.error(problem);
        console.error(
            `\n${problems.length} published value(s) disagree with the measured reports or the registry.`,
        );
        process.exitCode = 1;
        return;
    }
    console.log(
        "docs/status.md matches every measured parity report and the registry.",
    );
}

runCli(
    import.meta.url,
    {
        name: "status:verify",
        flags: { value: ["--status", "--artifacts", "--canvas"] },
        summary:
            "check docs/status.md (--status) against the parity reports under artifacts/ (--artifacts, --canvas)",
    },
    main,
);
