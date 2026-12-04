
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



