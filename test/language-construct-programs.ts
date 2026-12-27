import { readFileSync } from "node:fs";
import { format } from "node:util";
import { runInNewContext } from "node:vm";
import ts from "typescript";

/**
 * A program's source as Node runs it, compiled as the compiler compiles
 * it: strict (`strict` implies it), ESNext, no module system.
 */
export function nodeScript(source: string): string {
    return ts.transpileModule(source, {
        compilerOptions: {
            target: ts.ScriptTarget.ESNext,
            module: ts.ModuleKind.None,
            alwaysStrict: true,
        },
    }).outputText;
}

/**
 * Runs the source in Node: the lines it prints (more as its promise jobs
 * run), and the uncaught error that ends its script, if any.
 */
function nodeStart(source: string): {
    readonly lines: readonly string[];
    readonly uncaught: string | undefined;
    /** The timers still to fire. */
    readonly timers: ReadonlySet<NodeJS.Timeout>;
} {
    const lines: string[] = [];
    const timers = new Set<NodeJS.Timeout>();
    let uncaught: string | undefined;
    try {
        runInNewContext(nodeScript(source), {
            // What every console method prints, in order, as the
            // fixtures observe it (`OBSERVE_CONSOLE_FLAGS`).
            console: Object.fromEntries(
                ["log", "error", "warn", "info", "debug"].map((method) => [
                    method,
                    (...values: unknown[]) => lines.push(format(...values)),
                ]),
            ),
            structuredClone,
            setTimeout: (run: () => void, delay?: number): NodeJS.Timeout => {
                const timer = setTimeout(() => {
                    timers.delete(timer);
                    run();
                }, delay);
                timers.add(timer);
                return timer;
            },
            clearTimeout: (timer: NodeJS.Timeout): void => {
                timers.delete(timer);
                clearTimeout(timer);
            },
            exports: {},
        });
    } catch (error) {
        uncaught =
            error instanceof Error
                ? `${error.name}: ${error.message}`
                : String(error);
    }
    return { lines, uncaught, timers };
}

const printed = (lines: readonly string[]): string =>
    lines.map((line) => `${line}\n`).join("");

/** What the source's script prints in Node, and the uncaught error that ends it, if any. */
export function nodeRun(source: string): {
    readonly stdout: string;
    readonly uncaught: string | undefined;
} {
    const { lines, uncaught } = nodeStart(source);
    return { stdout: printed(lines), uncaught };
}

/** What the source prints in Node once its script, its promise jobs and its timers ran. */
export async function nodeSettled(source: string): Promise<{
    readonly stdout: string;
    readonly uncaught: string | undefined;
}> {
    const { lines, uncaught, timers } = nodeStart(source);
    do await new Promise((resolve) => setImmediate(resolve));
    while (timers.size > 0);
    return { stdout: printed(lines), uncaught };
}

/** A self-checking TypeScript program of the repository's tests. */
export interface CorpusProgram {
    readonly name: string;
    readonly source: string;
}

/**
 * The corpus the compiler is measured on (`test/fixtures/ir-corpus.json`):
 * the self-checking programs of the language-constructs tests and of the
 * native tests that ran them, none importing another module.
 */
export function irCorpusPrograms(): CorpusProgram[] {
    const corpus: unknown = JSON.parse(
        readFileSync("test/fixtures/ir-corpus.json", "utf8"),
    );
    if (!Array.isArray(corpus)) throw new Error("ir-corpus.json: a list");
    return corpus.map((entry: unknown) => {
        const { name, source } = (entry ?? {}) as Record<string, unknown>;
        if (typeof name !== "string" || typeof source !== "string")
            throw new Error("ir-corpus.json: { name, source } entries");
        return { name, source };
    });
}
