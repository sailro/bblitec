import type { LoweringContext } from "./context.js";
import { lowerMat4InvertCpp } from "./pinned-function-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";

/** The shared pinned inverse of a column-major matrix; nullopt when singular. */
export function pinnedMat4InvertHeader(context: LoweringContext): string {
    return pinnedHeader(
        ["<array>", "<cmath>", "<optional>"],
        lowerMat4InvertCpp(context, {
            inline: true,
            cppName: "mat4_invert_storage",
        }),
        { compactPragma: true },
    );
}
