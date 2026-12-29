/**
 * The names of the trees a scene builds in: its own, its no-query twin,
 * its attribution twin and its shipping builds. The commands that write one
 * and `scene -- clean`, which must not take it for an orphan, both name it
 * through here.
 */
import { basename, dirname, resolve } from "node:path";
import { compiledBuildDirectory } from "./build-options.js";
import type { SceneDefinition } from "./scene-registry.js";
import { compiledBackend, NATIVE_BACKENDS } from "./tooling/backends.js";

/** The slices a universal macOS package merges, each built in its own tree. */
export const MAC_ARCHITECTURES = ["x86_64", "arm64"] as const;
export type MacArchitecture = (typeof MAC_ARCHITECTURES)[number];

/** A scene's own identity and trees. */
type SceneTree = Pick<SceneDefinition, "id" | "output" | "buildDirectory">;

/** The trees a scene builds in unless its registry entry names others. */
export function sceneTree(id: string): SceneTree {
    return {
        id,
        output: `generated/${id}`,
        buildDirectory: `native/build-${id}-release`,
    };
}

/** The byte-identical no-query twin (`check` with `twin: true`). */
export function twinTree(sceneId: string): SceneTree {
    return sceneTree(`${sceneId}-live`);
}

/** The instrumented twin of `parity --attribute`. */
export function attributionTree(sceneId: string): SceneTree {
    return sceneTree(`${sceneId}-attribution`);
}

/** A minimal-size build: the packaging input of one scene, one per macOS slice. */
export function shippingBuildDirectory(
    sceneId: string,
    macArchitecture?: MacArchitecture,
    preset: "min-sdl" | "min-dawn" = "min-sdl",
): string {
    return `native/build-${sceneId}-${preset}${macArchitecture === undefined ? "" : `-${macArchitecture}`}`;
}

/** The generated trees a registry scene owns. */
export function ownedGeneratedDirectories(
    scenes: readonly Pick<SceneDefinition, "id" | "output">[],
): Set<string> {
    return new Set(
        scenes.flatMap((scene) =>
            [
                scene.output,
                twinTree(scene.id).output,
                attributionTree(scene.id).output,
            ].map((directory) => resolve(directory)),
        ),
    );
}

/**
 * The build trees a registry scene owns by name: its own, its twins' (each
 * also per single backend, `compiledBuildDirectory`) and its shipping trees.
 */
function ownedBuildDirectories(
    scenes: readonly Pick<SceneDefinition, "id" | "buildDirectory">[],
): Set<string> {
    const backends = NATIVE_BACKENDS.map(compiledBackend);
    return new Set(
        scenes.flatMap((scene) =>
            [
                ...[
                    scene.buildDirectory,
                    twinTree(scene.id).buildDirectory,
                    attributionTree(scene.id).buildDirectory,
                ].flatMap((directory) => [
                    directory,
                    ...backends.map((backend) =>
                        compiledBuildDirectory(directory, backend),
                    ),
                ]),
                ...(["min-sdl", "min-dawn"] as const).map((preset) =>
                    shippingBuildDirectory(scene.id, undefined, preset),
                ),
                ...MAC_ARCHITECTURES.map((architecture) =>
                    shippingBuildDirectory(scene.id, architecture),
                ),
            ].map((directory) => resolve(directory)),
        ),
    );
}

/**
 * Whether a tree under `native/` belongs to one of `scenes`: one of the
 * trees it names, or an Android/iOS cross-build
 * (`native/build-<id>-android-<variant>`, `native/build-<id>-ios-<variant>`),
 * whose variants the platform scripts spell.
 */
export function buildTreeOwnership(
    scenes: readonly Pick<SceneDefinition, "id" | "buildDirectory">[],
): (treePath: string) => boolean {
    const owned = ownedBuildDirectories(scenes);
    const crossBuildPrefixes = scenes.flatMap((scene) => [
        `build-${scene.id}-android-`,
        `build-${scene.id}-ios-`,
    ]);
    return (treePath) => {
        const tree = resolve(treePath);
        if (owned.has(tree)) return true;
        if (dirname(tree) !== resolve("native")) return false;
        const name = basename(tree);
        return crossBuildPrefixes.some(
            (prefix) => name.startsWith(prefix) && name.length > prefix.length,
        );
    };
}
