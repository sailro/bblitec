import {
    blendFactorByPin,
    nativeBlendFactor,
} from "../lowering/pinned-blend-table.js";
import { type TableOption } from "./table-options.js";
import type { CompiledBlendState } from "./types.js";

const blendFactor: TableOption = {
    table: blendFactorByPin,
    refusal: (factor) =>
        `Pinned blend uses factor '${factor}', which this runtime has no enumerator for.`,
    name: "blend factor",
    label: "blend_factor",
};

/** The WebGPU blend operations, as this runtime's enumerators (`BlendOperation`). */
const nativeBlendOperations: Readonly<Record<string, string>> = {
    add: "add",
    subtract: "subtract",
    "reverse-subtract": "reverse_subtract",
    min: "min",
    max: "max",
};

const blendOperation: TableOption = {
    table: nativeBlendOperations,
    refusal: (operation) => `'${operation}' is no GPUBlendOperation.`,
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
 * A `GPUBlendState` from its components' literals, a component's own
 * defaults being `one`, `zero` and `add`; a literal the runtime has no
 * enumerator for refuses, as WebGPU does `min` and `max` of other factors
 * than `one`.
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
    const known = (side: "color" | "alpha"): CompiledBlendState["color"] => {
        const {
            operation = "add",
            srcFactor = "one",
            dstFactor = "zero",
        } = component(side);
        if (
            (operation === "min" || operation === "max") &&
            (srcFactor !== "one" || dstFactor !== "one")
        )
            fail(`The blend operation '${operation}' takes the factors 'one'.`);
        return {
            operation: literal(blendOperation, operation),
            srcFactor: literal(blendFactor, srcFactor),
            dstFactor: literal(blendFactor, dstFactor),
        };
    };
    return { color: known("color"), alpha: known("alpha") };
}

/** A blend state as this runtime's record. */
export function blendStateCpp({ color, alpha }: CompiledBlendState): string {
    return `BlendFactors{${[
        ...[color, alpha].flatMap(({ srcFactor, dstFactor }) =>
            [srcFactor, dstFactor].map(
                (factor) => `BlendFactor::${nativeBlendFactor(factor)}`,
            ),
        ),
        ...[color, alpha].map(
            ({ operation }) =>
                `BlendOperation::${nativeBlendOperations[operation]}`,
        ),
    ].join(", ")}}`;
}
