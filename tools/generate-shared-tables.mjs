// Generates native/include/bblite/shared_tables.hpp from
// src/compiler/shared-tables.ts: the tables the compiler and the C++ runtime
// share (UTF-8 encoding labels, builtin accessor keys).
// Usage, from the repository root after `npm run build`:
//   node tools/generate-shared-tables.mjs [--check]
// `--check` exits 1 when the header on disk differs from the rendered output.
import { readFileSync, writeFileSync } from "node:fs";
import { holdDistLock } from "../dist/src/dist-lock.js";
import {
    renderSharedTablesHeader,
    SHARED_TABLES_HEADER_PATH,
} from "../dist/src/compiler/shared-tables.js";
import {
    hasHelpFlag,
    parseFlags,
    usageFromSpec,
} from "../dist/src/tooling/flags.js";

/** @type {import("../src/tooling/flags.js").FlagSpec} */
const FLAGS = {
    boolean: ["--check"],
};
const USAGE = `Usage: node tools/generate-shared-tables.mjs ${usageFromSpec(FLAGS)}`;

const rawArgs = process.argv.slice(2);
if (hasHelpFlag(rawArgs, FLAGS)) {
    console.log(USAGE);
    process.exit(0);
}
const parsed = parseFlags(rawArgs, FLAGS, "generate-shared-tables");
holdDistLock("generate-shared-tables");

const header = renderSharedTablesHeader();
const target = new URL(`../${SHARED_TABLES_HEADER_PATH}`, import.meta.url);
let current;
try {
    current = readFileSync(target, "utf8");
} catch {
    current = undefined;
}
if (parsed.flags.has("--check")) {
    if (current !== header) {
        console.error(
            `${SHARED_TABLES_HEADER_PATH} is stale: run node tools/generate-shared-tables.mjs.`,
        );
        process.exitCode = 1;
    }
} else if (current !== header) {
    writeFileSync(target, header, "utf8");
}
