import { blendFactorByPin } from "../lowering/pinned-blend-table.js";
import { type TableOption } from "./table-options.js";
import type { CompiledBlendState } from "./types.js";

const blendFactor: TableOption = {
    table: blendFactorByPin,
    refusal: (factor) =>
        `Pinned blend uses factor '${factor}', which this runtime has no enumerator for.`,
    name: "blend factor",
    label: "blend_factor",
};

const blendOperation: TableOption = {
    table: { add: "add" },
    refusal: "A blend state supports the add operation only.",
    name: "blend operation",
    label: "blend_operation",
};


/** One `GPUBlendComponent` as generation knows it: its pinned literals. */
export interface BlendComponentLiterals {
    readonly operation?: string | undefined;
    readonly srcFactor?: string | undefined;
    readonly dstFactor?: string | undefined;
}

/**
 * A `GPUBlendState` from its components' literals: the color and alpha
 * factors, a component's own defaults being `one`, `zero` and `add`;
 * a literal the runtime has no enumerator for refuses.
 */
export function blendStateOf(
    component: (side: "color" | "alpha") => BlendComponentLiterals,
    fail: (message: string) => never,
): CompiledBlendState {
    const literal = (option: TableOption, key: string): string =>
        Object.prototype.hasOwnProperty.call(option.table, key)
            ? key
            : fail(
                  typeof option.refusal === "string"
                      ? option.refusal
                      : option.refusal(key),
              );
    const factors = (side: "color" | "alpha"): [string, string] => {
        const { operation, srcFactor, dstFactor } = component(side);
        if (operation !== undefined) literal(blendOperation, operation);
        return [
            srcFactor === undefined ? "one" : literal(blendFactor, srcFactor),
            dstFactor === undefined ? "zero" : literal(blendFactor, dstFactor),
        ];
    };
    return [...factors("color"), ...factors("alpha")];
}

