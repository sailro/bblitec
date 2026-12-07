// End-to-end coverage of the IR pipeline on its corpus (irCorpusPrograms: the
// language-constructs programs and the other native tests' self-checking ones).
// Each program runs in Node first: the IR targets JavaScript's semantics, so a
// program whose own assertions fail there is no self-checking program for it
// (node-failed, counted apart). Each other program is lowered, analyzed and
// emitted (src/ir/compile.ts), then compiled and run natively; it passes when
// its own assertions hold (a failed one throws: the program exits 1). Every
// program Node runs lands in one stage:
//   passed      it compiled and ran its assertions
//   refused     the pipeline refused a construct, at its source site
//   cpp-error   the generated C++ does not compile
//   run-failed  it compiled and ran, but failed (the worst: wrong results)
//   crash       the pipeline threw something other than a refusal
// A program failing in Node reports node-failed, apart from these stages.
// Usage, from the repository root after `npm run build`:
//   node tools/ir-corpus.mjs [--out <report.json>] [name-filter | @previous-report.json] [out.json]
// `@report.json` reruns the programs that report neither passed nor refused.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { CompileError } from "../dist/src/compiler/compile-error.js";
import { holdDistLock } from "../dist/src/dist-lock.js";
import { compileIrSource } from "../dist/src/ir/compile.js";
import {
    compilerProcessBudget,
    runConcurrently,
} from "../dist/src/run-concurrently.js";
import { artifactDirectory } from "../dist/src/tooling/artifacts.js";
import {
    hasHelpFlag,
    parseFlags,
    usageFromSpec,
} from "../dist/src/tooling/flags.js";
import { writeReport } from "../dist/src/tooling/reports.js";
import {
    irCorpusPrograms,
    nodeScript,
} from "../dist/test/language-construct-programs.js";
import {
    HEADLESS_REALM_FLAGS,
    headlessRealmHost,
    optionalNativeFixtureTools,
    runGeneratedProgramAsync,
    irRuntimeMacroFlags,
} from "../dist/test/native-fixture.js";

/** @typedef {"passed" | "refused" | "cpp-error" | "run-failed" | "crash" | "node-failed"} Stage */
/** @typedef {{ name: string, stage: Stage, detail?: string }} Result */

/** @type {import("../src/tooling/flags.js").FlagSpec} */
const FLAGS = {
    value: ["--out"],
    positionals: 2,
};
const USAGE = `Usage: node tools/ir-corpus.mjs ${usageFromSpec(FLAGS)} [name-filter | @previous-report.json] [out.json]`;

const rawArgs = process.argv.slice(2);
if (hasHelpFlag(rawArgs, FLAGS)) {
    console.log(USAGE);
    process.exit(0);
}
const parsed = parseFlags(rawArgs, FLAGS, "ir-corpus");
const [filter, positionalOut] = parsed.positionals;
const flagOut = parsed.values.get("--out");
if (flagOut !== undefined && positionalOut !== undefined) {
    throw new Error(
        "ir-corpus: pass output either via --out or as the second positional argument, not both.",
    );
}
const outPath =
    flagOut ??
    positionalOut ??
    artifactDirectory("ir-corpus", "ir-corpus.json");
holdDistLock("ir-corpus");
const tools = optionalNativeFixtureTools(false);
if (!tools) throw new Error("The native fixture tools are not available.");

/** @param {string} path */
function rerunNames(path) {
    /** @type {{ results: Result[] }} */
    const report = JSON.parse(readFileSync(path, "utf8"));
    return new Set(
        report.results
            .filter(
                (result) =>
                    result.stage !== "passed" &&
                    result.stage !== "refused" &&
                    result.stage !== "node-failed",
            )
            .map((result) => result.name),
    );
}

const rerun = filter?.startsWith("@") ? rerunNames(filter.slice(1)) : undefined;
const programs = irCorpusPrograms().filter((program) =>
    rerun ? rerun.has(program.name) : !filter || program.name.includes(filter),
);

/** @param {unknown} error */
const message = (error) =>
    error instanceof Error ? (error.stack ?? error.message) : String(error);

/**
 * A failed native step's stage: a failed run reports "check[.exe] failed"
 * (its stderr carries the uncaught error); a failed compile reports the
 * compiler's diagnostics.
 * @param {string} text
 * @returns {Result}
 */
function nativeFailure(text) {
    if (/check(?:\.exe)? failed/.test(text)) {
        // The failure's status line (an exit code, a timeout), then its stderr.
        const stderr = text.indexOf("stderr:");
        return {
            name: "",
            stage: "run-failed",
            detail: `${text.slice(0, text.indexOf("\n"))}\n${text.slice(stderr, stderr + 600)}`,
        };
    }
    const diagnostics = text.match(/\): (?:error|warning)[^\r\n]*/g) ?? [
        text.slice(0, 600),
    ];
    return {
        name: "",
        stage: "cpp-error",
        detail: diagnostics.slice(0, 3).join("\n"),
    };
}

/**
 * The failure of a program's own assertions in Node, if they fail: run as
 * test/ir-emit.test.ts's check() runs a source (transpiled strict, as the
 * compiler compiles it, in a new context
 * with `console` and the web platform globals Node provides), with what an
 * asynchronous program needs (timers,
 * `queueMicrotask`, and `close()`, which ends it as `globalThis.close()`
 * ends the native realm), its microtasks and timers served until it closes
 * or nothing is pending.
 * @param {string} source
 * @returns {Promise<string | undefined>}
 */
async function nodeFailure(source) {
    /** @type {string | undefined} */
    let failure;
    let closed = false;
    /** @type {Set<ReturnType<typeof setTimeout>>} */
    const timers = new Set();
    // An error of the program's context is no host `Error`: it is read by its fields.
    /** @param {unknown} error */
    const fail = (error) => {
        failure ??=
            typeof error === "object" && error !== null && "message" in error
                ? `${String("name" in error ? error.name : "Error")}: ${String(error.message)}`
                : String(error);
    };
    /**
     * @param {(...values: unknown[]) => void} callback
     * @param {...unknown} values
     */
    const guarded = (callback, ...values) => {
        try {
            callback(...values);
        } catch (error) {
            fail(error);
        }
    };
    /** @param {boolean} repeat */
    const schedule =
        (repeat) =>
        /**
         * @param {(...values: unknown[]) => void} callback
         * @param {number} [delay]
         * @param {...unknown} values
         */
        (callback, delay = 0, ...values) => {
            const handle = (repeat ? setInterval : setTimeout)(() => {
                if (!repeat) timers.delete(handle);
                guarded(callback, ...values);
            }, delay);
            timers.add(handle);
            return handle;
        };
    /** @param {ReturnType<typeof setTimeout>} handle */
    const cancel = (handle) => {
        clearTimeout(handle);
        timers.delete(handle);
    };
    process.on("unhandledRejection", fail);
    try {
        const code = nodeScript(source);
        const context = {
            console: { log() {}, error() {}, warn() {}, info() {} },
            exports: {},
            // The web platform globals Node provides.
            ...Object.fromEntries(
                [
                    "structuredClone",
                    "URL",
                    "URLSearchParams",
                    "TextEncoder",
                    "TextDecoder",
                    "atob",
                    "btoa",
                    "AbortController",
                    "AbortSignal",
                    "Blob",
                    "EventTarget",
                    "Event",
                    "CustomEvent",
                    "DOMException",
                    "performance",
                ].map((name) => [name, Reflect.get(globalThis, name)]),
            ),
            setTimeout: schedule(false),
            setInterval: schedule(true),
            clearTimeout: cancel,
            clearInterval: cancel,
            queueMicrotask: (/** @type {() => void} */ callback) =>
                queueMicrotask(() => guarded(callback)),
            close: () => {
                closed = true;
                for (const handle of timers) clearTimeout(handle);
                timers.clear();
            },
        };
        try {
            runInNewContext(code, context, { timeout: 10000 });
        } catch (error) {
            // A module awaiting at its top level runs as an async function's
            // body: a script cannot hold its awaits (nothing ran before the
            // parse failed).
            if (
                !(error instanceof SyntaxError) &&
                !/SyntaxError/.test(String(error))
            )
                throw error;
            /** @type {Promise<unknown>} */
            const settled = runInNewContext(
                `(async () => {\n${code}\n})()`,
                context,
                {
                    timeout: 10000,
                },
            );
            settled.catch(fail);
        }
        const turn = () => new Promise((resolve) => setImmediate(resolve));
        const deadline = Date.now() + 10000;
        while (!closed && failure === undefined) {
            await turn();
            // Settled: no timer pending after a further turn's microtasks.
            if (timers.size === 0) {
                await turn();
                if (timers.size === 0) break;
            } else if (Date.now() > deadline) {
                fail("it still runs after 10 s");
            } else await new Promise((resolve) => setTimeout(resolve, 1));
        }
    } catch (error) {
        fail(error);
    } finally {
        process.off("unhandledRejection", fail);
        for (const handle of timers) clearTimeout(handle);
    }
    return failure;
}

/** @typedef {{ index: number, name: string, cpp: string, flags: string[] }} NativeJob */

/** @type {Array<Result | undefined>} */
const rawResults = new Array(programs.length);
/** @type {NativeJob[]} */
const nativeJobs = [];
const started = Date.now();
let completed = 0;
const reportProgress = () => {
    completed += 1;
    if (completed % 50 === 0)
        console.error(
            `${completed}/${programs.length} (${Math.round((Date.now() - started) / 1000)} s)`,
        );
};

// `nodeFailure` listens on `process` for unhandled rejections, so Node checks
// stay sequential; IR lowering runs beside them and hands off C++ jobs to the
// concurrent native compile/run pool below.
for (const [index, { name, source }] of programs.entries()) {
    const inNode = await nodeFailure(source);
    if (inNode !== undefined) {
        rawResults[index] = {
            name,
            stage: "node-failed",
            detail: inNode.slice(0, 300),
        };
        reportProgress();
        continue;
    }
    /** @type {ReturnType<typeof compileIrSource>} */
    let compiled;
    try {
        compiled = compileIrSource(source, { fileName: `${name}.ts` });
    } catch (error) {
        rawResults[index] =
            error instanceof CompileError
                ? {
                      name,
                      stage: "refused",
                      detail: error.message.slice(0, 300),
                  }
                : {
                      name,
                      stage: "crash",
                      detail: message(error).slice(0, 600),
                  };
        reportProgress();
        continue;
    }
    // A window application runs in a realm without a display, as the
    // entry compiler's self-checking programs do.
    const realm = compiled.manifest.features.includes("platform:window");
    nativeJobs.push({
        index,
        name,
        cpp: realm ? compiled.cpp + headlessRealmHost() : compiled.cpp,
        // The runtime's macros the program's features reach, as a
        // scene build defines them.
        flags: [
            ...(realm ? HEADLESS_REALM_FLAGS : []),
            ...irRuntimeMacroFlags(compiled.manifest.features),
        ],
    });
}

if (nativeJobs.length > 0) {
    await runConcurrently(
        nativeJobs,
        compilerProcessBudget(),
        (job) => job.name,
        async (job) => {
            try {
                await runGeneratedProgramAsync(
                    tools,
                    `ir-corpus/${job.name}`,
                    job.cpp,
                    {
                        timeoutMs: 30000,
                        flags: job.flags,
                    },
                );
                rawResults[job.index] = { name: job.name, stage: "passed" };
            } catch (error) {
                rawResults[job.index] = {
                    ...nativeFailure(message(error)),
                    name: job.name,
                };
            }
            reportProgress();
        },
    );
}

/** @type {Result[]} */
const results = rawResults.map((result, index) => {
    if (result === undefined)
        throw new Error(
            `ir-corpus: missing result for ${programs[index]?.name ?? String(index)}.`,
        );
    return result;
});

/** @type {Record<Exclude<Stage, "node-failed">, number>} */
const tally = {
    passed: 0,
    refused: 0,
    "cpp-error": 0,
    "run-failed": 0,
    crash: 0,
};
let nodeFailed = 0;
for (const result of results)
    if (result.stage === "node-failed") nodeFailed++;
    else tally[result.stage]++;
writeReport(
    outPath,
    { tool: "ir-corpus" },
    {
        programs: programs.length,
        tally,
        nodeFailed,
        seconds: Math.round((Date.now() - started) / 1000),
        results,
    },
);
console.log(JSON.stringify({ programs: programs.length, tally, nodeFailed }));
