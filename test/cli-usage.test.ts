import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { engineProgram } from "./ir-fixture.js";
import { parseArguments } from "../src/cli-arguments.js";
import { buildStampHeaderPath } from "../src/build-stamp.js";
import {
    entryGenerationId,
    generationStampPath,
} from "../src/generation-stamp.js";
import { contentFingerprint, listFiles } from "../src/tooling/records.js";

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
    assert.throws(
        () => parseArguments(["--scene", "scene1", "--incremental"]),
        /--incremental is for an entry path/,
    );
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

test("incremental bblitec embeds edits to an external glTF buffer", (t) => {
    const site = mkdtempSync(resolve(tmpdir(), "bblite-model-"));
    const output = resolve(site, "out");
    t.after(async () => {
        rmSync(generationStampPath(entryGenerationId(output)), { force: true });
        await rm(site, { recursive: true, force: true, maxRetries: 5 });
    });
    const main = resolve(site, "main.ts");
    writeFileSync(
        main,
        engineProgram(
            `    scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
    addToScene(scene, await loadGltf(engine, "triangle.gltf"));`,
            { imports: ["addToScene", "createArcRotateCamera", "loadGltf"] },
        ),
    );
    writeFileSync(
        resolve(site, "triangle.gltf"),
        JSON.stringify({
            asset: { version: "2.0" },
            scene: 0,
            scenes: [{ nodes: [0] }],
            nodes: [{ mesh: 0 }],
            meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
            buffers: [{ uri: "mesh.bin", byteLength: 36 }],
            bufferViews: [{ buffer: 0, byteLength: 36 }],
            accessors: [
                {
                    bufferView: 0,
                    componentType: 5126,
                    count: 3,
                    type: "VEC3",
                    min: [0, 0, 0],
                    max: [2, 1, 0],
                },
            ],
        }),
    );
    const buffer = resolve(site, "mesh.bin");
    const time = new Date(1_700_000_000_000);
    const generate = (x: number): string => {
        writeFileSync(buffer, new Float32Array([0, 0, 0, x, 0, 0, 0, 1, 0]));
        utimesSync(buffer, time, time);
        const result = spawnSync(
            process.execPath,
            [
                resolve("dist/src/bblitec.js"),
                main,
                "--out",
                output,
                "--incremental",
            ],
            {
                encoding: "utf8",
                env: {
                    ...process.env,
                    BBLITE_COLD_BUILD: "0",
                    BBLITE_STORAGE_REPORT: "",
                },
            },
        );
        assert.equal(result.status, 0, result.stderr);
        assert.ok(result.stdout.includes(`Generated ${output}`), result.stdout);
        assert.doesNotMatch(
            result.stdout,
            /Reused asset and engine generation/,
        );
        return contentFingerprint([resolve(output, "assets")]);
    };
    const original = generate(1);
    assert.notEqual(generate(2), original);
    assert.equal(generate(1), original);
    const specialization = resolve(output, "upstream/gltf-specialization.json");
    assert.ok(existsSync(specialization));
    writeFileSync(main, "console.log(42);");
    const empty = generate(1);
    assert.notEqual(empty, original);
    assert.equal(existsSync(specialization), false);
    assert.equal(existsSync(resolve(output, "assets")), false);
});

test("incremental bblitec reuses an external page only with current inputs, options and outputs", (t) => {
    const site = mkdtempSync(resolve(tmpdir(), "bblite-entry-"));
    const output = resolve(site, "out");
    const page = resolve(site, "index.html");
    const source = resolve(site, "main.ts");
    const assets = resolve(site, "public");
    t.after(async () => {
        rmSync(generationStampPath(entryGenerationId(output)), { force: true });
        await rm(site, { recursive: true, force: true, maxRetries: 5 });
    });
    mkdirSync(assets);
    writeFileSync(
        page,
        '<!doctype html><script type="module" src="./main.ts"></script>',
    );
    const time = new Date(1_700_000_000_000);
    writeFileSync(source, "console.log(42);");
    utimesSync(source, time, time);
    const run = (
        expected: "Generated" | "Up to date:",
        width = 640,
        mode: "mirror" | "direct" | "cold" = "mirror",
        reusePackaging = false,
    ): void => {
        const result = spawnSync(
            process.execPath,
            [
                resolve("dist/src/bblitec.js"),
                page,
                "--out",
                expected === "Generated" ? output : "./out",
                "--site-root",
                site,
                "--public-dir",
                assets,
                ...(mode === "direct" ? [] : ["--mirror-public-dir"]),
                "--width",
                String(width),
                "--incremental",
            ],
            {
                cwd: site,
                encoding: "utf8",
                env: {
                    ...process.env,
                    BBLITE_DIST_LOCK_HELD: "0",
                    BBLITE_COLD_BUILD: mode === "cold" ? "1" : "0",
                    BBLITE_STORAGE_REPORT: "",
                },
            },
        );
        assert.equal(result.status, 0, result.stderr);
        assert.ok(
            result.stdout.includes(`${expected} ${output}`),
            result.stdout,
        );
        assert.equal(
            result.stdout.includes("Reused asset and engine generation."),
            reusePackaging,
            result.stdout,
        );
    };
    run("Generated");
    assert.equal(existsSync(resolve(site, "artifacts/.dist-locks")), false);
    const stamp = resolve(output, buildStampHeaderPath);
    const original = readFileSync(stamp, "utf8");
    writeFileSync(stamp, "// stale native build stamp");
    run("Up to date:");
    assert.equal(readFileSync(stamp, "utf8"), original);
    const main = resolve(output, "main.cpp");
    const before = readFileSync(main, "utf8");
    writeFileSync(source, "console.log(43);");
    utimesSync(source, time, time);
    run("Generated", 640, "mirror", true);
    assert.notEqual(readFileSync(main, "utf8"), before);
    run("Up to date:");
    const edited = contentFingerprint([output]);
    run("Generated", 640, "cold");
    assert.equal(contentFingerprint([output]), edited);
    writeFileSync(source, "console.log(42);");
    utimesSync(source, time, time);
    run("Generated", 640, "mirror", true);
    assert.equal(readFileSync(main, "utf8"), before);
    assert.equal(readFileSync(stamp, "utf8"), original);
    const added = resolve(assets, "nested/new.json");
    mkdirSync(resolve(assets, "nested"));
    writeFileSync(added, "{}");
    run("Generated");
    run("Generated", 800);
    run("Up to date:", 800);
    const warm = contentFingerprint([output]);
    run("Generated", 800, "cold");
    assert.equal(contentFingerprint([output]), warm);

    // Without mirroring, a missing fetch target has no manifest entry.
    writeFileSync(
        page,
        '<!doctype html><div id="output"></div><script type="module" src="./main.ts"></script>',
    );
    writeFileSync(
        source,
        `async function read(): Promise<void> {
    const output = document.getElementById("output")!;
    output.textContent = await (await fetch("/data.bin")).text();
}
void read();`,
    );
    run("Generated", 800, "direct");
    const packaged = () =>
        listFiles(resolve(output, "assets")).map((path) =>
            readFileSync(path, "utf8"),
        );
    assert.deepEqual(packaged(), []);
    writeFileSync(resolve(assets, "data.bin"), "payload");
    run("Generated", 800, "direct");
    assert.deepEqual(packaged(), ["payload"]);
    run("Up to date:", 800, "direct");
    const [asset] = listFiles(resolve(output, "assets"));
    assert.ok(asset);
    utimesSync(asset, time, time);
    run("Generated", 801, "direct");
    assert.equal(statSync(asset).mtimeMs, time.getTime());
    writeFileSync(asset, "damaged");
    writeFileSync(source, readFileSync(source, "utf8") + "\nconsole.log(1);");
    run("Generated", 801, "direct");
    assert.deepEqual(packaged(), ["payload"]);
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
        assert.match(result.stdout, /^Usage: npm run api -- /);
    }
});

test("every entry point prints its usage on --help and exits 0", () => {
    const entries = readdirSync("src").filter(
        (file) =>
            file.endsWith(".ts") &&
            /^run(?:Cli|Main)\(\s*import\.meta\.url,/m.test(
                readFileSync(resolve("src", file), "utf8"),
            ),
    );
    assert.ok(entries.length >= 15, entries.join(", "));
    // An entry point guards its own main module nowhere else.
    for (const file of readdirSync("src"))
        if (file.endsWith(".ts"))
            assert.doesNotMatch(
                readFileSync(resolve("src", file), "utf8"),
                /isMainModule/,
                file,
            );
    for (const file of entries) {
        const module = resolve("dist/src", file.replace(/\.ts$/, ".js"));
        const run = (...args: string[]) =>
            spawnSync(process.execPath, [module, ...args], {
                encoding: "utf8",
                env: { ...process.env, BBLITE_DIST_LOCK_HELD: "1" },
            });
        const help = run("--help");
        assert.equal(help.status, 0, `${file}: ${help.stderr}`);
        assert.match(help.stdout, /^Usage:/, file);
        const refused = run("--no-such-flag");
        assert.equal(refused.status, 1, file);
        assert.doesNotMatch(refused.stderr, /\n {4}at /, `${file}: a trace`);
    }
});
