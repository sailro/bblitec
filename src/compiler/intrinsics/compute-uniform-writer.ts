import type ts from "typescript";
import type { Value } from "../types.js";
import { isTypedArrayType } from "../data-types.js";
import { argumentAt } from "../syntax.js";
import type { UniformBufferIntrinsicContext } from "./uniform-buffer.js";

/** The native spellings of a uniform writer's operations, which the entry compiler and the IR share. */
export const COMPUTE_UNIFORM_WRITER = {
    features: [
        "compute:task",
        "compute:uniform-buffer",
        "compute:uniform-arena",
        "compute:uniform-layout",
        "compute:uniform-writer",
    ] as const,
    createCpp: (arena: string, slot: string, layout: string) =>
        `bbl::create_compute_uniform_writer(${arena}, ${slot}, ${layout})`,
    /** A setter's write: `value` a number, or a numeric view (`numericViewCpp`) for a vector or matrix. */
    setCpp: (setter: string, writer: string, field: string, value: string) =>
        `bbl::set_compute_uniform_${setter}(${writer}, ${field}, ${value})`,
    numericViewCpp: (elements: string) =>
        `bbl::UniformNumericView(${elements})`,
};

const COMPUTE_UNIFORM_SETTERS: Readonly<Record<string, string>> = {
    setComputeUniformF32: "f32",
    setComputeUniformU32: "u32",
    setComputeUniformI32: "i32",
    setComputeUniformVector: "vector",
    setComputeUniformMatrix: "matrix",
};
export function compileComputeUniformWriterIntrinsic(
    context: UniformBufferIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    const setter = COMPUTE_UNIFORM_SETTERS[name];
    if (name !== "createComputeUniformWriter" && !setter) return undefined;
    context.expectArgumentCount(call, 3, 3);
    for (const feature of COMPUTE_UNIFORM_WRITER.features)
        context.reachFeature(feature, call);
    const owner = context.compileValue(argumentAt(call, 0));
    if (!setter) {
        context.expectKind(owner, "compute-uniform-arena", call);
        const slot = context.compileNumber(argumentAt(call, 1), "double"),
            layout = context.compileValue(argumentAt(call, 2));
        context.expectKind(layout, "compute-uniform-layout", call);
        return {
            kind: "compute-uniform-writer",
            dataType: { kind: "handle", handle: "compute-uniform-writer" },
            cpp: COMPUTE_UNIFORM_WRITER.createCpp(owner.cpp, slot, layout.cpp),
        };
    }
    context.expectKind(owner, "compute-uniform-writer", call);
    const field = context.compileValue(argumentAt(call, 1));
    context.expectKind(field, "string", call);
    const input = argumentAt(call, 2);
    let cpp: string;
    if (setter === "vector" || setter === "matrix") {
        const value = context.compileValue(input),
            type = value.dataType;
        if (
            !isTypedArrayType(type) &&
            !(type?.kind === "vector" && type.element.kind === "number") &&
            type?.kind !== "tuple"
        )
            return context.fail(
                input,
                "Uniform vector and matrix setters require retained numeric arrays.",
            );
        const retained = context.bindings.pinValueToTemporary(
            value,
            "uniform_elements",
            input,
        );
        cpp = COMPUTE_UNIFORM_WRITER.numericViewCpp(retained.cpp);
    } else cpp = context.compileNumber(input, "float");
    return {
        kind: "void",
        cpp: COMPUTE_UNIFORM_WRITER.setCpp(setter, owner.cpp, field.cpp, cpp),
    };
}
