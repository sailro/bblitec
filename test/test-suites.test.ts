import assert from "node:assert/strict";
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { testSuites, unnamedFixtures } from "./test-suites.js";

test("focused suites partition every test and follow subprocess helpers through cycles", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "test-suites-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    for (const [name, source] of Object.entries({
        "pure.test.ts": "import { strict as assert } from 'node:assert';",
        "direct.test.ts": "import { spawnSync } from 'node:child_process';",
        "indirect.test.ts": "import './helper.js';",
        "helper.ts": "export * from './cycle.js';",
        "cycle.ts": "import './helper.js'; import('node:child_process');",
        "pinned-variant-shaders.test.ts": "import './helper.js';",
    }))
        writeFileSync(join(directory, name), source);
    assert.deepEqual(testSuites(directory), {
        fast: ["pure.test.ts"],
        native: ["direct.test.ts", "indirect.test.ts"],
        shaders: ["pinned-variant-shaders.test.ts"],
    });
    const root = resolve(import.meta.dirname, "../..");
    const files = Object.values(testSuites(join(root, "test")))
        .flat()
        .sort();
    assert.deepEqual(
        files,
        readdirSync(join(root, "test"))
            .filter((file) => file.endsWith(".test.ts"))
            .sort(),
    );
    assert.equal(new Set(files).size, files.length);
    assert.match(
        readFileSync(join(root, "package.json"), "utf8"),
        /dist\/test\/\*\.test\.js/,
    );
});

test("a test reaches every fixture", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "test-fixtures-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    for (const file of [
        "whole.cpp",
        "stem-check.cpp",
        "ran-check.cpp",
        "comment-check.cpp",
        "folder/named.cpp",
        "folder/whole.cpp",
        "project/check.cpp",
        "project/CMakeLists.txt",
        "beside.cpp",
        "program.ts",
        "imported.ts",
        "helper.hpp",
        "orphan.ts",
        "orphan-import.ts",
        "data/orphan.json",
        "listed/row.ts",
        "composed/entry.ts",
        "composed/entry-orphan.ts",
    ]) {
        const path = join(directory, "fixtures", file);
        mkdirSync(dirname(path), { recursive: true });
        const text: Record<string, string> = {
            "project/CMakeLists.txt": '"../beside.cpp"',
            "program.ts": 'import "./imported.js";',
            "orphan.ts": 'import "./orphan-import.js";',
            "whole.cpp": '#include "helper.hpp"',
        };
        writeFileSync(path, text[file] ?? "");
    }
    writeFileSync(
        join(directory, "direct.test.ts"),
        `// comment-check.cpp
        read("test/fixtures/whole.cpp", "stem-check", "ran");
        read("test/fixtures/folder/named.cpp", "test/fixtures/project");
        read("test/fixtures/program.ts", "test/fixtures/listed");
        read(\`test/fixtures/composed/\${name}\`, "entry.ts");`,
    );
    const unnamed = [
        "comment-check.cpp",
        "composed/entry-orphan.ts",
        "data/orphan.json",
        "folder/whole.cpp",
        "orphan-import.ts",
        "orphan.ts",
    ];
    assert.deepEqual(
        unnamedFixtures(directory),
        [...unnamed, "ran-check.cpp"].sort(),
    );
    writeFileSync(
        join(directory, "helper.test.ts"),
        'runBulletFixture(tools, "ran");',
    );
    assert.deepEqual(unnamedFixtures(directory), unnamed);
    writeFileSync(
        join(directory, "helper.test.ts"),
        'await runRmlUiFixtures(t, "suite", ["ran"]);',
    );
    assert.deepEqual(unnamedFixtures(directory), unnamed);
    assert.deepEqual(
        unnamedFixtures(resolve(import.meta.dirname, "../../test")),
        [],
        "Run each fixture from a test, or delete it.",
    );
});
