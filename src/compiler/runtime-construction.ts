/**
 * Constructions at a time and a count generation does not know (in a
 * loop, a run-time branch or a callback; in a function its caller runs
 * more than once), the consequences both pipelines give them: what such a
 * construction records becomes a runtime profile rather than a definite
 * row, a mesh draws through its profile, and a material takes no scene
 * material slot. Which constructions those are is each pipeline's own
 * decision.
 */
import { EmissionMap, EmissionSet } from "./emission-transaction.js";
import type {
    CompositionMark,
    SceneManifestRecorder,
} from "./scene-manifest.js";

/**
 * The mesh factories with a runtime profile, by the options whose counts
 * the option lowerers require at generation: they record only an
 * attribute shape and emit native construction; dimensions and transforms
 * remain ordinary runtime numeric expressions.
 */
const runtimeProfileMeshFactories: ReadonlyMap<string, readonly string[]> =
    new EmissionMap([
        ["createBox", []],
        ["createPlane", []],
        ["createGround", ["subdivisions"]],
        ["createSphere", ["segments"]],
        ["createTorus", ["tessellation"]],
        ["createTorusKnot", []],
    ]);
/** The native factories with a closed call-site profile, not a baked body. */
export const runtimeProfileConstructionIntrinsics: ReadonlySet<string> =
    new EmissionSet([
        ...runtimeProfileMeshFactories.keys(),
        "createMeshFromData",
        // A line system is a data mesh over its line material.
        "createLineSystem",
        "createLines",
        "cloneTransformNode",
        "createStandardMaterial",
        "createPbrMaterial",
        "createShaderMaterial",
        // A shader or standard material's no-color view is created from its
        // source alone; a PBR view keeps a generation-known record.
        "createShaderNoColorMaterialView",
        "createStandardNoColorMaterialView",
        "parseNodeMaterialFromSnippet",
    ]);

/** What a construction at run time reads and writes of the scene manifest. */
export type RuntimeConstructionRecords = Pick<
    SceneManifestRecorder,
    "compositionMark" | "recordRuntimeProfiles" | "recordRuntimeMeshProfile"
>;

/**
 * Runs `construct` at run time: the materials, shader programs and node
 * materials it records become runtime profiles, and the scene mesh row of
 * the mesh it constructs (`meshRow`), if any, the profile each mesh of
 * that creation site draws through (`runtimeMeshCreationCpp`).
 */
export function constructAtRunTime<V>(
    records: RuntimeConstructionRecords,
    construct: () => V,
    meshRow: (value: V) => number | undefined,
): V {
    const mark: CompositionMark = records.compositionMark();
    const value = construct();
    records.recordRuntimeProfiles(mark);
    const row = meshRow(value);
    if (row !== undefined) records.recordRuntimeMeshProfile(row);
    return value;
}

/** A mesh's creation at run time: it begins the profile its mesh draws through. */
export function runtimeMeshCreationCpp(
    engine: string,
    profile: number,
    creation: string,
): string {
    return `(bbl::upstream::begin_scene_mesh_profile(${engine}, ${profile}u), ${creation})`;
}

/**
 * A material's creation, remembered in its scene material slot when it is
 * definite; a material constructed at run time has none.
 */
export function sceneMaterialCreationCpp(
    engine: string,
    slot: number,
    creation: string,
    atRunTime: boolean,
): string {
    return atRunTime
        ? creation
        : `bbl::remember_scene_material(${engine}, ${slot}u, ${creation})`;
}
