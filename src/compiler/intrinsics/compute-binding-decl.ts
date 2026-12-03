import type ts from "typescript";
import type { Value } from "../types.js";
import { argumentAt } from "../syntax.js";
import {
    computeBindingFactories,
    computeBindingOptionFields,
} from "../../lowering/compute-binding-decl-lowerer.js";
import {
    retainedOptions,
    emitPresentOption,
    emitScalarOption,
} from "./retained-options.js";
import type { UniformBufferIntrinsicContext } from "./uniform-buffer.js";

/**
 * A compute binding declaration (`computeTextureBinding(name, options)`),
 * which the entry compiler and the IR share: its factories by name, its
 * options' native members and forms, its required options and refusals.
 */
export const COMPUTE_BINDING_DECL = {
    feature: "compute:binding-decl" as const,
    /** The pinned factory's native function, for a public factory name. */
    factory: (name: string): string | undefined =>
        name.startsWith("_") || !Object.hasOwn(computeBindingFactories, name)
            ? undefined
            : computeBindingFactories[name]!.cpp,
    /** An option's native member and its form, by name. */
    option: (
        name: string,
    ):
        | {
              readonly cpp: string;
              readonly form: "number" | "boolean" | "string";
          }
        | undefined => {
        if (!Object.hasOwn(computeBindingOptionFields, name)) return undefined;
        const field = computeBindingOptionFields[name]!;
        return {
            cpp: field.cpp,
            form:
                field.type === "scalar"
                    ? "number"
                    : field.type === "bool"
                      ? "boolean"
                      : "string",
        };
    },
    required: ["group", "binding"] as const,
    requiredRefusal: (key: string) =>
        `Compute binding options require a present numeric ${key}.`,
    unrepresented: (name: string) =>
        `Unrepresented compute binding option ${name}.`,
    callCpp: (factory: string, label: string, options: string) =>
        `bbl::${factory}(${label}, ${options})`,
};

export function compileComputeBindingDeclIntrinsic(
    context: UniformBufferIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    const factory = COMPUTE_BINDING_DECL.factory(name);
    if (!factory) return undefined;
    context.expectArgumentCount(call, 2, 2);
    context.reachFeature(COMPUTE_BINDING_DECL.feature, call);
    const label = context.compileValue(argumentAt(call, 0));
    context.expectKind(label, "string", call);
    const labelCpp = context.allocateTemporaryCppName("binding_name");
    context.emit({
        kind: "declaration",
        type: "const std::string",
        name: labelCpp,
        initializer: label.cpp,
    });
    const optionsExpression = argumentAt(call, 1),
        value = context.compileValue(optionsExpression);
    const fields = retainedOptions(context, value, optionsExpression);
    for (const key of COMPUTE_BINDING_DECL.required)
        if (
            !fields.some(
                (field) =>
                    field.name === key &&
                    field.type?.kind === "number" &&
                    !field.present,
            )
        )
            context.fail(
                optionsExpression,
                COMPUTE_BINDING_DECL.requiredRefusal(key),
            );
    const options = context.allocateTemporaryCppName("binding_options");
    context.emit(`bbl::ComputeBindingOptions ${options};`);
    for (const field of fields)
        emitPresentOption(context, field, (member) => {
            const option = COMPUTE_BINDING_DECL.option(member.name);
            if (!option)
                return context.fail(
                    optionsExpression,
                    COMPUTE_BINDING_DECL.unrepresented(member.name),
                );
            emitScalarOption(
                context,
                member,
                option.form,
                `${options}.${option.cpp}`,
                optionsExpression,
            );
        });
    return {
        kind: "compute-binding-decl",
        dataType: { kind: "handle", handle: "compute-binding-decl" },
        cpp: COMPUTE_BINDING_DECL.callCpp(factory, labelCpp, options),
    };
}
