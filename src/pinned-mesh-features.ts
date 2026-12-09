/**
 * Derives the pinned mesh feature bits for a glTF primitive.
 *
 * These are separate from the material bits and they change the composed
 * shader: `pbr-compose.ts` reads `MSH_HAS_TANGENTS` to choose between the
 * tangent-frame and cotangent normal paths, `MSH_HAS_UV2` to gate the second
 * UV set, and `MSH_FLAT_NORMAL` to compose the face-normal helper. So a variant
 * is keyed by (material, mesh) rather than by material alone, which is why one
 * material drawn on two differently-attributed meshes composes twice.
 *
 * The bits come from the primitive's own accessors, which is where the pinned
 * loader reads them from too.
 */
import type { JsonObject } from "./json-fields.js";
import type { SceneMeshManifest } from "./compiler/types.js";
import { importPinnedModule } from "./pinned-shader-composer.js";

interface MeshFeatureBits {
    MSH_RECEIVE_SHADOWS: number;
    MSH_HAS_TANGENTS: number;
    MSH_HAS_SKELETON: number;
    MSH_HAS_SKELETON_8: number;
    MSH_VAT: number;
    MSH_HAS_MORPH_TARGETS: number;
    MSH_HAS_UV2: number;
    MSH_FLAT_NORMAL: number;
    MSH_HAS_THIN_INSTANCES: number;
    MSH_HAS_INSTANCE_COLOR: number;
}

let bits: Promise<MeshFeatureBits> | undefined;

/** The scene-created mesh shape the pin's own feature predicate reads. */
interface SceneFeatureMesh {
    _gpu: { tangentBuffer: boolean; colorBuffer: boolean; uv2Buffer: boolean };
    skeleton: object | null;
    morphTargets: object | null;
    _flatNormal?: boolean;
    thinInstances?: object | null;
}

async function computeMeshFeatures(mesh: SceneFeatureMesh): Promise<number> {
    const pin = await importPinnedModule<{
        _computeMeshFeatures(this: void, mesh: SceneFeatureMesh): number;
    }>("material/mesh-features.js");
    return pin._computeMeshFeatures(mesh);
}

/**
 * Scene factories have no glTF primitive. Run `_computeMeshFeatures` on
 * their recorded streams and definite attachments, including procedural
 * meshes whose stream profile is fixed but whose deformation is authored.
 */
export async function pinnedSceneMeshFeatures(
    mesh: SceneMeshManifest,
): Promise<number> {
    if (mesh.morphTargets && mesh.thinInstances) {
        throw new Error(
            "Direct morph targets combined with thin instances require a native-coordinate instance stream; that combination is not lowered.",
        );
    }
    return computeMeshFeatures({
        _gpu: {
            tangentBuffer: mesh.hasTangents === true,
            colorBuffer: mesh.hasColors === true,
            uv2Buffer: mesh.hasUv2 === true,
        },
        skeleton: mesh.skinned ? {} : null,
        morphTargets: mesh.morphTargets ? {} : null,
    });
}

/** Optional typed streams select a bounded attribute product through the source predicate. */
export async function pinnedSceneMeshFeatureSets(
    mesh: SceneMeshManifest,
): Promise<number[]> {
    if (!mesh.runtimeStreams) return [await pinnedSceneMeshFeatures(mesh)];
    const variants: Promise<number>[] = [];
    for (const hasUv2 of [false, true])
        for (const hasTangents of [false, true])
            for (const hasColors of [false, true]) {
                variants.push(
                    pinnedSceneMeshFeatures({
                        ...mesh,
                        hasUv2: mesh.hasUv2 || hasUv2,
                        hasTangents: mesh.hasTangents || hasTangents,
                        hasColors: mesh.hasColors || hasColors,
                    }),
                );
            }
    return [...new Set(await Promise.all(variants))].sort(
        (left, right) => left - right,
    );
}

async function meshFeatureBits(): Promise<MeshFeatureBits> {
    bits ??= importPinnedModule<MeshFeatureBits>("material/mesh-features.js");
    return bits;
}

/**
 * The mesh bits a glTF primitive reaches.
 *
 * A primitive with no `NORMAL` accessor takes the pinned flat-normal path, and
 * one with a skin takes the skeleton path; both are read here from the
 * primitive and its owning node rather than inferred from the material.
 */
export async function pinnedMeshFeaturesFromPrimitive(
    primitive: JsonObject,
    options: {
        skinned?: boolean;
        morphed?: boolean;
        instanced?: boolean;
        geometry?: { attributes: JsonObject; flatNormal: boolean };
    } = {},
): Promise<number> {
    const attributes =
        options.geometry?.attributes ??
        (primitive["attributes"] as JsonObject | undefined) ??
        {};
    return computeMeshFeatures({
        _gpu: {
            tangentBuffer: attributes.TANGENT !== undefined,
            colorBuffer: attributes.COLOR_0 !== undefined,
            uv2Buffer: attributes.TEXCOORD_1 !== undefined,
        },
        _flatNormal:
            options.geometry?.flatNormal ?? attributes.NORMAL === undefined,
        skeleton: options.skinned
            ? {
                  joints1Buffer:
                      attributes.JOINTS_1 !== undefined &&
                      attributes.WEIGHTS_1 !== undefined,
              }
            : null,
        morphTargets:
            (options.morphed ??
            (Array.isArray(primitive.targets) && primitive.targets.length > 0))
                ? {}
                : null,
        thinInstances: options.instanced ? {} : null,
    });
}

/**
 * The pin's own `MSH_RECEIVE_SHADOWS`.
 *
 * `rebuildSingle` ORs it through `_computeMeshFeatures(mesh, receiveShadows)`
 * where `receiveShadows` is `mesh.receiveShadows && hasSomeShadows`, so the
 * bit belongs to the mesh's row of the variant key rather than to its
 * material. Read from the pin rather than restated, like every other bit
 * this module hands out.
 */
export async function pinnedReceiveShadowsBit(): Promise<number> {
    return (await meshFeatureBits()).MSH_RECEIVE_SHADOWS;
}

/**
 * The pin's own runtime-attachable thin-instance bit.
 *
 * Unlike a primitive's static attribute bits, scene code can add this after
 * mesh creation with `setThinInstances`. Generation therefore composes both
 * halves of the reachable lattice and the PAL ORs this same value onto the
 * draw's static mesh word when the record owns an instance pool.
 */
export async function pinnedThinInstancesBit(): Promise<number> {
    return (await meshFeatureBits()).MSH_HAS_THIN_INSTANCES;
}

/**
 * The pin's own per-instance-colour bit.
 *
 * `_computeMeshFeatures` sets it only inside the `mesh.thinInstances` branch
 * when that pool owns `colors`. It therefore always rides the thin-instance
 * bit, and the composed/runtime keys must add the pair together.
 */
export async function pinnedInstanceColorBit(): Promise<number> {
    return (await meshFeatureBits()).MSH_HAS_INSTANCE_COLOR;
}

/** The pin's own morph-targets mesh feature bit (`MSH_HAS_MORPH_TARGETS`). */
export async function pinnedMorphTargetsBit(): Promise<number> {
    return (await meshFeatureBits()).MSH_HAS_MORPH_TARGETS;
}

/**
 * Expands static mesh-feature words by runtime-attachable feature bits.
 *
 * Each bit doubles the current set rather than replacing it: a scene can draw
 * otherwise identical plain and decorated meshes, and multiple decorations
 * can coexist on one mesh. Keeping this as the generic product operation
 * avoids teaching material composition about the API that attached a bit.
 */
export function expandRuntimeMeshFeatureSets(
    featureSets: readonly number[],
    runtimeBits: readonly number[],
): number[] {
    const expanded = new Set(featureSets);
    for (const bit of runtimeBits) {
        for (const features of [...expanded]) {
            expanded.add(features | bit);
        }
    }
    return [...expanded];
}

/**
 * Whether any of these mesh feature words carries the pin's own skeleton
 * bit — which is what decides that a build's composed variants include a
 * skinned stage, and so which palette transport a skin takes.
 */
export async function pinnedFeaturesCarrySkeleton(
    features: readonly number[],
): Promise<boolean> {
    const bit = await meshFeatureBits();
    return features.some((word) => (word & bit.MSH_HAS_SKELETON) !== 0);
}

/**
 * The pin's own baked-vertex-animation bit, and the skeleton bit it
 * REPLACES.
 *
 * `_computeMeshFeatures` writes them as one either/or -- `if (mesh.vat)
 * ... else if (mesh.skeleton) ...` -- because a baked mesh has no live
 * skeleton left. So this is not another runtime bit to OR into the
 * product: it is a rewrite of the rows an attached mesh composes under,
 * and both PALs perform the same swap at the draw.
 */
export async function pinnedVatMeshFeatures(
    features: readonly number[],
): Promise<number[]> {
    const bit = await meshFeatureBits();
    return features.map((word) =>
        (word & bit.MSH_HAS_SKELETON) !== 0
            ? (word & ~bit.MSH_HAS_SKELETON) | bit.MSH_VAT
            : word,
    );
}

/**
 * Strips mesh-feature bits that the Standard material pipeline ignores
 * (`MSH_VAT`, and `MSH_HAS_SKELETON | MSH_HAS_SKELETON_8` when
 * `enableStandardSkeleton()` was not reached), matching pinned
 * `standard-renderable.ts`.
 */
export async function pinnedStandardMeshFeatures(
    features: readonly number[],
    skeletonEnabled: boolean,
): Promise<number[]> {
    const bit = await meshFeatureBits();
    const mask =
        bit.MSH_VAT |
        (skeletonEnabled ? 0 : bit.MSH_HAS_SKELETON | bit.MSH_HAS_SKELETON_8);
    return features.map((word) => word & ~mask);
}
