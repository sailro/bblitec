import type { LoweringServices } from "../lowering-services.js";

export type RetainedOptionsContext = Pick<
    LoweringServices,
    "fail" | "bindings" | "dataTypes" | "emit"
>;
