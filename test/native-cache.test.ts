import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    statSync,
    utimesSync,
    writeFileSync,
    rmSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import test from "node:test";
import { listFiles } from "../src/tooling/records.js";
import {
    discoverDevelopmentTools,
    discoverWindowsBuildTools,
} from "../src/development-tools.js";
import { tmpdir } from "node:os";
import { cmakePath, runCmakeScript } from "./cmake-script.js";

const compiler = "clangcl";
test(`clang-cl reuses native objects across build directories and invalidates changed headers`, (t) => {
    const tools = discoverDevelopmentTools();
    if (process.platform !== "win32" || !tools.cmake || !tools.ccache) {
        t.skip("Windows, CMake and ccache are required.");
        return;
    }
    const windows = discoverWindowsBuildTools(compiler);
    const artifacts = resolve("artifacts/test-native-cache");
    mkdirSync(artifacts, { recursive: true });
    const root = mkdtempSync(join(artifacts, `${compiler}-`));
    const source = join(root, "source");
    mkdirSync(join(source, "src"), { recursive: true });
    const native = resolve("native").replaceAll("\\", "/");
    writeFileSync(
        join(source, "CMakeLists.txt"),
        `cmake_minimum_required(VERSION 3.24)
project(cache_fixture LANGUAGES CXX)
set(BBLITE_NATIVE_ROOT "${source.replaceAll("\\", "/")}")
include("${native}/compiler-cache.cmake")
include("${native}/native-header-cache.cmake")
add_executable(check src/main.cpp src/other.cpp)
target_compile_features(check PRIVATE cxx_std_20)
if(FIXTURE_SCENE_INVARIANT)
    bblite_cache_unit_headers(TARGETS check SCENE_INVARIANT check)
else()
    bblite_cache_unit_headers(TARGETS check)
endif()
`,
    );
    const firstGenerated = join(root, "generated-first"),
        secondGenerated = join(root, "generated-second");
    const header = (generated: string): string =>
        join(generated, "upstream/include/bblite/upstream/constants.hpp");
    for (const generated of [firstGenerated, secondGenerated]) {
        mkdirSync(join(generated, "upstream/include/bblite/upstream"), {
            recursive: true,
        });
        writeFileSync(
            join(generated, "upstream/include/bblite/value.hpp"),
            '#pragma once\r\n  # include "upstream/constants.hpp" // transitive\r\n',
        );
        writeFileSync(header(generated), "#define FIXTURE_VALUE 2\n");
        writeFileSync(
            join(generated, "upstream/include/bblite/other.hpp"),
            "#define OTHER_VALUE 5\n",
        );
    }
    // Each unit reads its own generated header, so a change to one is on
    // neither the other's compile line nor its dependencies.
    writeFileSync(
        join(source, "src/main.cpp"),
        '\uFEFF#include <bblite/value.hpp>\n#include <cstdio>\nint other();\nint main() { std::printf("%d%d", FIXTURE_VALUE, other()); }\n',
    );
    writeFileSync(
        join(source, "src/other.cpp"),
        "#include <bblite/other.hpp>\nint other() { return OTHER_VALUE; }\n",
    );
    const log = join(root, "cache.log");
    writeFileSync(log, "");
    const env = { ...windows.environment, CCACHE_LOGFILE: log };
    const run = (args: string[]): string =>
        execFileSync(tools.cmake!, args, {
            env,
            encoding: "utf8",
            stdio: "pipe",
        });
    const configure = (
        build: string,
        generated: string,
        extra: string[] = [],
    ): string =>
        run([
            ...extra,
            "-S",
            source,
            "-B",
            build,
            "-G",
            "Ninja",
            `-DCMAKE_MAKE_PROGRAM=${windows.ninja}`,
            `-DCMAKE_CXX_COMPILER=${windows.compiler}`,
            `-DBBLITE_GENERATED_DIR=${generated}`,
            `-DBBLITE_CCACHE=${tools.ccache}`,
            `-DBBLITE_NATIVE_CACHE_DIR=${join(root, "cache")}`,
            "-DCMAKE_BUILD_TYPE=Release",
        ]);
    const first = join(root, "first"),
        second = join(root, "second");
    configure(first, firstGenerated);
    run(["--build", first]);
    writeFileSync(log, "");
    configure(second, secondGenerated);
    run(["--build", second]);
    const executable = join(second, "check.exe");
    assert.equal(execFileSync(executable, { encoding: "utf8" }), "25");
    assert.ok(
        /Result: (?:direct|preprocessed)_cache_hit/.test(
            readFileSync(log, "utf8"),
        ),
        "the second build must reuse a cached object",
    );
    writeFileSync(header(secondGenerated), "#define FIXTURE_VALUE 7\n");
    const rebuilt = run(["--build", second]);
    assert.equal(execFileSync(executable, { encoding: "utf8" }), "75");
    assert.match(rebuilt, /main\.cpp\.obj/);
    assert.doesNotMatch(rebuilt, /other\.cpp\.obj/);

    // A scene-invariant target admits only activation macros.
    assert.throws(
        () =>
            configure(join(root, "invariant"), firstGenerated, [
                "-DFIXTURE_SCENE_INVARIANT=ON",
            ]),
        /reads\s+only\s+bblite\/features\/\s+macros/,
    );

    // Two checkouts of the same sources (worktrees), each building inside
    // its own native/ tree, share the cache: paths under a checkout enter
    // the key relative to it.
    const checkoutBuild = (name: string): { build: string; log: string } => {
        const native = join(root, name, "native");
        mkdirSync(join(native, "src"), { recursive: true });
        writeFileSync(
            join(native, "CMakeLists.txt"),
            readFileSync(join(source, "CMakeLists.txt"), "utf8").replace(
                source.replaceAll("\\", "/"),
                native.replaceAll("\\", "/"),
            ),
        );
        for (const unit of ["main.cpp", "other.cpp"])
            writeFileSync(
                join(native, "src", unit),
                readFileSync(join(source, "src", unit), "utf8"),
            );
        writeFileSync(log, "");
        const build = join(native, "build");
        run([
            "-S",
            native,
            "-B",
            build,
            "-G",
            "Ninja",
            `-DCMAKE_MAKE_PROGRAM=${windows.ninja}`,
            `-DCMAKE_CXX_COMPILER=${windows.compiler}`,
            `-DBBLITE_GENERATED_DIR=${firstGenerated}`,
            `-DBBLITE_CCACHE=${tools.ccache}`,
            `-DBBLITE_NATIVE_CACHE_DIR=${join(root, "cache")}`,
            "-DCMAKE_BUILD_TYPE=Release",
        ]);
        run(["--build", build]);
        return { build, log: readFileSync(log, "utf8") };
    };
    checkoutBuild("checkout-a");
    const worktree = checkoutBuild("checkout-b");
    assert.equal(
        execFileSync(join(worktree.build, "check.exe"), {
            encoding: "utf8",
        }),
        "25",
    );
    assert.ok(
        /Result: (?:direct|preprocessed)_cache_hit/.test(worktree.log),
        "another checkout of the same sources must reuse the cached object",
    );
});

test("clangcl shares the precompiled header and lowered modules between the build trees of a checkout", (t) => {
    const tools = discoverDevelopmentTools();
    if (process.platform !== "win32" || !tools.cmake || !tools.ccache) {
        t.skip("Windows, CMake and ccache are required.");
        return;
    }
    const windows = discoverWindowsBuildTools("clangcl");
    const artifacts = resolve("artifacts/test-native-cache");
    mkdirSync(artifacts, { recursive: true });
    const root = mkdtempSync(join(artifacts, "shared-pch-"));
    const repository = resolve("native").replaceAll("\\", "/");
    const log = join(root, "cache.log");
    const env = { ...windows.environment, CCACHE_LOGFILE: log };
    const run = (args: string[]): string =>
        execFileSync(tools.cmake!, args, {
            env,
            encoding: "utf8",
            stdio: "pipe",
        });
    const checkout = (name: string): string => {
        const native = join(root, name, "native");
        mkdirSync(join(native, "src"), { recursive: true });
        mkdirSync(join(native, "include/bblite"), { recursive: true });
        writeFileSync(
            join(native, "CMakeLists.txt"),
            `cmake_minimum_required(VERSION 3.24)
project(pch_fixture LANGUAGES CXX)
set(BBLITE_NATIVE_ROOT "${native.replaceAll("\\", "/")}")
include("${repository}/compiler-cache.cmake")
include("${repository}/native-header-cache.cmake")
add_library(bblite_features INTERFACE)
add_library(bblite_core INTERFACE)
target_link_libraries(bblite_features INTERFACE bblite_core)
target_compile_features(bblite_core INTERFACE cxx_std_20)
target_include_directories(bblite_core INTERFACE "\${BBLITE_NATIVE_ROOT}/include")
target_compile_options(bblite_core INTERFACE "SHELL:-Xclang -fno-pch-timestamp")
bblite_content_addressed_sources(modules "\${BBLITE_GENERATED_DIR}/upstream/src/module.cpp")
add_executable(check src/main.cpp \${modules})
target_link_libraries(check PRIVATE bblite_features)
bblite_cache_unit_headers(TARGETS check)
bblite_shared_pch(NAME check_pch TARGETS check HEADERS <bblite/shared.hpp> <vector>)
`,
        );
        // Records and the PCH are invariant; only the entry reads activation.
        writeFileSync(
            join(native, "include/bblite/shared.hpp"),
            "#pragma once\n#include <vector>\ninline int shared_value() { return 4; }\n",
        );
        writeFileSync(
            join(native, "src/main.cpp"),
            '#include <bblite/shared.hpp>\n#include <bblite/features/has_value.hpp>\n#include <cstdio>\nint module_value();\nint main() { std::printf("%d%d", HAS_VALUE ? shared_value() : 0, module_value()); }\n',
        );
        return native;
    };
    // Two scene trees generating the same activation macro and module.
    const tree = (native: string, name: string): string => {
        const generated = join(native, "..", "generated", name);
        mkdirSync(join(generated, "upstream/include/bblite/features"), {
            recursive: true,
        });
        mkdirSync(join(generated, "upstream/src"), { recursive: true });
        writeFileSync(
            join(generated, "upstream/include/bblite/features/has_value.hpp"),
            `#pragma once\n#define HAS_VALUE ${name === "disabled" ? 0 : 1}\n`,
        );
        writeFileSync(
            join(generated, "upstream/src/module.cpp"),
            "#include <bblite/shared.hpp>\nint module_value() { return shared_value() + 1; }\n",
        );
        return generated;
    };
    const build = (
        native: string,
        name: string,
        expected = "45",
    ): { build: string; log: string } => {
        writeFileSync(log, "");
        const directory = join(native, `build-${name}`);
        run([
            "-S",
            native,
            "-B",
            directory,
            "-G",
            "Ninja",
            `-DCMAKE_MAKE_PROGRAM=${windows.ninja}`,
            `-DCMAKE_CXX_COMPILER=${windows.compiler}`,
            `-DBBLITE_GENERATED_DIR=${tree(native, name)}`,
            `-DBBLITE_CCACHE=${tools.ccache}`,
            `-DBBLITE_NATIVE_CACHE_DIR=${join(root, "cache")}`,
            "-DCMAKE_BUILD_TYPE=Release",
        ]);
        run(["--build", directory]);
        assert.equal(
            execFileSync(join(directory, "check.exe"), { encoding: "utf8" }),
            expected,
        );
        return { build: directory, log: readFileSync(log, "utf8") };
    };
    const compiles = (text: string): string[] =>
        [
            ...text.matchAll(
                /Result: (direct_cache_hit|preprocessed_cache_hit|cache_miss|preprocessor_error)\b/g,
            ),
        ].map((match) => match[1]!);

    const checkoutA = checkout("checkout-a");
    const first = build(checkoutA, "first");
    assert.deepEqual(compiles(first.log), [
        "cache_miss",
        "cache_miss",
        "cache_miss",
    ]);
    // The PCH, a unit using it and the module are each one entry.
    const supportFiles = ["headers", "sources", "pch"].flatMap((family) =>
        listFiles(join(root, "cache", family)),
    );
    const inputTimes = new Map(
        supportFiles
            .filter((path) => !path.endsWith(".lock"))
            .map((path) => [path, statSync(path).mtimeMs]),
    );
    const oldUse = new Date(Date.now() - 60 * 86_400_000);
    for (const path of supportFiles.filter((path) => path.endsWith(".lock")))
        utimesSync(path, oldUse, oldUse);
    const second = build(checkoutA, "second");
    for (const [path, timestamp] of inputTimes)
        assert.equal(
            statSync(path).mtimeMs,
            timestamp,
            "reuse must not invalidate compiler inputs",
        );
    for (const path of supportFiles.filter((path) => path.endsWith(".lock")))
        assert.ok(
            statSync(path).mtimeMs > oldUse.getTime(),
            "configure records reuse for age-based cleanup",
        );
    assert.deepEqual(compiles(second.log), [
        "direct_cache_hit",
        "direct_cache_hit",
        "direct_cache_hit",
    ]);
    const disabled = build(checkoutA, "disabled", "05");
    assert.deepEqual(compiles(disabled.log).sort(), [
        "cache_miss",
        "direct_cache_hit",
        "direct_cache_hit",
    ]);
    const sharedHeader = join(checkoutA, "include/bblite/shared.hpp");
    const originalHeader = readFileSync(sharedHeader);
    // A header the PCH holds changes: the PCH is rebuilt and every unit
    // compiles against it, none from an entry keyed on the old PCH.
    writeFileSync(
        sharedHeader,
        "#pragma once\n#include <vector>\ninline int shared_value() { return 3; }\n",
    );
    run(["--build", second.build]);
    assert.equal(
        execFileSync(join(second.build, "check.exe"), { encoding: "utf8" }),
        "34",
    );

    // Reverting must retrieve the original objects, not the last objects
    // stored under a result key shared by both PCH revisions.
    writeFileSync(sharedHeader, originalHeader);
    writeFileSync(log, "");
    run(["--build", second.build]);
    assert.equal(
        execFileSync(join(second.build, "check.exe"), { encoding: "utf8" }),
        "45",
    );
    assert.deepEqual(compiles(readFileSync(log, "utf8")), [
        "direct_cache_hit",
        "direct_cache_hit",
        "direct_cache_hit",
    ]);

    // The PCH records the absolute paths it was built from, so another
    // checkout builds its own rather than one naming the first's files.
    const other = build(checkout("checkout-b"), "first");
    assert.ok(compiles(other.log).includes("cache_miss"));
    const pch = readdirSync(join(other.build, "CMakeFiles/check_pch.dir"), {
        recursive: true,
        encoding: "utf8",
    }).find((path) => /bblite_pch-[0-9a-f]{16}\.cxx\.obj$/.test(path));
    assert.ok(pch, "the precompiled header is the PCH target's object");
    const bytes = readFileSync(
        join(other.build, "CMakeFiles/check_pch.dir", pch),
        "latin1",
    );
    assert.ok(bytes.includes("checkout-b"));
    assert.ok(!bytes.includes("checkout-a"));

    // An application PCH sees generated headers, but changes to those
    // headers must not invalidate the shared PCH or its consumers.
    const native = checkout("application");
    const generated = tree(native, "app");
    const header = join(generated, "sources/application.hpp");
    mkdirSync(dirname(header));
    const appHeader = (value: number): void =>
        writeFileSync(
            header,
            `#pragma once
#include <memory>
#include <exception>
#include <bblite/features/has_value.hpp>
namespace bbl::ir {
struct Thrown { std::shared_ptr<int> payload; };
inline std::exception_ptr capture(std::shared_ptr<int> value) {
    try { throw Thrown{value}; } catch (...) { return std::current_exception(); }
}
}
inline int app_value() { return HAS_VALUE ? ${value} : 0; }
`,
        );
    appHeader(6);
    writeFileSync(
        join(native, "src/app.cpp"),
        `#include "application.hpp"
int app() {
    auto value = std::make_shared<int>(app_value());
    auto error = bbl::ir::capture(value);
    return value.use_count() == 2 ? *value : -1;
}
`,
    );
    writeFileSync(
        join(native, "src/main.cpp"),
        '#include <cstdio>\nint app();\nint main() { std::printf("%d%d", shared_value(), app()); }\n',
    );
    const project = join(native, "CMakeLists.txt");
    writeFileSync(
        project,
        `add_library(app OBJECT src/app.cpp)
target_link_libraries(app PRIVATE bblite_features)
target_include_directories(app PRIVATE "${dirname(header).replaceAll("\\", "/")}")
bblite_shared_pch(APPLICATION NAME app_pch TARGETS app
    HEADERS <bblite/shared.hpp> "${header.replaceAll("\\", "/")}" EXCEPTION_TYPES std::exception)
target_sources(check PRIVATE $<TARGET_OBJECTS:app>)
`,
        { flag: "a" },
    );
    const application = build(native, "app", "46");
    assert.deepEqual(compiles(application.log), Array(5).fill("cache_miss"));
    const rebuild = (expected: string): string[] => {
        writeFileSync(log, "");
        run(["--build", application.build]);
        assert.equal(
            execFileSync(join(application.build, "check.exe"), {
                encoding: "utf8",
            }),
            expected,
        );
        return compiles(readFileSync(log, "utf8"));
    };
    assert.deepEqual(rebuild("46"), []);
    // A timestamp-only edit may restore the PCH, but the object is current.
    appHeader(6);
    assert.deepEqual(rebuild("46"), ["direct_cache_hit"]);
    assert.deepEqual(rebuild("46"), []);
    appHeader(7);
    assert.deepEqual(rebuild("47"), ["cache_miss", "cache_miss"]);
    appHeader(6);
    assert.deepEqual(rebuild("46"), ["direct_cache_hit", "direct_cache_hit"]);
});

test("a tree whose headers reach Ninja's path limit builds, without the paths other checkouts share", (t) => {
    const tools = discoverDevelopmentTools();
    if (process.platform !== "win32" || !tools.cmake || !tools.ccache) {
        t.skip("Windows, CMake and ccache are required.");
        return;
    }
    const windows = discoverWindowsBuildTools("clangcl");
    const root = mkdtempSync(join(tmpdir(), "bblite-path-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const native = join(root, "native");
    const file = (path: string, text: string): void => {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
    };
    file(
        join(native, "main.cpp"),
        `#include <bblite/value.hpp>
#if FIXTURE_PHYSICS
#include <bullet/btDispatcher.h>
#endif
int main() { return 0; }
`,
    );
    file(
        join(native, "CMakeLists.txt"),
        `cmake_minimum_required(VERSION 3.24)
project(path_fixture LANGUAGES CXX)
set(BBLITE_NATIVE_ROOT "${cmakePath(native)}")
include("${cmakePath(resolve("native/compiler-cache.cmake"))}")
add_executable(check main.cpp)
target_include_directories(check PRIVATE
    "\${BBLITE_GENERATED_DIR}/upstream/include"
    "\${VCPKG_INSTALLED_DIR}/\${VCPKG_TARGET_TRIPLET}/include")
target_compile_definitions(check PRIVATE "$<$<IN_LIST:physics,\${BBLITE_DEPENDENCIES}>:FIXTURE_PHYSICS=1>")
`,
    );
    // Builds a tree in which the header Ninja resolves from the build folder,
    // the generated one or Bullet's, takes `length` characters, and says
    // whether ccache kept base_dir.
    const keepsBaseDirectory = (
        padded: "generated" | "install",
        length: number,
        dependencies = "",
    ): boolean => {
        const name = `${padded}-${length}-${dependencies}`;
        const build = join(native, name);
        const headers = {
            generated: "upstream/include/bblite/value.hpp",
            install: "x64-windows/include/bullet/btDispatcher.h",
        };
        const folder = (tree: "generated" | "install"): string => {
            const parent = join(root, `${name}-${tree}`);
            const spelled = `${build}\\${relative(build, join(parent, "x", headers[tree]))}`;
            const directory = join(
                parent,
                "x".repeat(tree === padded ? length - spelled.length + 1 : 1),
            );
            file(join(directory, headers[tree]), "#pragma once\n");
            return directory;
        };
        const run = (args: string[]): string =>
            execFileSync(tools.cmake!, args, {
                env: windows.environment,
                encoding: "utf8",
                stdio: "pipe",
            });
        run([
            "-S",
            native,
            "-B",
            build,
            "-G",
            "Ninja",
            `-DCMAKE_MAKE_PROGRAM=${windows.ninja}`,
            `-DCMAKE_CXX_COMPILER=${windows.compiler}`,
            `-DBBLITE_GENERATED_DIR=${cmakePath(folder("generated"))}`,
            `-DBBLITE_CCACHE=${tools.ccache}`,
            `-DBBLITE_NATIVE_CACHE_DIR=${join(root, "cache")}`,
            `-DBBLITE_DEPENDENCIES=${dependencies}`,
            `-DVCPKG_INSTALLED_DIR=${cmakePath(folder("install"))}`,
            "-DVCPKG_TARGET_TRIPLET=x64-windows",
            "-DCMAKE_BUILD_TYPE=Release",
        ]);
        run(["--build", build]);
        return ["build.ninja", "CMakeFiles/rules.ninja"].some((path) =>
            readFileSync(join(build, path), "utf8").includes("base_dir="),
        );
    };
    assert.equal(keepsBaseDirectory("generated", 259), true);
    assert.equal(keepsBaseDirectory("generated", 260), false);
    assert.equal(keepsBaseDirectory("install", 259, "physics"), true);
    assert.equal(keepsBaseDirectory("install", 260, "physics"), false);
    // Only a physics build reads Bullet's headers, the longest of the install.
    assert.equal(keepsBaseDirectory("install", 260), true);
});

test("content-addressed compile inputs stay under the cache root without ccache", (t) => {
    const tools = discoverDevelopmentTools();
    const ninja =
        tools.ninja ??
        (process.platform === "win32"
            ? discoverWindowsBuildTools("clangcl").ninja
            : undefined);
    if (!tools.cmake || !ninja) {
        t.skip("CMake and Ninja are required.");
        return;
    }
    const artifacts = resolve("artifacts/test-native-cache");
    mkdirSync(artifacts, { recursive: true });
    const root = mkdtempSync(join(artifacts, "no-ccache-"));
    const repository = resolve("native").replaceAll("\\", "/");
    const generated = join(root, "generated");
    mkdirSync(join(generated, "upstream/include/bblite"), { recursive: true });
    mkdirSync(join(generated, "upstream/src"), { recursive: true });
    writeFileSync(
        join(generated, "upstream/include/bblite/value.hpp"),
        "#define FIXTURE_VALUE 2\n",
    );
    writeFileSync(
        join(generated, "upstream/src/module.cpp"),
        "int module_value() { return 1; }\n",
    );
    const checkout = (name: string, includeCompilerCache: boolean): string => {
        const native = join(root, name, "native");
        mkdirSync(native, { recursive: true });
        writeFileSync(
            join(native, "CMakeLists.txt"),
            `cmake_minimum_required(VERSION 3.24)
project(cache_root_fixture LANGUAGES NONE)
set(BBLITE_NATIVE_ROOT "${native.replaceAll("\\", "/")}")
${includeCompilerCache ? `include("${repository}/compiler-cache.cmake")` : ""}
include("${repository}/native-header-cache.cmake")
bblite_cached_headers(headers bblite/value.hpp)
bblite_content_addressed_sources(sources "\${BBLITE_GENERATED_DIR}/upstream/src/module.cpp")
message(STATUS "fixture input=\${headers}")
message(STATUS "fixture input=\${sources}")
`,
        );
        return native;
    };
    const configure = (native: string, extra: string[] = []): string[] => {
        const output = execFileSync(
            tools.cmake!,
            [
                "-S",
                native,
                "-B",
                join(native, "build"),
                "-G",
                "Ninja",
                `-DCMAKE_MAKE_PROGRAM=${ninja}`,
                `-DBBLITE_GENERATED_DIR=${generated}`,
                "-DBBLITE_NATIVE_CACHE=OFF",
                ...extra,
            ],
            { encoding: "utf8", stdio: "pipe" },
        );
        return [...output.matchAll(/fixture input=(.+)/g)].map((match) =>
            resolve(match[1]!.trim()),
        );
    };
    const within = (path: string, parent: string): boolean => {
        const offset = relative(parent, path);
        return offset !== "" && !offset.startsWith("..") && !isAbsolute(offset);
    };
    // The default root is the checkout's own artifacts/native-cache.
    const defaultRoot = join(root, "default", "artifacts", "native-cache");
    const inputs = configure(checkout("default", true));
    assert.equal(inputs.length, 2);
    for (const input of inputs) {
        assert.ok(
            within(input, defaultRoot),
            `${input} is outside ${defaultRoot}`,
        );
        assert.ok(existsSync(input), input);
    }
    // An explicit root takes their place.
    const explicitRoot = join(root, "explicit-cache");
    const explicit = configure(checkout("explicit", true), [
        `-DBBLITE_NATIVE_CACHE_DIR=${explicitRoot}`,
    ]);
    assert.equal(explicit.length, 2);
    for (const input of explicit)
        assert.ok(
            within(input, explicitRoot),
            `${input} is outside ${explicitRoot}`,
        );
    assert.ok(!existsSync(join(root, "explicit", "artifacts")));
    // Without the root the module refuses rather than writing beside the drive root.
    assert.throws(
        () => configure(checkout("unrooted", false)),
        /requires\s+the\s+cache\s+root/,
    );
});

const tools = discoverDevelopmentTools();

test(
    "pruning cached objects deletes the orphaned hashed ones and keeps the active ones",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-prune-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const binDir = join(root, "build");
        const objDir = join(binDir, "CMakeFiles", "bblite_native.dir", "cache");
        mkdirSync(objDir, { recursive: true });
        const activeBase = "scene_unit-0123456789abcdef.cpp";
        const staleBase = "scene_unit-fedcba9876543210.cpp";
        const activeObj = join(objDir, `${activeBase}.obj`);
        const activeDep = join(objDir, `${activeBase}.obj.d`);
        const staleObj = join(objDir, `${staleBase}.obj`);
        const staleDep = join(objDir, `${staleBase}.obj.d`);
        const unrelated = join(objDir, "manual.cpp.obj");
        for (const file of [
            activeObj,
            activeDep,
            staleObj,
            staleDep,
            unrelated,
        ])
            writeFileSync(file, "x");
        const script = join(root, "prune.cmake");
        writeFileSync(
            script,
            [
                `set(CMAKE_CURRENT_BINARY_DIR "${cmakePath(binDir)}")`,
                `set(BBLITE_NATIVE_CACHE_DIR "${cmakePath(join(root, "cache"))}")`,
                `set(BBLITE_NATIVE_ROOT "${cmakePath(resolve("native"))}")`,
                `set(BBLITE_GENERATED_DIR "${cmakePath(join(root, "generated"))}")`,
                `include("${cmakePath(resolve("native/native-header-cache.cmake"))}")`,
                `set_property(GLOBAL APPEND PROPERTY BBLITE_ACTIVE_CACHED_SOURCES "${activeBase}")`,
                `bblite_prune_stale_cached_objects()`,
            ].join("\n") + "\n",
        );
        runCmakeScript(script);
        assert.equal(existsSync(activeObj), true);
        assert.equal(existsSync(activeDep), true);
        assert.equal(existsSync(staleObj), false);
        assert.equal(existsSync(staleDep), false);
        assert.equal(existsSync(unrelated), true);
    },
);

test("content-addressed sources are no configure dependency", () => {
    const headerCache = readFileSync(
        "native/native-header-cache.cmake",
        "utf8",
    );
    const start = headerCache.indexOf(
        "function(bblite_content_addressed_sources",
    );
    const end = headerCache.indexOf("endfunction()", start);
    assert.ok(start >= 0 && end > start);
    const fnBody = headerCache.slice(start, end);
    assert.doesNotMatch(fnBody, /CMAKE_CONFIGURE_DEPENDS/);
});

test(
    "content-addressed application sources normalize the application header and separate the units that include it",
    { skip: !tools.cmake },
    (t) => {
        const root = mkdtempSync(join(tmpdir(), "bblite-appsrc-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const genDir = join(root, "generated");
        const cacheDir = join(root, "cache");
        mkdirSync(join(genDir, "sources/sub"), { recursive: true });
        const withHeader = join(genDir, "sources/sub/scene_part.cpp");
        const standalone = join(genDir, "sources/standalone.cpp");
        const conditional = join(genDir, "sources/conditional.cpp");
        const local = join(genDir, "sources/local.cpp");
        const bomHeader = join(genDir, "sources/sub/bom.cpp");
        const bomLocal = join(genDir, "sources/sub/bom-local.cpp");
        writeFileSync(bomHeader, '\uFEFF#include "../application.hpp"\n');
        writeFileSync(
            bomLocal,
            '\uFEFF#include "local.hpp"\n#include "../application.hpp"\n',
        );
        writeFileSync(
            local,
            '#include "application.hpp"\r\nint v = 1;\r\n  # include "local.hpp"\r\n',
        );
        writeFileSync(
            conditional,
            '#define LOCAL_OPTION 1\n#include "application.hpp"\n',
        );
        writeFileSync(
            withHeader,
            '#include "../application.hpp"\nint part() { return 1; }\n',
        );
        writeFileSync(standalone, "int solo() { return 2; }\n");
        const outFile = join(root, "out.txt");
        const script = join(root, "run.cmake");
        writeFileSync(
            script,
            [
                `set(CMAKE_CURRENT_BINARY_DIR "${cmakePath(join(root, "build"))}")`,
                `set(BBLITE_NATIVE_CACHE_DIR "${cmakePath(cacheDir)}")`,
                `set(BBLITE_NATIVE_ROOT "${cmakePath(resolve("native"))}")`,
                `set(BBLITE_GENERATED_DIR "${cmakePath(genDir)}")`,
                `include("${cmakePath(resolve("native/native-header-cache.cmake"))}")`,
                `bblite_content_addressed_application_sources(ALL_OUT APP_OUT PREAMBLE "${cmakePath(withHeader)}" "${cmakePath(standalone)}" "${cmakePath(conditional)}" "${cmakePath(bomHeader)}" "${cmakePath(bomLocal)}" "${cmakePath(local)}")`,
                `file(WRITE "${cmakePath(outFile)}" "ALL=\${ALL_OUT}\\nAPP=\${APP_OUT}\\nPREAMBLE=\${PREAMBLE}\\n")`,
            ].join("\n") + "\n",
        );
        runCmakeScript(script);
        const lines = Object.fromEntries(
            readFileSync(outFile, "utf8")
                .trim()
                .split(/\r?\n/)
                .map((l) => [
                    l.slice(0, l.indexOf("=")),
                    l.slice(l.indexOf("=") + 1),
                ]),
        );
        const allOut = (lines.ALL ?? "").split(";").filter(Boolean);
        const appOut = (lines.APP ?? "").split(";").filter(Boolean);
        assert.equal(allOut.length, 6);
        assert.equal(appOut.length, 5);
        assert.equal(allOut.at(-2), cmakePath(bomLocal));
        assert.equal(appOut.at(-2), cmakePath(bomLocal));
        assert.equal(allOut.at(-1), cmakePath(local));
        assert.equal(appOut.at(-1), cmakePath(local));
        assert.deepEqual(lines.PREAMBLE?.split(";"), [appOut[0], appOut[2]]);
        assert.equal(
            readFileSync(appOut[2]!, "utf8").replaceAll("\r\n", "\n"),
            '\uFEFF#include "application.hpp"\n',
        );
        const normalizedCopy = readFileSync(appOut[0]!, "utf8");
        assert.equal(
            normalizedCopy.replaceAll("\r\n", "\n"),
            '#include "application.hpp"\nint part() { return 1; }\n',
        );
        assert.doesNotMatch(normalizedCopy, /\.\.\/application\.hpp/);
    },
);
