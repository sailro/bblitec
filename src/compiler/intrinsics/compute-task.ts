/** A compute task's operations, which the entry compiler and the IR share. */
export const COMPUTE_TASK = {
    feature: "compute:task" as const,
    executionFeature: "compute:task-execution" as const,
    realmRefusal: "Compute tasks require a realm-owned engine.",
    /** `label` the native label argument, or undefined for none. */
    createCpp: (engine: string, label: string | undefined) =>
        `bbl::create_compute_task(${engine}${label === undefined ? "" : `, ${label}`})`,
    membershipCpp: (add: boolean, task: string, dispatch: string) =>
        `bbl::${add ? "add_compute_dispatch" : "remove_compute_dispatch"}(${task}, ${dispatch})`,
    prepareCpp: (task: string) => `bbl::prepare_compute_task(${task})`,
    /** `tasks` a braced list or a vector of tasks. */
    submitCpp: (tasks: string) => `bbl::submit_compute_tasks(${tasks})`,
};
