import {
    asObject,
    asRecords,
    asString,
    type JsonObject,
    type JsonRecord,
} from "./json-fields.js";
/**
 * The one authority for reading a GLB's JSON chunk.
 *
 * Generation, the compose gate, the asset specializer and the CLI's codec
 * detection each grew their own copy of the same twenty lines, and the copies
 * differed only in how they fail. The readers live here side by side so each
 * divergence is a documented choice instead of an accident:
 *
 * - `glbDocument` is the tolerant form: anything that is not a well-formed GLB
 *   with parseable JSON is `undefined`, because its callers treat "not a glTF
 *   asset" as an ordinary answer, not an error.
 * - `parseGlbJson` is the throwing form the asset specializer runs on inputs
 *   it is about to compile, where a malformed GLB is an error worth naming. It
 *   alone verifies the first chunk's type and strips the NUL/space padding a
 *   writer may have added, because it alone reports parse failures instead of
 *   swallowing them.
 *
 * What deliberately does NOT live here: `compressed-geometry.ts`'s chunk walk
 * (it rewrites GLBs and needs the binary chunk; it shares only the constants)
 * and `gltf-packager.ts`'s writer.
 */
import { readFileSync } from "node:fs";

export const GLB_MAGIC = 0x46546c67;
export const GLB_JSON_CHUNK = 0x4e4f534a;
export const GLB_BINARY_CHUNK = 0x004e4942;

/**
 * `KHR_gaussian_splatting`, and where packaging names what it resolved the
 * extension into.
 *
 * The conversion runs at generation (`compressed-geometry.ts` over the pin's
 * own hooks), so a packaged document carries the pin's 32-byte splat rows as
 * an ordinary bufferView under this key and no longer declares the
 * extension. Both facts are spelled here because the packager writes them,
 * the specializer refuses a survivor by them, and the generated loader reads
 * them.
 */
export const GAUSSIAN_SPLATTING_EXTENSION = "KHR_gaussian_splatting";
export const GAUSSIAN_SPLAT_DOCUMENT_KEY = "__bblitecGaussianSplats";
export const GLTF_SOURCE_ALBEDO_IDENTITIES = "__bblitecSourceAlbedoIdentities";
export const GLTF_MESH_WALKS = "__bblitecMeshWalks";
export const GLTF_VARIANT_PLAN = "__bblitecVariantMaterials";
export const GLTF_MESH_PLAN = "__bblitecMeshPlan";
export const GLTF_TRANSMISSION_PLAN = "__bblitecTransmissionPlan";

/** Mesh instances follow the loader's node order, not the mesh-definition count. */
export function instantiatedPrimitiveRecords(
    document: JsonRecord,
): JsonRecord[] {
    const meshes = Array.isArray(document.meshes) ? document.meshes : [];
    return asRecords(document.nodes).flatMap((node) => {
        const index = asIndex(node.mesh);
        const mesh = index === undefined ? undefined : asObject(meshes[index]);
        return mesh ? asRecords(mesh.primitives) : [];
    });
}

/**
 * Whether one primitive is a Gaussian-splat primitive, by the pin's own
 * test.
 *
 * `isGsPrimitive` accepts EITHER the extension object on the primitive or
 * any attribute namespaced under the extension -- a document that takes
 * only the second form is still one the pinned conversion reads, and a
 * check that looked at `extensions` alone would let it past.
 */
export const isGaussianSplatPrimitive = (primitive: JsonObject): boolean => {
    if (
        asObject(primitive.extensions)?.[GAUSSIAN_SPLATTING_EXTENSION] !==
        undefined
    ) {
        return true;
    }
    const attributes = asObject(primitive.attributes);
    return (
        attributes !== undefined &&
        Object.keys(attributes).some((key) =>
            key.startsWith(`${GAUSSIAN_SPLATTING_EXTENSION}:`),
        )
    );
};

/**
 * A glTF index field: a non-negative integer. Every field read through this
 * names a position in a document array, so a fractional or negative one is
 * malformed rather than absent.
 */
export const asIndex = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isInteger(value) && value >= 0
        ? value
        : undefined;

/** A dense array of indices bounded by a referenced resource table. */
export const areGltfIndices = (
    value: unknown,
    limit: number,
): value is number[] =>
    Array.isArray(value) &&
    value.every((index) => asIndex(index) !== undefined && index < limit);

/**
 * The JSON chunk's raw text of a GLB buffer, or nothing when the buffer is
 * not a GLB or is too short to carry the declared chunk.
 *
 * Parsing is left to the caller because the callers disagree on it: the
 * tolerant readers swallow a parse failure, the CLI's codec detection lets it
 * throw.
 */
export function glbJsonText(bytes: Buffer): string | undefined {
    if (bytes.length < 20 || bytes.readUInt32LE(0) !== GLB_MAGIC) {
        return undefined;
    }
    const jsonLength = bytes.readUInt32LE(12);
    if (bytes.length < 20 + jsonLength) return undefined;
    return bytes.subarray(20, 20 + jsonLength).toString("utf8");
}

const GLB_IMAGE_MEMBER_PREFIX = "glb-image:";

/** Whether `bytes` opens with the 4-byte GLB magic header. */
export function isGlb(bytes: Uint8Array): boolean {
    return (
        bytes.length >= 20 &&
        new DataView(
            bytes.buffer,
            bytes.byteOffset,
            bytes.byteLength,
        ).getUint32(0, true) === GLB_MAGIC
    );
}

/** Whether an archive member key names an image embedded in a GLB binary chunk. */
export function isGlbImageMember(member: string): boolean {
    return member.startsWith(GLB_IMAGE_MEMBER_PREFIX);
}

/**
 * Each bufferView-backed image embedded in a GLB's binary chunk, keyed by its
 * image index (`glb-image:<index>`). Returns empty for non-GLB or malformed
 * inputs.
 */
export function glbEmbeddedImages(bytes: Uint8Array): readonly {
    readonly member: string;
    readonly name?: string;
    readonly bytes: Uint8Array;
}[] {
    if (!isGlb(bytes)) return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const jsonLength = view.getUint32(12, true);
    if (
        view.getUint32(16, true) !== GLB_JSON_CHUNK ||
        bytes.length < 20 + jsonLength
    )
        return [];
    const binHeader = 20 + jsonLength;
    if (binHeader + 8 > bytes.length) return [];
    const binLength = view.getUint32(binHeader, true);
    if (
        view.getUint32(binHeader + 4, true) !== GLB_BINARY_CHUNK ||
        binHeader + 8 + binLength > bytes.length
    )
        return [];
    const rawJson = glbJsonText(
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    );
    if (rawJson === undefined) return [];
    const jsonText = rawJson.replace(/[\0 ]+$/g, "");
    let document: JsonObject | undefined;
    try {
        document = asObject(JSON.parse(jsonText));
    } catch {
        return [];
    }
    if (!document) return [];
    const bin = bytes.subarray(binHeader + 8, binHeader + 8 + binLength);
    const bufferViews = Array.isArray(document.bufferViews)
        ? document.bufferViews
        : [];
    const images = Array.isArray(document.images) ? document.images : [];
    const result: {
        readonly member: string;
        readonly name?: string;
        readonly bytes: Uint8Array;
    }[] = [];
    for (let index = 0; index < images.length; index++) {
        const image = asObject(images[index]);
        const viewIndex = image ? asIndex(image.bufferView) : undefined;
        if (viewIndex === undefined) continue;
        const bufferView = asObject(bufferViews[viewIndex]);
        if (!bufferView) continue;
        if (asIndex(bufferView.buffer) !== 0) continue;
        const byteOffset = asIndex(bufferView.byteOffset) ?? 0;
        const byteLength = asIndex(bufferView.byteLength);
        if (byteLength === undefined || byteOffset + byteLength > bin.length)
            continue;
        const imageName = image ? asString(image.name) : undefined;
        result.push({
            member: `${GLB_IMAGE_MEMBER_PREFIX}${index}`,
            ...(imageName === undefined ? {} : { name: imageName }),
            bytes: bin.subarray(byteOffset, byteOffset + byteLength),
        });
    }
    return result;
}

/** Extracts one GLB embedded image by its `glb-image:<index>` member key. */
export function glbEmbeddedImage(
    bytes: Uint8Array,
    member: string,
    url: string,
): Uint8Array {
    const found = glbEmbeddedImages(bytes).find(
        (candidate) => candidate.member === member,
    );
    if (!found) throw new Error(`No embedded image '${member}' in ${url}.`);
    return found.bytes;
}

/** The JSON document in glTF/GLB bytes, or undefined for unparseable input. */
export function gltfDocumentFromBytes(
    bytes: Uint8Array,
): JsonObject | undefined {
    const buffer = Buffer.from(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
    );
    const text = glbJsonText(buffer) ?? buffer.toString("utf8");
    try {
        return asObject(JSON.parse(text));
    } catch {
        return undefined;
    }
}

/** The first non-data buffer/image URI, unresolved by the pin for raw input. */
export function externalGltfResourceUri(bytes: Uint8Array): string | undefined {
    return externalGltfResourceUris(bytes)[0];
}

/** Every buffer and image URI a glTF document fetches beside itself. */
function externalGltfResourceUris(bytes: Uint8Array): string[] {
    const document = gltfDocumentFromBytes(bytes);
    if (!document) return [];
    return [...asRecords(document.buffers), ...asRecords(document.images)]
        .map((resource) => asString(resource.uri))
        .filter(
            (uri): uri is string =>
                uri !== undefined && !uri.startsWith("data:"),
        );
}

/** Reads a .glb's JSON chunk. Returns nothing for anything else. */
export function glbDocument(path: string): JsonObject | undefined {
    let bytes: Buffer;
    try {
        bytes = readFileSync(path);
    } catch {
        return undefined;
    }
    const text = glbJsonText(bytes);
    if (text === undefined) return undefined;
    try {
        return JSON.parse(text) as JsonObject;
    } catch {
        return undefined;
    }
}

/**
 * The throwing form: the JSON chunk of a GLB the caller requires to be one.
 *
 * Beyond throwing where `glbDocument` returns `undefined`, this checks the
 * first chunk's type and trims trailing NUL/space padding — the extra care an
 * input error message has to be right about.
 */
export function parseGlbJson(path: string): JsonRecord {
    const bytes = readFileSync(path);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) !== GLB_MAGIC) {
        throw new Error(`${path} is not a GLB file.`);
    }
    const jsonLength = view.getUint32(12, true);
    if (view.getUint32(16, true) !== GLB_JSON_CHUNK) {
        throw new Error(`${path} has no JSON first chunk.`);
    }
    const text = new TextDecoder()
        .decode(bytes.subarray(20, 20 + jsonLength))
        .replace(/[\0 ]+$/g, "");
    const parsed: unknown = JSON.parse(text);
    const record = asObject(parsed);
    if (!record) throw new Error(`${path} GLB JSON root is not an object.`);
    return record;
}

/**
 * Whether a document declares punctual lights (`KHR_lights_punctual`): the
 * only entities a glTF load appends beside its synthetic root.
 */
export function declaresPunctualLights(document: JsonRecord): boolean {
    const lights = asObject(
        asObject(document.extensions)?.["KHR_lights_punctual"],
    )?.lights;
    return Array.isArray(lights) && lights.length > 0;
}

/**
 * The `KHR_materials_variants` names a document declares, in the index order
 * its primitives' `mappings` refer to.
 */
export function gltfVariantNames(document: JsonRecord): string[] {
    return asRecords(
        asObject(asObject(document.extensions)?.["KHR_materials_variants"])
            ?.variants,
    ).map((variant) => asString(variant.name) ?? "");
}

/**
 * The index a scene's `selectVariant` name resolves to, or undefined when the
 * scene selected nothing. A name the document does not declare throws here,
 * once, rather than degrading to "no selection" in one consumer and refusing
 * in another.
 */
export function selectedVariantIndex(
    document: JsonRecord,
    selectedVariantName: string | undefined,
    assetName: string,
): number | undefined {
    if (selectedVariantName === undefined) return undefined;
    const names = gltfVariantNames(document);
    const index = names.indexOf(selectedVariantName);
    if (index < 0) {
        throw new Error(
            `${assetName}: selectVariant names '${selectedVariantName}', ` +
                `which the asset does not declare (${
                    names.join(", ") || "no variants"
                }).`,
        );
    }
    return index;
}

/**
 * The material a primitive draws with once a variant is selected, which is the
 * pin's `loadVariantMaterials` mapping walk and `selectVariant`'s
 * reassignment composed: `selectVariant` restores every original and then
 * assigns every entry the chosen variant maps, in order, so the last mapping
 * naming that variant wins and a primitive it does not map keeps
 * `primitive.material`. With no selection nothing is reassigned at all,
 * which is why an asset carrying the extension renders identically to one
 * without it until a scene selects.
 */
export function variantMaterialIndex(
    primitive: JsonRecord,
    selectedVariant: number | undefined,
): number | undefined {
    const own = asIndex(primitive.material);
    if (selectedVariant === undefined) return own;
    let mapped = own;
    for (const mapping of asRecords(
        asObject(asObject(primitive.extensions)?.["KHR_materials_variants"])
            ?.mappings,
    )) {
        const variants = Array.isArray(mapping.variants)
            ? mapping.variants
            : [];
        if (variants.some((index) => asIndex(index) === selectedVariant)) {
            mapped = asIndex(mapping.material) ?? mapped;
        }
    }
    return mapped;
}
