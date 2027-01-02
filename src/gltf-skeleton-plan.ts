import { asIndex } from "./gltf-document.js";
import { asObject } from "./json-fields.js";

/** One `AssetContainer.skeletons` entry the pinned bone-control builder made. */
export interface GltfSkeletonPlan {
    /** In the skeleton's own bone order. */
    bones: Array<{ name: string; node: number }>;
    /** The bone each name of the skeleton's lookup answers. */
    names: Array<{ name: string; bone: number }>;
}

/** Keep the constructed bones and name lookup of every source skeleton. */
export function packageGltfSkeletons(
    skeletons: readonly object[],
    nodeCount: number,
): GltfSkeletonPlan[] {
    return readGltfSkeletons(
        skeletons.map((value) => {
            const skeleton = asObject(value);
            if (
                !Array.isArray(skeleton?.bones) ||
                !(skeleton._byName instanceof Map)
            )
                throw new Error("Unrepresented source glTF skeleton.");
            const bones: unknown[] = skeleton.bones;
            const indices = new Map<unknown, number>();
            for (const [index, bone] of bones.entries())
                if (!indices.has(bone)) indices.set(bone, index);
            return {
                bones: bones.map((bone) => {
                    const source = asObject(bone);
                    return { name: source?.name, node: source?._nodeIndex };
                }),
                names: [...skeleton._byName].map(
                    ([name, bone]: [unknown, unknown]) => ({
                        name,
                        bone: indices.get(bone) ?? -1,
                    }),
                ),
            };
        }),
        nodeCount,
    );
}

export function readGltfSkeletons(
    value: unknown,
    nodeCount: number,
): GltfSkeletonPlan[] {
    const invalid = (): never => {
        throw new Error("Invalid packaged glTF skeletons.");
    };
    const rows = (source: unknown): readonly unknown[] =>
        Array.isArray(source) ? source : invalid();
    const index = (source: unknown, limit: number): number => {
        const result = asIndex(source);
        return result !== undefined && result < limit ? result : invalid();
    };
    const name = (source: unknown): string =>
        typeof source === "string" ? source : invalid();
    return rows(value).map((entry) => {
        const skeleton = asObject(entry);
        const bones = rows(skeleton?.bones).map((value) => {
            const bone = asObject(value);
            return {
                name: name(bone?.name),
                node: index(bone?.node, nodeCount),
            };
        });
        const names = rows(skeleton?.names).map((value) => {
            const row = asObject(value);
            return {
                name: name(row?.name),
                bone: index(row?.bone, bones.length),
            };
        });
        return { bones, names };
    });
}
