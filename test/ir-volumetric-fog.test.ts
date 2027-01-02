/** What generation folds of a volumetric fog's options (src/ir/engine-reach-ops-render.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileIrSource } from "../src/ir/compile.js";
import {
    buildIrNative,
    irRuntimeMacroFlags,
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

/** The compiled scene whose module holds `declarations` and whose fog is `enable`. */
function fogScene(declarations: string, enable: string) {
    const source = `
        import {
            addToScene, createArcRotateCamera, createClusteredLightContainer,
            createDirectionalLight, createEngine, createFogVolume,
            createPcfDirectionalShadowGenerator, createPointLight, createSceneContext,
            createSphere, createTexture3DFromData, enableVolumetricFog,
            enableVolumetricFogClusteredLights, enableVolumetricFogColorField,
            enableVolumetricFogLights, enableVolumetricFogSelfShadowing,
            enableVolumetricFogVolumes,
            registerSceneWithShadowSupport, startEngine, type LightBase,
        } from "babylon-lite";
        ${declarations}
        async function main() {
            const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
            const engine = await createEngine(canvas);
            const scene = createSceneContext(engine);
            scene.camera = createArcRotateCamera(1, 1, 10, { x: 0, y: 0, z: 0 });
            const sun = createDirectionalLight([-0.4, -0.6, -0.69], 2.4);
            addToScene(scene, sun);
            addToScene(scene, createSphere(engine, { segments: 8 }));
            const medium = { density: 0.1, maxDensity: 1, sun, shadowsEnabled: false, maxDistance: 30 };
            ${enable}
            await registerSceneWithShadowSupport(scene);
            await startEngine(engine);
        }
        main();`;
    return compileIrSource(source, { fileName: "fog.ts" });
}

/** The fog manifest of `fogScene`. */
const fogManifest = (declarations: string, enable: string): string =>
    JSON.stringify(fogScene(declarations, enable).manifest);

const densityOf = (declarations: string, density: string): string[] => [
    ...new Set(
        [
            ...fogManifest(
                declarations,
                `enableVolumetricFog(scene, engine, { ...medium, densitySource: ${density} });`,
            ).matchAll(/fn density\(\)->f32\{return ([^;]*);\}/g),
        ].map((match) => match[1]!),
    ),
];
const body = (value: string): string =>
    `"fn density()->f32{return " + ${value} + ";}"`;

test("a fog density shader is the one its function returns", () => {
    // A default parameter, a branch generation settles, a statement that
    // leaves the returned literal alone, and a member of a returned object.
    assert.deepEqual(
        densityOf(
            `function pick(value = "0.2") { return { shader: ${body("value")} }; }`,
            "pick()",
        ),
        ["0.2"],
    );
    assert.deepEqual(
        densityOf(
            `function pick(thick: boolean) {
                if (thick) return { shader: ${body('"0.3"')} };
                return { shader: ${body('"0.4"')} };
            }`,
            "pick(true)",
        ),
        ["0.3"],
    );
    assert.deepEqual(
        densityOf(
            `function dust(value: string, bounds?: number[]) {
                const uniforms = new Float32Array(4 + (bounds ? 4 : 0));
                uniforms[1] = 2;
                const densitySource = {
                    shader: ${body("value")},
                    uniformFloatCount: uniforms.length,
                    writeUniforms(data: Float32Array) { data.set(uniforms); },
                };
                return { densitySource };
            }
            const made = dust("0.5");`,
            "made.densitySource",
        ),
        ["0.5"],
    );
    // An object the run fills is truthy through the functions that pass it on.
    assert.deepEqual(
        densityOf(
            `interface Bounds { radii: number[]; }
            function check(bounds: Bounds): Bounds {
                if (bounds.radii.length !== 2) throw new RangeError("two radii");
                return bounds;
            }
            const bounded = (): Bounds => check({ radii: [Math.random(), 1] });
            function gust(options: { bounds?: Bounds }) {
                const footprint = options.bounds ? check(options.bounds) : null;
                return { densitySource: { shader: ${body('(footprint ? "0.6" : "0.7")')} } };
            }`,
            "gust({ bounds: bounded() }).densitySource",
        ),
        ["0.6"],
    );
});

/** A gust in a local, in a program that also runs `stores` on objects of its own. */
const keyedStores = (stores: string): string[] =>
    densityOf(
        `interface Gust { densitySource: { shader: string; uniformFloatCount?: number }; }
        function gust(): Gust {
            return { densitySource: { shader: ${body('"0.8"')}, uniformFloatCount: 4 } };
        }
        const made = gust();
        const names = ["one", "two"];
        ${stores}`,
        "made.densitySource",
    );

test("a store under a computed key leaves the shaders it cannot reach", () => {
    assert.deepEqual(
        keyedStores(
            `const open: Record<string, boolean> = JSON.parse("{}");
            for (const name of names) open[name] = Math.random() > 0.5;
            const levels = Object.fromEntries(names.map((name) => [name, Math.random()]));
            const bloom = { weight: 1, kernel: 2 };
            for (const field of ["weight", "kernel"] as const) bloom[field] = Math.random();
            console.log(open, levels, bloom);`,
        ),
        ["0.8"],
    );
    // Any key, of a value the property may hold, on an object of its own.
    assert.deepEqual(
        keyedStores(
            `const texts: Record<string, string> = JSON.parse("{}");
            for (const name of names) texts[name] = String(Math.random());
            console.log(texts);`,
        ),
        ["0.8"],
    );
});

test("a store under a computed key that may reach a shader refuses it", () => {
    for (const stores of [
        // The key's type names the property.
        `for (const name of ["shader", "other"] as const)
            (made.densitySource as { shader: string; other?: string })[name] = String(Math.random());`,
        // Any key, through an alias of another type.
        `const texts = made.densitySource as unknown as Record<string, string>;
        for (const name of names) texts[name] = String(Math.random());`,
    ])
        assert.throws(
            () => keyedStores(stores),
            /densitySource\.shader must fold to a constant WGSL string/,
        );
});

test("a fog density shader the run decides is refused", () => {
    assert.throws(
        () =>
            densityOf(
                `function pick() {
                    if (Math.random() > 0.5) return { shader: ${body('"0.1"')} };
                    return { shader: ${body('"0.2"')} };
                }`,
                "pick()",
            ),
        /densitySource\.shader must fold to a constant WGSL string/,
    );
    assert.throws(
        () =>
            densityOf(
                `function pick() {
                    let value = "0.1";
                    if (Math.random() > 0.5) value = "0.3";
                    return { shader: ${body("value")} };
                }`,
                "pick()",
            ),
        /densitySource\.shader must fold to a constant WGSL string/,
    );
    assert.throws(
        () =>
            densityOf(
                "",
                `{ shader: ${body('"0.1"')}, uniformFloatCount: Math.floor(Math.random() * 8), writeUniforms() {} }`,
            ),
        /densitySource\.uniformFloatCount must fold to a constant number/,
    );
});

test("a fog option read from what the run decides is refused", () => {
    assert.throws(
        () =>
            fogManifest(
                "",
                `const fog = enableVolumetricFog(scene, engine, medium);
                 enableVolumetricFogSelfShadowing(fog, { surfaces: Math.random() > 0.5 });`,
            ),
        /enableVolumetricFogSelfShadowing surfaces must fold to a constant boolean/,
    );
    assert.throws(
        () =>
            fogManifest(
                "",
                `enableVolumetricFog(scene, engine, { ...medium, depthMapping: { kind: "power", exponent: 1 + Math.random() } });`,
            ),
        /depthMapping\.exponent must fold to a constant number/,
    );
});

test("a fog whose sun the run chooses selects the shader of that light's shadow", () => {
    const { cpp, manifest } = fogScene(
        "",
        `const moon = createDirectionalLight([1, -1, 0], 1);
         addToScene(scene, moon);
         sun.shadowGenerator = createPcfDirectionalShadowGenerator(engine, sun, {});
         enableVolumetricFog(scene, engine, { density: 0.1, sun: Math.random() > 0.5 ? sun : moon });`,
    );
    const shadows = [
        ...JSON.stringify(manifest).matchAll(/"sunShadowType":"(\w+)"/g),
    ].map((match) => match[1]);
    assert.deepEqual([...new Set(shadows)].sort(), ["none", "pcf"]);
    assert.match(cpp, /bbl::light_shadow_filter_index\(/);
    assert.match(cpp, /throw std::runtime_error\("No volumetric fog shader/);
});

test("a fog option that chooses a shader is one generation knows", () => {
    const light = `const lamp = createPointLight([0, 1, 0], 1);
        addToScene(scene, lamp);
        const some = Math.random() > 0.5;
        const fog = enableVolumetricFog(scene, engine, medium);`;
    for (const [option, refusal] of [
        ['falloff: some ? "physical" : "standard"', /entry\.falloff must fold/],
        ["shadows: some", /entry\.shadows must fold/],
    ] as const)
        assert.throws(
            () =>
                fogScene(
                    "",
                    `${light} enableVolumetricFogLights(fog, [{ light: lamp, ${option} }]);`,
                ),
            refusal,
        );
    assert.throws(
        () =>
            fogScene(
                "",
                `${light}
                 const cluster = createClusteredLightContainer([lamp]);
                 addToScene(scene, cluster);
                 enableVolumetricFogClusteredLights(fog, cluster, { falloff: some ? "gltf" : "standard" });`,
            ),
        /Lights falloff must fold/,
    );
});

test("a fog reads the options the run gives, its distance from the camera by default", () => {
    const { cpp } = fogScene(
        `type Bounds = { min: [number, number, number]; max: [number, number, number] };
         const boxes: Bounds[] = [
             { min: [0, 0, 0], max: [1, 1, 1] },
             { min: [0, 0, 0], max: [2, 2, 2] },
         ];`,
        `enableVolumetricFogVolumes(enableVolumetricFog(scene, engine, { density: 0.1 }), [
             createFogVolume({
                 density: 1,
                 shape: "custom",
                 bounds: boxes[Math.floor(Math.random() * 2)]!,
                 densitySource: { functionName: "one", shader: "fn one(p:vec3f)->f32{return 1.0;}" },
             }),
         ]);`,
    );
    assert.match(cpp, /bbl::set_fog_volume_options_bounds\(o, [^;]*boxes/);
    assert.match(
        cpp,
        /\.max_distance = bbl::default_volumetric_fog_distance\(/,
    );
    // Options that copy a value read its fields too.
    const copied = (options: string): string =>
        fogScene(
            "",
            `const thin = { density: 0.2 + Math.random(), height: 1 };
             enableVolumetricFog(scene, engine, ${options});`,
        ).cpp;
    for (const options of [
        "{ ...thin, maxDensity: 2 }",
        "{ density: 1, maxDensity: 2, ...thin }",
    ])
        assert.match(
            copied(options),
            /\.density = \w+_thin->\w+_density, \.height = \w+_thin->\w+_height, [^\n]*\.max_density = 2\.0,/,
        );
});

test("a fog calls the program's sources and reads its scales each frame", (t) => {
    const { cpp, manifest } = fogScene(
        `const wind = new Float32Array(4);
         const gust = {
             shader: "fn fogDensityAt(p:vec3f)->f32{return gustAt(p,vec3u(0u));}",
             sampleExpression: "gustAt(worldPosition,id)",
             uniformFloatCount: 4,
             writeUniforms(data: Float32Array) { data.set(wind); },
             validate() { if (wind[0]! > 9) throw new RangeError("too windy"); },
             isEmpty: () => wind[0] === 0,
         };
         const hue = {
             shader: "fn fogColorAt(p:vec3f)->vec3f{return p;}",
             validate() { if (wind[1]! > 9) throw new RangeError("too bright"); },
         };`,
        `const fog = enableVolumetricFog(scene, engine, { ...medium, densitySource: gust });
         const lamp = createPointLight([0, 1, 0], 1);
         addToScene(scene, lamp);
         const entry = { light: lamp, radianceScale: 2 };
         enableVolumetricFogLights(fog, [entry]);
         enableVolumetricFogColorField(fog, hue);
         setInterval(() => { entry.radianceScale = Math.random(); wind[0] = Math.random(); }, 10);`,
    );
    // The injection evaluates the source's own expression.
    assert.match(JSON.stringify(manifest), /gustAt\(worldPosition,id\)/);
    assert.match(cpp, /\.density_callbacks = bbl::ir::fog_source_callbacks\(/);
    assert.equal(cpp.match(/bbl::ir::fog_source_callbacks\(/g)?.length, 2);
    assert.match(cpp, /bbl::ir::fog_radiance_scale\(/);
    buildIrNative(t, "ir-volumetric-fog/callbacks", cpp, manifest.features);
});

test(
    "a fog's callbacks run the program's functions, on uniforms that hold NaN before",
    { skip: !nativeTools },
    () => {
        assert.ok(nativeTools);
        const output = runGeneratedProgram(
            nativeTools,
            "ir-fog-callbacks",
            `#include <bblite/ir_engine.hpp>
#include <cstdio>
int main() {
    using namespace bbl;
    const ir::Value source = ir::json_parse(std::string("{\\"radianceScale\\": 2}"));
    const auto put = [](const ir::Value& object, const char* name, const ir::Value& value) {
        ir::PropertyCache cache;
        ir::set(object, name, value, cache);
    };
    const auto line = [](const char* name, double value) {
        std::printf("%s %s\\n", name, js::number_to_string(value).c_str());
    };
    std::array<float, 2> lanes{5.0f, 5.0f};
    const auto run = [&] {
        const FogSourceCallbacks callbacks = ir::fog_source_callbacks(source);
        callbacks.write_uniforms(lanes.data(), lanes.size());
        line("first", lanes[0]);
        line("second", lanes[1]);
        line("empty", callbacks.is_empty() ? 1.0 : 0.0);
        try {
            callbacks.validate();
            line("valid", 1.0);
        } catch (const std::exception& error) {
            std::printf("%s\\n", error.what());
        }
    };
    run();
    put(source, "writeUniforms", ir::native_function([](ir::Args arguments) {
        ir::set_element(arguments[0], ir::Value(0.0), ir::Value(0.5));
        return ir::Value();
    }));
    put(source, "isEmpty", ir::native_function([](ir::Args) { return ir::Value(true); }));
    put(source, "validate", ir::native_function([](ir::Args) -> ir::Value {
        throw js::NamedError("RangeError", "too windy");
    }));
    run();
    const auto scale = ir::fog_radiance_scale(source);
    line("scale", scale());
    put(source, "radianceScale", ir::Value(3.0));
    line("scale", scale());
    put(source, "radianceScale", ir::Value());
    line("scale", scale());
    line("none", ir::fog_source_callbacks(ir::Value()).validate ? 1.0 : 0.0);
}
`,
            { flags: irRuntimeMacroFlags([]) },
        );
        assert.deepEqual(output.trim().split(/\r?\n/), [
            "first NaN",
            "second NaN",
            "empty 0",
            "valid 1",
            "first 0.5",
            "second NaN",
            "empty 1",
            "too windy",
            "scale 2",
            "scale 3",
            "scale 1",
            "none 0",
        ]);
    },
);

test("a fog light entry kept by name holds the light it was made with", () => {
    assert.throws(
        () =>
            fogScene(
                "",
                `const fog = enableVolumetricFog(scene, engine, medium);
                 const lamp = createPointLight([0, 1, 0], 1);
                 const entry: { light: LightBase; radianceScale: number } = { light: lamp, radianceScale: 2 };
                 enableVolumetricFogLights(fog, [entry]);
                 setInterval(() => { entry.light = sun; }, 10);`,
            ),
        /entry\.light must be a known light handle/,
    );
});

test("a function gives each fog a field of its own size", (t) => {
    const { cpp, manifest } = fogScene(
        `import type { VolumetricFog } from "babylon-lite";
         function tint(fog: VolumetricFog, options: { bounds?: number[] }) {
             const { bounds } = options;
             const wide = !!bounds;
             enableVolumetricFogColorField(fog, {
                 shader: wide
                     ? "fn fogColorAt(p:vec3f)->vec3f{return p*2.0;}"
                     : "fn fogColorAt(p:vec3f)->vec3f{return p;}",
                 uniformFloatCount: 4 + (wide ? 4 : 0),
                 writeUniforms(data) { data.fill(bounds ? bounds[0]! : 1); },
             });
         }`,
        `tint(enableVolumetricFog(scene, engine, medium), { bounds: [0.5] });
         const other = createSceneContext(engine);
         other.camera = scene.camera;
         tint(enableVolumetricFog(other, engine, { ...medium, sun: null }), {});`,
    );
    assert.equal(
        cpp.match(/bbl::enable_volumetric_fog_color_field\(/g)?.length,
        1,
    );
    buildIrNative(t, "ir-volumetric-fog/sizes", cpp, manifest.features);
});
