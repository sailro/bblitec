/** A compute one-shot's operations, which the entry compiler and the IR share. */
export const COMPUTE_ONE_SHOT = {
    feature: "compute:one-shot" as const,
    createCpp: (task: string) => `bbl::create_compute_one_shot(${task})`,
    disposeCpp: (oneShot: string) =>
        `bbl::dispose_compute_one_shot(${oneShot})`,
    /** A `js::PromiseVoid` of the armed run. */
    armCpp: (oneShot: string) => `bbl::arm_compute_one_shot(${oneShot})`,
};
