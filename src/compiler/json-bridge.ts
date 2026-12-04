import type { LoweringServices } from "./lowering-services.js";
import { authoredErrorValue } from "./error-values.js";
import { NativeRecordStorageRequired } from "./native-record-storage.js";
// The JSON bridge: `JSON.stringify` over the plain-data model, and
// `JSON.parse` plus the surface a parsed document is interrogated with.
//
// Neither half knows an application. `stringify` takes whatever data type
// its argument already has and registers the records it reaches so their
// codecs are generated beside them; `parse` produces the model's one
// dynamic value, and every read over that value answers the way the
// browser's does -- a missing property is `undefined`, a wrong-typed one
// fails its guard rather than the program.
//
// The dynamic value stays where the parse put it. It is produced by
// `JSON.parse` and by reads that descend into one, and it converts at a
// sink (a number, a string, a condition) exactly where JavaScript coerces.
import ts from "typescript";
import { absenceOfNull } from "./values/model.js";
import { accessKey } from "./syntax.js";
import { calledSignature } from "./symbols.js";
import {
    absenceKind,
    holdsOnly,
    isVoid,
    PRIMITIVE_KINDS,
    signatureParameterTypes,
    type Nullability,
} from "./type-facts.js";

import type { DataType, DataTypeRegistry } from "./data-types.js";
import {
    isBooleanValue,
    optionalPresentCpp,
    optionalValueCpp,
    type Value,
} from "./types.js";

/** The narrow slice of the expression context this bridge needs. */
interface JsonBridgeContext extends Pick<
    LoweringServices,
    | "checker"
    | "unwrap"
    | "fail"
    | "expectArgumentCount"
    | "libraryGlobal"
    | "bindings"
    | "compileValue"
    | "emitDiscardedValue"
    | "compileNumber"
    | "conditions"
    | "castNumber"
    | "cppString"
    | "reachFeature"
    | "reachJsData"
    | "reachJson"
    | "dataLowerer"
    | "dataTypes"
    | "classLowerer"
> {}

interface JsonStrictComparisonContext extends Pick<
    LoweringServices,
    | "checker"
    | "compileValue"
    | "compileNumber"
    | "conditions"
    | "fail"
    | "dataTypes"
    | "cppString"
> {}

const jsonType: DataType = { kind: "json" };

/** A value carrying a parsed document. */
export function isJsonValue(value: Value | undefined): value is Value & {
    kind: "data";
    dataType: Extract<DataType, { kind: "json" }>;
} {
    return value?.kind === "data" && value.dataType?.kind === "json";
}

function jsonValue(cpp: string): Value {
    return { kind: "data", cpp, dataType: jsonType };
}

/** Property keys use JavaScript string conversion, including numeric object keys. */
export function compileJsonPropertyKey(
    context: Pick<
        LoweringServices,
        "castNumber" | "dataTypes" | "cppString" | "fail"
    >,
    value: Value,
    node: ts.Node,
): string {
    if (value.absenceTagStorageCpp && value.absenceTagType) {
        const tagged = context.dataTypes.jsonValueCpp(
            value.absenceTagType,
            value.absenceTagStorageCpp,
            node,
        );
        if (tagged) return `${tagged}.to_string()`;
        return context.fail(
            node,
            "Dynamic property keys require a represented string conversion.",
        );
    }
    if (value.dataType?.kind === "enum")
        return context.dataTypes.enumToStringCpp(
            value.dataType,
            value.cpp,
            node,
        );
    if (value.kind === "string" || value.dataType?.kind === "string")
        return value.cpp;
    if (value.kind === "number" || value.dataType?.kind === "number")
        return `bbl::js::number_to_string(${context.castNumber(value, "double")})`;
    if (isBooleanValue(value)) return `(${value.cpp} ? "true" : "false")`;
    if (value.kind === "json-null")
        return context.cppString(absenceOfNull(value));
    if (isJsonValue(value)) return `${value.cpp}.to_string()`;
    if (value.dataType) {
        const cpp = context.dataTypes.jsonValueCpp(
            value.dataType,
            value.cpp,
            node,
        );
        if (cpp) return `${cpp}.to_string()`;
    }
    // A key with a member no document holds (a native handle or function)
    // converts the member it holds. An absent key that can only be
    // undefined spells "undefined".
    if (
        value.dataType?.kind === "optional" &&
        value.dataType.undefinedOnly &&
        value.dataType.inner.kind === "union"
    ) {
        const present = compileJsonPropertyKey(
            context,
            {
                kind: "data",
                cpp: optionalValueCpp(value.cpp),
                dataType: value.dataType.inner,
            },
            node,
        );
        return `(${optionalPresentCpp(value.cpp)} ? std::string(${present}) : std::string("undefined"))`;
    }
    // A native handle or function member has no represented string
    // conversion and refuses where it runs.
    if (value.dataType?.kind === "union") {
        const source = "property_key_source";
        const arms = value.dataType.members.map((member, index) => {
            const body =
                member.kind === "handle" || member.kind === "function"
                    ? `throw std::runtime_error("Dynamic property keys require a represented string conversion.");`
                    : `return std::string(${compileJsonPropertyKey(
                          context,
                          {
                              kind: "data",
                              cpp: `std::get<${index}>(${source})`,
                              dataType: member,
                          },
                          node,
                      )});`;
            return `case ${index}: ${body}`;
        });
        return (
            `([&]() -> std::string { const auto& ${source} = ${value.cpp}; ` +
            `switch (${source}.index()) { ${arms.join(" ")} default: throw std::runtime_error("Value is outside the property key union."); } }())`
        );
    }
    return context.fail(
        node,
        "Dynamic property keys require a represented string conversion.",
    );
}

export function compileJsonElementRead(
    context: Pick<
        LoweringServices,
        | "castNumber"
        | "dataTypes"
        | "cppString"
        | "fail"
        | "bindings"
        | "compileValue"
    >,
    owner: Value,
    index: ts.Expression,
): Value {
    const receiver = context.bindings.pinValueToTemporary(
        owner,
        "json_receiver",
    );
    const key = context.compileValue(index);
    return {
        ...jsonValue(
            `${receiver.cpp}.read_property(${compileJsonPropertyKey(context, key, index)})`,
        ),
        nativeCaptures: [
            ...(receiver.nativeCaptures ?? []),
            ...(key.nativeCaptures ?? []),
        ],
    };
}

/**
 * `value.member(...args)` on a dynamic value whose declared type is a record
 * holding `member` as a function: the function the document holds, called
 * with that declared signature (`bbl::js::json_call`, which throws as
 * JavaScript does for a member that is not one). An optional chain on the
 * receiver or the member skips the call, arguments included, when it is
 * nullish. Undefined for an array or a primitive receiver, whose methods
 * are its own.
 */
export function compileJsonMemberCall(
    context: JsonBridgeContext,
    call: ts.CallExpression,
    member: { expression: ts.Expression; name: string },
    receiver: Value,
): Value | undefined {
    const checker = context.checker;
    const declaredReceiver = checker.getNonNullableType(
        checker.getTypeAtLocation(member.expression),
    );
    if (
        checker.isArrayType(declaredReceiver) ||
        checker.isTupleType(declaredReceiver) ||
        holdsOnly(declaredReceiver, PRIMITIVE_KINDS)
    )
        return undefined;
    const stored = (type: ts.Type): DataType | undefined =>
        context.dataTypes.fromStoredTsType(type, call.expression) ??
        context.dataTypes.dynamicJsonType(type);
    let declared = context.dataTypes.fromStoredTsType(
        checker.getTypeAtLocation(call.expression),
        call.expression,
    );
    // A signature generic in a dynamic parameter (`(other: unknown) => R`)
    // is the one this call reaches: each parameter as its argument's type,
    // a dynamic one a document, as the document holds it.
    if (declared?.kind === "function" && declared.generic) {
        const resolved = calledSignature(checker, call);
        if (!resolved) return undefined;
        const parameters: DataType[] = [];
        for (const parameterType of signatureParameterTypes(
            checker,
            resolved,
            call,
        )) {
            const type = stored(parameterType);
            if (!type) return undefined;
            parameters.push(type);
        }
        const returned = resolved.getReturnType();
        const result = isVoid(returned) ? undefined : stored(returned);
        if (!isVoid(returned) && !result) return undefined;
        declared = {
            kind: "function",
            parameters,
            ...(result ? { result } : {}),
        };
    }
    if (declared?.kind !== "function" || declared.generic) return undefined;
    const parameters = declared.parameters;
    if (call.arguments.length > parameters.length)
        return context.fail(
            call,
            `A dynamic call of '${member.name}' passes more arguments than its declared signature takes.`,
        );
    const optional = new Set(declared.optionalParameters ?? []);
    const args = parameters.map((parameter, index) => {
        const argument = call.arguments[index];
        if (argument)
            return context.dataLowerer.compileForSink(argument, parameter);
        if (!optional.has(index))
            return context.fail(
                call,
                `A dynamic call of '${member.name}' omits its required argument ${index + 1}.`,
            );
        return `${context.dataTypes.cppType(parameter)}{}`;
    });
    const result = declared.result;
    const signature = [
        result ? context.dataTypes.cppType(result) : "void",
        ...parameters.map((parameter) => context.dataTypes.cppType(parameter)),
    ].join(", ");
    const name = context.cppString(member.name);
    const callOf = (held: string): string =>
        `bbl::js::json_call<${signature}>(${held}, ${name}${args.map((argument) => `, ${argument}`).join("")})`;
    const access = context.unwrap(call.expression);
    const optionalReceiver =
        ts.isPropertyAccessExpression(access) &&
        access.questionDotToken !== undefined;
    const optionalMember = call.questionDotToken !== undefined;
    if (!optionalReceiver && !optionalMember) {
        const cpp = callOf(`${receiver.cpp}.get(${name})`);
        return result
            ? context.dataLowerer.leafValue(cpp, result)
            : { kind: "void", cpp };
    }
    // The chain reads the receiver once and calls only when every optional
    // link is there.
    const nullish = (cpp: string): string =>
        `(${cpp}.is_undefined() || ${cpp}.is_null())`;
    const guards = [
        ...(optionalReceiver ? [nullish("receiver")] : []),
        ...(optionalMember ? [nullish("held")] : []),
    ].join(" || ");
    const prelude = `const bbl::js::JsonValue receiver = ${receiver.cpp}; const bbl::js::JsonValue held = ${optionalReceiver ? `${nullish("receiver")} ? bbl::js::JsonValue{} : ` : ""}receiver.get(${name});`;
    if (!result)
        return {
            kind: "void",
            cpp: `[&]() { ${prelude} if (${guards}) return; ${callOf("held")}; }()`,
        };
    const present = context.dataTypes.nullableType(result, true);
    return context.dataLowerer.leafValue(
        `[&]() -> ${context.dataTypes.cppType(present)} { ${prelude} if (${guards}) return {}; return ${callOf("held")}; }()`,
        present,
    );
}

function representedReadType(
    context: Pick<JsonBridgeContext, "unwrap" | "bindings" | "dataTypes">,
    expression: ts.Expression,
): DataType | undefined {
    const source = context.unwrap(expression);
    if (ts.isIdentifier(source))
        return context.bindings.lookupOptional(source)?.dataType;
    if (
        !ts.isPropertyAccessExpression(source) &&
        !ts.isElementAccessExpression(source)
    )
        return undefined;
    let parent = representedReadType(context, source.expression);
    if (parent?.kind === "optional") parent = parent.inner;
    if (parent?.kind === "map") return parent.value;
    if (parent?.kind === "vector" || parent?.kind === "span")
        return parent.element;
    const key = accessKey(source);
    return parent?.kind === "struct" && key !== undefined
        ? context.dataTypes.findStructField(parent.name, key, source)?.type
        : parent?.kind === "json"
          ? parent
          : undefined;
}

/**
 * Whether an expression is a read rooted in a parsed document, decided
 * without compiling it. Callers that must know before they commit to a
 * lowering -- an equality comparison choosing between two operand
 * strategies -- ask this first.
 */
export function isJsonRootedExpression(
    context: Pick<JsonBridgeContext, "unwrap" | "bindings" | "dataTypes">,
    expression: ts.Expression,
): boolean {
    const unwrapped = context.unwrap(expression);
    if (ts.isIdentifier(unwrapped)) {
        return isJsonValue(context.bindings.lookupOptional(unwrapped));
    }
    if (
        ts.isPropertyAccessExpression(unwrapped) ||
        ts.isElementAccessExpression(unwrapped)
    ) {
        const owner = context.unwrap(unwrapped.expression);
        const type = representedReadType(context, owner);
        if (type?.kind === "json") return true;
        if (type?.kind === "map" && type.value.kind === "json") return true;
        return isJsonRootedExpression(context, unwrapped.expression);
    }
    return false;
}

/** Fresh spread storage follows the represented source, even when an assertion
 * or generic signature gives the containing expression a static record type. */
export function hasDynamicObjectSpread(
    context: Pick<
        JsonBridgeContext,
        "unwrap" | "bindings" | "checker" | "dataTypes"
    >,
    literal: ts.ObjectLiteralExpression,
): boolean {
    return literal.properties.some((property) => {
        if (!ts.isSpreadAssignment(property)) return false;
        if (isJsonRootedExpression(context, property.expression)) return true;
        const source = context.unwrap(property.expression);
        let represented = representedReadType(context, source);
        if (represented?.kind === "optional") represented = represented.inner;
        if (
            represented?.kind === "map" &&
            represented.dictionary &&
            represented.value.kind === "json"
        )
            return true;
        const type = context.checker.getTypeAtLocation(source);
        return (
            (type.flags & ts.TypeFlags.Any) !== 0 ||
            context.dataTypes.dynamicJsonType(type) !== undefined ||
            // A concrete record can acquire document storage through a retained view.
            context.dataTypes.fromTsType(type, source)?.kind === "json"
        );
    });
}

/**
 * Strict comparison between a parsed document and one scalar/nullish value.
 * JSON owns the dynamic type test; the equality dispatcher owns operand order
 * and negation.
 */
/**
 * `documentCpp === record` for a record value: whether the document boxes
 * that very record, as a document holding it boxes it. A comparison keeps
 * nothing, so the record needs no document storage of its own, only
 * reference storage (a demand where it is stored in place). Undefined for
 * any other value.
 */
export function documentHoldsRecord(
    dataTypes: Pick<
        DataTypeRegistry,
        "isReferenceStruct" | "referenceRecordDemand"
    >,
    documentCpp: string,
    value: Pick<Value, "kind" | "cpp" | "dataType">,
): string | undefined {
    if (value.kind !== "data" || value.dataType?.kind !== "struct")
        return undefined;
    const name = value.dataType.name;
    if (dataTypes.isReferenceStruct(name))
        return `bbl::js::json_holds_object(${documentCpp}, ${value.cpp})`;
    const demand = dataTypes.referenceRecordDemand(name);
    if (demand) throw new NativeRecordStorageRequired(demand);
    return undefined;
}

export function compileJsonStrictComparison(
    context: JsonStrictComparisonContext,
    documentCpp: string,
    other: ts.Expression,
    otherIsNullish: boolean,
    compileString: (expression: ts.Expression) => string,
    retainValue: (value: Value, expression: ts.Expression) => string,
    /** The absences the document's own type admits, where its expression is known. */
    documentAbsence?: Pick<Nullability, "null" | "undefined">,
): string | undefined {
    if (otherIsNullish) {
        return other.kind === ts.SyntaxKind.NullKeyword
            ? `${documentCpp}.is_null()`
            : `${documentCpp}.is_undefined()`;
    }
    const value = context.compileValue(other);
    if (value.kind === "number" || value.dataType?.kind === "number") {
        return `${documentCpp}.strict_equals(${context.compileNumber(other, "double")})`;
    }
    if (isBooleanValue(value)) {
        return `${documentCpp}.strict_equals(${context.conditions.compileCondition(other)})`;
    }
    if (value.kind === "string" || value.dataType?.kind === "string") {
        return `${documentCpp}.strict_equals(${compileString(other)})`;
    }
    if (isJsonValue(value)) {
        return `${documentCpp}.strict_equals(${value.cpp})`;
    }
    // An optional scalar whose absence may be null or undefined (a storage
    // that keeps one absent state) has no document form; it compares its
    // value where present, and absent equals no document that cannot be
    // absent.
    const inner =
        value.kind === "data" && value.dataType?.kind === "optional"
            ? value.dataType.inner.kind
            : undefined;
    if (
        (inner === "string" || inner === "number" || inner === "boolean") &&
        documentAbsence &&
        !documentAbsence.null &&
        !documentAbsence.undefined &&
        absenceKind(context.checker, value, other) === "either"
    ) {
        const held = optionalValueCpp("held");
        return `([&](const auto& held) { return ${optionalPresentCpp("held")} && ${documentCpp}.strict_equals(${inner === "number" ? `static_cast<double>(${held})` : held}); }(${value.cpp}))`;
    }
    const error = authoredErrorValue(context, value) ?? value;
    if (error.dataType?.kind === "error")
        return `${documentCpp}.strict_equals(bbl::js::JsonValue::from_native(bbl::js::Error(${error.cpp})))`;
    const held = documentHoldsRecord(context.dataTypes, documentCpp, value);
    if (held) return held;
    if (
        value.kind === "record" ||
        value.kind === "tuple" ||
        value.kind === "data"
    ) {
        const retained = retainValue(value, other);
        return `${documentCpp}.strict_equals(${retained})`;
    }
    return undefined;
}
