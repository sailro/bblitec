// A mesh's private primitive state (`mesh._topology`, `_primitive`,
// `_primitiveFeatures`), which both pipelines store into its record.
import type { TableOption } from "./table-options.js";
import { stringLiteral } from "../cpp-literals.js";

/** Each private primitive member a program stores and the mesh record's field. */
export const MESH_PRIMITIVE_RECORD_FIELDS: Readonly<Record<string, string>> = {
    _topology: "topology_index",
    _primitiveFeatures: "primitive_features",
    _primitive: "primitive_override",
};

/**
 * A mesh's primitive state fields: the topology's native name, and the
 * cull and front-face flags (`cullMode: "none"` disables culling,
 * `frontFace: "cw"` flips the winding). Only uint32 strip indices exist.
 * Each with its `bbl::MeshPrimitiveState` field, none for the strip format.
 */
export const MESH_PRIMITIVE_OPTIONS: Readonly<
    Record<string, TableOption & { readonly field?: string }>
> = {
    topology: {
        table: {
            "triangle-list": "bbl::MeshTopology::triangles",
            "point-list": "bbl::MeshTopology::points",
            "line-list": "bbl::MeshTopology::lines",
            "line-strip": "bbl::MeshTopology::line_strip",
        },
        refusal: (topology) => `Unrepresented mesh topology '${topology}'.`,
        name: "mesh topology",
        label: "topology",
        field: "topology",
    },
    cullMode: {
        table: { none: "true", back: "false" },
        refusal: "Unrepresented mesh primitive field or value.",
        name: "mesh cull mode",
        label: "cull_mode",
        field: "cull_none",
    },
    frontFace: {
        table: { cw: "true", ccw: "false" },
        refusal: "Unrepresented mesh primitive field or value.",
        name: "mesh front face",
        label: "front_face",
        field: "clockwise_front_face",
    },
    stripIndexFormat: {
        table: { uint32: "" },
        refusal: "Unrepresented mesh primitive field or value.",
        name: "mesh strip index format",
        label: "strip_index_format",
    },
};

/** Why a `_primitiveFeatures` store other than the pin's primitive cache bits refuses. */
export const MESH_PRIMITIVE_FEATURES_REFUSAL =
    "Mesh primitive features require static primitive cache bits or undefined; arbitrary shader-feature masks are not represented.";

/**
 * Whether a `_primitiveFeatures` value native pipeline state represents:
 * undefined, or only the pin's primitive cache bits (gltf-feature-primitive
 * owns winding, topology and uint32-strip in bits 11-15; lower bits select
 * shader inputs, which need their own resource and variant admission).
 */
export function representedPrimitiveFeatures(value: unknown): boolean {
    return (
        value === undefined ||
        (typeof value === "number" &&
            Number.isInteger(value) &&
            value >= 0 &&
            value <= 0xf800 &&
            (value & ~0xf800) === 0)
    );
}

/**
 * A primitive state held as a value at run time, as the native
 * `std::optional<bbl::MeshPrimitiveState>`: none for null or undefined;
 * else each member of `MESH_PRIMITIVE_OPTIONS` present selected by its
 * string, a TypeError for another string.
 */
export function meshPrimitiveStateFromValueCpp(value: string): string {
    const members = Object.entries(MESH_PRIMITIVE_OPTIONS).map(
        ([name, option]) => {
            const choices = Object.entries(option.table)
                .map(
                    ([key, cpp]) =>
                        `if (key == ${stringLiteral(key)}) { ${option.field ? `result.${option.field} = ${cpp};` : ""} } else`,
                )
                .join(" ");
            return `{ bbl::ir::PropertyCache cache; const bbl::ir::Value member = bbl::ir::get(state, ${stringLiteral(name)}, cache); if (!member.is<bbl::ir::Undefined>()) { const std::string key = bbl::ir::to_string(member); ${choices} throw bbl::js::NamedError("TypeError", "Unrepresented ${option.name} '" + key + "'"); } }`;
        },
    );
    return `[](const bbl::ir::Value& state) -> std::optional<bbl::MeshPrimitiveState> { if (bbl::ir::is_nullish(state)) return std::nullopt; bbl::MeshPrimitiveState result; ${members.join(" ")} return result; }(${value})`;
}
