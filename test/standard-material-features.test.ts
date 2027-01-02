import assert from "node:assert/strict";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import {
    lowerStandardMaterialFeatures,
    lowerStandardTextureLevel,
    lowerStandardUvInverted,
} from "../src/lowering/standard-material-features.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { standardFeatureExtensions } from "../src/pinned-standard-variants.js";
import {
    optionalNativeFixtureTools,
    runNativeFixture,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools(false);

interface PinnedExtension {
    readonly _id: string;
    readonly _detect?: (material: object) => number;
    readonly _meshFeatures?: (mesh: number, material: object) => number;
}

/** One authored difference: the pinned property writes and the record's. */
const differences: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
    [{ diffuseTexture: {} }, "image(record.base_color_texture);"],
    [{ diffuseTexture: {} }, "record.has_diffuse_render_texture = true;"],
    [
        { diffuseTexture: { invertY: true } },
        "image(record.base_color_texture); record.base_color_texture.uv_invert_y = true;",
    ],
    [{ diffuseCoordIndex: 1 }, "record.diffuse_coord_index = 1;"],
    [{ _emissiveTexture: {} }, "image(record.emissive_texture);"],
    [
        { _emissiveTexture: { _sampleType: "depth" } },
        "record.has_emissive_render_texture = true;",
    ],
    [{ _bumpTexture: {} }, "image(record.bump_texture);"],
    [
        { _bumpTexture: { invertY: true } },
        "image(record.bump_texture); record.bump_texture.uv_invert_y = true;",
    ],
    [{ _specularTexture: {} }, "image(record.specular_texture);"],
    [{ specularCoordIndex: 1 }, "record.specular_coord_index = 1;"],
    [{ _ambientTexture: {} }, "image(record.ambient_texture);"],
    [{ ambientCoordIndex: 1 }, "record.ambient_coord_index = 1;"],
    [{ _lightmapTexture: { uAng: 0 } }, "image(record.lightmap_texture);"],
    [
        { _lightmapTexture: { uAng: Math.PI } },
        "image(record.lightmap_texture); record.lightmap_texture.uv_transform.u_ang = std::numbers::pi;",
    ],
    [{ lightmapCoordIndex: 0 }, "record.lightmap_coord_index = 0;"],
    [{ useLightmapAsShadowmap: true }, "record.lightmap_shadowmap = true;"],
    [{ _opacityTexture: {} }, "image(record.opacity_texture);"],
    [
        { _opacityTexture: { invertY: true } },
        "image(record.opacity_texture); record.opacity_texture.uv_invert_y = true;",
    ],
    [{ opacityFromRGB: true }, "record.opacity_from_rgb = true;"],
    [{ _reflectionTexture: {} }, "image(record.reflection_texture);"],
    [{ _reflectionCubeTexture: {} }, "record.reflection_cube = {0u};"],
    [{ backFaceCulling: false }, "record.double_sided = true;"],
    [{ disableLighting: true }, "record.disable_lighting = true;"],
    [{ alpha: 0.5 }, "record.alpha = 0.5f;"],
    [{ _hasUvTx: true }, "record.has_uv_transform = true;"],
];

/** Every difference alone, none and all of them, and mixes of a few. */
const selections: number[][] = [
    [],
    ...differences.map((_, index) => [index]),
    ...Array.from({ length: 96 }, (_, sample) =>
        differences.flatMap((_difference, index) =>
            (((sample + 1) * 2654435761 + index * 40503) >>> 7) % 3 === 0
                ? [index]
                : [],
        ),
    ),
    differences.map((_, index) => index),
];

test(
    "the native Standard feature word, UV orientation and texture level match the executed pin",
    { skip: !tools },
    async () => {
        const context = new LoweringContext();
        const extensions = standardFeatureExtensions({ uvTransform: true });
        const flags = await importPinnedModule<{
            _registerStdExt: (extension: PinnedExtension) => void;
            _computeStandardMaterialFeatures: (material: object) => number;
            NEEDS_UV: number;
        }>("material/standard/standard-flags.js");
        const { isStandardUvInverted } = await importPinnedModule<{
            isStandardUvInverted: (word: number, material: object) => boolean;
        }>("material/standard/standard-pipeline.js");
        const { createStandardMaterial } = await importPinnedModule<{
            createStandardMaterial: () => object;
        }>("material/standard/create-standard-material.js");
        const pinned = await Promise.all(
            extensions.map(async ({ module, name }) => {
                const path = module.replace(/^src\//, "").replace(/ts$/, "js");
                const exported =
                    await importPinnedModule<Record<string, PinnedExtension>>(
                        path,
                    );
                const extension = exported[name];
                assert.ok(extension, name);
                flags._registerStdExt(extension);
                return extension;
            }),
        );
        const words = new Set<number>();
        const checks = selections.map((selection) => {
            const material = createStandardMaterial();
            for (const index of selection)
                Object.assign(material, differences[index]![0]);
            const word =
                pinned.reduce(
                    (bits, extension) =>
                        bits | (extension._meshFeatures?.(0, material) ?? 0),
                    flags._computeStandardMaterialFeatures(material),
                ) >>> 0;
            words.add(word);
            const inverted = isStandardUvInverted(word, material);
            const level = (word & flags.NEEDS_UV) !== 0 ? 1 : 0;
            return `    {
        auto owned = std::make_unique<MaterialRecord>();
        MaterialRecord& record = *owned;
        ${selection.map((index) => differences[index]![1]).join("\n        ")}
        check(record, ${word}u, ${inverted}, ${level}.0);
    }`;
        });
        // Each difference reaches the word or the orientation it is for.
        assert.ok(words.size > differences.length);
        const output = runNativeFixture(
            tools!,
            "standard-material-features-check",
            {
                files: {
                    "standard_material_features.hpp": `#pragma once
#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <memory>
#include <numbers>
namespace bbl::upstream {
${lowerStandardMaterialFeatures(context, extensions, false)}
${lowerStandardTextureLevel(context)}
${lowerStandardUvInverted(context)}
}
`,
                    "cases.inc": checks.join("\n"),
                },
            },
        );
        assert.match(
            output,
            new RegExp(
                `standard-material-features-check: ${selections.length} ok`,
            ),
        );
    },
);

test("a Standard feature read with no record source refuses", () => {
    const context = new LoweringContext();
    assert.throws(
        () =>
            lowerStandardMaterialFeatures(
                context,
                [
                    {
                        module: "src/material/standard/fragments/std-skeleton-fragment.ts",
                        name: "stdSkeletonExt",
                        hook: "_meshFeatures",
                    },
                ],
                false,
            ),
        /stdSkeletonExt/,
    );
});
