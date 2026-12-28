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
    const opaqueColor: CompiledBlendState = ["one", "zero", "zero", "one"];
    assert.match(
        strippedFragment(opaqueColor, false),
        /\(bbl_blend_out\)\.rgb, 0\.0\)/,
    );
    const covered = strippedFragment(opaqueColor, true);
    assert.doesNotMatch(covered, /bbl_blend_out/);
    assert.match(covered, /0\.625/);
});

test("keeps the alpha of a covered fragment whose colour and alpha the blend ignores", () => {
    const nothing: CompiledBlendState = ["zero", "one", "zero", "one"];
    assert.doesNotMatch(strippedFragment(nothing, false), /0\.625/);
    const covered = strippedFragment(nothing, true);
    assert.match(covered, /0\.625/);
    assert.match(covered, /\(bbl_blend_out\)\.a/);
});

/** The native fragment module of a scene whose shader material ignores source alpha. */
function sceneFragment(t: TestContext, coverage: string): string {
    const { manifest } = compileIrSource(
        `import { addToScene, createArcRotateCamera, createEngine, createPlane, createSceneContext, createShaderMaterial, registerScene, setAlphaToCoverage, startEngine, type ShaderMaterial } from "babylon-lite";
function cover(material: ShaderMaterial): void { setAlphaToCoverage(material, true); }
const engine = await createEngine(document.getElementById("c") as HTMLCanvasElement);
const scene = createSceneContext(engine);
scene.camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
const material = createShaderMaterial({
    vertexSource: \`struct Out { @builtin(position) position: vec4<f32> };
@vertex fn mainVertex(input: VertexInput) -> Out {
    var o: Out;
    o.position = shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0);
    return o;
}\`,
    fragmentSource: \`${fragmentSource}\`,
    attributes: ["position"],
    uniforms: ["worldViewProjection"],
    blend: {
        color: { srcFactor: "one", dstFactor: "zero" },
        alpha: { srcFactor: "zero", dstFactor: "one" },
    },
});
${coverage}
const plane = createPlane(engine, { width: 1, height: 1 });
plane.material = material;
addToScene(scene, plane);
await registerScene(scene);
await startEngine(engine);
`,
        { fileName: "covered-shader.ts" },
    );
    const out = mkdtempSync(join(tmpdir(), "bblite-covered-shader-"));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const [program] = manifest.customShaderPrograms;
    assert.ok(program);
    emitUpstreamGenerated(out, manifest.features, {
        ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
        shaderPrograms: manifest.customShaderPrograms,
    });
    return readFileSync(
        join(out, "upstream", "shaders", `${program.name}.frag.native.wgsl`),
        "utf8",
    );
}

test("a scene that sets alpha-to-coverage on a shader material keeps its alpha", (t) => {
    assert.match(sceneFragment(t, ""), /\(bbl_blend_out\)\.rgb, 0\.0\)/);
    for (const coverage of [
        "setAlphaToCoverage(material, true);",
        "cover(material);",
    ])
        assert.doesNotMatch(sceneFragment(t, coverage), /bbl_blend_out/);
});
