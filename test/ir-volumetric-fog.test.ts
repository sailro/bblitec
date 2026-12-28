/** What generation folds of a volumetric fog's options (src/ir/engine-reach-ops-render.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileIrSource } from "../src/ir/compile.js";

/** The fog manifest of a scene whose module holds `declarations` and whose fog is `enable`. */
function fogManifest(declarations: string, enable: string): string {
    const source = `
        import {
            addToScene, createArcRotateCamera, createDirectionalLight, createEngine,
            createFogVolume, createSceneContext, createSphere, createTexture3DFromData,
            enableVolumetricFog, enableVolumetricFogColorField,
            enableVolumetricFogSelfShadowing, enableVolumetricFogVolumes,
            registerSceneWithShadowSupport, startEngine,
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
    return JSON.stringify(
        compileIrSource(source, { fileName: "fog.ts" }).manifest,
    );
}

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
});

test("a store under a computed key that may reach a shader refuses it", () => {
    for (const stores of [
        // The key's type names the property.
        `for (const name of ["shader", "other"] as const)
            (made.densitySource as { shader: string; other?: string })[name] = String(Math.random());`,
        // Any key, of a value the property may hold.
        `const texts: Record<string, string> = JSON.parse("{}");
        for (const name of names) texts[name] = String(Math.random());
        console.log(texts);`,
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
