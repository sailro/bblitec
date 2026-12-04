/** The native spellings of a uniform writer's operations, which the entry compiler and the IR share. */
export const COMPUTE_UNIFORM_WRITER = {
    features: [
        "compute:task",
        "compute:uniform-buffer",
        "compute:uniform-arena",
        "compute:uniform-layout",
        "compute:uniform-writer",
    ] as const,
    createCpp: (arena: string, slot: string, layout: string) =>
        `bbl::create_compute_uniform_writer(${arena}, ${slot}, ${layout})`,
    /** A setter's write: `value` a number, or a numeric view (`numericViewCpp`) for a vector or matrix. */
    setCpp: (setter: string, writer: string, field: string, value: string) =>
        `bbl::set_compute_uniform_${setter}(${writer}, ${field}, ${value})`,
    numericViewCpp: (elements: string) =>
        `bbl::UniformNumericView(${elements})`,
};
