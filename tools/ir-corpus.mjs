// End-to-end coverage of the IR pipeline on its corpus (irCorpusPrograms: the
// language-constructs programs and the other native tests' self-checking ones).
// Each program is lowered, analyzed and emitted (src/ir/compile.ts), then
// compiled and run natively; it passes when its own assertions hold (a
// failed one throws: the program exits 1). Every program lands in one stage:
//   passed      it compiled and ran its assertions
//   refused     the pipeline refused a construct, at its source site
//   cpp-error   the generated C++ does not compile
//   run-failed  it compiled and ran, but failed (the worst: wrong results)
//   crash       the pipeline threw something other than a refusal
// Usage, from the repository root after `npm run build`:
//   node tools/ir-corpus.mjs [name-filter | @previous-report.json] [out.json]
// `@report.json` reruns the programs that report neither passed nor refused.
import { readFileSync, writeFileSync } from "node:fs";
import { CompileError } from "../dist/src/compiler/compile-error.js";
import { compileIrSource } from "../dist/src/ir/compile.js";
import { irCorpusPrograms } from "../dist/test/language-construct-programs.js";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "../dist/test/native-fixture.js";

/** @typedef {"passed" | "refused" | "cpp-error" | "run-failed" | "crash"} Stage */
/** @typedef {{ name: string, stage: Stage, detail?: string }} Result */

const [filter, outPath = "artifacts/refonte/ir-corpus.json"] =
    process.argv.slice(2);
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
                    result.stage !== "passed" && result.stage !== "refused",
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
 * A failed native step's stage: a failed run reports "check.exe failed"
 * (its stderr carries the uncaught error); a failed compile reports the
 * compiler's diagnostics.
 * @param {string} text
 * @returns {Result}
 */
function nativeFailure(text) {
    if (/check\.exe failed/.test(text)) {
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

/** @type {Result[]} */
const results = [];
const started = Date.now();
for (const { name, source } of programs) {
    /** @type {string} */
    let cpp;
    try {
        cpp = compileIrSource(source, { fileName: `${name}.ts` }).cpp;
    } catch (error) {
        results.push(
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
                  },
        );
        continue;
    }
    try {
        runGeneratedProgram(tools, `ir-corpus/${name}`, cpp, {
            timeoutMs: 30000,
        });
        results.push({ name, stage: "passed" });
    } catch (error) {
        results.push({ ...nativeFailure(message(error)), name });
    }
    if (results.length % 50 === 0)
        console.error(
            `${results.length}/${programs.length} (${Math.round((Date.now() - started) / 1000)} s)`,
        );
}

/** @type {Record<Stage, number>} */
const tally = {
    passed: 0,
    refused: 0,
    "cpp-error": 0,
    "run-failed": 0,
    crash: 0,
};
for (const result of results) tally[result.stage]++;
writeFileSync(
    outPath,
    JSON.stringify(
        {
            programs: programs.length,
            tally,
            seconds: Math.round((Date.now() - started) / 1000),
            results,
        },
        null,
        1,
    ),
);
console.log(JSON.stringify({ programs: programs.length, tally }));
