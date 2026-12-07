import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    BUILTIN_ACCESSOR_KEYS,
    renderSharedTablesHeader,
    SHARED_TABLES_HEADER_PATH,
    UTF8_LABELS,
} from "../src/compiler/shared-tables.js";
import { isUtf8Label } from "../src/compiler/text-codecs.js";
import { stringLiteral } from "../src/cpp-literals.js";
import { discoverDevelopmentTools } from "../src/development-tools.js";
import { nativeContainerProperty } from "../src/ir/intrinsics.js";
import {
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

test("committed native/include/bblite/shared_tables.hpp matches rendered output byte-for-byte", () => {
    const onDisk = readFileSync(SHARED_TABLES_HEADER_PATH, "utf8");
    assert.equal(onDisk, renderSharedTablesHeader());
});

test("TypeScript consumers read the canonical shared tables without drift", () => {
    for (const label of UTF8_LABELS) {
        assert.equal(isUtf8Label(label), true, label);
        assert.equal(isUtf8Label(` \t${label.toUpperCase()}\r\n `), true);
    }
    assert.equal(isUtf8Label("utf-16"), false);
    assert.equal(isUtf8Label(""), false);

    assert.equal(
        nativeContainerProperty(
            "collection",
            BUILTIN_ACCESSOR_KEYS.collection.size.key,
        ),
        BUILTIN_ACCESSOR_KEYS.collection.size.nativeMember,
    );
    assert.equal(
        nativeContainerProperty(
            "typed",
            BUILTIN_ACCESSOR_KEYS.typed.length.key,
        ),
        BUILTIN_ACCESSOR_KEYS.typed.length.nativeMember,
    );
    assert.equal(
        nativeContainerProperty(
            "typed",
            BUILTIN_ACCESSOR_KEYS.typed.byteLength.key,
        ),
        BUILTIN_ACCESSOR_KEYS.typed.byteLength.nativeMember,
    );
    assert.equal(
        nativeContainerProperty(
            "typed",
            BUILTIN_ACCESSOR_KEYS.typed.byteOffset.key,
        ),
        BUILTIN_ACCESSOR_KEYS.typed.byteOffset.nativeMember,
    );
    assert.equal(
        nativeContainerProperty(
            "typed",
            BUILTIN_ACCESSOR_KEYS.typed.buffer.key,
        ),
        undefined,
    );
    assert.equal(
        nativeContainerProperty(
            "dataview",
            BUILTIN_ACCESSOR_KEYS.dataview.byteLength.key,
        ),
        BUILTIN_ACCESSOR_KEYS.dataview.byteLength.nativeMember,
    );
    assert.equal(
        nativeContainerProperty(
            "dataview",
            BUILTIN_ACCESSOR_KEYS.dataview.byteOffset.key,
        ),
        BUILTIN_ACCESSOR_KEYS.dataview.byteOffset.nativeMember,
    );
    assert.equal(
        nativeContainerProperty(
            "array",
            BUILTIN_ACCESSOR_KEYS.array.length.key,
        ),
        BUILTIN_ACCESSOR_KEYS.array.length.nativeMember,
    );
    assert.equal(nativeContainerProperty("array", "unknown"), undefined);
});

test("generated shared_tables.hpp compiles warning-cleanly and matches TypeScript tables", (t) => {
    const tools = optionalNativeFixtureTools(false);
    const unixCompiler =
        process.platform !== "win32"
            ? discoverDevelopmentTools().cxx
            : undefined;
    if (!tools && !unixCompiler) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const directory = resolve("artifacts/shared-tables-check");
    mkdirSync(directory, { recursive: true });
    const source = join(directory, "check.cpp");
    const executable = join(
        directory,
        process.platform === "win32" ? "check.exe" : "check",
    );
    const utf8Checks = UTF8_LABELS.map(
        (label) =>
            `static_assert(bbl::shared::is_utf8_label_normalized(${stringLiteral(label)}));`,
    ).join("\n");
    writeFileSync(
        source,
        `#include <bblite/shared_tables.hpp>

static_assert(bbl::shared::kUtf8Labels.size() == ${UTF8_LABELS.length});
${utf8Checks}
static_assert(!bbl::shared::is_utf8_label_normalized("utf-16"));
static_assert(!bbl::shared::is_utf8_label_normalized("UTF-8"));
static_assert(!bbl::shared::is_utf8_label_normalized(""));

static_assert(bbl::shared::accessor_keys::collection::kAll.size() == ${Object.keys(BUILTIN_ACCESSOR_KEYS.collection).length});
static_assert(bbl::shared::accessor_keys::typed::kAll.size() == ${Object.keys(BUILTIN_ACCESSOR_KEYS.typed).length});
static_assert(bbl::shared::accessor_keys::dataview::kAll.size() == ${Object.keys(BUILTIN_ACCESSOR_KEYS.dataview).length});
static_assert(bbl::shared::accessor_keys::array::kAll.size() == ${Object.keys(BUILTIN_ACCESSOR_KEYS.array).length});
static_assert(bbl::shared::accessor_keys::array_buffer::kAll.size() == ${Object.keys(BUILTIN_ACCESSOR_KEYS.arrayBuffer).length});
static_assert(bbl::shared::accessor_keys::regexp::kAll.size() == ${Object.keys(BUILTIN_ACCESSOR_KEYS.regexp).length});

static_assert(bbl::shared::is_typed_array_readonly_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.typed.length.key)}));
static_assert(bbl::shared::is_typed_array_readonly_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.typed.byteLength.key)}));
static_assert(bbl::shared::is_typed_array_readonly_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.typed.byteOffset.key)}));
static_assert(!bbl::shared::is_typed_array_readonly_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.typed.buffer.key)}));
static_assert(!bbl::shared::is_typed_array_readonly_key("other"));

static_assert(bbl::shared::regexp_flag_for_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.regexp.global.key)}) == '${BUILTIN_ACCESSOR_KEYS.regexp.global.flag}');
static_assert(bbl::shared::regexp_flag_for_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.regexp.ignoreCase.key)}) == '${BUILTIN_ACCESSOR_KEYS.regexp.ignoreCase.flag}');
static_assert(bbl::shared::regexp_flag_for_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.regexp.unicode.key)}) == '${BUILTIN_ACCESSOR_KEYS.regexp.unicode.flag}');
static_assert(bbl::shared::regexp_flag_for_key(${stringLiteral(BUILTIN_ACCESSOR_KEYS.regexp.lastIndex.key)}) == '\\0');

int main() {
    return 0;
}
`,
    );
    if (tools) {
        runNativeFixtureCompiler(tools, [
            `/Fo:${directory}/`,
            `/Fe:${executable}`,
            source,
        ]);
    } else {
        execFileSync(
            unixCompiler!,
            [
                "-std=c++20",
                "-Wall",
                "-Wextra",
                "-Wpedantic",
                "-Werror",
                "-Wundef",
                "-I",
                "native/include",
                source,
                "-o",
                executable,
            ],
            { stdio: "pipe" },
        );
    }
    execFileSync(executable, { stdio: "pipe" });
});
