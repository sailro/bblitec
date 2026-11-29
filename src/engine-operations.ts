/**
 * The engine API's operations as the native runtime spells them: one owner
 * per native call, shared by the entry compiler's intrinsics
 * (`src/compiler/intrinsics/*`) and the IR pipeline's engine emission
 * (`src/ir/emit-engine.ts`). An operation states the native call over its
 * arguments' spellings, each argument's native form, and what generation
 * knows of it (whether the runtime completes it before returning, which
 * arguments are the canvas the PAL surface replaces). Families move here
 * as the IR pipeline reaches them; an API without an entry is the entry
 * compiler's alone.
 */
import type { HandleKind } from "./compiler/data-types/model.js";
import type { SceneManifestRecorder } from "./compiler/scene-manifest.js";
import {
    lightKindFacts,
    type Feature,
    type LightKind,
    type Value,
} from "./compiler/types.js";

/**
 * The native form an argument takes: a handle, a number at a precision, a
 * three-lane vector (`bbl::Vec3`, `bbl::Vec3d`), a colour (`bbl::Color3`),
 * an options struct the operation spells, or the canvas, which the PAL
 * surface replaces and which spells nothing.
 */
export type EngineArgument =
    | { readonly kind: "handle"; readonly handle: HandleKind }
    | { readonly kind: "number"; readonly precision: "float" | "double" }
    | { readonly kind: "vec3"; readonly precision: "float" | "double" }
    | { readonly kind: "color3" }
    | { readonly kind: "options" }
    | { readonly kind: "surface" };

export interface EngineOperation {
    /** Its parameters' native forms, in order. */
    readonly parameters: readonly EngineArgument[];
    /** How many leading parameters a call must pass; the rest take their default. */
    readonly required: number;
    /**
     * The native call: `engine` is the engine the operation runs on, each
     * argument spelled in its parameter's form (the canvas as ""), an
     * omitted one undefined.
     */
    readonly spell: (
        engine: string,
        args: readonly (string | undefined)[],
    ) => string;
    /** The handle kind of its result; undefined for none. */
    readonly result?: HandleKind;
    /** The features a call reaches, in order (`reachFeatureIn`). */
    readonly features: readonly Feature[];
    /** The scene mesh profile a call records (`SceneManifest.recordSceneMesh`). */
    readonly sceneMesh?: string;
    /**
     * The family facts of the material a call makes; making one records a
     * scene material slot (`SceneManifest.recordSceneMaterialSlot`).
     */
    readonly material?: Pick<Value, "standardMaterial">;
    /** The light kind of the light a call makes. */
    readonly lightKind?: LightKind;
    /**
     * Whether the runtime completes it before it returns: awaiting its
     * promise settles at once (the browser's `createEngine` resolves once
     * the device is ready; the native engine is ready when it returns).
     */
    readonly synchronous: boolean;
}

/** `SphereOptions`'s defaults: `{ segments: 32, diameter: 1, ... }`. */
export const SPHERE_OPTION_DEFAULTS = ["32u", "1.0", "1.0", "1.0"] as const;

/** `createDirectionalLight`'s and the other positional lights' default intensity. */
export const LIGHT_INTENSITY_DEFAULT = "1.0f";

/** The camera control options `attachControl` passes: none of the deferrals set. */
export function cameraControlOptionsCpp(
    deferrals: readonly [string, string, string] = ["{}", "{}", "{}"],
): string {
    return `bbl::CameraControlOptions{${deferrals.join(", ")}}`;
}

/** `attachControl(camera, canvas, scene)`: the camera's pointer and keyboard controls. */
export function attachControlCpp(
    engine: string,
    camera: string,
    scene: string,
    options: string = cameraControlOptionsCpp(),
): string {
    return `bbl::attach_control(${engine}, ${camera}, ${scene}, ${options})`;
}

/** The window an engine opens: its title and size, the canvas's stand-in. */
export function engineCreationCpp(
    title: string,
    width: number,
    height: number,
): string {
    return `bbl::create_engine(bbl::EngineOptions{${title}, ${width}, ${height}})`;
}

/** `scene.camera = camera`: the scene keeps the camera's handle. */
export function sceneCameraAssignmentCpp(
    scene: string,
    camera: string,
): string {
    return `${scene}.camera = ${camera};`;
}

/** `mesh.material = material`. */
export function meshMaterialAssignmentCpp(
    engine: string,
    mesh: string,
    material: string,
): string {
    return `bbl::set_mesh_material(${engine}, ${mesh}, ${material});`;
}

/** `registerScene(scene)`: the program's registration wrapper, which the entry defines. */
export function sceneRegistrationCpp(scene: string): string {
    return `bblscene::bbl_register_scene(${scene})`;
}

/**
 * The registration wrapper `sceneRegistrationCpp` calls (in `bblscene`):
 * its prototype and its definition; `task` is the default render task a
 * timed scene sets up first.
 */
export function sceneRegistrationDefinition(task?: {
    readonly setup: string;
    readonly sceneCpp: string;
}): { readonly prototype: string; readonly lines: readonly string[] } {
    return {
        prototype: "void bbl_register_scene(bbl::Scene& scene);",
        lines: [
            "void bbl_register_scene(bbl::Scene& scene) {",
            ...(task ? [`    ${task.setup};`] : []),
            `    bbl::register_scene(${task?.sceneCpp ?? "scene"});`,
            "}",
        ],
    };
}

const handle = (kind: HandleKind): EngineArgument => ({
    kind: "handle",
    handle: kind,
});

/** The engine operations by pinned export name (`createSphere`). */
export const ENGINE_OPERATIONS = operations({
    /**
     * The engine the program opens is the window the entry creates
     * (`engineCreationCpp`): its canvas is the PAL surface, and `engine`
     * is that creation's spelling.
     */
    createEngine: {
        features: [],
        parameters: [{ kind: "surface" }, { kind: "options" }],
        required: 1,
        spell: (engine) => engine,
        result: "engine",
        synchronous: true,
    },
    createSceneContext: {
        features: [],
        parameters: [handle("engine")],
        required: 1,
        spell: (_engine, [engine]) => `bbl::create_scene_context(${engine})`,
        result: "scene",
        synchronous: true,
    },
    createArcRotateCamera: {
        features: ["camera:arc-rotate"],
        // JavaScript numbers upstream, doubles here: `Math.PI / 2` is not
        // its own float32 neighbour, and the difference reaches the view.
        parameters: [
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 4,
        spell: (engine, [alpha, beta, radius, target]) =>
            `bbl::create_arc_rotate_camera(${engine}, ${alpha}, ${beta}, ${radius}, ${target})`,
        result: "camera",
        synchronous: true,
    },
    attachControl: {
        features: [],
        parameters: [handle("camera"), { kind: "surface" }, handle("scene")],
        required: 3,
        spell: (engine, [camera, , scene]) =>
            attachControlCpp(engine, camera ?? "", scene ?? ""),
        synchronous: true,
    },
    createDirectionalLight: {
        lightKind: "directional",
        features: [lightKindFacts.directional.feature],
        parameters: [
            { kind: "vec3", precision: "float" },
            { kind: "number", precision: "double" },
        ],
        required: 1,
        spell: (engine, [direction, intensity]) =>
            `bbl::create_directional_light(${engine}, ${direction}, ${intensity ?? LIGHT_INTENSITY_DEFAULT})`,
        result: "light",
        synchronous: true,
    },
    createHemisphericLight: {
        lightKind: "hemispheric",
        features: [lightKindFacts.hemispheric.feature],
        parameters: [
            { kind: "vec3", precision: "float" },
            { kind: "number", precision: "double" },
        ],
        required: 0,
        spell: (engine, [direction, intensity]) =>
            `bbl::create_hemispheric_light(${engine}, ${direction ?? "bbl::Vec3{0.0f, 1.0f, 0.0f}"}, ${intensity ?? LIGHT_INTENSITY_DEFAULT})`,
        result: "light",
        synchronous: true,
    },
    createPointLight: {
        lightKind: "point",
        features: [lightKindFacts.point.feature],
        parameters: [
            { kind: "vec3", precision: "float" },
            { kind: "number", precision: "double" },
        ],
        required: 1,
        spell: (engine, [position, intensity]) =>
            `bbl::create_point_light(${engine}, ${position}, ${intensity ?? LIGHT_INTENSITY_DEFAULT})`,
        result: "light",
        synchronous: true,
    },
    /**
     * The pinned factory evaluates `Math.cos(angle * 0.5)` while the angle
     * is still a JavaScript number, then rounds once at its Float32Array
     * UBO store: the angle crosses the native boundary as a double, since
     * rounding it first can move the hard cone test by one ULP.
     */
    createSpotLight: {
        lightKind: "spot",
        features: [lightKindFacts.spot.feature],
        parameters: [
            { kind: "vec3", precision: "float" },
            { kind: "vec3", precision: "float" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "float" },
            { kind: "number", precision: "double" },
        ],
        required: 4,
        spell: (engine, [position, direction, angle, exponent, intensity]) =>
            `bbl::create_spot_light(${engine}, ${position}, ${direction}, ${angle}, ${exponent}, ${intensity ?? LIGHT_INTENSITY_DEFAULT})`,
        result: "light",
        synchronous: true,
    },
    addToScene: {
        features: [],
        parameters: [handle("scene"), handle("scene-node")],
        required: 2,
        spell: (_engine, [scene, resource]) =>
            `bbl::add_to_scene(${scene}, ${resource})`,
        synchronous: true,
    },
    createSphere: {
        sceneMesh: "sphere",
        features: ["mesh:sphere"],
        parameters: [handle("engine"), { kind: "options" }],
        required: 1,
        spell: (_engine, [engine, options]) =>
            `bbl::create_sphere(${engine}, bbl::SphereOptions{${options ?? SPHERE_OPTION_DEFAULTS.join(", ")}})`,
        result: "mesh",
        synchronous: true,
    },
    createStandardMaterial: {
        material: { standardMaterial: true },
        features: ["material:standard", "renderer:scene"],
        parameters: [],
        required: 0,
        spell: (engine) => `bbl::create_standard_material(${engine})`,
        result: "material",
        synchronous: true,
    },
    registerScene: {
        features: ["renderer:scene"],
        parameters: [handle("scene")],
        required: 1,
        spell: (_engine, [scene]) => sceneRegistrationCpp(scene ?? ""),
        synchronous: true,
    },
    startEngine: {
        features: ["backend:sdl"],
        parameters: [handle("engine")],
        required: 1,
        spell: (_engine, [engine]) => `bbl::start_engine(${engine})`,
        synchronous: true,
    },
});

/** The facts of an operation a caller reads by its name, typed as written. */
type OperationFacts = "sceneMesh" | "material" | "lightKind";

/** A table of operations, each an `EngineOperation` whose facts keep their written types. */
function operations<
    const Table extends Readonly<Record<string, EngineOperation>>,
>(
    table: Table,
): {
    readonly [Name in keyof Table]: EngineOperation &
        Pick<Table[Name], OperationFacts & keyof Table[Name]>;
} {
    return table;
}

const operationsByName: ReadonlyMap<string, EngineOperation> = new Map(
    Object.entries(ENGINE_OPERATIONS),
);

/** The operation a pinned export names, when the engine operations have it. */
export function engineOperation(name: string): EngineOperation | undefined {
    return operationsByName.get(name);
}

/** The scene records the operations' scene rules write. */
type SceneRecords = Pick<
    SceneManifestRecorder,
    | "addSceneLight"
    | "addDynamicSceneLight"
    | "recordSceneMeshMaterial"
    | "recordSceneMeshAssetPbrMaterial"
>;

/**
 * `addToScene(scene, light)`: the light takes the next of its scene's
 * light slots. `scene.lights` order is what the pin's shadow receiver
 * fragment names its per-light varyings and bindings by; generators
 * created before the call are patched to the slot. A light read from
 * native data has the runtime handle but no single generation-time
 * identity or kind: the pipeline composes its dynamic light arms, and the
 * runtime add keeps the handle's actual kind and order.
 */
export function recordSceneLight(
    records: SceneRecords,
    scene: Value,
    light: Value,
): void {
    if (light.lightKind && light.lightIdentity)
        records.addSceneLight(scene, light, light.lightKind);
    else records.addDynamicSceneLight();
}

/**
 * `mesh.material = material` on a mesh with a scene profile: the profile
 * records the material's families (PBR, node, standard and its plugins, a
 * scene shader program) and a loaded asset PBR material.
 */
export function recordMeshMaterial(
    records: SceneRecords,
    meshProfile: number,
    material: Value,
): void {
    records.recordSceneMeshMaterial(meshProfile, {
        pbrMaterial: material.scenePbrMaterialIndex ?? null,
        nodeMaterial: material.nodeMaterialIndex ?? null,
        standardMaterial: material.standardMaterial === true,
        standardMaterialPluginIndex: material.standardMaterialPluginIndex,
        // Only a scene-local program: the other families that carry a
        // variant settle their own instanced form from their options.
        sceneShaderVariant: material.sceneShaderVariant,
        sceneShaderVariants: material.possibleSceneShaderVariants,
    });
    if (material.assetPbrMaterial)
        records.recordSceneMeshAssetPbrMaterial(meshProfile);
}
