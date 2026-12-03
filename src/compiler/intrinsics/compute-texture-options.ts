import type ts from "typescript";
import type { DataType } from "../data-types.js";
import type { Value } from "../types.js";
import type { ComputeTextureIntrinsicContext } from "./compute-texture.js";
import { stringLiteral } from "../../cpp-literals.js";

import {
    retainedOptions,
    emitPresentOption,
    emitScalarOption,
    type RetainedOption as Member,
} from "./retained-options.js";

/**
 * `ComputeStorageTextureOptions`' fields by option name, which every
 * reader shares: each one's native member (`descriptor.` ones on the
 * texture descriptor) and form; the sampler's string modes and its
 * anisotropy; the options a call must pass.
 */
export const COMPUTE_TEXTURE_OPTIONS = {
    required: ["width", "viewDimension", "format"] as readonly string[],
    numbers: new Map([
        ["width", "width"],
        ["height", "height"],
        ["depthOrArrayLayers", "depth"],
    ]) as ReadonlyMap<string, string>,
    flags: new Map([
        ["mipMaps", "mip_maps"],
        ["sampled", "sampled"],
        ["invertY", "invert_y"],
    ]) as ReadonlyMap<string, string>,
    strings: new Map([
        ["format", "descriptor.format"],
        ["viewDimension", "descriptor.dimension"],
        ["label", "descriptor.label"],
    ]) as ReadonlyMap<string, string>,
    samplerModes: new Map([
        ["addressModeU", "address_u"],
        ["addressModeV", "address_v"],
        ["addressModeW", "address_w"],
        ["minFilter", "min_filter"],
        ["magFilter", "mag_filter"],
        ["mipmapFilter", "mip_filter"],
    ]) as ReadonlyMap<string, string>,
    samplerModeCpp: (options: string, mode: string, value: string) =>
        `${options}.descriptor.sampler.${mode} = ${value};`,
    anisotropyCpp: (options: string, value: string) =>
        `${options}.descriptor.sampler.anisotropy = bbl::pal::compute_sampler_anisotropy(${value});`,
    /** An access string appended (`access` takes a string or a list of them). */
    accessCpp: (options: string, access: string) =>
        `${options}.descriptor.accesses.push_back(${access});`,
    accessSuppliedCpp: (options: string) =>
        `${options}.access_supplied = true;`,
    requiredRefusal: (name: string) =>
        `Compute texture options require ${name}.`,
    optionRefusal: (name: string) =>
        `Unrepresented compute texture option: ${name}.`,
    samplerRefusal: (name: string) =>
        `Unrepresented compute sampler option: ${name}.`,
};

/** A retained options bag keeps absent fields absent until the source factory applies defaults. */
export function compileRetainedComputeTextureOptions(
    context: ComputeTextureIntrinsicContext,
    expression: ts.Expression,
): string {
    const target = context.allocateTemporaryCppName("compute_texture_options");
    context.emit(`bbl::ComputeStorageTextureOptions ${target};`);
    const members = (value: Value): Member[] =>
        retainedOptions(context, value, expression);
    const present = (member: Member, emit: (value: Member) => void): void =>
        emitPresentOption(context, member, emit);
    const scalar = (
        member: Member,
        kind: "number" | "boolean" | "string",
        destination: string,
    ): void => emitScalarOption(context, member, kind, destination, expression);
    const emitSampler = (member: Member): void => {
        const value: Value =
            member.value?.kind === "record"
                ? member.value
                : {
                      kind: "data",
                      cpp: member.cpp,
                      ...(member.type ? { dataType: member.type } : {}),
                  };
        for (const entry of members(value))
            present(entry, (field) => {
                const mode = COMPUTE_TEXTURE_OPTIONS.samplerModes.get(
                    field.name,
                );
                if (mode)
                    scalar(
                        field,
                        "string",
                        `${target}.descriptor.sampler.${mode}`,
                    );
                else if (
                    field.name === "maxAnisotropy" &&
                    field.type?.kind === "number"
                )
                    context.emit({
                        kind: "expression",
                        code: COMPUTE_TEXTURE_OPTIONS.anisotropyCpp(
                            target,
                            field.cpp,
                        ),
                    });
                else
                    context.emit({
                        kind: "control",
                        code: `throw std::runtime_error(${stringLiteral(COMPUTE_TEXTURE_OPTIONS.samplerRefusal(field.name))});`,
                        transfer: "throw",
                    });
            });
    };
    const emitAccess = (member: Member): void => {
        const append = (type: DataType, cpp: string): string => {
            if (type.kind === "string" || type.kind === "enum")
                return COMPUTE_TEXTURE_OPTIONS.accessCpp(
                    target,
                    type.kind === "enum"
                        ? context.dataTypes.enumToStringCpp(
                              type,
                              cpp,
                              expression,
                          )
                        : cpp,
                );
            if (type.kind === "vector")
                return `for (const auto& access : ${cpp}) { ${append(type.element, "access")} }`;
            return context.fail(
                expression,
                "Compute texture access requires a string or string array.",
            );
        };
        if (!member.type)
            context.fail(
                expression,
                "Compute texture access requires a represented value.",
            );
        if (member.type.kind === "union")
            context.emit({
                kind: "expression",
                code: `std::visit([&](const auto& accesses) { ${member.type.members.map((type, index) => `${index ? "else " : ""}if constexpr (std::is_same_v<std::decay_t<decltype(accesses)>, ${context.dataTypes.cppType(type)}>) { ${append(type, "accesses")} }`).join(" ")} }, ${member.cpp});`,
            });
        else context.emit(append(member.type, member.cpp));
        context.emit({
            kind: "expression",
            code: COMPUTE_TEXTURE_OPTIONS.accessSuppliedCpp(target),
        });
    };
    const fields = members(context.compileValue(expression));
    for (const key of COMPUTE_TEXTURE_OPTIONS.required)
        if (!fields.some((field) => field.name === key))
            context.fail(
                expression,
                COMPUTE_TEXTURE_OPTIONS.requiredRefusal(key),
            );
    for (const entry of fields)
        present(entry, (field) => {
            const number = COMPUTE_TEXTURE_OPTIONS.numbers.get(field.name);
            const flag = COMPUTE_TEXTURE_OPTIONS.flags.get(field.name);
            const text = COMPUTE_TEXTURE_OPTIONS.strings.get(field.name);
            if (number) scalar(field, "number", `${target}.${number}`);
            else if (flag) scalar(field, "boolean", `${target}.${flag}`);
            else if (text) scalar(field, "string", `${target}.${text}`);
            else if (field.name === "sampler") emitSampler(field);
            else if (field.name === "access") emitAccess(field);
            else
                context.fail(
                    expression,
                    COMPUTE_TEXTURE_OPTIONS.optionRefusal(field.name),
                );
        });
    return target;
}
