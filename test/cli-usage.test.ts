import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { parseArguments } from "../src/cli-arguments.js";

// `bblitec`'s usage line is generated from its option table; the parser
// is a switch over the same names. Both must name one set, or an accepted
// option goes undocumented (as --initial-search did) or a documented one
// is refused.

test("bblitec usage names exactly the options the parser accepts", () => {
    const result = spawnSync(process.execPath, [resolve("dist/src/cli.js")], {
        encoding: "utf8",
        env: { ...process.env, BBLITE_DIST_LOCK_HELD: "1" },
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(
        result.stderr,
        /^Usage: bblitec \(<entry\.ts \| page\.html> --out <directory> \| --scene <id> \[--out <directory>\]\) /,
    );
    const documented = new Set(
        [...result.stderr.matchAll(/(--[a-z-]+)/g)].map((match) => match[1]),
    );
    const parsed = new Set(
        [
            ...readFileSync("src/cli-arguments.ts", "utf8").matchAll(
                /case "(--[a-z-]+)":/g,
            ),
        ].map((match) => match[1]),
    );
    assert.ok(parsed.has("--initial-search"));
    assert.ok(parsed.has("--scene"));
    assert.deepEqual([...documented].sort(), [...parsed].sort());
});

test("bblitec compiles a generated tree, its directory --out", () => {
    assert.equal(parseArguments(["scene.ts", "--out", "out"]).output, "out");
    assert.throws(
        () => parseArguments(["scene.ts", "--pipeline", "ir"]),
        /Unknown argument '--pipeline'/,
    );
});

test("bblitec accepts --scene <id> and refuses registry-owned flags alongside it", () => {
    const bare = parseArguments(["--scene", "scene1"]);
    assert.deepEqual(bare, {
        scene: "scene1",
        environment: {},
    });

    const overridden = parseArguments([
        "--scene",
        "scene1",
        "--out",
        "custom-out",
        "--width",
        "640",
        "--height",
        "480",
        "--site-url",
        "https://example.test/app/",
        "--env",
        "A=1",
    ]);
    assert.deepEqual(overridden, {
        scene: "scene1",
        output: "custom-out",
        width: 640,
        height: 480,
        siteUrl: "https://example.test/app/",
        environment: { A: "1" },
    });

    assert.throws(
        () => parseArguments(["scene.ts", "--scene", "scene1"]),
        /--scene cannot be combined with an entry path/,
    );
    assert.throws(
        () => parseArguments(["--scene", "scene1", "--title", "Custom"]),
        /--title cannot be combined with --scene/,
    );
    assert.throws(
        () =>
            parseArguments([
                "--scene",
                "scene1",
                "--condition",
                "babylon-lite-rh",
            ]),
        /--condition cannot be combined with --scene/,
    );
    assert.throws(
        () => parseArguments(["--scene", "scene1", "--id-diagnostics"]),
        /--id-diagnostics cannot be combined with --scene/,
    );
});

test("bblitec and api-command print usage to stdout and exit 0 on --help/-h", () => {
    for (const args of [
        ["--help"],
        ["-h"],
        ["scene.ts", "--help"],
        ["--scene", "scene1", "--help"],
    ]) {
        const result = spawnSync(
            process.execPath,
            [resolve("dist/src/cli.js"), ...args],
            {
                encoding: "utf8",
                env: { ...process.env, BBLITE_DIST_LOCK_HELD: "1" },
            },
        );
        assert.equal(result.status, 0, result.stderr);
        assert.match(
            result.stdout,
            /^Usage: bblitec \(<entry\.ts \| page\.html> --out <directory> \| --scene <id> \[--out <directory>\]\) /,
        );
    }
    for (const args of [
        ["help"],
        ["--help"],
        ["-h"],
        ["help", "report"],
        ["report", "--help"],
        ["report", "-h"],
    ]) {
        const result = spawnSync(
            process.execPath,
            [resolve("dist/src/api-command.js"), ...args],
            {
                encoding: "utf8",
                env: { ...process.env, BBLITE_DIST_LOCK_HELD: "1" },
            },
        );
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /^npm run api -- /);
    }
});
