import type { LoweringServices } from "../lowering-services.js";

export type RetainedOptionsContext = Pick<
    LoweringServices,
    "fail" | "emit"
>;
