import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";
import { isSymbolPropertyKey, resolvedSymbol } from "./symbols.js";
import { type ObjectValidationContext } from "./option-helpers.js";
import type { DataType } from "./data-types/model.js";
import type { Value } from "./types.js";
import { isNullable } from "./type-facts.js";

export interface WorkerLoweringContext
    extends
        ObjectValidationContext,
        Pick<
            LoweringServices,
            | "options"
            | "checker"
            | "dataLowerer"
            | "dataTypes"
            | "unwrap"
            | "libraryGlobal"
            | "bindings"
            | "compileValue"
            | "callbacks"
            | "reachFeature"
            | "reachJsData"
            | "asyncActivations"
            | "compileNumber"
            | "emit"
            | "allocateTemporaryCppName"
            | "cppString"
            | "propertyName"
            | "fail"
        > {}

/**
 * The first position in a message shape without a native structured-clone
 * codec (js_structured_clone.hpp), described for a refusal. An OffscreenCanvas
 * or a MessagePort crosses by transfer; every other handle, like a browser's
 * platform objects, has no serialization. A class instance has no faithful native copy: the
 * browser delivers a plain object of its own data fields, without its
 * prototype, methods or private fields.
 */
function uncloneablePosition(
    context: WorkerLoweringContext,
    type: DataType,
    path: string,
    node: ts.Node,
    seen: Set<string>,
    functions: "refuse" | "throw" = "refuse",
): string | undefined {
    const refuse = (name: string): string =>
        `'${path}' is ${name}, which has no native structured-clone codec`;
    switch (type.kind) {
        case "undefined":
        case "number":
        case "boolean":
        case "string":
        case "enum":
        case "date":
        case "tuple":
        case "arraybuffer":
        case "dataview":
        case "u8array":
        case "i8array":
        case "u16array":
        case "i16array":
        case "u32array":
        case "i32array":
        case "u8clampedarray":
        case "f32array":
        case "f64array":
        case "json": // A document clones as the value it holds (js_json.hpp).
            return undefined;
        case "optional":
            return uncloneablePosition(
                context,
                type.inner,
                path,
                node,
                seen,
                functions,
            );
        case "vector":
            return uncloneablePosition(
                context,
                type.element,
                `${path}[]`,
                node,
                seen,
                functions,
            );
        case "set":
            return uncloneablePosition(
                context,
                type.element,
                `${path}.values()`,
                node,
                seen,
                functions,
            );
        case "map":
            return type.dictionary
                ? uncloneablePosition(
                      context,
                      type.value,
                      `${path}[key]`,
                      node,
                      seen,
                      functions,
                  )
                : (uncloneablePosition(
                      context,
                      type.key,
                      `${path}.keys()`,
                      node,
                      seen,
                      functions,
                  ) ??
                      uncloneablePosition(
                          context,
                          type.value,
                          `${path}.values()`,
                          node,
                          seen,
                          functions,
                      ));
        case "struct": {
            const instance = context.dataTypes.classStruct(type.name);
            if (instance)
                return (
                    `'${path}' is an instance of class ${instance.declaration.name?.text ?? type.name}, ` +
                    "which a browser delivers as a plain object without its prototype, methods or " +
                    "private fields; use a plain object instead"
                );
            if (seen.has(type.name)) return undefined;
            seen.add(type.name);
            context.dataTypes.requireViewCopyStorage(
                type.name,
                type.name,
                node,
            );
            for (const field of context.dataTypes.structFields(
                type.name,
                node,
                "accessors",
            )) {
                // An own accessor clones as the data its getter reads; a
                // class's prototype accessor is no own property and refuses.
                if (
                    field.accessor &&
                    !field.accessorReceiver &&
                    context.dataTypes.holdsPrototypeAccessors(type.name)
                )
                    context.dataTypes.structField(
                        type.name,
                        field.sourceName,
                        node,
                    );
                // Cloning drops a symbol-keyed property the struct keeps.
                if (isSymbolPropertyKey(field.sourceName))
                    return refuse("an object with a symbol-keyed property");
                const found = uncloneablePosition(
                    context,
                    field.type,
                    `${path}.${field.sourceName}`,
                    node,
                    seen,
                    functions,
                );
                if (found) return found;
            }
            return undefined;
        }
        case "handle":
            return type.handle === "offscreen-canvas" ||
                type.handle === "message-port"
                ? undefined
                : refuse(`a native ${type.handle} handle`);
        case "error":
            return refuse("an Error");
        case "event-target":
            return refuse("an EventTarget");
        case "http-response":
            return refuse("a Response");
        case "gpu-adapter":
            return refuse("a GPUAdapter");
        case "gpu-adapter-info":
            return refuse("a GPUAdapterInfo");
        case "idle-deadline":
            return refuse("an IdleDeadline");
        case "dom-matrix":
            return refuse("a DOMMatrix");
        case "dom-point":
            return refuse("a DOMPoint");
        case "search-params":
            return refuse("a URLSearchParams");
        case "promise":
            return refuse("a Promise");
        case "storage":
            return refuse("a Storage");
        case "date-time-format":
            return refuse("an Intl.DateTimeFormat");
        case "text-decoder":
            return refuse("a TextDecoder");
        case "text-encoder":
            return refuse("a TextEncoder");
        case "collator":
            return refuse("an Intl.Collator");
        case "number-format":
            return refuse("an Intl.NumberFormat");
        case "plural-rules":
            return refuse("an Intl.PluralRules");
        case "list-format":
            return refuse("an Intl.ListFormat");
        case "weak-ref":
            return refuse("a WeakRef");
        case "symbol":
            return refuse("a Symbol");
        case "bigint":
            return refuse("a BigInt");
        case "i64array":
        case "u64array":
            return refuse("a BigInt typed array");
        case "bufferview":
            return refuse("an ArrayBufferView without its element class");
        case "numberindex":
            return refuse("a numeric index view");
        case "platform-event":
            return refuse("a platform event");
        case "function":
            // structuredClone throws DataCloneError where it meets one.
            return functions === "throw" ? undefined : refuse("a function");
        case "union": {
            // A member is received by the node kind it clones to.
            const shapes = type.members.map(cloneShape);
            if (
                shapes.includes(undefined) ||
                new Set(shapes).size !== shapes.length
            )
                return refuse("a mixed union");
            for (const member of type.members) {
                const found = uncloneablePosition(
                    context,
                    member,
                    path,
                    node,
                    seen,
                    functions,
                );
                if (found) return found;
            }
            return undefined;
        }
        case "iterator":
            return refuse("an iterator");
        case "span":
            return refuse("a borrowed array view");
        case "product":
            return refuse("a heterogeneous fixed tuple");
        case "enummap":
            return refuse("an enum-keyed record");
        case "table":
            return refuse("a constant table");
    }
}

/**
 * The message node kind a union member clones to (`CloneShape`,
 * js_structured_clone.hpp); undefined for a member a union does not carry.
 */
function cloneShape(type: DataType): string | undefined {
    switch (type.kind) {
        case "number":
        case "boolean":
        case "undefined":
        case "null":
        case "set":
        case "date":
        case "struct":
            return type.kind;
        case "map":
            // A dictionary is a plain object, as a record is.
            return type.dictionary ? "struct" : "map";
        case "string":
        case "enum":
            return "string";
        case "vector":
        case "tuple":
            return "array";
        case "arraybuffer":
            return "buffer";
        case "dataview":
        case "u8array":
        case "i8array":
        case "u16array":
        case "i16array":
        case "u32array":
        case "i32array":
        case "u8clampedarray":
        case "f32array":
        case "f64array":
            return `view ${type.kind}`;
        default:
            return undefined;
    }
}

/** Both message ends refuse a shape the native clone cannot carry. */
function requireCloneable(
    context: WorkerLoweringContext,
    type: DataType,
    root: string,
    node: ts.Node,
): void {
    const position = uncloneablePosition(
        context,
        type,
        root,
        node,
        new Set<string>(),
    );
    if (position) context.fail(node, `Worker message value ${position}.`);
}

/**
 * A message position's data type. A class demands its representation here,
 * as a stored field does, so `requireCloneable` names it rather than the
 * position reading as an unmapped shape.
 */
function messageDataType(
    context: WorkerLoweringContext,
    node: ts.Expression,
): DataType | undefined {
    const type = context.checker.getTypeAtLocation(node);
    // An `unknown` position holds any value: a dynamic document, whose
    // codec clones the value it holds.
    return (
        context.dataTypes.fromStoredTsType(type, node) ??
        ((type.flags & ts.TypeFlags.Unknown) !== 0
            ? context.dataTypes.dynamicJsonType(type)
            : undefined)
    );
}

const errorPositions = new Map([
    ["lineno", "line"],
    ["colno", "column"],
]);

/**
 * A message or error event's property: `event.data` deserializes the message
 * as the type of `expression`, the read as the source spells it (a type
 * assertion included).
 */
export function readWorkerEventProperty(
    context: WorkerLoweringContext,
    owner: Value,
    access: ts.PropertyAccessExpression,
    expression: ts.Expression = access,
): Value | undefined {
    if (owner.kind === "worker-message-event" && access.name.text === "data") {
        const type = messageDataType(context, expression);
        if (!type)
            return context.fail(
                expression,
                "MessageEvent.data requires a supported data type at its read boundary.",
            );
        requireCloneable(context, type, "event.data", expression);
        const cppType = context.dataTypes.cppType(type);
        if (type.kind === "tagged") {
            // A read that may be `null` or `undefined` is decoded once; its
            // value and its absence are read off that.
            const decoded = context.allocateTemporaryCppName("message_data");
            context.emit({
                kind: "declaration",
                type: "auto",
                name: decoded,
                initializer: `${owner.cpp}->data<${cppType}>()`,
            });
            return {
                ...context.dataLowerer.leafValue(decoded, type),
                freshData: true,
            };
        }
        return {
            kind:
                type.kind === "number" ||
                type.kind === "boolean" ||
                type.kind === "string"
                    ? type.kind
                    : "data",
            cpp: `${owner.cpp}->data<${cppType}>()`,
            dataType: type,
            // Deserialization returns an owning value, including when the
            // source spells the read as a property access.
            freshData: true,
        };
    }
    if (
        owner.kind === "worker-error-event" &&
        ["message", "filename"].includes(access.name.text)
    )
        return { kind: "string", cpp: `${owner.cpp}.${access.name.text}` };
    // A native failure has no source position: both read 0, as an
    // ErrorEvent without one does.
    const position = errorPositions.get(access.name.text);
    if (owner.kind === "worker-error-event" && position)
        return {
            kind: "number",
            cpp: `static_cast<double>(${owner.cpp}.${position})`,
            dataType: { kind: "number" },
        };
    return undefined;
}

/**
 * `clearTimeout(id)` and `clearInterval(id)`: an identifier that may be
 * absent (`let timer: number | undefined`) cancels nothing while absent,
 * as the browser does.
 */
export function timerCancellation(
    context: Pick<
        LoweringServices,
        | "bindings"
        | "checker"
        | "compileNumber"
        | "compileValue"
        | "fail"
        | "unwrap"
    >,
    argument: ts.Expression,
    cancel: (identifier: string) => string,
): string {
    // A binding its declared type calls present may still hold no id: a
    // `var` read before its assignment cancels nothing.
    const { checker } = context;
    const name = context.unwrap(argument);
    const declaration = ts.isIdentifier(name)
        ? resolvedSymbol(checker, name)?.valueDeclaration
        : undefined;
    const unassigned =
        ts.isIdentifier(name) &&
        declaration !== undefined &&
        ts.isVariableDeclaration(declaration) &&
        !isNullable(checker.getTypeAtLocation(declaration.name))
            ? context.bindings.lookupOptional(name)
            : undefined;
    if (
        unassigned?.dataType?.kind !== "optional" &&
        !isNullable(checker.getTypeAtLocation(argument))
    )
        return cancel(context.compileNumber(argument, "double"));
    const value =
        unassigned?.dataType?.kind === "optional"
            ? unassigned
            : context.compileValue(argument);
    if (
        value.kind !== "data" ||
        value.dataType?.kind !== "optional" ||
        value.dataType.inner.kind !== "number"
    )
        return context.fail(
            argument,
            "Timer cancellation requires a numeric identifier or an absent one.",
        );
    return `([&]() { const auto timer = ${value.cpp}; if (timer.has_value()) ${cancel("*timer")}; }())`;
}
