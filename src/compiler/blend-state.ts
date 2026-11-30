import type ts from "typescript";
import { blendFactorByPin } from "../lowering/pinned-blend-table.js";
import type { LoweringServices } from "./lowering-services.js";
import {
    validateObjectProperties,
    type ObjectValidationContext,
} from "./option-helpers.js";
import { staticTableOption, type TableOption } from "./table-options.js";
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

export interface BlendStateContext
    extends
        ObjectValidationContext,
        Pick<
            LoweringServices,
            "expectObjectLiteral" | "objectProperty" | "compileStringLiteral"
        > {}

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

/**
 * A descriptor's `GPUBlendState`: its color and alpha components replace
 * both defaults (`blendStateOf`).
 */
export function compileBlendState(
    context: BlendStateContext,
    expression: ts.Expression,
): CompiledBlendState {
    const object = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        object,
        ["color", "alpha"],
        "A blend state requires color and alpha components.",
    );
    return blendStateOf(
        (side) => {
            const value = context.objectProperty(object, side);
            if (!value) context.fail(object, `A blend state requires ${side}.`);
            const literal = context.expectObjectLiteral(value);
            validateObjectProperties(
                context,
                literal,
                ["operation", "srcFactor", "dstFactor"],
                "Blend components accept operation, srcFactor and dstFactor.",
            );
            const text = (
                name: keyof BlendComponentLiterals,
                option: TableOption,
            ) => {
                const field = context.objectProperty(literal, name);
                return field && staticTableOption(context, option, field);
            };
            return {
                operation: text("operation", blendOperation),
                srcFactor: text("srcFactor", blendFactor),
                dstFactor: text("dstFactor", blendFactor),
            };
        },
        (message) => context.fail(object, message),
    );
}
