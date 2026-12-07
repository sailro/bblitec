/**
 * A lowered library's public calls (`LOWERED_LIBRARIES`), each the pinned
 * function of its name in the library's generated header, its arguments
 * and result read by the pinned signature's types: the library's records
 * the program holds by reference, its options records filled field by
 * field, the engine and scene a call names, and the program's PBR material
 * as `library::PbrMaterial`.
 */
import ts from "typescript";

/**
 * The library parameter types a URL is, by their pinned name: the packaged
 * files (or HTTP resource) a URL selects, which the library's requests read.
 * Its in-memory sources are not lowered.
 */
export const LIBRARY_URL_SOURCES: ReadonlyMap<
    string,
    {
        readonly accepts: (source: string) => boolean;
        readonly refusal: string;
        readonly label: string;
        readonly stem: string;
    }
> = new Map([
    [
        "MeshLoDSource",
        {
            accepts: (source: string) => source.endsWith(".mlod"),
            refusal:
                "A MeshLoD source URL must select packaged .mlod files or name an absolute HTTP(S) URL: a literal, or a runtime string whose candidates generation can find.",
            label: "mesh_lod_url",
            stem: "packaged_mesh_lod",
        },
    ],
]);

/** A declared type's pinned name: `T`, or `T` of `Promise<T>`. */
export function declaredName(
    node: ts.TypeNode | undefined,
): string | undefined {
    if (
        !node ||
        !ts.isTypeReferenceNode(node) ||
        !ts.isIdentifier(node.typeName)
    )
        return undefined;
    if (node.typeName.text === "Promise") {
        const inner = declaredName(node.typeArguments?.[0]);
        return inner && `Promise<${inner}>`;
    }
    return node.typeName.text;
}
