/**
 * A compute dispatch's operations, which the entry compiler and the IR
 * share: its features, its size's dimensions (x required), its options
 * (a size record and `enabled`), and its spellings and refusals.
 */
export const COMPUTE_DISPATCH = {
    features: [
        "compute:dispatch",
        "compute:shader",
        "compute:bindings",
    ] as const,
    dimensions: ["x", "y", "z"] as readonly string[],
    sizeRefusal: "Compute dispatch size requires a present x dimension.",
    dimensionRefusal: (name: string) =>
        `Unrepresented compute dimension ${name}.`,
    optionsRefusal: "Compute dispatch options require a present size record.",
    optionRefusal: (name: string) =>
        `Unrepresented compute dispatch option ${name}.`,
    createCpp: (shader: string, bindings: string, options: string) =>
        `bbl::create_compute_dispatch(${shader}, ${bindings}, ${options})`,
    setSizeCpp: (dispatch: string, size: string) =>
        `bbl::set_compute_dispatch_size(${dispatch}, ${size})`,
    dynamicOffsetCpp: (dispatch: string, binding: string, offset: string) =>
        `bbl::set_compute_dispatch_dynamic_offset(${dispatch}, ${binding}, ${offset})`,
};
