import { readFileSync } from "node:fs";
import { javascriptModuleUrl } from "./data-url.js";
import {
    asRecords,
    isRecord,
    jsonValue,
    type JsonRecord,
} from "./json-fields.js";
import { pinnedBabylonLightFacts } from "./pinned-babylon-materials.js";
import {
    importPinnedModuleFetching,
    installPinnedImportHook,
    pinnedModuleUrl,
} from "./pinned-shader-composer.js";

export interface BabylonCompositionAsset {
    materials: readonly unknown[];
    textureModes: readonly boolean[];
    renderableCount: number;
}

/** Project material and light inputs once; do not retain the packaged vertex arrays. */
export async function readBabylonAsset(
    path: string,
    textureModes: readonly boolean[],
) {
    const document = jsonValue(
        JSON.parse(readFileSync(path, "utf8")),
        isRecord,
        "Expected a packaged .babylon document.",
    );
    const lightFacts = await pinnedBabylonLightFacts(document.lights);
    const renderableCount = await babylonRenderableCount(document);
    return {
        ...lightFacts,
        composition: {
            materials: asRecords(document.materials),
            textureModes,
            renderableCount,
        },
    };
}

/**
 * The `.babylon` renderable count, executed through the pinned `loadBabylon`
 * mesh walk with GPU upload as the transport boundary. The Standard
 * mesh-feature table needs one zero row per record so scene-code mesh
 * handles land at their correct indices behind them.
 */
export async function babylonRenderableCount(
    document: JsonRecord,
): Promise<number> {
    let count = 0;
    const { hook, release } = installPinnedImportHook(() => {
        count += 1;
    });
    const transport =
        `import { initMeshTransform } from ${JSON.stringify(pinnedModuleUrl("mesh/mesh.js"))};\n` +
        `export { initMeshTransform };\n` +
        `export function uploadMeshToGPU() { globalThis[${JSON.stringify(hook)}](); return {}; }`;
    const imported = await importPinnedModuleFetching<{
        loadBabylon(
            engine: object,
            url: string,
            options: { loadTextures: boolean; loadCamera: boolean },
        ): Promise<unknown>;
    }>(
        "loader-babylon/load-babylon.js",
        () => Buffer.from(JSON.stringify({ meshes: document.meshes })),
        new Map([["../mesh/mesh.js", javascriptModuleUrl(transport)]]),
    );
    try {
        await imported.module.loadBabylon(
            {},
            "https://bblite.invalid/meshes.babylon",
            { loadTextures: false, loadCamera: false },
        );
        return count;
    } finally {
        imported.release();
        release();
    }
}
