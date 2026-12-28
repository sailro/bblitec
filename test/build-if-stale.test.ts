import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

function fixture(t: test.TestContext) {
    const root = mkdtempSync(join(tmpdir(), "bblite-dist-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (path: string, contents: string): void => {
        const target = join(root, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, contents);
    };
    write("package.json", '{"type":"module"}');
    write("package-lock.json", "{}");
    write("tsconfig.json", "{}");
    write("src/entry.ts", "export const answer = 42;");
    write("test/types.d.ts", "declare const fixture: number;");
    write(
        "node_modules/@typescript/native/package.json",
        '{"version":"fixture","type":"module"}',
    );
    write("node_modules/typescript/package.json", '{"version":"fixture"}');
    write(
        "node_modules/@typescript/native/bin/tsc",
        `
import { mkdirSync, writeFileSync } from "node:fs";
mkdirSync("dist/src", { recursive: true });
writeFileSync("dist/src/entry.js", "export const answer = 42;");
writeFileSync("dist/compiler-output.json", "{}");
`,
    );
    mkdirSync(join(root, "tools"));
    for (const name of [
        "build-if-stale.mjs",
        "clean-dist.mjs",
        "dist-access.mjs",
    ]) {
        copyFileSync(join("tools", name), join(root, "tools", name));
    }
    return { root, write };
}

test("the build wrapper repairs missing JavaScript even when its input stamp matches", (t) => {
    const { root, write } = fixture(t);
    const build = (): string =>
        execFileSync(process.execPath, ["tools/build-if-stale.mjs"], {
            cwd: root,
            encoding: "utf8",
        });
    build();
    assert.match(build(), /up to date/);
    rmSync(join(root, "dist/src/entry.js"));
    assert.doesNotMatch(build(), /up to date/);
    assert.ok(existsSync(join(root, "dist/src/entry.js")));
    // Output inventory comes from the successful compiler run, regardless
    // of whether an emitted file has a same-named TypeScript source.
    rmSync(join(root, "dist/compiler-output.json"));
    assert.doesNotMatch(build(), /up to date/);
    assert.ok(existsSync(join(root, "dist/compiler-output.json")));
    write("dist/.build-stamp", "malformed");
    assert.doesNotMatch(build(), /up to date/);
    assert.match(build(), /up to date/);
});

test("a forced build refreshes sources whose byte length and timestamp were preserved", (t) => {
    const { root, write } = fixture(t);
    write(
        "node_modules/@typescript/native/bin/tsc",
        `
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
mkdirSync("dist/src", { recursive: true });
writeFileSync("dist/src/entry.js", readFileSync("src/entry.ts"));
`,
    );
    const source = join(root, "src/entry.ts");
    const fixedTime = new Date("2020-01-01T00:00:00Z");
    utimesSync(source, fixedTime, fixedTime);
    const build = (force = false): string =>
        execFileSync(
            process.execPath,
            ["tools/build-if-stale.mjs", ...(force ? ["--force"] : [])],
            { cwd: root, encoding: "utf8" },
        );
    build();
    const previous = statSync(source);
    write("src/entry.ts", "export const answer = 43;");
    utimesSync(source, fixedTime, fixedTime);
    assert.equal(statSync(source).size, previous.size);
    assert.equal(statSync(source).mtimeMs, previous.mtimeMs);
    assert.match(build(), /up to date/);
    assert.equal(
        readFileSync(join(root, "dist/src/entry.js"), "utf8"),
        "export const answer = 42;",
    );
    assert.doesNotMatch(build(true), /up to date/);
    assert.equal(
        readFileSync(join(root, "dist/src/entry.js"), "utf8"),
        "export const answer = 43;",
    );
    assert.match(build(), /up to date/);
    assert.equal(existsSync(join(root, "artifacts/.dist-writer.lock")), false);
});

test("parallel builds publish one complete dist tree without cleaning a running compiler", async (t) => {
    const { root, write } = fixture(t);
    write(
        "node_modules/@typescript/native/bin/tsc",
        `import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
         appendFileSync("compiles.log", "compile\\n");
         mkdirSync("dist/src", { recursive: true });
         writeFileSync("dist/src/entry.js", "export const answer = 42;");
         Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
         if (!existsSync("dist/src/entry.js")) throw new Error("dist disappeared while compiling");
         writeFileSync("dist/compiler-output.json", "{}");`,
    );
    const build = () =>
        promisify(execFile)(process.execPath, ["tools/build-if-stale.mjs"], {
            cwd: root,
            encoding: "utf8",
        });
    const results = await Promise.all([build(), build()]);
    assert.equal(readFileSync(join(root, "compiles.log"), "utf8"), "compile\n");
    assert.equal(
        results.filter((result) => /up to date/.test(result.stdout)).length,
        1,
    );
    assert.ok(existsSync(join(root, "dist/src/entry.js")));
    assert.ok(existsSync(join(root, "dist/compiler-output.json")));
    assert.equal(existsSync(join(root, "artifacts/.dist-writer.lock")), false);
});

test("a failed compiler releases its writer gate without publishing a build stamp", (t) => {
    const { root, write } = fixture(t);
    write("node_modules/@typescript/native/bin/tsc", "process.exit(7);");
    assert.throws(() =>
        execFileSync(process.execPath, ["tools/build-if-stale.mjs"], {
            cwd: root,
            encoding: "utf8",
        }),
    );
    assert.equal(existsSync(join(root, "artifacts/.dist-writer.lock")), false);
    assert.equal(existsSync(join(root, "dist/.build-stamp")), false);
});

test("an incremental build keeps dist, prunes deleted outputs and supports --src-only", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-stale-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (rel: string, content: string): void => {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), content);
    };
    mkdirSync(join(root, "tools"), { recursive: true });
    for (const file of ["build-if-stale.mjs", "dist-access.mjs"])
        copyFileSync(resolve("tools", file), join(root, "tools", file));
    write("package.json", '{"name":"fixture"}\n');
    write("package-lock.json", '{"name":"fixture"}\n');
    write(
        "node_modules/@typescript/native/package.json",
        '{"version":"1.0.0"}\n',
    );
    write("node_modules/typescript/package.json", '{"version":"1.0.0"}\n');
    write("tsconfig.json", '{"compilerOptions":{"outDir":"dist"}}\n');
    write(
        "tsconfig.src.json",
        '{"extends":"./tsconfig.json","include":["src/**/*.ts"]}\n',
    );
    write("src/keep.ts", "export const keep = 1;\n");
    write("src/removed.ts", "export const removed = 1;\n");
    write("test/sample.test.ts", "export const sample = 1;\n");
    write(
        "tools/clean-dist.mjs",
        `import { appendFileSync, rmSync } from "node:fs";
appendFileSync("clean.log", "clean\\n");
rmSync("dist", { recursive: true, force: true });
`,
    );
    write(
        "node_modules/@typescript/native/bin/tsc",
        `import { appendFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
appendFileSync("tsc.log", args.join(" ") + "\\n");
const srcOnly = args.includes("tsconfig.src.json");
const dirs = srcOnly ? ["src"] : ["src", "test"];
for (const dir of dirs) {
    mkdirSync(join("dist", dir), { recursive: true });
    for (const file of readdirSync(dir)) {
        if (!file.endsWith(".ts")) continue;
        const base = file.slice(0, -3);
        writeFileSync(join("dist", dir, base + ".js"), "// " + file + "\\n");
        writeFileSync(join("dist", dir, base + ".d.ts"), "// dts\\n");
    }
}
`,
    );
    const runBuild = (args: string[] = []): string => {
        const result = spawnSync(
            process.execPath,
            [join(root, "tools/build-if-stale.mjs"), ...args],
            { cwd: root, encoding: "utf8", windowsHide: true },
        );
        assert.equal(result.status, 0, result.stdout + result.stderr);
        return result.stdout;
    };

    // Cold full build cleans dist once and invokes tsc once.
    runBuild();
    assert.equal(
        readFileSync(join(root, "clean.log"), "utf8").trim().split(/\r?\n/)
            .length,
        1,
    );
    assert.equal(existsSync(join(root, "dist/src/removed.js")), true);

    // Warm --src-only reuses full build without running tsc.
    const tscCountAfterCold = readFileSync(join(root, "tsc.log"), "utf8")
        .trim()
        .split(/\r?\n/).length;
    runBuild(["--src-only"]);
    assert.equal(
        readFileSync(join(root, "tsc.log"), "utf8").trim().split(/\r?\n/)
            .length,
        tscCountAfterCold,
    );

    // Deleting a source triggers incremental rebuild without clean-dist and prunes stale outputs.
    rmSync(join(root, "src/removed.ts"));
    runBuild(["--src-only"]);
    assert.equal(
        readFileSync(join(root, "clean.log"), "utf8").trim().split(/\r?\n/)
            .length,
        1,
        "incremental rebuild must not invoke clean-dist.mjs",
    );
    assert.equal(existsSync(join(root, "dist/src/removed.js")), false);
    assert.equal(existsSync(join(root, "dist/src/removed.d.ts")), false);
    assert.equal(existsSync(join(root, "dist/src/keep.js")), true);

    // Editing a test file leaves dist/src/keep.js untouched when running --src-only.
    const keepJs = join(root, "dist/src/keep.js");
    utimesSync(keepJs, 100, 100);
    const keepMtime = statSync(keepJs).mtimeMs;
    write("test/sample.test.ts", "export const sample = 2;\n");
    runBuild(["--src-only"]);
    assert.equal(statSync(keepJs).mtimeMs, keepMtime);
});
