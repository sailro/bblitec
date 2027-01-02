import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    claimBuildTrees,
    precompiledHeaderTargets,
    syntaxCommand,
    syntaxUnits,
} from "../src/cpp-syntax.js";

test("a unit's compile becomes a check that keeps its flags and writes nothing", () => {
    assert.equal(
        syntaxCommand(
            "clang-cl.exe /nologo /W4 /WX -include-pch p.obj /FoCMakeFiles\\a.obj /FdCMakeFiles\\ -c -- C:\\g\\main.cpp",
        ),
        "clang-cl.exe /nologo /W4 /WX -include-pch p.obj /Zs -- C:\\g\\main.cpp",
    );
    assert.equal(
        syntaxCommand("clang++ -Wall -Werror -o main.o -c /g/main.cpp"),
        "clang++ -Wall -Werror -fsyntax-only /g/main.cpp",
    );
});

test("the units checked are those generation wrote", () => {
    const unit = (file: string) => ({
        directory: "build",
        command: `clang++ -o a.o -c ${file}`,
        file,
    });
    const program = resolve("generated/scene1/main.cpp");
    const shared = resolve("cache/sources/shadow-0123.cpp");
    assert.deepEqual(
        syntaxUnits(
            [
                unit(program),
                unit(shared),
                unit(resolve("native/src/pal.cpp")),
                unit(resolve("generated/scene10/main.cpp")),
                unit(resolve("cache/pch/bblite_pch-0123.cxx")),
            ],
            "generated/scene1",
            "cache",
        ).map(({ file }) => file),
        [program, shared],
    );
});

test("every precompiled header a unit reads is made first, a large program's own too", () => {
    const reading = (name: string) => ({
        command: `clang-cl.exe -Xclang -include-pch -Xclang C:/t/CMakeFiles/${name}.dir/./C_/cache/pch/${name}-01.cxx.obj /FoCMakeFiles\\bblite_native.dir\\a.obj -c -- a.cpp`,
    });
    assert.deepEqual(
        precompiledHeaderTargets([
            reading("bblite_pch"),
            reading("bblite_application_pch"),
            reading("bblite_pch"),
            { command: "clang++ -o CMakeFiles/bblite_native.dir/a.o -c a.cpp" },
        ]),
        ["bblite_application_pch_stamp", "bblite_pch_stamp"],
    );
});

test("two commands that run share no build tree, and one that ended leaves its own free", (t) => {
    const folder = mkdtempSync(join(tmpdir(), "bblite-trees-"));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const named = (index: number): string => join(folder, `tree-${index}`);
    const first = claimBuildTrees(2, named);
    assert.deepEqual(first.trees, [named(0), named(1)]);
    const second = claimBuildTrees(1, named);
    assert.deepEqual(second.trees, [named(2)]);
    first.release();
    assert.deepEqual(claimBuildTrees(1, named).trees, [named(0)]);
    // Its command ended without giving it back.
    const { pid } = spawnSync(process.execPath, ["-e", ""]);
    writeFileSync(`${named(2)}.lock`, String(pid));
    assert.deepEqual(claimBuildTrees(2, named).trees, [named(1), named(2)]);
    assert.deepEqual(readdirSync(folder).sort(), [
        "tree-0.lock",
        "tree-1.lock",
        "tree-2.lock",
    ]);
});
