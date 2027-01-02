import type { LoweringContext } from "../src/lowering/context.js";
import { pinnedPbrVariantsHeader } from "../src/pinned-pbr-variant-cpp.js";
import type { PinnedPbrVariant } from "../src/pinned-pbr-variants.js";
import { inlineCpp } from "./generated-cpp.js";

/** A composed variant's material block, as the pin's `_buildUboSpec` states it. */
export interface MaterialUboSpec {
    _offsets: Map<string, number>;
    _totalBytes: number;
    _structBody: string;
}

/** The PBR variant header of the one variant, as pipeline `test`. */
export function pbrTestVariantHeader(
    context: LoweringContext,
    variant: PinnedPbrVariant,
    pluginUniformFields?: readonly string[],
): string {
    const spec = variant.materialUboSpec as MaterialUboSpec;
    return inlineCpp(
        pinnedPbrVariantsHeader(
            context,
            variant.vertexWgsl,
            368,
            20,
            4,
            "test",
            [
                {
                    fragmentKey: variant.fragmentKey,
                    pipeline: "test",
                    selectors: [],
                    vertex: "",
                    fragment: "",
                    vertexWgsl: variant.vertexWgsl,
                    fragmentWgsl: variant.fragmentWgsl,
                    materialUbo: {
                        ...spec,
                        _offsets: Object.fromEntries(spec._offsets),
                    },
                    ...(pluginUniformFields && { pluginUniformFields }),
                },
            ],
            [],
            [],
        ),
    );
}

/**
 * The composition table's feature read for a fixture whose PBR materials
 * compose no features (`_computePbrMaterialFeatures` of 0).
 */
export const featurelessPbrMaterialFeatures =
    "std::uint32_t pinned_pbr_material_features(const Engine&, MaterialHandle) { return 0; }";
