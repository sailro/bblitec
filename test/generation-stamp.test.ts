import assert from "node:assert/strict";
import {
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    utimesSync,
    writeFileSync,
    mkdtempSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import {
    buildStampHeaderPath,
    buildStampInputsPath,
    computeBuildStamp,
} from "../src/build-stamp.js";
import {
    compilerClosureFiles,
    compilerFingerprint,
    currentPackaging,
    generationIsCurrent,
    generationOutputFingerprint,
    generationStampPath,
    historicalGenerationCostMs,
    packagingFingerprint,
    publicDirectoryMembership,
    recordGeneration,
    refreshBuildStamp,
} from "../src/generation-stamp.js";
import { compilerDistSource } from "../src/repository-root.js";
import { contentFingerprint } from "../src/tooling/records.js";
import { tmpdir } from "node:os";

// The skip is only as safe as its miss conditions, so each one is
// exercised over a synthetic generated tree: no record, an edited input,
// an edited output, an input written while the compiler ran, and the two
// kinds of output that may move without invalidating the tree (the shader
// compiler's products and the build stamp pair a hit rewrites).

const root = resolve("artifacts", "generation-stamp-test");
const scene = {
    id: "generation-stamp-probe",
    output: resolve(root, "generated"),
};
const source = resolve(root, "probe.ts");
const arguments_ = ["dist/src/cli.js", source, "--out", scene.output];

function touchBack(path: string, secondsAgo: number): void {
    const past = new Date(Date.now() - secondsAgo * 1000);
    utimesSync(path, past, past);
}

beforeEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(generationStampPath(scene.id), { force: true });
    mkdirSync(resolve(scene.output, "upstream", "src"), { recursive: true });
    mkdirSync(resolve(scene.output, "upstream", "shaders"), {
        recursive: true,
    });
    writeFileSync(source, "export const probe = 1;\n");
    writeFileSync(
        resolve(scene.output, "manifest.json"),
        JSON.stringify({
            inputs: ["artifacts/generation-stamp-test/probe.ts"],
        }),
    );
    writeFileSync(resolve(scene.output, "main.cpp"), "int main() {}\n");
    writeFileSync(
        resolve(scene.output, "upstream", "src", "engine.cpp"),
        "// engine\n",
    );
    writeFileSync(
        resolve(scene.output, "upstream", "shaders", "a.native.wgsl"),
        "// wgsl\n",
    );
    // Advance the simulated compiler clock, not the file times: status
    // time cannot be backdated by utimes, and a write can share this tick.
    const now = Date.now;
    mock.method(Date, "now", () => now() + 500);
});

afterEach(() => {
    mock.restoreAll();
    rmSync(root, { recursive: true, force: true });
    rmSync(generationStampPath(scene.id), { force: true });
});

test("a same-size edit with restored mtime invalidates a stamp in the same process", () => {
    const fixed = new Date(1_700_000_000_000);
    const write = (value: number): void => {
        writeFileSync(source, `export const probe = ${value};\n`);
        utimesSync(source, fixed, fixed);
    };
    write(1);
    assert.equal(recordGeneration(scene, arguments_, Date.now()), true);
    assert.equal(generationIsCurrent(scene, arguments_), true);
    write(2);
    assert.equal(generationIsCurrent(scene, arguments_), false);
    write(1);
    assert.equal(generationIsCurrent(scene, arguments_), true);
});

test("a scene is regenerated until a record proves its inputs and outputs", () => {
    assert.equal(generationIsCurrent(scene, arguments_), false);
    assert.equal(recordGeneration(scene, arguments_, Date.now()), true);
    assert.equal(generationIsCurrent(scene, arguments_), true);

    // The arguments are an input: a different title is a different tree.
    assert.equal(
        generationIsCurrent(scene, [...arguments_, "--title", "x"]),
        false,
    );

    // A checkout that rewrites the same bytes moves only the mtime, and
    // the identity is the bytes: still a hit.
    touchBack(source, 60);
    assert.equal(generationIsCurrent(scene, arguments_), true);

    // A source edit is a miss, size kept or not: the identity is the bytes.
    writeFileSync(source, "export const probe = 2;\n");
    assert.equal(generationIsCurrent(scene, arguments_), false);

    // A hand-edited or missing output is a miss: compile keeps undoing
    // instrumentation left under generated/.
    touchBack(source, 5);
    assert.equal(recordGeneration(scene, arguments_, Date.now()), true);
    writeFileSync(
        resolve(scene.output, "main.cpp"),
        "int main() { return 1; }\n",
    );
    assert.equal(generationIsCurrent(scene, arguments_), false);
});

test("packaging keys depend on ordered data, not object sharing or array storage", () => {
    const key = (data: unknown, payload = "a") =>
        packagingFingerprint(data, new Map([["source", payload]]));
    const point = { x: 1 };
    assert.equal(key([point, point]), key([{ x: 1 }, { x: 1 }]));
    assert.equal(key([1, 1]), key(Array<number>(2).fill(1)));
    assert.notEqual(key({ x: 1, y: 2 }), key({ y: 2, x: 1 }));
    assert.notEqual(key({}), key({}, "b"));
    assert.notEqual(key({}), key({ x: undefined }));
    const distinct = [
        0,
        -0,
        NaN,
        Infinity,
        -Infinity,
        null,
        undefined,
        "#undefined",
        "#-0",
        "#NaN",
    ];
    assert.equal(
        new Set(distinct.map((value) => key([value]))).size,
        distinct.length,
    );
    assert.notEqual(key(Array(1)), key([undefined]));
    assert.equal(key(new Set([1])), undefined);
});

test("packaging needs the same projection, options, file bytes and intact outputs", () => {
    const file = resolve(root, "data.bin");
    writeFileSync(file, "A");
    touchBack(file, 5);
    const packaging = { projection: "first", files: [file] };
    assert.ok(recordGeneration(scene, arguments_, Date.now(), { packaging }));
    writeFileSync(source, "console.log(2);");
    assert.equal(generationIsCurrent(scene, arguments_), false);
    const current = () => currentPackaging(scene, arguments_, "first");
    assert.deepEqual(current(), packaging);
    assert.equal(currentPackaging(scene, arguments_, "second"), undefined);
    assert.equal(
        currentPackaging(scene, [...arguments_, "--other"], "first"),
        undefined,
    );
    writeFileSync(file, "B");
    touchBack(file, 5);
    assert.equal(current(), undefined);
    writeFileSync(file, "A");
    assert.deepEqual(current(), packaging);
    rmSync(resolve(scene.output, "upstream/src/engine.cpp"));
    assert.equal(current(), undefined);
});

test("replacing a source with a directory invalidates generation", () => {
    assert.ok(recordGeneration(scene, arguments_, Date.now()));
    rmSync(source);
    mkdirSync(source);
    assert.equal(generationIsCurrent(scene, arguments_), false);
    assert.equal(recordGeneration(scene, arguments_, Date.now()), false);
});

test("losing a generated file or a nested mirror member invalidates generation", () => {
    const directory = resolve(root, "public");
    mkdirSync(resolve(directory, "nested"), { recursive: true });
    const asset = resolve(directory, "nested/file.json");
    writeFileSync(asset, "{}");
    const invocation = () => [
        publicDirectoryMembership(directory),
        ...arguments_,
    ];
    assert.ok(recordGeneration(scene, invocation(), Date.now()));
    assert.ok(generationIsCurrent(scene, invocation()));
    rmSync(asset);
    assert.equal(generationIsCurrent(scene, invocation()), false);
    writeFileSync(asset, "{}");
    assert.ok(generationIsCurrent(scene, invocation()));
    rmSync(resolve(scene.output, "main.cpp"));
    assert.equal(generationIsCurrent(scene, invocation()), false);
});

test("the shader compiler's products and the stamp pair move without a miss", () => {
    recordGeneration(scene, arguments_, Date.now());
    assert.equal(generationIsCurrent(scene, arguments_), true);

    // The offline shader compiler runs after generation and writes beside the
    // WGSL; those are not generation's outputs.
    for (const name of [
        "a.dxil",
        "a.slots",
        "a.hlsl",
        "shader-compiler.json",
    ]) {
        writeFileSync(resolve(scene.output, "upstream", "shaders", name), "x");
    }
    assert.equal(generationIsCurrent(scene, arguments_), true);

    // A hit refreshes the build stamp over the unchanged tree; the record
    // stays valid across that rewrite, and a second refresh writes nothing.
    assert.equal(refreshBuildStamp(scene.output), true);
    assert.equal(refreshBuildStamp(scene.output), false);
    assert.equal(generationIsCurrent(scene, arguments_), true);
    const header = readFileSync(
        resolve(scene.output, buildStampHeaderPath),
        "utf8",
    );
    assert.match(header, /#define BBLITE_BUILD_STAMP "[0-9a-f]{64}"/);
    const listing = JSON.parse(
        readFileSync(resolve(scene.output, buildStampInputsPath), "utf8"),
    ) as { inputs: Array<{ path: string }> };
    assert.ok(listing.inputs.some(({ path }) => path === "generated/main.cpp"));
});

test("an input written while generation ran leaves no record", () => {
    const startedAt = Date.now() - 1000;
    // The edit lands after the compiler started.
    writeFileSync(source, "export const probe = 3;\n");
    assert.equal(recordGeneration(scene, arguments_, startedAt), false);
    assert.equal(generationIsCurrent(scene, arguments_), false);

    touchBack(source, 60);
    assert.equal(recordGeneration(scene, arguments_, startedAt), false);
    assert.equal(generationIsCurrent(scene, arguments_), false);

    rmSync(source);
    assert.equal(recordGeneration(scene, arguments_, startedAt), false);
    assert.equal(generationIsCurrent(scene, arguments_), false);

    // A manifest without an input list proves nothing either way.
    writeFileSync(resolve(scene.output, "manifest.json"), "{}");
    assert.equal(recordGeneration(scene, arguments_, Date.now()), false);
});

test("the output digest sees a touched file and ignores what it excludes", () => {
    const first = generationOutputFingerprint(scene.output);
    touchBack(resolve(scene.output, "main.cpp"), 60);
    assert.notEqual(generationOutputFingerprint(scene.output), first);
    const touched = generationOutputFingerprint(scene.output);
    writeFileSync(resolve(scene.output, "upstream", "shaders", "a.dxil"), "x");
    assert.equal(generationOutputFingerprint(scene.output), touched);
});

test("shader-like assets and same-mtime replacements count as generation outputs", () => {
    const assets = resolve(scene.output, "assets");
    mkdirSync(assets);
    const before = generationOutputFingerprint(scene.output);
    const time = new Date(1_700_000_000_000);
    for (const name of ["texture.spv", "shader-compiler.json", "data.bin"]) {
        const path = resolve(assets, name);
        writeFileSync(path, "aa");
        utimesSync(path, time, time);
        const first = generationOutputFingerprint(scene.output);
        assert.notEqual(first, before, name);
        const temporary = path + ".tmp";
        writeFileSync(temporary, "bb");
        utimesSync(temporary, time, time);
        renameSync(temporary, path);
        assert.notEqual(generationOutputFingerprint(scene.output), first, name);
        rmSync(path);
        assert.equal(generationOutputFingerprint(scene.output), before);
    }
});

test("a cache hit repairs a valid JSON listing missing compiled inputs", () => {
    refreshBuildStamp(scene.output);
    assert.ok(recordGeneration(scene, arguments_, Date.now()));
    const listing = resolve(scene.output, buildStampInputsPath);
    writeFileSync(listing, JSON.stringify({ inputs: [] }));
    assert.ok(generationIsCurrent(scene, arguments_));
    assert.equal(refreshBuildStamp(scene.output), true);
    assert.deepEqual(
        JSON.parse(readFileSync(listing, "utf8")),
        computeBuildStamp(scene.output),
    );
    assert.equal(refreshBuildStamp(scene.output), false);
});

test("post-compilation materialization refreshes the generated input digests", () => {
    refreshBuildStamp(scene.output);
    const path = resolve(scene.output, "upstream", "src", "shape_geometry.cpp");
    const sameTimestamp = new Date(1_000_000);
    writeFileSync(path, "const float shape[] = {1.0f};\n");
    utimesSync(path, sameTimestamp, sameTimestamp);
    assert.equal(refreshBuildStamp(scene.output), true);
    const first = readFileSync(
        resolve(scene.output, buildStampHeaderPath),
        "utf8",
    );
    writeFileSync(path, "const float shape[] = {2.0f};\n");
    utimesSync(path, sameTimestamp, sameTimestamp);
    assert.equal(refreshBuildStamp(scene.output), true);
    assert.notEqual(
        readFileSync(resolve(scene.output, buildStampHeaderPath), "utf8"),
        first,
    );
    assert.equal(refreshBuildStamp(scene.output), false);
});

test("the record keeps what the generation cost, for the next stage's schedule", () => {
    assert.equal(historicalGenerationCostMs(scene.id), undefined);
    const startedAt = Date.now() - 250;
    assert.equal(recordGeneration(scene, arguments_, startedAt), true);
    assert.ok((historicalGenerationCostMs(scene.id) ?? 0) >= 250);
    // A specialization after a wait records its own cost, not the wait.
    recordGeneration(scene, arguments_, startedAt, { durationMs: 42 });
    assert.equal(historicalGenerationCostMs(scene.id), 42);
    // A stale record still schedules: the cost outlives the inputs.
    writeFileSync(source, "export const probe = 3;\n");
    assert.equal(generationIsCurrent(scene, arguments_), false);
    assert.equal(historicalGenerationCostMs(scene.id), 42);
});

test("a --scene stamp invalidates when the scene's compile options change", () => {
    const sceneArguments = ["dist/src/cli.js", "--scene", scene.id];
    const registered = {
        ...scene,
        source,
        title: "Probe Scene",
        conditions: ["babylon-lite-rh"] as readonly string[],
        parity: {
            referenceSearch: "?seekTime=0",
            attribution: { drawIds: false, triangleClusters: false },
        },
    };
    assert.equal(
        recordGeneration(registered, sceneArguments, Date.now()),
        true,
    );
    assert.equal(generationIsCurrent(registered, sceneArguments), true);

    assert.equal(
        generationIsCurrent(
            { ...registered, title: "Renamed Scene" },
            sceneArguments,
        ),
        false,
    );
    assert.equal(
        generationIsCurrent({ ...registered, conditions: [] }, sceneArguments),
        false,
    );
    assert.equal(
        generationIsCurrent(
            {
                ...registered,
                parity: {
                    ...registered.parity,
                    referenceSearch: "?seekTime=1",
                },
            },
            sceneArguments,
        ),
        false,
    );
    assert.equal(
        generationIsCurrent(
            {
                ...registered,
                parity: {
                    ...registered.parity,
                    attribution: { drawIds: true, triangleClusters: false },
                },
            },
            sceneArguments,
        ),
        false,
    );
});

test("the emitted compiler reaches generation but not the scene command", () => {
    const closure = compilerClosureFiles(compilerDistSource());
    assert.ok(closure, "the emitted compiler graph must resolve");
    assert.ok(closure.some((file) => file.endsWith("cli-generate.js")));
    assert.ok(
        closure.some((file) => file.endsWith("scene-registry.js")),
        "compilerClosureFiles must include scene-registry.js so registry edits invalidate stamps",
    );
    assert.ok(!closure.some((file) => file.endsWith("scene-command.js")));
});

test("the compiler fingerprint retraces changed edges but ignores unrelated tools", () => {
    const dist = resolve(root, "dist");
    mkdirSync(dist);
    const write = (file: string, text: string) => {
        const path = resolve(dist, file);
        writeFileSync(path, text);
        const fixed = new Date(1_700_000_000_000);
        utimesSync(path, fixed, fixed);
    };
    write("bblitec.js", 'import "./cli.js";');
    write("cli.js", 'import "./a.js";');
    write("a.js", "export const x = 1;");
    write("b.js", "export const x = 2;");
    const fingerprint = () => compilerFingerprint(dist, root);
    const original = fingerprint();
    write("b.js", "export const x = 3;");
    assert.equal(fingerprint(), original);
    write("cli.js", 'import "./b.js";');
    const changed = fingerprint();
    assert.notEqual(changed, original);
    write("b.js", "export const x = 4;");
    assert.notEqual(fingerprint(), changed);
    write("cli.js", 'import "./a.js";');
    assert.equal(fingerprint(), original);
    rmSync(resolve(dist, "a.js"));
    assert.equal(fingerprint(), contentFingerprint([dist]));
});

test("the compiler closure follows static, dynamic, require and URL bridge edges and nothing else", (t) => {
    const root = mkdtempSync(join(tmpdir(), "bblite-closure-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const write = (rel: string, content: string): void => {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), content);
    };
    write(
        "cli.js",
        `import { compile } from "./bblitec.js";
const source = 'await import("./pinned-example.js")';
const template = \`import { x } from "./other-example.js";\`;
// import "./commented-out.js";
/* import "./block-comment.js"; */
export const run = compile;
`,
    );
    write(
        "bblitec.js",
        `import "./side-effect.js";
export async function compile() {
    const bridge = new URL("./bridge/worker.mjs", import.meta.url);
    const dyn = await import("./dynamic-dep.js");
    return [bridge, dyn];
}
`,
    );
    write("side-effect.js", "export const ok = true;\n");
    write(
        "dynamic-dep.js",
        'const helper = require("./cjs-helper.cjs"); export default helper;\n',
    );
    write("cjs-helper.cjs", "module.exports = 1;\n");
    write("bridge/worker.mjs", "export const worker = true;\n");
    write("commented-out.js", "export const nope = 1;\n");
    write("block-comment.js", "export const nope = 2;\n");
    write("shipping-demos.js", "export const unrelated = true;\n");

    const closure = compilerClosureFiles(root);
    assert.ok(closure, "closure should resolve cleanly");
    const names = closure.map((file) =>
        file.slice(root.length + 1).replaceAll("\\", "/"),
    );
    assert.deepEqual(names, [
        "bblitec.js",
        "bridge/worker.mjs",
        "cjs-helper.cjs",
        "cli.js",
        "dynamic-dep.js",
        "side-effect.js",
    ]);
    write("dynamic-dep.js", 'requireModule("./missing.js");');
    assert.equal(compilerClosureFiles(root), undefined);
});
