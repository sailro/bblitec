/**
 * What a ShaderMaterial's `uniformDecls` holds of the defaults its uniforms
 * were declared with, and what its creation makes of them, against the pin's
 * own `createShaderMaterial`.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import {
    DEFAULT_UPSTREAM_EMIT_OPTIONS,
    emitUpstreamGenerated,
} from "../src/upstream-lower.js";
import {
    cppFunction,
    irRuntimeMacroFlags,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

const VERTEX =
    "@vertex fn mainVertex(input: VertexInput) -> @builtin(position) vec4<f32> { return shaderSystem.worldViewProjection * vec4<f32>(input.position, 1.0); }";
const FRAGMENT =
    "@fragment fn mainFragment() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }";
/** The uniforms of the program; the last three take their default from \`row\`. */
const UNIFORMS = `[
        "worldViewProjection",
        { name: "uPlain", type: "vec2<f32>" },
        { name: "uGain", type: "f32", defaultValue: 0.1 },
        { name: "uOne", type: "f32", defaultValue: [0.7] },
        { name: "uTint", type: "vec3<f32>", defaultValue: [0.1, 0.2, 0.3] },
        { name: "uRowGain", type: "f32", defaultValue: row.gain },
        { name: "uRowTint", type: "vec3<f32>", defaultValue: row.tint },
        { name: "uRowPacked", type: "vec2<f32>", defaultValue: packed },
    ]`;
const PROGRAM = `import { createEngine, createSceneContext, createShaderMaterial, registerScene, startEngine } from "babylon-lite";
async function main(): Promise<void> {
    const engine = await createEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
    const scene = createSceneContext(engine);
    const row = JSON.parse('{ "gain": 0.9, "tint": [0.4, 0.5, 0.6] }') as { gain: number; tint: number[] };
    const packed = new Float32Array([row.gain, 2]);
    const material = createShaderMaterial({
        name: "defaults",
        vertexSource: ${JSON.stringify(VERTEX)},
        fragmentSource: ${JSON.stringify(FRAGMENT)},
        attributes: ["position"],
        uniforms: ${UNIFORMS},
    });
    console.log(JSON.stringify(material.uniformDecls));
    await registerScene(scene);
    await startEngine(engine);
}
main().catch(console.error);
`;

test(
    "a shader material's uniformDecls hold each declared default, and its creation moves no version",
    { skip: !nativeTools },
    async () => {
        assert.ok(nativeTools);
        interface PinMaterial {
            uniformDecls: { name: string; defaultValue?: unknown }[];
            _uniformValues: Map<string, { value: Float32Array }>;
            _uniformVersion: number;
        }
        const { createShaderMaterial } = await importPinnedModule<{
            createShaderMaterial(this: void, options: object): PinMaterial;
        }>("material/shader/shader-material.js");
        const row = { gain: 0.9, tint: [0.4, 0.5, 0.6] };
        const packed = new Float32Array([row.gain, 2]);
        const create = (uniforms: unknown[]) =>
            createShaderMaterial({
                vertexSource: VERTEX,
                fragmentSource: FRAGMENT,
                attributes: ["position"],
                uniforms,
            });
        const material = create([
            "worldViewProjection",
            { name: "uPlain", type: "vec2<f32>" },
            { name: "uGain", type: "f32", defaultValue: 0.1 },
            { name: "uOne", type: "f32", defaultValue: [0.7] },
            { name: "uTint", type: "vec3<f32>", defaultValue: [0.1, 0.2, 0.3] },
            { name: "uRowGain", type: "f32", defaultValue: row.gain },
            { name: "uRowTint", type: "vec3<f32>", defaultValue: row.tint },
            { name: "uRowPacked", type: "vec2<f32>", defaultValue: packed },
        ]);
        const short = [
            {
                name: "uRowTint",
                type: "vec3<f32>",
                defaultValue: row.tint.slice(1),
            },
        ];
        let refusal = "";
        assert.throws(
            () => create(short),
            (error: Error) => {
                refusal = error.message;
                return true;
            },
        );
        const expected = [
            JSON.stringify(material.uniformDecls),
            ...[...material._uniformValues.values()].map(({ value }) =>
                Array.from(value).join(" "),
            ),
            String(material._uniformVersion),
            refusal,
        ];

        const { cpp, manifest } = compileIrSource(PROGRAM, {
            fileName: "shader-uniform-defaults.ts",
        });
        // The creation stores the row's defaults itself, never as a setter's write.
        assert.equal(
            cpp.match(/bbl::ir::initialize_shader_uniform\(/g)?.length,
            3,
            cpp,
        );
        assert.doesNotMatch(cpp, /bbl::set_shader_uniform\(/);
        const directory = resolve("artifacts", "shader-uniform-defaults");
        mkdirSync(directory, { recursive: true });
        emitUpstreamGenerated(directory, manifest.features, {
            ...DEFAULT_UPSTREAM_EMIT_OPTIONS,
            shaderPrograms: manifest.customShaderPrograms,
        });
        const upstream = join(directory, "upstream");
        const plan = readFileSync(
            join(upstream, "src/renderer_plan.cpp"),
            "utf8",
        );
        const output = runGeneratedProgram(
            nativeTools,
            "shader-uniform-defaults",
            `#include <bblite/ir_engine.hpp>
#include <bblite/upstream/renderer_plan.hpp>
#include <cstdio>
namespace bbl::upstream {
${cppFunction(plan, "const ShaderVariantInfo& shader_variant_info(")}
}
${readFileSync(join(upstream, "src/material_shader.cpp"), "utf8")}
// Nothing is drawn here.
void bbl::initialize_shader_packet_camera_cache(const Scene&, const MaterialRecord&) {}
int main() {
    using namespace bbl;
    Engine engine;
    const auto line = [](const std::string& text) { std::printf("%s\\n", text.c_str()); };
    const MaterialHandle material = create_shader_material(engine, 0u);
    const auto list = [](std::initializer_list<double> lanes) {
        ir::Array<ir::Value> values;
        for (const double lane : lanes) values.push_back(ir::Value(lane));
        return ir::Value(std::move(values));
    };
    ir::initialize_shader_uniform(engine, material, "uRowGain", ir::Value(0.9));
    ir::initialize_shader_uniform(engine, material, "uRowTint", list({0.4, 0.5, 0.6}));
    ir::initialize_shader_uniform(engine, material, "uRowPacked",
                                  ir::typed_value(js::F32Array(std::vector<float>{0.9f, 2.0f})));
    line(ir::json_stringify(ir::shader_uniform_decls_value(engine, material)));
    auto& state = *engine.materials[material.value].shader_uniforms;
    for (const ShaderUniformSlot& slot : state.slots) {
        std::string lanes;
        for (std::size_t lane = 0; lane < slot.value.size(); ++lane)
            lanes += (lane ? " " : "") + js::number_to_string(static_cast<double>(slot.value.load(lane)));
        line(lanes);
    }
    line(js::number_to_string(state.version));
    try {
        ir::initialize_shader_uniform(engine, material, "uRowTint", list({0.5, 0.6}));
    } catch (const std::exception& error) {
        line(error.what());
    }
}
`,
            {
                flags: [
                    ...irRuntimeMacroFlags(manifest.features),
                    "/I",
                    join(upstream, "include"),
                ],
            },
        );
        assert.deepEqual(output.trim().split(/\r?\n/), expected);
    },
);
