import type { LoweringServices } from "./lowering-services.js";
/** Public node inputs retain their source slot; graphs alone are deduplicated. */
import ts from "typescript";
import { type DataType } from "./data-types.js";
import type { Value } from "./types.js";

/** The feature a node material's public inputs reach. */
export const NODE_INPUTS_FEATURE = "material:node-inputs";

/** `material.inputs`: its public inputs by name, a fresh map of their handles. */
export function nodeMaterialInputsCpp(
    engine: string,
    material: string,
): string {
    return `bbl::node_material_inputs(${engine}, ${material})`;
}

/** `input.texture = texture` on a texture2d node input; it yields the texture. */
export function setNodeInputTextureCpp(input: string, texture: string): string {
    return `bbl::set_node_input_texture(${input}, ${texture})`;
}

/** `input.value = number` on a scalar node input; it yields the number. */
export function setNodeInputScalarCpp(input: string, value: string): string {
    return `bbl::set_node_input_scalar(${input}, ${value})`;
}

/** Why a node input store refuses: a computed one, or one after scene registration. */
export const NODE_INPUT_REFUSALS = {
    computed:
        "Node inputs support direct texture or scalar value assignment only; computed mutation is not represented.",
    order: "Node input texture changes require setup before scene registration; captured bind-group replacement is not represented.",
} as const;

const textureType: DataType = {
    kind: "optional",
    inner: { kind: "handle", handle: "texture" },
};

export interface NodeInputContext extends Pick<
    LoweringServices,
    | "checker"
    | "unwrap"
    | "compileValue"
    | "bindings"
    | "allocateTemporaryCppName"
    | "emit"
    | "dataLowerer"
    | "fail"
    | "reachFeature"
    | "reachJsData"
    | "admissions"
    | "libraryGlobal"
> {}

export function readNodeInputProperty(
    context: NodeInputContext,
    owner: Value,
    name: string,
    site: ts.Node,
): Value | undefined {
    if (owner.kind === "material" && name === "inputs") {
        context.reachFeature(NODE_INPUTS_FEATURE, site);
        context.reachJsData();
        return {
            kind: "data",
            cpp: nodeMaterialInputsCpp(owner.engineCpp ?? "", owner.cpp),
            dataType: {
                kind: "map",
                key: { kind: "string" },
                value: { kind: "handle", handle: "node-input" },
            },
            freshData: true,
        };
    }
    if (owner.kind !== "node-input") return undefined;
    context.reachFeature(NODE_INPUTS_FEATURE, site);
    context.reachJsData();
    if (name === "texture")
        return {
            kind: "data",
            cpp: `bbl::node_input_texture(${owner.cpp})`,
            dataType: textureType,
            freshData: true,
        };
    if (name === "type")
        return {
            kind: "string",
            cpp: `bbl::node_input_type(${owner.cpp})`,
            dataType: { kind: "string" },
            freshData: true,
        };
    context.fail(
        site,
        `Node input '${name}' reads require numeric value projection that is not represented; type and texture reads are supported.`,
    );
}
