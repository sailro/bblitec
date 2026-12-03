import type ts from "typescript";
import type { Value } from "../types.js";
import { argumentAt } from "../syntax.js";
import { stringLiteral } from "../../cpp-literals.js";
import {
    retainedOptions,
    emitPresentOption,
    emitScalarOption,
    type RetainedOption,
} from "./retained-options.js";
import type { UniformBufferIntrinsicContext } from "./uniform-buffer.js";

/**
 * A compute binding set (`createComputeBindingSet(shader, resources)`),
 * which the entry compiler and the IR share: each resource by the engine
 * object it is -- a buffer as its whole range, a texture, sampler or
 * storage texture as itself -- or a buffer range record of its buffer,
 * offset and size; its spellings and refusals.
 */
export const COMPUTE_BINDING_SET = {
    feature: "compute:bindings" as const,
    bufferKinds: ["uniform-buffer", "storage-buffer"] as readonly string[],
    resourceKinds: [
        "compute-texture-resource",
        "compute-sampler",
        "compute-storage-texture",
    ] as readonly string[],
    rangeFields: ["offset", "size"] as readonly string[],
    bufferReferenceCpp: (buffer: string) =>
        `bbl::compute_buffer_reference(${buffer})`,
    wholeBufferCpp: (buffer: string) =>
        `bbl::ComputeBufferRange{bbl::compute_buffer_reference(${buffer}), {}, {}}`,
    /** A resource's slot, emptied before it is assigned: own-property presence is independent of an undefined value. */
    slotCpp: (resources: string, name: string) =>
        `${resources}[${stringLiteral(name)}]`,
    emptyCpp: "std::monostate{}",
    createCpp: (shader: string, resources: string) =>
        `bbl::create_compute_binding_set(${shader}, ${resources})`,
    disposeCpp: (bindings: string) =>
        `bbl::dispose_compute_binding_set(${bindings})`,
    nestedRefusal: "Nested compute buffer wrappers are not supported.",
    rangeFieldRefusal: (name: string) =>
        `Unrepresented compute buffer range field ${name}.`,
    resourceRefusal: (name: string) =>
        `Unrepresented compute binding resource ${name}.`,
    presenceRefusal:
        "Compute binding resource records require known own-property presence.",
};

export function compileComputeBindingsIntrinsic(
    context: UniformBufferIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (
        name !== "createComputeBindingSet" &&
        name !== "disposeComputeBindingSet"
    )
        return undefined;
    context.reachFeature(COMPUTE_BINDING_SET.feature, call);
    if (name === "disposeComputeBindingSet") {
        context.expectArgumentCount(call, 1, 1);
        const bindings = context.compileValue(argumentAt(call, 0));
        context.expectKind(bindings, "compute-binding-set", call);
        return {
            kind: "void",
            cpp: COMPUTE_BINDING_SET.disposeCpp(bindings.cpp),
        };
    }
    context.expectArgumentCount(call, 2, 2);
    const shaderValue = context.compileValue(argumentAt(call, 0));
    context.expectKind(shaderValue, "compute-shader", call);
    const shader = context.bindings.pinValueToTemporary(
        shaderValue,
        "binding_shader",
        call,
    );
    const site = argumentAt(call, 1),
        fields = retainedOptions(context, context.compileValue(site), site);
    const resources = context.allocateTemporaryCppName("compute_resources");
    context.emit(`bbl::ComputeBindingResources ${resources};`);
    function assign(member: RetainedOption, destination: string): void {
        const kind =
            member.type?.kind === "handle"
                ? member.type.handle
                : member.value?.kind;
        if (kind && COMPUTE_BINDING_SET.bufferKinds.includes(kind)) {
            context.emit({
                kind: "expression",
                code: `${destination} = ${COMPUTE_BINDING_SET.wholeBufferCpp(member.cpp)};`,
            });
            return;
        }
        if (kind && COMPUTE_BINDING_SET.resourceKinds.includes(kind)) {
            context.emit({
                kind: "expression",
                code: `${destination} = ${member.cpp};`,
            });
            return;
        }
        if (member.type?.kind === "struct" || member.value?.kind === "record") {
            const value: Value = member.value ?? {
                kind: "data",
                cpp: member.cpp,
                dataType: member.type!,
            };
            const range = context.allocateTemporaryCppName("compute_range");
            context.emit(`bbl::ComputeBufferRange ${range};`);
            for (const field of retainedOptions(context, value, site))
                emitPresentOption(context, field, (part) => {
                    if (part.name === "buffer") {
                        const type =
                            part.type?.kind === "handle"
                                ? part.type.handle
                                : part.value?.kind;
                        if (
                            type &&
                            COMPUTE_BINDING_SET.bufferKinds.includes(type)
                        )
                            context.emit({
                                kind: "expression",
                                code: `${range}.buffer = ${COMPUTE_BINDING_SET.bufferReferenceCpp(part.cpp)};`,
                            });
                        else if (
                            part.type?.kind === "struct" ||
                            part.value?.kind === "record"
                        )
                            context.fail(
                                site,
                                COMPUTE_BINDING_SET.nestedRefusal,
                            );
                    } else if (
                        COMPUTE_BINDING_SET.rangeFields.includes(part.name)
                    ) {
                        emitScalarOption(
                            context,
                            part,
                            "number",
                            `${range}.${part.name}`,
                            site,
                        );
                    } else
                        context.fail(
                            site,
                            COMPUTE_BINDING_SET.rangeFieldRefusal(part.name),
                        );
                });
            context.emit({
                kind: "expression",
                code: `${destination} = ${range};`,
            });
            return;
        }
        if (
            ["void", "json-null", "number", "string", "boolean"].includes(
                member.value?.kind ?? member.type?.kind ?? "",
            )
        )
            return;
        context.fail(site, COMPUTE_BINDING_SET.resourceRefusal(member.name));
    }
    for (const field of fields) {
        if (field.optionalProperty)
            context.fail(site, COMPUTE_BINDING_SET.presenceRefusal);
        const destination = COMPUTE_BINDING_SET.slotCpp(resources, field.name);
        context.emit({
            kind: "expression",
            code: `${destination} = ${COMPUTE_BINDING_SET.emptyCpp};`,
        });
        emitPresentOption(context, field, (member) =>
            assign(member, destination),
        );
    }
    return {
        kind: "compute-binding-set",
        dataType: { kind: "handle", handle: "compute-binding-set" },
        cpp: COMPUTE_BINDING_SET.createCpp(shader.cpp, resources),
        ...(shader.engineCpp ? { engineCpp: shader.engineCpp } : {}),
    };
}
