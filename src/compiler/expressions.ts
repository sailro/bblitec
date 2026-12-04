import type { LoweringServices } from "./lowering-services.js";
// Expression lowering: the value switch and its call dispatch.
//
// `compileValue` is the one door every value position goes through. It
// recognizes the expression's syntactic shape and hands each shape to
// the module that owns it -- data paths and constructors to the data
// lowerer, local classes to the class lowerer, property reads to the
// compiler's property path, and calls to `compileCall`, whose order
// (immediate promises, math and data methods, scene collection pushes,
// record and class methods, bound callbacks, registered intrinsics,
// native functions, user functions) is the resolution order a call site
// observes.
// Expression lowering: the value switch and its call dispatch.
//
// `compileValue` is the one door every value position goes through. It
// recognizes the expression's syntactic shape and hands each shape to
// the module that owns it -- data paths and constructors to the data
// lowerer, local classes to the class lowerer, property reads to the
// compiler's property path, and calls to `compileCall`, whose order
// (immediate promises, math and data methods, scene collection pushes,
// record and class methods, bound callbacks, registered intrinsics,
// native functions, user functions) is the resolution order a call site
// observes.
import ts from "typescript";
import { absenceOfNull } from "./values/model.js";
import { isJsonValue } from "./json-bridge.js";
import { isUndefinedDataType, primitiveTraits } from "./data-types.js";
import { refuseEitherAbsence } from "./absence-tag-storage.js";

import { absenceKind } from "./type-facts.js";
import type { Value } from "./types.js";
import { isStringValue } from "./types.js";

/**
 * One operand of a string concatenation, spelled as what `bbl::js::concat`
 * appends: a literal for a generation-known text or number, `NumberPart`
 * for a runtime number, the two spellings of a boolean, an enum's name,
 * and `null`.
 */
function staticStringCoercion(value: Value): string | undefined {
    if (value.parameterBinding) return undefined;
    if (value.staticString !== undefined) return value.staticString;
    if (value.staticNumber !== undefined) return String(value.staticNumber);
    if (value.staticBoolean !== undefined) return String(value.staticBoolean);
    if (value.kind === "json-null") return absenceOfNull(value);
    return undefined;
}

/**
 * `target += right` on string storage, wherever that storage lives. The
 * operand is spelled exactly as a concatenation part, so a chain of known
 * parts appends as one literal and a number as its JavaScript spelling,
 * and the runtime's append joins a surrogate pair split across the two
 * strings, which a plain `+=` on the native string would not.
 */
export function stringConcatPart(
    context: Pick<
        LoweringServices,
        "checker" | "cppString" | "dataTypes" | "fail" | "absenceTags"
    >,
    value: Value,
    node: ts.Node,
): string {
    const constant = staticStringCoercion(value);
    if (constant !== undefined) return context.cppString(constant);
    // A read that may have missed its slot spells `undefined` when it did.
    if (value.slotFoundCpp && value.dataType?.kind !== "optional") {
        const { slotFoundCpp, ...read } = value;
        const present = stringConcatPart(context, read, node);
        const text = isStringValue(read)
            ? present
            : `bbl::js::concat(${present})`;
        return `(${slotFoundCpp} ? ${text} : std::string("undefined"))`;
    }
    if (isJsonValue(value)) return `${value.cpp}.to_string()`;
    if (isUndefinedDataType(value.dataType))
        return `(static_cast<void>(${value.cpp}), "undefined")`;
    if (
        value.nativeError &&
        value.recordProperties?.name &&
        value.recordProperties.message
    ) {
        return `bbl::js::error_to_string(bbl::js::concat(${stringConcatPart(context, value.recordProperties.name, node)}), bbl::js::concat(${stringConcatPart(context, value.recordProperties.message, node)}))`;
    }
    if (value.kind === "string") {
        return value.cpp;
    }
    if (value.kind === "number") {
        return `bbl::js::NumberPart(${value.cpp})`;
    }
    if (value.kind === "boolean") {
        return `(${value.cpp} ? "true" : "false")`;
    }
    if (value.kind === "data" && value.dataType?.kind === "enum") {
        return context.dataTypes.enumToStringCpp(
            value.dataType,
            value.cpp,
            node,
        );
    }
    if (value.kind === "data" && value.dataType?.kind === "string") {
        return value.cpp;
    }
    const primitive =
        value.kind === "data" ? primitiveTraits(value.dataType) : undefined;
    if (primitive?.implicitString) return primitive.stringCpp(value.cpp);
    if (primitive)
        return context.fail(
            node,
            `A ${primitive.typeofTag} converts to text only through String(${primitive.typeofTag}) or its toString(); an implicit conversion throws a TypeError.`,
        );
    if (value.dataType?.kind === "optional") {
        const inner = value.dataType.inner;
        const present = stringConcatPart(
            context,
            {
                kind:
                    inner.kind === "number" ||
                    inner.kind === "boolean" ||
                    inner.kind === "string"
                        ? inner.kind
                        : "data",
                cpp: "(*present)",
                dataType: inner,
            },
            node,
        );
        const absence = absenceKind(context.checker, value, node);
        if (absence === "either")
            refuseEitherAbsence(
                context,
                node,
                value,
                'A value that may be null or undefined is spelled only once one of them is ruled out (`value ?? "undefined"`).',
            );
        // A read that knows whether its slot existed spells a stored `null`
        // and a missing slot apart.
        const absent =
            typeof absence === "object"
                ? `(${absence.slotFoundCpp} ? "null" : "undefined")`
                : context.cppString(
                      absence !== "unconstrained"
                          ? absence
                          : value.dataType.undefinedOnly
                            ? "undefined"
                            : "null",
                  );
        // A present string is already text; any other part is joined into one.
        const text =
            inner.kind === "string" ? present : `bbl::js::concat(${present})`;
        return `([&]() -> std::string { const auto& present = ${value.cpp}; return present.has_value() ? ${text} : std::string(${absent}); }())`;
    }
    if (
        value.dataType?.kind === "union" &&
        value.dataType.members.every(
            (member) =>
                member.kind === "number" ||
                member.kind === "boolean" ||
                member.kind === "string",
        )
    ) {
        return (
            `std::visit([](const auto& member) -> std::string { ` +
            `using T = std::decay_t<decltype(member)>; ` +
            `if constexpr (std::is_same_v<T, double>) return bbl::js::number_to_string(member); ` +
            `else if constexpr (std::is_same_v<T, bool>) return member ? "true" : "false"; ` +
            `else return member; }, ${value.cpp})`
        );
    }
    return context.fail(
        node,
        "String concatenation supports string, number, boolean, enum and null values, and absent ones of those kinds.",
    );
}
