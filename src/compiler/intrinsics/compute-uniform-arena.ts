/** The native spellings of a uniform arena's operations, which the entry compiler and the IR share. */
export const COMPUTE_UNIFORM_ARENA = {
    features: [
        "compute:task",
        "compute:uniform-buffer",
        "compute:uniform-arena",
    ] as const,
    createCpp: (task: string, length: string, count: string, label: string) =>
        `bbl::create_compute_uniform_arena(${task}, ${length}, ${count}, ${label})`,
    slotOffsetCpp: (arena: string, slot: string) =>
        `bbl::compute_uniform_slot_offset(${arena}, ${slot})`,
};
