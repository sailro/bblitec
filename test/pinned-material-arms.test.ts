import assert from "node:assert/strict";
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
    composeGltfMaterials,
    composeRenderableVariants,
    composeScenePbrVariants,
    materialSubjects,
    unionArms,
    type PinnedMaterialArms,
} from "../src/pinned-material-arms.js";
import { pinnedSceneArms } from "../src/pinned-scene-arms.js";
import { readGlb, writeGlb } from "../src/glb-container.js";
import {
    GLTF_MESH_PLAN,
    GLTF_TRANSMISSION_PLAN,
    GLTF_VARIANT_PLAN,
    parseGlbJson,
} from "../src/gltf-document.js";
import type { JsonObject } from "../src/json-fields.js";
import { packageGltfLoadPlan } from "../src/gltf-load-plan.js";
import { withMeshPlan } from "./gltf-mesh-fixture.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";

test("scene unlit overrides retain the pinned setter's material state", async () => {
    const document = await withMeshPlan({
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ material: 0 }] }],
        materials: [{}],
    });
    const { setPbrUnlit } = await importPinnedModule<{
        setPbrUnlit: (
            material: Record<string, unknown>,
            tint?: readonly [number, number, number],
        ) => void;
    }>("material/pbr/set-unlit.js");
    for (const tint of [undefined, [0.2, 0.4, 0.6] as const]) {
        const expected: Record<string, unknown> = {};
        setPbrUnlit(expected, tint);
        const subjects = await materialSubjects(document, {
            sceneUnlit: tint ? { tint } : {},
        });
        for (const [key, value] of Object.entries(expected))
            assert.deepEqual(subjects[0]!.input[key], value);
    }
});

const armNames: (keyof PinnedMaterialArms)[] = [
    "clearcoat",
    "clearcoatF0Remap",
    "sheen",
    "sheenAlbedoScaling",
    "iridescence",
    "occlusionUv2",
    "transmission",
    "dispersion",
    "specularGlossiness",
];

/** Repackage a generated input using the current source schedule in an isolated test copy. */
async function sceneAsset(scene: string): Promise<JsonObject | undefined> {
    const directory = join("generated", scene, "assets");
    if (!existsSync(directory)) return undefined;
    const glb = readdirSync(directory).find((name) => /\.glb$/i.test(name));
    if (!glb) return undefined;
    const source = readGlb(readFileSync(join(directory, glb)));
    assert.ok(source);
    for (const key of [
        GLTF_MESH_PLAN,
        GLTF_VARIANT_PLAN,
        GLTF_TRANSMISSION_PLAN,
    ])
        delete source.json[key];
    const outputDirectory = join(
        "artifacts",
        "test-pinned-material-arms",
        scene,
    );
    mkdirSync(outputDirectory, { recursive: true });
    const output = join(outputDirectory, glb);
    writeFileSync(
        output,
        await packageGltfLoadPlan(writeGlb(source.json, source.binary), output),
    );
    return parseGlbJson(output);
}

test("reports the arms a scene's own materials compose", async (t) => {
    const asset = await sceneAsset("scene37");
    if (!asset) return t.skip("scene37 has not been generated");
    const materials = await composeGltfMaterials(asset);
    assert.equal(materials.length, 6);

    // The sofa: five sheen materials over a plain frame, one of them with its
    // occlusion on TEXCOORD_1.
    assert.equal(materials.filter((material) => material.arms.sheen).length, 5);
    assert.ok(
        materials.every(
            (material) =>
                material.arms.sheen === material.arms.sheenAlbedoScaling,
        ),
        "a glTF sheen is always the albedo-scaling model",
    );
    const union = unionArms(materials);
    assert.deepEqual(
        armNames.filter((arm) => union[arm]),
        ["sheen", "sheenAlbedoScaling", "occlusionUv2"],
    );
});

test("a glTF clearcoat never asks for the base-F0 remap", async (t) => {
    const asset = await sceneAsset("scene28");
    if (!asset) return t.skip("scene28 has not been generated");
    const materials = await composeGltfMaterials(asset);
    const coats = materials.filter((material) => material.arms.clearcoat);
    assert.ok(coats.length > 0, "scene 28 is the glTF clearcoat scene");
    // `gltf-ext-clearcoat.ts` is the single caller passing `useF0Remap: false`,
    // so a glTF coat reflects off the base's own F0. Scene 19's coat comes
    // from `setPbrClearCoat` and does want the remap, which is why the two
    // scenes emit different fragments.
    assert.ok(
        coats.every((coat) => !coat.arms.clearcoatF0Remap),
        "a glTF coat composes the no-remap arm",
    );
});

test("the composed renderable variants carry every arm the materials compose", async (t) => {
    const asset = await sceneAsset("scene253");
    if (!asset) return t.skip("scene253 has not been generated");
    const materials = await composeGltfMaterials(asset);
    const union = unionArms(materials);
    const reached = armNames.filter((arm) => union[arm]);
    assert.ok(reached.length > 0);

    // The capability defines and the slot table come from the union over the
    // composed renderable variants, so it carries every arm a material's own
    // composition reports.
    const arms = await pinnedSceneArms({
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false],
        environment: true,
        fog: false,
    });
    const emitted = unionArms(await composeRenderableVariants(asset, arms));
    assert.deepEqual(
        reached.filter((arm) => !emitted[arm]),
        [],
    );
});

test("a scene that may be built with several fogs or curves keys an arm for each", async () => {
    const request = {
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false, true],
        environment: false,
    } as const;
    const several = await pinnedSceneArms({
        ...request,
        toneMappings: ["AcesToneMapping", "StandardToneMapping"],
        fog: [false, true],
    });
    assert.deepEqual(
        several.map(({ fog, toneMapping, toneCurve }) => [
            fog,
            toneMapping,
            toneCurve,
        ]),
        [false, true].flatMap((fog) => [
            [fog, false, 0],
            [fog, true, 1],
            [fog, true, 0],
        ]),
    );
    assert.equal(new Set(several.map(({ label }) => label)).size, 6);
    const [, aces, standard] = several;
    assert.notDeepEqual(
        aces!.options.toneMapping,
        standard!.options.toneMapping,
    );
    // One curve and one fog state leave the keys as they are.
    const single = await pinnedSceneArms({
        ...request,
        toneMappings: ["AcesToneMapping"],
        fog: true,
    });
    assert.ok(
        single.every(
            (arm) => arm.fog === undefined && arm.toneCurve === undefined,
        ),
    );
    assert.deepEqual(single[1]!.options.toneMapping, aces!.options.toneMapping);
});

test("scene-code occlusion strength controls the pin's ORM arm", async () => {
    const material = {
        materialsBefore: 0,
        gltfAssetsBefore: 0,
        hasBaseColorTexture: true,
        hasOrmTexture: true,
        metallicFactor: 1,
        roughnessFactor: 1,
        directIntensity: 1,
        environmentIntensity: 1,
        alpha: 1,
        reflectance: 0.04,
        doubleSided: false,
    };
    const arms = await pinnedSceneArms({
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false],
        environment: false,
        fog: false,
    });
    const disabled = await composeScenePbrVariants(
        [{ ...material, occlusionStrength: 0 }],
        arms,
    );
    const enabled = await composeScenePbrVariants(
        [{ ...material, occlusionStrength: 1 }],
        arms,
    );

    assert.doesNotMatch(disabled[0]!.fragmentWgsl, /orm\.r/);
    assert.match(enabled[0]!.fragmentWgsl, /orm\.r/);
});

test("scene-code specular AA controls the pin's derivative roughness arm", async () => {
    const material = {
        materialsBefore: 0,
        gltfAssetsBefore: 0,
        hasBaseColorTexture: true,
        hasOrmTexture: true,
        metallicFactor: 1,
        roughnessFactor: 1,
        directIntensity: 1,
        environmentIntensity: 1,
        alpha: 1,
        reflectance: 0.04,
        doubleSided: false,
    };
    const arms = await pinnedSceneArms({
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false],
        environment: false,
        fog: false,
    });
    const disabled = await composeScenePbrVariants([material], arms);
    const enabled = await composeScenePbrVariants(
        [{ ...material, enableSpecularAA: true }],
        arms,
    );

    assert.doesNotMatch(disabled[0]!.fragmentWgsl, /dpdx\(N\)/);
    assert.match(enabled[0]!.fragmentWgsl, /dpdx\(N\)/);
});

test("Scene 26 composes the pin's subsurface thickness arm", async () => {
    const arms = await pinnedSceneArms({
        lightKinds: ["point"],
        multiLight: false,
        noLight: false,
        toneMapping: [true],
        environment: true,
        fog: false,
    });
    const variants = await composeScenePbrVariants(
        [
            {
                materialsBefore: 0,
                gltfAssetsBefore: 1,
                hasBaseColorTexture: true,
                hasOrmTexture: true,
                metallicFactor: 1,
                roughnessFactor: 1,
                directIntensity: 1,
                environmentIntensity: 1,
                alpha: 1,
                reflectance: 0.04,
                doubleSided: false,
                enableSpecularAA: true,
                subsurface: {
                    intensity: 1,
                    color: [1, 1, 1],
                    diffusionDistance: [1, 1, 1],
                    hasThicknessTexture: true,
                    minimumThickness: 0,
                    maximumThickness: 2.2,
                },
            },
        ],
        arms,
    );

    assert.ok(
        variants.some((variant) => variant.fragmentKey.includes("subsurface")),
    );
    for (const variant of variants) {
        assert.match(variant.fragmentWgsl, /subsurfaceParams/);
        assert.match(variant.fragmentWgsl, /thicknessTexture_/);
        assert.match(variant.fragmentWgsl, /dpdx\(N\)/);
    }
});

test("creation-only metallic F0 does not register the reflectance arm", async () => {
    const arms = await pinnedSceneArms({
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false],
        environment: false,
        fog: false,
    });
    const variants = await composeScenePbrVariants(
        [
            {
                materialsBefore: 0,
                gltfAssetsBefore: 0,
                hasBaseColorTexture: true,
                hasOrmTexture: true,
                metallicFactor: 1,
                roughnessFactor: 1,
                directIntensity: 1,
                environmentIntensity: 1,
                alpha: 1,
                reflectance: 0.04,
                occlusionStrength: 0,
                metallicF0Factor: 0.95,
                doubleSided: false,
            },
        ],
        arms,
    );

    assert.doesNotMatch(variants[0]!.fragmentWgsl, /metallicF0Factor/);
});

test("a metallic-reflectance setter globally registers dormant F0", async () => {
    const arms = await pinnedSceneArms({
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false],
        environment: false,
        fog: false,
    });
    const material = {
        materialsBefore: 0,
        gltfAssetsBefore: 0,
        hasBaseColorTexture: true,
        hasOrmTexture: true,
        metallicFactor: 1,
        roughnessFactor: 1,
        directIntensity: 1,
        environmentIntensity: 1,
        alpha: 1,
        reflectance: 0.04,
        occlusionStrength: 0,
        doubleSided: false,
    };
    const variants = await composeScenePbrVariants(
        [
            {
                ...material,
                metallicReflectance: {
                    hasColor: false,
                    hasMetallicTexture: false,
                    hasReflectanceTexture: false,
                },
            },
            { ...material, metallicF0Factor: 0.95 },
        ],
        arms,
    );

    assert.doesNotMatch(variants[0]!.fragmentWgsl, /metallicF0Factor/);
    assert.match(variants[1]!.fragmentWgsl, /metallicF0Factor/);
});

test("a glTF dielectric globally registers scene-material F0", async () => {
    // The asset's non-default IOR calls the same pinned setter before scene
    // materials are composed. Its process-global registration therefore
    // exposes a later creation-time F0 even when scene code never calls the
    // setter itself.
    const { withMeshPlan } = await import("./gltf-mesh-fixture.js");
    const subjects = await materialSubjects(
        await withMeshPlan({
            extensionsUsed: ["KHR_materials_ior", "KHR_materials_specular"],
            nodes: [{ mesh: 0 }],
            meshes: [{ primitives: [{ material: 0 }] }],
            materials: [
                {
                    extensions: {
                        KHR_materials_ior: { ior: 1.209 },
                        // This clears the IOR-seeded setter options, deliberately
                        // exercising registration by an otherwise empty call.
                        KHR_materials_specular: { specularFactor: 1 },
                    },
                },
            ],
        }),
    );
    assert.equal(subjects[0]!.metallicReflectanceRegistered, true);
    assert.equal(subjects[0]!.input["_metallicF0Factor"], undefined);

    const arms = await pinnedSceneArms({
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false],
        environment: false,
        fog: false,
    });
    const variants = await composeScenePbrVariants(
        [
            {
                materialsBefore: 0,
                gltfAssetsBefore: 1,
                hasBaseColorTexture: true,
                hasOrmTexture: true,
                metallicFactor: 1,
                roughnessFactor: 1,
                directIntensity: 1,
                environmentIntensity: 1,
                alpha: 1,
                reflectance: 0.04,
                occlusionStrength: 0,
                metallicF0Factor: 0.95,
                doubleSided: false,
            },
        ],
        arms,
        1,
        undefined,
        {
            metallicReflectanceRegistered: subjects.some(
                (subject) => subject.metallicReflectanceRegistered,
            ),
        },
    );

    assert.match(variants[0]!.fragmentWgsl, /metallicF0Factor/);
});

test("scene metallic-reflectance maps compose both linear bindings", async () => {
    const arms = await pinnedSceneArms({
        lightKinds: [],
        multiLight: false,
        noLight: true,
        toneMapping: [false],
        environment: false,
        fog: false,
    });
    const variants = await composeScenePbrVariants(
        [
            {
                materialsBefore: 0,
                gltfAssetsBefore: 0,
                hasBaseColorTexture: true,
                hasOrmTexture: true,
                metallicFactor: 1,
                roughnessFactor: 1,
                directIntensity: 1,
                environmentIntensity: 1,
                alpha: 1,
                reflectance: 0.04,
                occlusionStrength: 0,
                metallicF0Factor: 0.95,
                doubleSided: false,
                metallicReflectance: {
                    hasColor: true,
                    hasMetallicTexture: true,
                    hasReflectanceTexture: true,
                    useOnlyMetallicFromTexture: true,
                },
            },
        ],
        arms,
    );

    const fragment = variants[0]!.fragmentWgsl;
    assert.match(fragment, /var metallicReflectanceMap\s*:\s*texture_2d<f32>/);
    assert.match(fragment, /var reflectanceMap\s*:\s*texture_2d<f32>/);
    assert.match(fragment, /let rLinear=pow\(rSample\.rgb/);
    assert.doesNotMatch(fragment, /let mrLinear=pow\(mrSample\.rgb/);
});
