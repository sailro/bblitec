import ts from "typescript";
import type { LoweringServices } from "../lowering-services.js";
import type { Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import { argumentAt } from "../syntax.js";
import {
    compileStaticNumber,
    validateObjectProperties,
    type PositiveIntegerContext,
} from "../option-helpers.js";
import { stringLiteral } from "../../cpp-literals.js";
import {
    COMPUTE_TEXTURE_OPTIONS,
    compileRetainedComputeTextureOptions,
} from "./compute-texture-options.js";

/** A compute storage texture's operations, which the entry compiler and the IR share. */
export const COMPUTE_STORAGE_TEXTURE = {
    feature: "compute:storage-texture" as const,
    mipmapsFeature: "compute:texture-mipmaps" as const,
    realmRefusal: "Compute textures require a realm-owned engine.",
    /** A `js::Promise` of the texture; `options` a `bbl::ComputeStorageTextureOptions` rvalue. */
    createCpp: (engine: string, options: string) =>
        `bbl::create_compute_storage_texture(${engine}, ${options})`,
    disposeCpp: (texture: string) =>
        `bbl::dispose_compute_storage_texture(${texture})`,
    /** `textures` a braced list or a vector of storage textures. */
    mipmapsTaskCpp: (label: string, textures: string) =>
        `bbl::create_compute_storage_texture_mipmaps_task(${label}, ${textures})`,
};

export interface ComputeTextureIntrinsicContext
    extends
        IntrinsicCallContext,
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "fail"
            | "emit"
            | "allocateTemporaryCppName"
            | "expectObjectLiteral"
            | "objectProperty"
            | "propertyName"
            | "compileStringLiteral"
            | "compileNumber"
            | "compileBoolean"
            | "dataTypes"
            | "bindings"
        > {}

export function compileComputeTextureIntrinsic(
    context: ComputeTextureIntrinsicContext,
    name: string,
    call: ts.CallExpression,
): Value | undefined {
    if (name === "createComputeStorageTextureMipmapsTask") {
        context.expectArgumentCount(call, 2, 2);
        context.reachFeature(COMPUTE_STORAGE_TEXTURE.mipmapsFeature, call);
        const label = context.compileValue(argumentAt(call, 0));
        context.expectKind(label, "string", call);
        const site = argumentAt(call, 1);
        const resources = context.compileValue(site);
        let values: string;
        if (resources.kind === "tuple" && resources.tupleElements) {
            values = `{${resources.tupleElements
                .map((value) => {
                    context.expectKind(value, "compute-storage-texture", site);
                    return context.bindings.pinValueToTemporary(
                        value,
                        "mipmap_texture",
                        site,
                    ).cpp;
                })
                .join(", ")}}`;
        } else {
            const type = resources.dataType;
            if (
                type?.kind !== "vector" ||
                type.element.kind !== "handle" ||
                type.element.handle !== "compute-storage-texture"
            )
                return context.fail(
                    site,
                    "Mipmap tasks require a retained array of compute storage textures.",
                );
            const array = context.bindings.pinValueToTemporary(
                resources,
                "mipmap_textures",
                site,
            );
            values = `bbl::js::array_to_vector(${array.cpp})`;
        }
        return {
            kind: "compute-task",
            dataType: { kind: "handle", handle: "compute-task" },
            cpp: COMPUTE_STORAGE_TEXTURE.mipmapsTaskCpp(label.cpp, values),
        };
    }
    if (name === "disposeComputeStorageTexture") {
        context.expectArgumentCount(call, 1, 1);
        const resource = context.compileValue(argumentAt(call, 0));
        context.expectKind(resource, "compute-storage-texture", call);
        return {
            kind: "void",
            cpp: COMPUTE_STORAGE_TEXTURE.disposeCpp(resource.cpp),
        };
    }
    if (name !== "createComputeStorageTexture") return undefined;
    context.expectArgumentCount(call, 2, 2);
    context.reachFeature(COMPUTE_STORAGE_TEXTURE.feature, call);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", call);
    if (!engine.ownedEngineCpp)
        return context.fail(call, COMPUTE_STORAGE_TEXTURE.realmRefusal);
    const optionExpression = argumentAt(call, 1);
    const target = ts.isObjectLiteralExpression(
        context.resolveStaticExpression(optionExpression),
    )
        ? compileLiteralComputeTextureOptions(context, optionExpression)
        : compileRetainedComputeTextureOptions(context, optionExpression);
    return {
        kind: "promise",
        cpp: COMPUTE_STORAGE_TEXTURE.createCpp(
            engine.ownedEngineCpp,
            `std::move(${target})`,
        ),
        promiseType: "std::shared_ptr<bbl::ComputeStorageTexture>",
        promiseResult: {
            kind: "compute-storage-texture",
            dataType: { kind: "handle", handle: "compute-storage-texture" },
            cpp: "",
            engineCpp: engine.cpp,
        },
    };
}

function compileLiteralComputeTextureOptions(
    context: ComputeTextureIntrinsicContext,
    optionExpression: ts.Expression,
): string {
    const options = context.expectObjectLiteral(optionExpression);
    validateObjectProperties(
        context,
        options,
        [
            "width",
            "height",
            "depthOrArrayLayers",
            "viewDimension",
            "format",
            "access",
            "sampled",
            "sampler",
            "mipMaps",
            "label",
            "invertY",
        ],
        "Unrepresented compute texture option.",
    );
    for (const required of COMPUTE_TEXTURE_OPTIONS.required)
        if (!context.objectProperty(options, required))
            context.fail(
                options,
                COMPUTE_TEXTURE_OPTIONS.requiredRefusal(required),
            );
    const target = context.allocateTemporaryCppName("compute_texture_options");
    context.emit(`bbl::ComputeStorageTextureOptions ${target};`);
    for (const property of context.objectProperties(options)) {
        if (
            !ts.isPropertyAssignment(property) &&
            !ts.isShorthandPropertyAssignment(property)
        )
            return context.fail(
                property,
                "Compute texture options require named values.",
            );
        const key = context.propertyName(property.name);
        const value = ts.isPropertyAssignment(property)
            ? property.initializer
            : property.name;
        if (key === "sampler") {
            const sampler = context.expectObjectLiteral(value);
            validateObjectProperties(
                context,
                sampler,
                [
                    ...COMPUTE_TEXTURE_OPTIONS.samplerModes.keys(),
                    "maxAnisotropy",
                ],
                "Unrepresented compute sampler option.",
            );
            for (const entry of sampler.properties) {
                if (
                    !ts.isPropertyAssignment(entry) &&
                    !ts.isShorthandPropertyAssignment(entry)
                )
                    return context.fail(
                        entry,
                        "Compute samplers require named values.",
                    );
                const field = context.propertyName(entry.name)!;
                const expression = ts.isPropertyAssignment(entry)
                    ? entry.initializer
                    : entry.name;
                let cpp: string;
                if (field === "maxAnisotropy") {
                    const number = compileStaticNumber(
                        context,
                        expression,
                        "Compute sampler anisotropy",
                    );
                    if (!Number.isInteger(number) || number < 1 || number > 16)
                        return context.fail(
                            expression,
                            "Compute sampler anisotropy requires an integer in [1,16].",
                        );
                    cpp = String(number);
                } else {
                    const literal = context.compileStringLiteral(expression);
                    const accepted = field.startsWith("addressMode")
                        ? ["repeat", "mirror-repeat", "clamp-to-edge"]
                        : ["nearest", "linear"];
                    if (!accepted.includes(literal))
                        return context.fail(
                            expression,
                            "Unrepresented compute sampler mode.",
                        );
                    cpp = stringLiteral(literal);
                }
                context.emit({
                    kind: "expression",
                    code: COMPUTE_TEXTURE_OPTIONS.samplerModeCpp(
                        target,
                        COMPUTE_TEXTURE_OPTIONS.samplerModes.get(field) ??
                            "anisotropy",
                        cpp,
                    ),
                });
            }
            continue;
        }
        const number = key && COMPUTE_TEXTURE_OPTIONS.numbers.get(key);
        const flag = key && COMPUTE_TEXTURE_OPTIONS.flags.get(key);
        if (number) {
            context.emit({
                kind: "expression",
                code: `${target}.${number} = ${context.compileNumber(value, "double")};`,
            });
        } else if (flag) {
            context.emit({
                kind: "expression",
                code: `${target}.${flag} = ${context.compileBoolean(value)};`,
            });
        } else if (key === "label") {
            const label = context.compileValue(value);
            context.expectKind(label, "string", value);
            context.emit({
                kind: "expression",
                code: `${target}.${COMPUTE_TEXTURE_OPTIONS.strings.get(key)} = ${label.cpp};`,
            });
        } else {
            const literal = context.compileStringLiteral(value);
            const accepted =
                key === "viewDimension"
                    ? ["2d"]
                    : key === "access"
                      ? ["write-only", "read-only", "read-write"]
                      : [
                            "rgba8unorm",
                            "rgba8snorm",
                            "rgba16float",
                            "r32float",
                            "rg32float",
                            "rgba32float",
                        ];
            if (!accepted.includes(literal))
                return context.fail(
                    value,
                    `Unrepresented compute texture ${key}: ${literal}.`,
                );
            const member =
                key === "access"
                    ? "descriptor.accesses"
                    : COMPUTE_TEXTURE_OPTIONS.strings.get(key ?? "");
            context.emit({
                kind: "expression",
                code: `${target}.${member} = ${key === "access" ? `{${stringLiteral(literal)}}` : stringLiteral(literal)};`,
            });
            if (key === "access")
                context.emit({
                    kind: "expression",
                    code: COMPUTE_TEXTURE_OPTIONS.accessSuppliedCpp(target),
                });
        }
    }
    return target;
}
