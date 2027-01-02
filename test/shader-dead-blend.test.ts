import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { CompiledBlendState } from "../src/compiler/types.js";
import { compileIrSource } from "../src/ir/compile.js";
import { lowerWgslShaderProgram } from "../src/shader-ir.js";
import {
    emitNativeWgslProgram,
    stripDeadBlendFragment,
} from "../src/shader-wgsl-emitter.js";
import {
    DEFAULT_UPSTREAM_EMIT_OPTIONS,
    emitUpstreamGenerated,
} from "../src/upstream-lower.js";
import { testShaderProgram } from "./shader-program-fixtures.js";

const fragmentSource = `@fragment fn mainFragment() -> @location(0) vec4<f32> {
    return vec4<f32>(0.25, 0.5, 0.75, 0.625);
}`;

/** The add equations of each component's source and destination factors. */
function adding(
    ...[color, alpha]: readonly [
        color: readonly [string, string],
        alpha: readonly [string, string],
    ]
): CompiledBlendState {
    const component = ([srcFactor, dstFactor]: readonly [string, string]) => ({
        operation: "add",
        srcFactor,
        dstFactor,
    });
    return { color: component(color), alpha: component(alpha) };
}

function strippedFragment(
    blend: CompiledBlendState,
    alphaToCoverage: boolean,
): string {
    return emitNativeWgslProgram(
        stripDeadBlendFragment(
            lowerWgslShaderProgram(testShaderProgram({ fragmentSource })),
            blend,
            alphaToCoverage,
        ),
        "fragment",
    );
}

test("drops the alpha a blend ignores, unless alpha-to-coverage reads it", () => {
    const opaqueColor = adding(["one", "zero"], ["zero", "one"]);
    assert.match(
        strippedFragment(opaqueColor, false),
        /\(bbl_blend_out\)\.rgb, 0\.0\)/,
    );
    const covered = strippedFragment(opaqueColor, true);
    assert.doesNotMatch(covered, /bbl_blend_out/);
    assert.match(covered, /0\.625/);
});

test("keeps the alpha of a covered fragment whose colour and alpha the blend ignores", () => {
    const nothing = adding(["zero", "one"], ["zero", "one"]);
    assert.doesNotMatch(strippedFragment(nothing, false), /0\.625/);
    const covered = strippedFragment(nothing, true);
    assert.match(covered, /0\.625/);
    assert.match(covered, /\(bbl_blend_out\)\.a/);
});

/** The native fragment modules of a scene whose two shader materials ignore source alpha. */
function sceneFragments(t: TestContext, coverage: string): readonly string[] {
    const { manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createShaderMaterial, registerScene, setAlphaToCoverage, startEngine, type ShaderMaterial } from "babylon-lite";
function cover(material: ShaderMaterial): void { setAlphaToCoverage(material, true); }
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const made = (fragmentSource: string): ShaderMaterial => createShaderMaterial({
    vertexSource: \`struct Out { @builtin(position) position: vec4<f32> };
@vertex fn mainVertex(input: VertexInput) -> Out {
    var o: Out;
    o.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
    return o;
}\`,
    fragmentSource,
    attributes: ["position"],
    uniforms: ["worldViewProjection"],
    blend: {
        color: { srcFactor: "one", dstFactor: "zero" },
        alpha: { srcFactor: "zero", dstFactor: "one" },
    },
});
const material = made(\`${fragmentSource}\`);
const other = made(\`${fragmentSource.replace("0.625", "0.875")}\`);
${coverage}
for (const each of [material, other]) {
    const plane = createPlane(engine, { width: 1, height: 1 });
    plane.material = each;
    addToScene(scene, plane);
}
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "covered-shader.ts" },
    );
    const out = mkdtempSync(join(tmpdir(), "bblite-covered-shader-"));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    assert.equal(manifest.customShaderPrograms.length, 2);
    emitUpstreamGenerated(out, manifest.features, {
        ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
        shaderPrograms: manifest.customShaderPrograms,
    });
    return manifest.customShaderPrograms.map(({ name }) =>
        readFileSync(
            join(out, "upstream", "shaders", `${name}.frag.native.wgsl`),
            "utf8",
        ),
    );
}

test("the shader materials a scene sets alpha-to-coverage on keep their alpha, no other", (t) => {
    const kept = (coverage: string): readonly boolean[] =>
        sceneFragments(t, coverage).map((fragment) => {
            const dropped = /\(bbl_blend_out\)\.rgb, 0\.0\)/.test(fragment);
            assert.equal(/bbl_blend_out/.test(fragment), dropped);
            return !dropped;
        });
    assert.deepEqual(kept(""), [false, false]);
    assert.deepEqual(kept("setAlphaToCoverage(material, true);"), [
        true,
        false,
    ]);
    assert.deepEqual(kept("cover(other);"), [false, true]);
    // Which one it takes is the run's.
    assert.deepEqual(
        kept("cover([material, other][Math.random() > 0.5 ? 0 : 1]!);"),
        [true, true],
    );
    // One creation the run gives either program.
    assert.deepEqual(
        kept(
            `const either = made(Math.random() > 0.5 ? \`${fragmentSource}\` : \`${fragmentSource.replace("0.625", "0.875")}\`);
setAlphaToCoverage(either, true);`,
        ),
        [true, true],
    );
});
