import type ts from "typescript";
import { sharedPinnedContext } from "../lowering/context.js";
import { physicsViewerMaterialProgram } from "../lowering/physics-viewer-material.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import {
    reachFoldedShaderProgram,
    type ShaderMaterialContext,
} from "./shader-material.js";

export function reachPhysicsViewerMaterialProgram(
    context: Pick<ShaderMaterialContext, "sceneManifest" | "fail">,
    node: ts.Node,
    color: readonly [number, number, number, number],
): { name: string; id: number } {
    return reachFoldedShaderProgram(
        context,
        node,
        `physics-debug-lines-${color.join("-")}`,
        "physics debug line",
        () => physicsViewerMaterialProgram(sharedPinnedContext(), color),
    );
}

/**
 * The physics viewer's line colour from its options, as generation knows
 * them: `color`, four finite numbers, the pin's white where the options
 * or the colour are absent; any other option refuses.
 */
export function physicsViewerColor(
    options: unknown,
    fail: (message: string) => never,
): readonly [number, number, number, number] {
    if (options === undefined) return [1, 1, 1, 1];
    if (
        typeof options !== "object" ||
        options === null ||
        Object.keys(options).some((key) => key !== "color")
    )
        return fail("Physics viewer options support color only.");
    const color: unknown = Reflect.get(options, "color");
    if (color === undefined) return [1, 1, 1, 1];
    const lanes: readonly unknown[] = Array.isArray(color) ? color : [];
    const numbers = lanes.filter(
        (value): value is number =>
            typeof value === "number" && Number.isFinite(value),
    );
    const [r, g, b, a] = numbers;
    if (
        lanes.length !== 4 ||
        numbers.length !== 4 ||
        r === undefined ||
        g === undefined ||
        b === undefined ||
        a === undefined
    )
        return fail(
            "Physics viewer color requires four construction-known finite numbers.",
        );
    return [r, g, b, a];
}

/** `createPhysicsViewer` over its line material's variant (`reachPhysicsViewerMaterialProgram`). */
export function physicsViewerCpp(
    scene: string,
    world: string,
    variant: number,
): string {
    return `bbl::upstream::create_physics_viewer(${scene}, ${world}, ${variant}u)`;
}

/**
 * The scene profile of a body's debug mesh, which `showPhysicsBody` builds
 * at run time from the body's shape: a mesh from data drawn with the
 * viewer's line variant.
 */
export function recordPhysicsDebugMesh(
    sceneManifest: SceneManifestRecorder,
    variant: string,
): number {
    const profile = sceneManifest.recordSceneMesh("from-data", {
        hasUv2: false,
        hasTangents: false,
        hasColors: false,
    });
    sceneManifest.recordRuntimeMeshProfile(profile);
    sceneManifest.recordSceneMeshMaterial(profile, {
        pbrMaterial: null,
        nodeMaterial: null,
        standardMaterial: false,
        sceneShaderVariant: variant,
    });
    return profile;
}

/** A viewer's `scene`, which the native viewer keeps. */
export function physicsViewerSceneCpp(viewer: string): string {
    return `${viewer}->scene`;
}

/**
 * Why a physics viewer program generation cannot run to its engine's
 * start for the shapes it shows (`--physics-constructor-inputs`) refuses.
 */
export const PHYSICS_DEBUG_EXTRACTION_REFUSAL =
    "Physics debug geometry extraction requires one top-level startEngine after the admitted construction graph.";

/** Why a `showPhysicsBody` whose result the program reads refuses. */
export const SHOWN_BODY_DISCARDED_REFUSAL =
    "Physics debug geometry materialization requires a discarded showPhysicsBody return; observing its debug mesh or nullable result is not yet supported.";

/** `showPhysicsBody` drawing its debug mesh with the profile `recordPhysicsDebugMesh` recorded. */
export function showPhysicsBodyCpp(
    viewer: string,
    body: string,
    profile: number,
): string {
    return `bbl::upstream::show_physics_body(${viewer}, ${body}, ${profile}u)`;
}
