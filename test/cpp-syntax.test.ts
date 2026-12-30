import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { syntaxCommand, syntaxUnits } from "../src/cpp-syntax.js";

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
