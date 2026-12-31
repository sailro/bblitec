import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/*
 * The program-independent C++ of the generated units is native source: the
 * inline helpers of native/include/bblite/units and the definitions of
 * native/include/bblite/detail. A lowerer includes it and never carries a copy.
 */

const INCLUDE = "native/include";

function files(directory: string, pattern: RegExp): string[] {
    return readdirSync(directory, { recursive: true, encoding: "utf8" })
        .map((name) => join(directory, name).replaceAll("\\", "/"))
        .filter((name) => pattern.test(name))
        .sort();
}

const natives = [
    ...files(`${INCLUDE}/bblite/units`, /\.hpp$/),
    ...files(`${INCLUDE}/bblite/detail`, /_impl\.inl$/),
].map((file) => ({ file, source: readFileSync(file, "utf8") }));

const lowerers = files("src", /\.ts$/).map((file) => ({
    file,
    source: readFileSync(file, "utf8"),
}));

/** Text without comments, spacing or the escapes of a template literal. */
const compact = (source: string): string =>
    source
        .replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, "")
        .replace(/\\([`$\\])/g, "$1")
        .replace(
            /\$\{recordAt\("([^"]*)", "([^"]*)"\)\}/g,
            "bbl::handle_at($1, $2)",
        )
        .replace(
            /\$\{recordFind\("([^"]*)", "([^"]*)"\)\}/g,
            "bbl::handle_find($1, $2)",
        )
        .replace(/\s+/g, "");

/** The brace-delimited bodies of the functions a native file defines. */
function bodies(source: string): string[] {
    return [
        ...source.matchAll(/^[^\s/#][^\n]*(?:\n[^\n{};]*)*?\{\n([^]*?)\n\}/gm),
    ]
        .map((match) => compact(match[1]!))
        .filter((body) => body.length > 160);
}

test("no lowerer template carries a body the native units define", () => {
    const templates = lowerers.map(({ file, source }) => ({
        file,
        source: compact(source),
    }));
    const copies = natives.flatMap(({ file, source }) =>
        bodies(source).flatMap((body) =>
            templates
                .filter((template) => template.source.includes(body))
                .map((template) => `${file} -> ${template.file}`),
        ),
    );
    assert.deepEqual(copies, []);
});

test("every native unit file is reached by a lowerer or another native file", () => {
    const readers = [
        ...lowerers,
        ...[INCLUDE, "native/src"]
            .flatMap((directory) => files(directory, /\.(hpp|cpp|inl)$/))
            .map((file) => ({ file, source: readFileSync(file, "utf8") })),
    ];
    const orphans = natives
        .map(({ file }) => file)
        .filter((file) => {
            const path = file.slice(INCLUDE.length + 1);
            const stem = path.replace(/^.*\/|_impl\.inl$/g, "");
            return !readers.some(
                (reader) =>
                    reader.file !== file &&
                    (reader.source.includes(path) ||
                        (reader.source.includes("_impl.inl") &&
                            reader.source.includes(`"${stem}"`))),
            );
        });
    assert.deepEqual(orphans, []);
});

test("the helpers of one unit have internal linkage", () => {
    // Several generated units include these, which share one definition.
    const shared = ["env_parse.hpp", "export_gltf.hpp", "world_bounds.hpp"];
    const external = natives
        .filter(({ file }) => file.endsWith(".hpp"))
        .filter(({ source }) =>
            /^namespace bbl::\w+_detail \{\n(?!namespace \{\n)/m.test(source),
        )
        .map(({ file }) => file.replace(/^.*\//, ""));
    assert.deepEqual(external, shared);
    // `inline` raises the compiler's inlining threshold: the unit grows with every call.
    const hinted = natives.flatMap(({ file, source }) =>
        [...source.matchAll(/^namespace \{\n([^]*?)\n\} \/\/ namespace$/gm)]
            .filter(([, body]) => /^inline /m.test(body!))
            .map(() => file),
    );
    assert.deepEqual(hinted, []);
});
