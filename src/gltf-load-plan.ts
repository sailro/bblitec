import { resolveGlbGeometry } from "./compressed-geometry.js";
import type { AssetDecoders } from "./asset-decoders.js";
import { readGlb, writeGlb } from "./glb-container.js";
import {
    packageGltfMeshPlan,
    type GltfLoadFeatures,
} from "./gltf-mesh-plan.js";
import {
    asObject,
    asRecords,
    asStrings,
    type JsonObject,
} from "./json-fields.js";
import { SPEC_GLOSS_AO_OCCLUSION_UNSUPPORTED } from "./lowering/gltf/material-properties.js";
import { packageVariantPlan } from "./gltf-variant-plan.js";
import { packageGltfTransmissionPlan } from "./pinned-material-arms.js";
import {
    ensurePinnedLoaderExecution,
    gltfImageResolver,
} from "./pinned-material-input.js";

const SPEC_GLOSS_EXTENSION = "KHR_materials_pbrSpecularGlossiness";

/**
 * Refuses glTF documents that trigger `gltf-ext-spec-gloss.ts`'s AO-only UV0
 * occlusion repacking (`!specGloss && !occlusionTexCoord && occlusionImage`),
 * naming `label` before packaging reaches `materialSubjects`.
 */
async function assertNoUnsupportedSpecGlossOcclusion(
    document: JsonObject,
    label: string,
): Promise<void> {
    if (!asStrings(document["extensionsUsed"]).includes(SPEC_GLOSS_EXTENSION))
        return;
    await ensurePinnedLoaderExecution();
    const imageOf = gltfImageResolver(document);
    const hasImage = (slot: unknown): boolean =>
        imageOf(asObject(slot)?.["index"]) !== undefined;
    for (const material of asRecords(document["materials"])) {
        const sg = asObject(
            asObject(material["extensions"])?.[SPEC_GLOSS_EXTENSION],
        );
        if (!sg) continue;
        const occlusion = asObject(material["occlusionTexture"]);
        if (
            !hasImage(sg["specularGlossinessTexture"]) &&
            (occlusion?.["texCoord"] ?? 0) === 0 &&
            hasImage(occlusion)
        )
            throw new Error(`${label}: ${SPEC_GLOSS_AO_OCCLUSION_UNSUPPORTED}`);
    }
}

/** Schedule native resources after the pin's geometry hooks finish rewriting accessors. */
export async function packageGltfLoadPlan(
    bytes: Uint8Array,
    label: string,
    features: GltfLoadFeatures = {},
    decoders: AssetDecoders = {},
): Promise<Uint8Array> {
    const glb = readGlb(bytes);
    if (!glb) return bytes;
    await resolveGlbGeometry(glb, label, decoders);
    await assertNoUnsupportedSpecGlossOcclusion(glb.json, label);
    glb.binary = await packageGltfMeshPlan(
        glb.json,
        new DataView(
            glb.binary.buffer,
            glb.binary.byteOffset,
            glb.binary.byteLength,
        ),
        undefined,
        features,
    );
    await packageVariantPlan(glb.json, features.selectedVariant);
    try {
        await packageGltfTransmissionPlan(glb.json);
    } catch (error) {
        // The pinned material modules refuse without knowing the asset.
        throw new Error(
            `${label}: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    return writeGlb(glb.json, glb.binary);
}
