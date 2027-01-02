import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { basename, join, resolve } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { getFileInfo } from "prettier";
import {
    nativeCompilationFiles,
    nativeFormatFiles,
    nativeHeaderFilter,
    precompiledHeaderOutputs,
    standaloneSceneCommands,
} from "../src/code-quality.js";
import { newerInput } from "../src/lint-cache.js";
import { createJavaScriptFunction } from "../src/typescript-transpile.js";
import {
    jsonArray,
    jsonNumbers,
    jsonObject,
    jsonRecords,
    jsonString,
} from "./json.js";
import { cppFunction } from "./native-fixture.js";

test("shared lint header filters retain each owned root without repeating common roots", () => {
    const root = resolve("artifacts/header-filter");
    const native = resolve(root, "native/include");
    const generated = Array.from({ length: 300 }, (_, index) =>
        resolve(root, `generated/scene${index}`),
    );
    const roots = generated.flatMap((directory) => [native, directory]);
    const filter = nativeHeaderFilter(roots);
    assert.equal(filter, nativeHeaderFilter([native, ...generated]));
    const pattern = new RegExp(filter);
    for (const directory of [native, ...generated]) {
        assert.equal(pattern.test(join(directory, "types.hpp")), true);
        assert.equal(pattern.test(`${directory}-other/types.hpp`), false);
    }
    assert.equal(pattern.test(resolve(root, "third-party/types.hpp")), false);
    const special = resolve(root, "generated/canvas+(1)");
    assert.equal(
        new RegExp(nativeHeaderFilter([special])).test(
            join(special, "types.hpp"),
        ),
        true,
    );
});

test("native fixture extraction preserves formatted function bodies", () => {
    const source =
        "inline void\nwrite_values(int count,\n             int step) {\n    for (int i = 0; i < count; ++i) { use(i * step); }\n}\nvoid other() {}";
    assert.equal(
        cppFunction(source, "inline void write_values("),
        source.slice(0, source.indexOf("\nvoid other")),
    );
    assert.throws(() => cppFunction(source, "inline void missing("));
    const compact =
        "inline void write_values(int count, int step) { use(count + step); }";
    assert.equal(
        cppFunction(
            compact,
            "inline void write_values(\n    int count,\n    int step",
        ),
        compact,
    );
    const declared = `inline void write_values(int, int);\nvoid unrelated() {}\n${compact}`;
    assert.equal(cppFunction(declared, "inline void write_values("), compact);
});

test("JavaScript lint and formatting scopes protect source evidence and generated output", async () => {
    const eslint = new ESLint();
    for (const path of [
        "corpus/scene.ts",
        "examples/scene.ts",
        "generated/scene/main.js",
        "artifacts/capture.js",
        "reference/state.json",
        "upstream/babylon-lite.json",
        "test/fixtures/query-step-math.ts",
        "native/src/pal.cpp",
    ]) {
        assert.equal(await eslint.isPathIgnored(path), true, path);
        assert.equal(
            (await getFileInfo(path, { ignorePath: ".prettierignore" }))
                .ignored,
            true,
            path,
        );
    }
    for (const path of [
        "src/compiler.ts",
        "test/code-quality.test.ts",
        "tools/build-if-stale.mjs",
    ]) {
        assert.equal(await eslint.isPathIgnored(path), false, path);
        assert.equal(
            (await getFileInfo(path, { ignorePath: ".prettierignore" }))
                .ignored,
            false,
            path,
        );
    }
    for (const [filePath, text] of [
        ["tools/quality-runtime-probe.mjs", "window.location.reload();"],
        ["checks/plugins/quality-runtime-probe.init.js", "process.exit(1);"],
    ] as const) {
        const [result] = await eslint.lintText(text, { filePath });
        assert.ok(
            result?.messages.some((message) => message.ruleId === "no-undef"),
            filePath,
        );
    }
});

test("dynamic execution preserves arguments, return values, receiver and syntax errors", () => {
    const execute = createJavaScriptFunction(
        "value",
        "return this.factor * value;",
    );
    assert.equal(execute.call({ factor: 3 }, 7), 21);
    assert.throws(() => createJavaScriptFunction("return ("), SyntaxError);
});

test("JSON fixture readers reject invalid shapes instead of coercing or dropping values", () => {
    assert.deepEqual(jsonObject({ value: 1 }), { value: 1 });
    assert.deepEqual(jsonArray([null, 1]), [null, 1]);
    assert.deepEqual(jsonRecords([{ value: 1 }]), [{ value: 1 }]);
    assert.deepEqual(jsonNumbers([0, -0, 1]), [0, -0, 1]);
    const numbers = [1, 2, 3];
    assert.deepEqual(jsonNumbers(numbers), numbers);
    assert.equal(jsonString(""), "");
    assert.throws(() => jsonObject([]), /JSON object/);
    assert.throws(() => jsonArray({}), /JSON array/);
    assert.throws(() => jsonRecords([{}, null]), /JSON object/);
    assert.throws(() => jsonNumbers([1, "2"]), /numeric JSON array/);
    assert.throws(() => jsonString(1), /JSON string/);
});

test("native quality commands keep their flag grammars separate and support --help/-h", () => {
    const command = fileURLToPath(
        new URL("../src/code-quality.js", import.meta.url),
    );
    for (const args of [[], ["help"], ["--help"], ["-h"]]) {
        const result = spawnSync(process.execPath, [command, ...args], {
            encoding: "utf8",
            windowsHide: true,
        });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /code-quality format /);
        assert.match(result.stdout, /code-quality lint /);
    }
    for (const mode of ["format", "lint"]) {
        for (const args of [
            [mode, "--help"],
            [mode, "-h"],
            ["help", mode],
        ]) {
            const result = spawnSync(process.execPath, [command, ...args], {
                encoding: "utf8",
                windowsHide: true,
            });
            assert.ifError(result.error);
            assert.equal(result.status, 0, result.stderr);
            assert.match(result.stdout, new RegExp(`^code-quality ${mode} `));
        }
    }
    const unknown = spawnSync(process.execPath, [command, "bogus"], {
        encoding: "utf8",
        windowsHide: true,
    });
    assert.ifError(unknown.error);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /code-quality format /);
    assert.match(unknown.stderr, /code-quality lint /);
    for (const args of [
        ["format", "--generated"],
        ["lint", "--write"],
    ]) {
        const result = spawnSync(process.execPath, [command, ...args], {
            encoding: "utf8",
            windowsHide: true,
        });
        assert.ifError(result.error);
        assert.equal(result.status, 1);
        assert.match(
            result.stderr,
            /^Unknown code-quality (?:format|lint) argument /,
        );
    }
});

test("native formatting owns only maintained sources and C++ test fixtures", () => {
    assert.deepEqual(
        nativeFormatFiles([
            "native/src/pal.cpp",
            "native/include/bblite/pal.hpp",
            "native/src/pal_file_ios.mm",
            "test/fixtures/ui-color-font/check.cpp",
            "native/src/pal.cpp",
            "native/build-scene1-release/CMakeFiles/cmake_pch.hxx.cxx",
            "native/vcpkg-overlay-ports/freetype/ftmodule.h",
            "corpus/babylon-lite/main.cpp",
            "generated/scene1/main.cpp",
            "examples/scene1.ts",
            "test/fixtures/query-step-math.ts",
            "native/patches/sdl.patch",
        ]),
        [
            "native/include/bblite/pal.hpp",
            "native/src/pal.cpp",
            "native/src/pal_file_ios.mm",
            "test/fixtures/ui-color-font/check.cpp",
        ],
    );
});

test("native lint selects owned translation units from the actual compilation database", () => {
    const root = resolve("artifacts", "quality-test");
    const build = resolve(root, "native", "build-test");
    const pal = resolve(root, "native", "src", "pal.cpp");
    const database = [
        { directory: build, file: pal, command: "clang++ -c pal.cpp" },
        {
            directory: build,
            file: "../src/pal.cpp",
            arguments: ["clang++", "-c", pal],
        },
        {
            directory: build,
            file: "../../generated/scene1/main.cpp",
            command: "clang++ -c main.cpp",
        },
        {
            directory: build,
            file: "../../generated/scene1/upstream/src/engine.cpp",
            command: "clang++ -c engine.cpp",
        },
        {
            directory: build,
            file: "../../generated/scene1/sources/helper.cpp",
            command: "clang++ -c helper.cpp",
        },
        {
            directory: build,
            file: "../../generated/scene1-other/main.cpp",
            command: "clang++ -c main.cpp",
        },
        {
            directory: build,
            file: "../../artifacts/vendor/third-party.cpp",
            command: "clang++ -c third-party.cpp",
        },
        {
            directory: build,
            file: "CMakeFiles/cmake_pch.hxx.cxx",
            command: "clang++ -c cmake_pch.hxx.cxx",
        },
    ];
    assert.deepEqual(
        nativeCompilationFiles(database, build, root, [
            "native/src/pal.cpp",
            "native/src/not-reached.cpp",
            "native/include/bblite/pal.hpp",
        ]),
        [pal],
    );
    assert.deepEqual(
        nativeCompilationFiles(
            database,
            build,
            root,
            ["native/src/pal.cpp"],
            [resolve(root, "generated", "scene1")],
        ),
        [
            resolve(root, "generated", "scene1", "main.cpp"),
            resolve(root, "generated", "scene1", "sources", "helper.cpp"),
            resolve(
                root,
                "generated",
                "scene1",
                "upstream",
                "src",
                "engine.cpp",
            ),
            pal,
        ].sort(),
    );
});

test("native lint refuses malformed compilation databases rather than skipping entries", () => {
    const root = process.cwd();
    for (const database of [
        null,
        {},
        [null],
        [{ file: "pal.cpp" }],
        [{ file: "pal.cpp", directory: root, arguments: ["clang++", 7] }],
        [
            {
                file: "pal.cpp",
                directory: root,
                command: "clang++",
                arguments: [7],
            },
        ],
        [{ file: "", directory: root, command: "clang++" }],
    ]) {
        assert.throws(
            () =>
                nativeCompilationFiles(database, root, root, [
                    "native/src/pal.cpp",
                ]),
            /compilation database entry|must contain an array/,
        );
    }
});

test("native lint gives each included scene unit its aggregate's command and include paths", (t) => {
    mkdirSync("artifacts", { recursive: true });
    const root = mkdtempSync(resolve("artifacts/quality-scene-units-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const aggregate = join(root, "pal_dawn_scene_all.cpp");
    writeFileSync(
        aggregate,
        '#include "pal_dawn_scene_meshes.cpp"\n#include "pal_dawn.cpp"\n',
    );
    const flags = [
        "clang++",
        "-Igenerated headers",
        "-DNAME=pal_dawn_scene_all.cpp",
        "-o",
        "pal_dawn_scene_all.cpp.o",
        "-c",
    ];
    for (const command of [
        {
            command: `clang++ -I"generated headers" -DNAME=pal_dawn_scene_all.cpp -o pal_dawn_scene_all.cpp.o -c "${aggregate}"`,
        },
        { arguments: [...flags, aggregate] },
    ]) {
        const entry = { directory: root, file: aggregate, ...command };
        const expanded = standaloneSceneCommands([entry], root);
        assert.deepEqual(expanded[0], entry);
        assert.deepEqual(
            expanded.slice(1).map(({ file }) => file),
            [
                join(root, "pal_dawn_scene_meshes.cpp"),
                join(root, "pal_dawn.cpp"),
            ],
        );
        for (const [index, name] of [
            "pal_dawn_scene_meshes.cpp",
            "pal_dawn.cpp",
        ].entries()) {
            const unit = expanded[index + 1]!;
            assert.equal(unit.directory, root);
            if ("command" in command)
                assert.equal(
                    unit.command,
                    command.command.replace(aggregate, join(root, name)),
                );
            else assert.deepEqual(unit.arguments, [...flags, join(root, name)]);
        }
    }
    const relativeEntry = {
        directory: "..",
        file: basename(aggregate),
        arguments: [...flags, basename(aggregate)],
    };
    const relocated = standaloneSceneCommands(
        [relativeEntry],
        join(root, "build"),
    );
    assert.equal(relocated[0]!.directory, root);
    assert.deepEqual(relocated[1]!.arguments, [
        ...flags,
        "pal_dawn_scene_meshes.cpp",
    ]);
    assert.throws(
        () =>
            standaloneSceneCommands(
                [{ ...relativeEntry, arguments: ["clang++", "other.cpp"] }],
                join(root, "build"),
            ),
        /does not name its source/,
    );
    assert.throws(
        () =>
            standaloneSceneCommands(
                [
                    {
                        directory: root,
                        file: aggregate,
                        arguments: ["clang++", 1],
                    },
                ],
                root,
            ),
        /Invalid compilation database/,
    );
});

test("native lint finds each precompiled header a build creates and its stale inputs", () => {
    const build = resolve("native", "build-example");
    const outputs = precompiledHeaderOutputs(
        [
            {
                directory: build,
                file: "CMakeFiles/pal.dir/cmake_pch.cxx",
                command:
                    'clang-cl.exe /nologo /YcCMakeFiles/pal.dir/cmake_pch.hxx "/FpC:/Program Files/build/cmake_pch.cxx.pch" /FoCMakeFiles/pal.dir/cmake_pch.cxx.obj -c cmake_pch.cxx',
            },
            {
                directory: build,
                file: "src/pal.cpp",
                arguments: [
                    "clang-cl.exe",
                    "/YuCMakeFiles/pal.dir/cmake_pch.hxx",
                    "-c",
                    "src/pal.cpp",
                ],
            },
            {
                directory: build,
                file: "CMakeFiles/app.dir/cmake_pch.hxx.cxx",
                arguments: [
                    "clang++",
                    "-Xclang",
                    "-emit-pch",
                    "-o",
                    "CMakeFiles/app.dir/cmake_pch.hxx.pch",
                    "-c",
                    "x.cxx",
                ],
            },
            {
                directory: build,
                file: "C:/cache/pch/bblite_pch-0123456789abcdef.cxx",
                command:
                    "clang-cl.exe /nologo -Xclang -emit-pch /FoCMakeFiles/bblite_pch.dir/bblite_pch.cxx.obj -c -- C:/cache/pch/bblite_pch-0123456789abcdef.cxx",
            },
        ],
        build,
    );
    assert.deepEqual(outputs, [
        {
            target: "CMakeFiles/pal.dir/cmake_pch.cxx.obj",
            header: resolve(build, "C:/Program Files/build/cmake_pch.cxx.pch"),
        },
        {
            target: "CMakeFiles/app.dir/cmake_pch.hxx.pch",
            header: resolve(build, "CMakeFiles/app.dir/cmake_pch.hxx.pch"),
        },
        {
            target: "CMakeFiles/bblite_pch.dir/bblite_pch.cxx.obj",
            header: resolve(
                build,
                "CMakeFiles/bblite_pch.dir/bblite_pch.cxx.obj",
            ),
        },
    ]);
    const inputs = [
        { path: "old.hpp", modified: 10 },
        { path: "new.hpp", modified: 30 },
    ];
    assert.equal(newerInput(20, inputs), "new.hpp");
    assert.equal(newerInput(30, inputs), undefined);
    assert.equal(
        newerInput(30, [{ path: "gone.hpp", modified: undefined }]),
        "gone.hpp",
    );
});
