import type ts from "typescript";
import type { DataType } from "./data-types.js";
import type { LoweringServices } from "./lowering-services.js";
import type { Value } from "./types.js";

/** What the native slot holds: the pin's `(now: number) => void`. */
const SLOT_CPP = "bbl::js::Callback<void(double)>";

type RenderFunctionContext = Pick<
    LoweringServices,
    "dataLowerer" | "dataTypes" | "fail" | "emit" | "allocateTemporaryCppName"
>;

/**
 * `engine._renderFn` as the program types it, which must be the pin's
 * `((now: number) => void) | null`: the frame `startEngine` schedules
 * (`Engine::render_function`, which the frame conductor arms from).
 */
function renderFunctionType(
    context: RenderFunctionContext,
    access: ts.Expression,
): DataType {
    const mapped = context.dataLowerer.dataTypeAt(access);
    if (
        mapped?.kind !== "function" ||
        context.dataTypes.cppType(mapped) !== SLOT_CPP
    )
        return context.fail(
            access,
            "engine._renderFn holds the engine's (now: number) => void frame function.",
        );
    return mapped;
}

/** `engine._renderFn`: empty before `startEngine` and after `stopEngine`. */
export function readEngineRenderFunction(
    context: RenderFunctionContext,
    engine: Value,
    access: ts.PropertyAccessExpression,
): Value {
    return {
        ...context.dataLowerer.leafValue(
            `bbl::engine_render_function(${engine.cpp})`,
            renderFunctionType(context, access),
        ),
        impure: true,
    };
}
