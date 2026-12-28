import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { discoverWindowsBuildTools } from "../src/development-tools.js";
import {
    nativeFixtureVcpkgRoot,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

/**
 * Clang on the Microsoft C++ ABI names a thrown class's copy constructor in
 * the class's CatchableType (`_CT??_R0?AV<class>@8??0<copy constructor><size>`,
 * or `_CT??_R0?AV<class>@8<size>` for a bitwise copy). It records that
 * constructor only while Sema checks a `throw` or `__GetExceptionInfo` in the
 * unit itself: a precompiled header does not carry the record, so a unit
 * reading one emits the bitwise form for every class a PCH header throws, and
 * std::current_exception, std::make_exception_ptr and std::rethrow_exception
 * copy those exceptions without their copy constructors (double-freed strings,
 * shared pointers released twice). native/CMakeLists.txt therefore keeps the
 * full C++20 STL + runtime.hpp PCH for clang-cl and force-includes a tiny
 * exception throw record (`BBLITE_PCH_EXCEPTION_TYPES`) per consumer unit,
 * just as the fixture harness's precompiled preambles do
 * (native-fixture.ts, `exceptionRecord`).
 */

const HEADER = `#pragma once
#include <exception>
#include <memory>
struct Payload {
    int value = 1;
};
class Thrown final : public std::exception {
public:
    explicit Thrown(std::shared_ptr<Payload> held) : payload(std::move(held)) {}
    std::shared_ptr<Payload> payload;
};
inline std::exception_ptr captured(const std::shared_ptr<Payload>& payload) {
    try {
        throw Thrown(payload);
    } catch (...) {
        return std::current_exception();
    }
}
`;
const UNIT = `#include <cstdio>
int main() {
    const auto payload = std::make_shared<Payload>();
    const auto error = captured(payload);
    std::printf("%ld", payload.use_count());
    return 0;
}
`;
/** The catchable type of `Thrown` with its copy constructor, and without one. */
const COPIED = "_CT??_R0?AVThrown@@@8??0Thrown@@QEAA@AEBV0@@Z40";
const BITWISE = "_CT??_R0?AVThrown@@@840";

function clangTools():
    ReturnType<typeof discoverWindowsBuildTools> | undefined {
    if (process.platform !== "win32") return undefined;
    try {
        return discoverWindowsBuildTools("clangcl");
    } catch {
        return undefined;
    }
}

/** The CatchableType symbols an object defines. */
function catchableTypes(compiler: string, object: string): string[] {
    const listing = execFileSync(
        join(dirname(compiler), "llvm-nm.exe"),
        [object],
        {
            encoding: "utf8",
        },
    );
    return listing
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/).pop() ?? "")
        .filter((symbol) => symbol.startsWith("_CT??_R0?"));
}

/** As the native cache builds and reads the shared PCH: without a timestamp
 * (a cached PCH outlives its source's rewrite), instantiating its templates. */
const NO_TIMESTAMP = ["-Xclang", "-fno-pch-timestamp"];
const EMIT_PCH = [
    ...NO_TIMESTAMP,
    "-Xclang",
    "-emit-pch",
    "-Xclang",
    "-fpch-instantiate-templates",
];

test("clang-cl records a thrown class's copy constructor only when the unit itself checks the throw", (t) => {
    const tools = clangTools();
    if (!tools) return t.skip("clang-cl is unavailable.");
    const directory = resolve("artifacts/test-pch-exception-copies/minimal");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "thrown.hpp"), HEADER);
    writeFileSync(join(directory, "pch.cxx"), '#include "thrown.hpp"\n');
    writeFileSync(join(directory, "main.cpp"), UNIT);
    const pch = join(directory, "thrown.pch");
    runNativeFixtureCompiler(tools, [
        ...EMIT_PCH,
        "/c",
        join(directory, "pch.cxx"),
        `/Fo${pch}`,
    ]);
    const build = (name: string, include: string[]): string => {
        const object = join(directory, `${name}.obj`);
        runNativeFixtureCompiler(tools, [
            ...include,
            "/c",
            join(directory, "main.cpp"),
            `/Fo${object}`,
        ]);
        return object;
    };
    // Parsed in the unit: the copy constructor is named.
    const text = build("text", [`/FI${join(directory, "thrown.hpp")}`]);
    assert.deepEqual(
        catchableTypes(tools.compiler, text).filter((s) =>
            s.includes("Thrown"),
        ),
        [COPIED],
    );
    // Through the PCH: the bitwise form. If this starts naming the
    // constructor, clang carries the record and the clang-cl PCH may hold
    // C++ headers again (native/CMakeLists.txt).
    const precompiled = build("pch", [
        ...NO_TIMESTAMP,
        "-Xclang",
        "-include-pch",
        "-Xclang",
        pch,
    ]);
    assert.deepEqual(
        catchableTypes(tools.compiler, precompiled).filter((s) =>
            s.includes("Thrown"),
        ),
        [BITWISE],
    );
    // A throw of the class that the unit checks, never called, names the
    // constructor again for the PCH's own throws.
    const record = join(directory, "record.hpp");
    writeFileSync(
        record,
        "inline void recorded(const Thrown& value) { throw value; }\n",
    );
    const recorded = build("recorded", [
        ...NO_TIMESTAMP,
        "-Xclang",
        "-include-pch",
        "-Xclang",
        pch,
        `/FI${record}`,
    ]);
    assert.deepEqual(
        catchableTypes(tools.compiler, recorded).filter((s) =>
            s.includes("Thrown"),
        ),
        [COPIED],
    );
});

test("the clang-cl precompiled header carries C++20 STL and runtime headers, and the forced-include record keeps exception copy semantics", (t) => {
    const tools = clangTools();
    if (!tools) return t.skip("clang-cl is unavailable.");
    const cmake = readFileSync("native/CMakeLists.txt", "utf8");
    const list = /set\(\s*BBLITE_PCH_HEADERS\s+(<[^>]+>[^)]*)\)/.exec(cmake);
    assert.ok(
        list,
        "native/CMakeLists.txt spells BBLITE_PCH_HEADERS as this test reads them",
    );
    const exceptionMatch =
        /set\(\s*BBLITE_PCH_EXCEPTION_TYPES\s+(bbl::[^)]*)\)/.exec(cmake);
    assert.ok(
        exceptionMatch,
        "native/CMakeLists.txt spells BBLITE_PCH_EXCEPTION_TYPES for clang-cl",
    );
    const backendHeaders = [
        ...cmake.matchAll(
            /list\((?:APPEND|PREPEND) BBLITE_PCH_HEADERS (<[^>]+>)\)/g,
        ),
    ].map((match) => match[1]!);
    const headers = [...list[1]!.trim().split(/\s+/), ...backendHeaders];
    const exceptionTypes = exceptionMatch[1]!.trim().split(/\s+/);
    assert.ok(
        headers.includes("<bblite/runtime.hpp>"),
        "clang-cl PCH precompiles <bblite/runtime.hpp>",
    );
    assert.ok(
        headers.includes("<filesystem>"),
        "clang-cl PCH precompiles C++20 STL headers",
    );
    for (const required of ["bbl::js::NamedError", "bbl::js::ObjectError"])
        assert.ok(
            exceptionTypes.includes(required),
            `BBLITE_PCH_EXCEPTION_TYPES includes ${required}`,
        );
    const directory = resolve("artifacts/test-pch-exception-copies/product");
    if (!existsSync(join(nativeFixtureVcpkgRoot, "include", "SDL3", "SDL.h"))) {
        return t.skip(
            `Installed development vcpkg SDL3 headers not found at ${nativeFixtureVcpkgRoot}.`,
        );
    }
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "pch.cxx"),
        headers.map((header) => `#include ${header}\n`).join(""),
    );
    const record = join(directory, "bblite_pch_exceptions.hpp");
    writeFileSync(
        record,
        exceptionTypes
            .map(
                (type, index) =>
                    `inline void bblite_pch_thrown_${index}(const ${type}& value) { throw value; }\n`,
            )
            .join(""),
    );
    writeFileSync(
        join(directory, "main.cpp"),
        `#include <bblite/js_error.hpp>
#include <bblite/js_realm_state.hpp>
#include <cstdio>
#include <memory>
#include <string>

namespace {
struct Payload {
    std::string name = "Payload";
    std::string message = "payload";
};
} // namespace

// The copies the Microsoft ABI makes through a CatchableType: make_exception_ptr,
// current_exception and rethrow_exception, of a typed error object and of a named error.
int main() {
    const bbl::js::RealmScope realm;
    auto payload = std::make_shared<Payload>();
    {
        const bbl::js::Error error = bbl::js::make_object_error(payload, "Error");
        const std::exception_ptr thrown = error;
        for (int round = 0; round < 3; ++round) {
            try {
                std::rethrow_exception(thrown);
            } catch (...) {
                const bbl::js::Error caught = std::current_exception();
                if (bbl::js::error_object<std::shared_ptr<Payload>>(caught) != payload)
                    return 2;
            }
        }
    }
    if (payload.use_count() != 1)
        return 3;
    std::exception_ptr named = bbl::js::make_error("RangeError", std::string(64, 'x'));
    for (int round = 0; round < 3; ++round) {
        try {
            std::rethrow_exception(named);
        } catch (const bbl::js::NamedError& error) {
            if (error.name != "RangeError" || std::string(error.what()) != std::string(64, 'x'))
                return 4;
            named = std::current_exception();
        }
    }
    std::printf("ok");
    return 0;
}
`,
    );
    const pch = join(directory, "product.pch");
    // SDL comes from the harness's dependency headers; WebGPU from the pinned Dawn.
    const external = [`/external:I${resolve("artifacts/tools/dawn/include")}`];
    runNativeFixtureCompiler(tools, [
        ...EMIT_PCH,
        ...external,
        "/c",
        join(directory, "pch.cxx"),
        `/Fo${pch}`,
    ]);
    const object = join(directory, "main.obj");
    const executable = join(directory, "check.exe");
    runNativeFixtureCompiler(tools, [
        ...NO_TIMESTAMP,
        "-Xclang",
        "-include-pch",
        "-Xclang",
        pch,
        `/FI${record}`,
        ...external,
        "/c",
        join(directory, "main.cpp"),
        `/Fo${object}`,
    ]);
    const types = catchableTypes(tools.compiler, object);
    for (const error of ["NamedError@js@bbl", "ObjectError@js@bbl"])
        assert.ok(
            types.some((symbol) =>
                symbol.startsWith(`_CT??_R0?AV${error}@@@8??0`),
            ),
            `${error}'s catchable type names its copy constructor`,
        );
    runNativeFixtureCompiler(tools, [object, `/Fe${executable}`]);
    assert.equal(execFileSync(executable, { encoding: "utf8" }), "ok");
});

test("the native build wires the forced-include exception records", () => {
    const cmake = readFileSync("native/CMakeLists.txt", "utf8");
    const headerCache = readFileSync(
        "native/native-header-cache.cmake",
        "utf8",
    );
    assert.match(cmake, /BBLITE_PCH_EXCEPTION_TYPES/);
    assert.match(cmake, /EXCEPTION_TYPES \$\{BBLITE_PCH_EXCEPTION_TYPES\}/);
    assert.match(headerCache, /EXCEPTION_TYPES/);
    assert.match(headerCache, /bblite_pch_exceptions-/);
    assert.match(headerCache, /\/FI\$\{exception_name\}/);
});

test("the precompiled header carries the image header where the image unit compiles", () => {
    assert.match(
        readFileSync("native/CMakeLists.txt", "utf8"),
        /if\("\$\{BBLITE_NATIVE_ROOT\}\/src\/pal_image\.cpp" IN_LIST BBLITE_PAL_COMMON_SOURCES\)\s+list\(PREPEND BBLITE_PCH_HEADERS <bblite\/pal_image\.hpp>\)/,
    );
});
