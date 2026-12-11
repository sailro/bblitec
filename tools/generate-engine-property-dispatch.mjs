// Generates native/include/bblite/detail/ir_engine_property_dispatch.inl from
// src/compiler/engine-property-dispatch.ts: the dynamic engine and DOM property
// dispatchers shared with the compiler's canonical property tables.
// Usage, from the repository root after `npm run build`:
//   node tools/generate-engine-property-dispatch.mjs [--check]
// `--check` exits 1 when the header on disk differs from the rendered output.
import { readFileSync, writeFileSync } from "node:fs";
import { holdDistLock } from "../dist/src/dist-lock.js";
import {
    ENGINE_PROPERTY_DISPATCH_PATH,
    renderEnginePropertyDispatch,
} from "../dist/src/compiler/engine-property-dispatch.js";
import {
    hasHelpFlag,
    parseFlags,
    usageFromSpec,
} from "../dist/src/tooling/flags.js";

/** @type {import("../src/tooling/flags.js").FlagSpec} */
const FLAGS = {
    boolean: ["--check"],
};
const USAGE = `Usage: node tools/generate-engine-property-dispatch.mjs ${usageFromSpec(FLAGS)}`;

const rawArgs = process.argv.slice(2);
if (hasHelpFlag(rawArgs, FLAGS)) {
    console.log(USAGE);
    process.exit(0);
}
const parsed = parseFlags(rawArgs, FLAGS, "generate-engine-property-dispatch");
holdDistLock("generate-engine-property-dispatch");

const header = renderEnginePropertyDispatch();
const target = new URL(`../${ENGINE_PROPERTY_DISPATCH_PATH}`, import.meta.url);
let current;
try {
    current = readFileSync(target, "utf8");
} catch {
    current = undefined;
}
if (parsed.flags.has("--check")) {
    if (current !== header) {
        console.error(
            `${ENGINE_PROPERTY_DISPATCH_PATH} is stale: run node tools/generate-engine-property-dispatch.mjs.`,
        );
        process.exitCode = 1;
    }
} else if (current !== header) {
    writeFileSync(target, header, "utf8");
}
