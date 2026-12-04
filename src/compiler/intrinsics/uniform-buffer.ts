import type { LoweringServices } from "../lowering-services.js";
import type { IntrinsicCallContext } from "./context.js";
import { type RetainedOptionsContext } from "./retained-options.js";

export interface UniformBufferIntrinsicContext
    extends
        IntrinsicCallContext,
        RetainedOptionsContext,
        Pick<LoweringServices, "allocateTemporaryCppName" | "compileNumber"> {}
