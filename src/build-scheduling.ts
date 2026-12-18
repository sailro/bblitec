import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readCacheConfiguration } from "./build-stamp.js";

const contentAddressedObject = /-[0-9a-f]{16}(\.(?:cpp|cxx|cc|c)\.(?:obj|o))$/i;

function normalizeNinjaOutput(output: string): string {
    return output.replace(contentAddressedObject, "$1");
}

function splitNinjaPaths(segment: string): string[] {
    const paths: string[] = [];
    let current = "";
    for (let index = 0; index < segment.length; index++) {
        const char = segment[index]!;
        if (char === "$" && index + 1 < segment.length) {
            const next = segment[index + 1]!;
            if (next === " " || next === ":" || next === "$" || next === "\n") {
                if (next !== "\n") current += next;
                index++;
                continue;
            }
        }
        if (char === " " || char === "\t") {
            if (current) {
                paths.push(current);
                current = "";
            }
            continue;
        }
        current += char;
    }
    if (current) paths.push(current);
    return paths;
}

/**
 * Unwrap Ninja `$\n` line continuations and extract every explicit and implicit
 * output path declared by `build ...:` edges in `build.ninja`.
 */
export function parseNinjaBuildOutputs(contents: string): Set<string> {
    const outputs = new Set<string>();
    const logicalLines = contents.replace(/\$\r?\n[ \t]*/g, "").split(/\r?\n/);
    for (const line of logicalLines) {
        if (!line.startsWith("build ")) continue;
        // Find the first unescaped `:` separating outputs from the rule name.
        let colon = -1;
        for (let index = 6; index < line.length; index++) {
            if (line[index] === "$") {
                index++;
                continue;
            }
            if (line[index] === ":") {
                colon = index;
                break;
            }
        }
        if (colon < 0) continue;
        const left = line.slice(6, colon);
        for (const token of splitNinjaPaths(left)) {
            // CMake writes Windows separators; Ninja logs the paths with slashes.
            if (token !== "|") outputs.add(token.replaceAll("\\", "/"));
        }
    }
    return outputs;
}

export interface NinjaBuildCostOptions {
    /** When provided, only outputs present in the active build graph count. */
    activeOutputs?: ReadonlySet<string>;
}

/**
 * Estimate rebuild work from Ninja's latest timing per output. Appended runs
 * and compacted logs share this rule; neither file order nor the largest end
 * timestamp describes a complete build. Multi-output edges count once.
 *
 * Orphaned content-addressed `.obj`/`.o` outputs from earlier configurations
 * are excluded when `activeOutputs` is supplied, and otherwise collapsed onto
 * their unhashed stem keeping the latest mtime (compared as BigInt because
 * Ninja records nanosecond timestamps).
 *
 * Versions 5-7 use start/end milliseconds, output mtime, path, command hash:
 * https://github.com/ninja-build/ninja/blob/v1.13.1/src/build_log.cc
 * This is a scheduling hint, so an unknown or malformed log supplies no cost.
 */
export function ninjaBuildCostMs(
    contents: string,
    options: NinjaBuildCostOptions = {},
): number | undefined {
    const lines = contents.split(/\r?\n/);
    if (!/^# ninja log v[567]$/.test(lines.shift() ?? "") || lines.pop() !== "")
        return undefined;
    const latest = new Map<
        string,
        {
            output: string;
            mtime: bigint;
            start: number;
            end: number;
            hash: string;
        }
    >();
    const { activeOutputs } = options;
    for (const line of lines) {
        const fields = line.split("\t");
        if (fields.length !== 5) return undefined;
        const [startText, endText, mtimeText, output, hash] = fields as [
            string,
            string,
            string,
            string,
            string,
        ];
        if (
            !/^\d+$/.test(startText) ||
            !/^\d+$/.test(endText) ||
            !/^-?\d+$/.test(mtimeText) ||
            !output ||
            !/^[\da-f]{1,16}$/i.test(hash)
        )
            return undefined;
        const start = Number(startText);
        const end = Number(endText);
        if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            end < start
        )
            return undefined;
        if (activeOutputs && !activeOutputs.has(output)) continue;
        const mtime = BigInt(mtimeText);
        const key = normalizeNinjaOutput(output);
        const existing = latest.get(key);
        if (existing && existing.output !== output && mtime < existing.mtime) {
            continue;
        }
        latest.set(key, {
            output,
            mtime,
            start,
            end,
            hash: hash.toLowerCase(),
        });
    }
    if (latest.size === 0) return undefined;
    let total = 0;
    const counted = new Set<string>();
    for (const { start, end, hash } of latest.values()) {
        const command = `${start}:${end}:${hash}`;
        if (counted.has(command)) continue;
        counted.add(command);
        total += end - start;
        if (!Number.isSafeInteger(total)) return undefined;
    }
    return total;
}

/** Ignore stale Ninja history when the current or requested generator differs. */
export function historicalBuildCostMs(
    buildDirectory: string,
    generator: string,
): number | undefined {
    if (generator !== "Ninja") return undefined;
    try {
        if (
            readCacheConfiguration(buildDirectory)?.CMAKE_GENERATOR !==
            generator
        )
            return undefined;
        const buildFile = join(buildDirectory, "build.ninja");
        const activeOutputs = existsSync(buildFile)
            ? parseNinjaBuildOutputs(readFileSync(buildFile, "utf8"))
            : undefined;
        return ninjaBuildCostMs(
            readFileSync(join(buildDirectory, ".ninja_log"), "utf8"),
            activeOutputs && activeOutputs.size > 0 ? { activeOutputs } : {},
        );
    } catch {
        // Missing/unreadable disposable history must not prevent a real build.
        return undefined;
    }
}

/**
 * Start unknown work promptly, then known work in descending historical cost.
 * New scenes get an early result; ties and absent history retain input order.
 * Costs are read once before any build can rewrite its own history.
 */
export function orderByHistoricalCost<T>(
    items: readonly T[],
    costOf: (item: T) => number | undefined,
): T[] {
    return items
        .map((item, index) => {
            const value = costOf(item);
            const cost =
                value !== undefined && Number.isFinite(value) && value >= 0
                    ? value
                    : undefined;
            return { item, index, cost };
        })
        .sort((left, right) => {
            if (left.cost === undefined || right.cost === undefined) {
                return left.cost === right.cost
                    ? left.index - right.index
                    : left.cost === undefined
                      ? -1
                      : 1;
            }
            return right.cost - left.cost || left.index - right.index;
        })
        .map(({ item }) => item);
}
