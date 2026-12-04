
/** One immutable entry, its absence, or the proof that generation lacks. */
export type ShaderSideTableFact =
    | { readonly value: unknown }
    | { readonly absent: true }
    | { readonly refusal: string };












