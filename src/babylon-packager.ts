import { GeneratedTree } from "./generated-tree.js";
import { downloadCached } from "./asset-download-cache.js";
import { basename, dirname, extname, resolve } from "node:path";
import { asObject, asRecords } from "./json-fields.js";
import { packageBabylonMeshWalks } from "./babylon-mesh-walks.js";
import type { CompiledMeshWalk } from "./gltf-mesh-walks.js";
import { readModelFile, urlFilePath } from "./asset-source.js";
import { CUBE_FACE_SUFFIXES } from "./cube-face-suffixes.js";
import { defaultCubeFaceExtension } from "./lowering/cube-face-extension.js";

const textureFields = [
    "diffuseTexture",
    "bumpTexture",
    "specularTexture",
    "ambientTexture",
    "lightmapTexture",
    "opacityTexture",
    "reflectionTexture",
] as const;

function hash(value: string): string {
    let result = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
        result ^= value.charCodeAt(index);
        result = Math.imul(result, 0x01000193);
    }
    return (result >>> 0).toString(16).padStart(8, "0");
}

function safeTextureName(source: string): string {
    const sourceName = basename(urlFilePath(source));
    const extension = extname(sourceName);
    const stem =
        basename(sourceName, extension)
            .replace(/[^A-Za-z0-9._-]/g, "_")
            .replace(/^_+|_+$/g, "") || "texture";
    const safeExtension = extension.replace(/[^A-Za-z0-9.]/g, "");
    return `${hash(source)}-${stem}${safeExtension}`;
}

async function readResource(
    source: string,
    baseDirectory: string,
    inputs?: Set<string>,
): Promise<Uint8Array> {
    if (/^https?:\/\//i.test(source)) return downloadCached(source);
    return readModelFile(resolve(baseDirectory, source), inputs);
}

export async function packageBabylon(
    source: string,
    baseDirectory: string,
    destination: string,
    meshWalks: readonly (CompiledMeshWalk | undefined)[] = [],
    loadTextures = true,
    inputs?: Set<string>,
    tree = new GeneratedTree(dirname(destination)),
): Promise<void> {
    const rootBytes = await readResource(source, baseDirectory, inputs);
    const parsed: unknown = JSON.parse(new TextDecoder().decode(rootBytes));
    const document = asObject(parsed);
    if (!document) throw new Error(".babylon JSON root must be an object.");
    await packageBabylonMeshWalks(document, meshWalks);

    const textureOutputs = new Map<string, string>();
    const resources: Array<{ source: string; output: string }> = [];
    const addResource = (resourceSource: string, output: string): void => {
        if (textureOutputs.has(resourceSource)) return;
        textureOutputs.set(resourceSource, output);
        resources.push({ source: resourceSource, output });
    };
    for (const material of loadTextures ? asRecords(document.materials) : []) {
        for (const field of textureFields) {
            const texture = asObject(material[field]);
            if (!texture || typeof texture.name !== "string") {
                continue;
            }
            const resourceSource = /^https?:\/\//i.test(source)
                ? new URL(texture.name, source).toString()
                : resolve(baseDirectory, dirname(source), texture.name);
            if (texture.isCube === true) {
                const outputBase = `textures/${safeTextureName(resourceSource)}`;
                const extension = defaultCubeFaceExtension();
                for (const suffix of CUBE_FACE_SUFFIXES) {
                    addResource(
                        `${resourceSource}${suffix}${extension}`,
                        `${outputBase}${suffix}${extension}`,
                    );
                }
                texture.name = outputBase;
                continue;
            }
            let output = textureOutputs.get(resourceSource);
            if (!output) {
                output = `textures/${safeTextureName(resourceSource)}`;
                addResource(resourceSource, output);
            }
            texture.name = output;
        }
    }

    let nextResource = 0;
    const workers = Array.from(
        { length: Math.min(8, resources.length) },
        async () => {
            for (;;) {
                const index = nextResource++;
                const resource = resources[index];
                if (!resource) return;
                const output = resolve(dirname(destination), resource.output);
                tree.write(
                    output,
                    await readResource(resource.source, baseDirectory, inputs),
                );
            }
        },
    );
    await Promise.all(workers);

    tree.write(resolve(destination), `${JSON.stringify(document)}\n`);
}
