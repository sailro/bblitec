/**
 * The C++ of object and array literals, their spreads, and the fields of
 * native structs.
 */
import ts from "typescript";
import { absentOf } from "../compiler/type-facts.js";
import { chainedLiteral } from "../cpp-in-place.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    appendItems,
    spreadItems,
    optionalOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    formatHeld,
    heldEquals,
    heldStruct,
    structOf,
    variantOf,
    type Held,
} from "./intrinsics.js";
import type {
    IrAccessor,
    IrArgument,
    IrExpression,
    IrFunction,
    IrLayout,
    IrNativeStruct,
    IrRepresentation,
    IrCopy,
} from "./model.js";
import {
    fieldsSetAfter,
    getterProperty,
    PROXIED_FIELD,
    isHiddenField,
    isCopy,
    leavesOut,
} from "./model.js";
import { refuse } from "./refusal.js";
import { mayReadAbsent } from "./effects.js";
import { unview } from "./engine.js";
import { isNoOpSpreadSource, mapIteration } from "./storage.js";
import { surelyPresent } from "./storage-types.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    literalValuesCpp,
    held,
    addKeyCpp,
    hasKeyCpp,
    nativeFieldName,
    isElidedNeverSetField,
    orderedFieldNames,
    type Spelled,
    type StructField,
    type Scope,
    type SpelledPlace,
    NULL_VALUE_CPP,
    UNDEFINED_VALUE_CPP,
    copiesTrivially,
} from "./emit-spelled.js";

/** What adds to a literal: the statement on what it makes, and, where one call does, that call in its chain (`chainedLiteral`). */
export interface LiteralItem {
    readonly statement: string;
    readonly call?: string;
}

/** The runtime's `name`, of `args`, on the literal `object`. */
function literalItem(
    object: string,
    name: "define" | "define_accessor" | "define_spread" | "define_rest",
    ...args: readonly string[]
): LiteralItem {
    return {
        statement: `bbl::ir::${name}(${[object, ...args].join(", ")});`,
        call: `.${name}(${args.join(", ")})`,
    };
}

/**
 * An object literal with spreads or accessors: an empty object, then each
 * member in source order (a later one overwriting an earlier key).
 */
export function objectMembers(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "object-members" },
    scope: Scope,
): Spelled {
    const object = this.temporary();
    const fields = expression.layout.fields;
    const kind = this.madeOf(expression);
    const struct = structOf(kind);
    if (struct !== undefined)
        return this.spreadStructLiteral(expression, struct, scope);
    const { value: members, awaitNode } = this.trackAwait(() =>
        expression.members.map((member): LiteralItem => {
            switch (member.kind) {
                case "field": {
                    const getter = getterProperty(fields[member.field]!.name);
                    if (getter !== undefined)
                        return literalItem(
                            object,
                            "define_accessor",
                            stringLiteral(getter),
                            this.expression(member.value, "value", scope),
                            UNDEFINED_VALUE_CPP,
                        );
                    return literalItem(
                        object,
                        "define",
                        stringLiteral(fields[member.field]!.name),
                        this.expression(member.value, "value", scope),
                        this.cache("PropertyCache"),
                    );
                }
                case "keyed": {
                    // `[key]: value`: the key, then the value, then the definition.
                    const key = this.temporary();
                    return {
                        statement: `auto ${key} = bbl::ir::property_key(${this.expression(member.key, "value", scope)}); { bbl::ir::PropertyCache uncached; bbl::ir::define(${object}, ${key}, ${this.expression(member.value, "value", scope)}, uncached); }`,
                    };
                }
                case "rest":
                case "spread":
                    return this.dynamicObjectSpread(
                        object,
                        member,
                        member.value,
                        scope,
                    );
                case "accessor": {
                    const half = (fn: IrFunction | undefined): string =>
                        fn
                            ? this.closure(fn, scope, expression.node).cpp
                            : UNDEFINED_VALUE_CPP;
                    return literalItem(
                        object,
                        "define_accessor",
                        stringLiteral(fields[member.field]!.name),
                        half(member.get),
                        half(member.set),
                    );
                }
            }
        }),
    );
    return {
        cpp:
            (awaitNode
                ? undefined
                : chainedLiteral(
                      "bbl::ir::ObjectLiteral()",
                      members.map(({ call }) => call),
                  )) ??
            this.immediate(
                "bbl::ir::Value",
                {
                    run: `auto ${object} = bbl::ir::make_literal(); ${members.map(({ statement }) => statement).join(" ")}`,
                    value: object,
                    made: true,
                },
                awaitNode,
            ),
        held: "value",
    };
}

/** Whether `held` spreads directly into a dynamic object literal without boxing the source. */
export function isNativeDynamicSpreadHeld(
    this: ProgramEmitter,
    kind: Held,
): boolean {
    if (structOf(kind) !== undefined || dictionaryOf(kind) !== undefined)
        return true;
    const opt = optionalOf(kind);
    if (opt) return this.isNativeDynamicSpreadHeld(opt.value);
    const variant = variantOf(kind);
    return (
        variant !== undefined &&
        variant.members.length > 0 &&
        variant.members.every(
            (member) =>
                structOf(member) !== undefined ||
                dictionaryOf(member) !== undefined,
        )
    );
}

/** Whether `expr` (possibly through conditional/logical spread wrappers) contains a native spread target. */
export function hasNativeDynamicSpread(
    this: ProgramEmitter,
    expr: IrExpression,
): boolean {
    if (this.isNativeDynamicSpreadHeld(this.heldOf(expr))) return true;
    const raw = unview(expr);
    if (raw.kind === "conditional")
        return (
            this.hasNativeDynamicSpread(raw.then) ||
            this.hasNativeDynamicSpread(raw.otherwise)
        );
    if (raw.kind === "logical" && raw.operator === "&&")
        return this.hasNativeDynamicSpread(raw.right);
    if (raw.kind === "logical" && raw.operator === "??")
        return (
            this.hasNativeDynamicSpread(raw.left) ||
            this.hasNativeDynamicSpread(raw.right)
        );
    return false;
}

/** Emits own-enumerable property definitions into dynamic `object` from a spread operand. */
export function dynamicObjectSpread(
    this: ProgramEmitter,
    object: string,
    member: IrCopy,
    expr: IrExpression,
    scope: Scope,
): LiteralItem {
    const raw = unview(expr);
    if (isNoOpSpreadSource(raw)) return { statement: "", call: "" };
    const excluded =
        member.kind === "rest" ? member.excluded.map(stringLiteral) : [];
    /** Skips a dictionary's key a rest leaves out. */
    const leftOut = (key: string): string =>
        excluded.length > 0
            ? `if (${excluded.map((each) => `${key} == ${each}`).join(" || ")}) continue; `
            : "";
    const define = (cpp: string, kind: Held, node: ts.Node): LiteralItem => {
        const given = this.convert(cpp, kind, "value", node);
        return member.kind === "rest"
            ? literalItem(
                  object,
                  "define_rest",
                  given,
                  `{${excluded.join(", ")}}`,
              )
            : literalItem(object, "define_spread", given);
    };
    const emitNative = (
        kind: Held,
        cpp: string,
        node: ts.Node,
    ): LiteralItem | undefined => {
        const structId = structOf(kind);
        if (structId !== undefined) {
            const structMeta = this.nativeStruct(structId);
            // Only the object tells which keys it has, in what order.
            if (
                structMeta.keyed ||
                structMeta.fields.some((each) => isHiddenField(each.name))
            )
                return define(cpp, kind, node);
            const tmp = this.temporary();
            const ordered = orderedFieldNames(structMeta).filter(
                (name) => !leavesOut(member, name),
            );
            const defines = ordered.map((fieldName) => {
                const { field } = this.structField(structId, fieldName)!;
                const read = this.nativeField(structId, fieldName, node);
                const access = `${tmp}->${read.cpp}`;
                const defineCall = (valCpp: string, valHeld: Held): string =>
                    `bbl::ir::define(${object}, ${stringLiteral(fieldName)}, ${this.convert(valCpp, valHeld, "value", node)}, ${this.cache("PropertyCache")});`;
                if (!field.unset) return defineCall(access, read.held);
                const opt = optionalOf(read.held);
                if (opt?.absent === "undefined")
                    return `if (${access}.has_value()) { ${defineCall(`*${access}`, opt.value)} }`;
                if (read.held === "value")
                    return `if (!${access}.is<bbl::js::Undefined>()) { ${defineCall(access, read.held)} }`;
                return defineCall(access, read.held);
            });
            return {
                statement: `{ const auto ${tmp} = ${cpp}; if (${tmp}) { ${defines.join(" ")} } }`,
            };
        }
        const dictVal = dictionaryOf(kind);
        if (dictVal !== undefined) {
            const tmp = this.temporary();
            const keyVar = this.temporary();
            const valVar = this.temporary();
            return {
                statement: `{ const auto ${tmp} = ${cpp}; for (const auto& ${keyVar} : bbl::ir::record_keys(${tmp})) { ${leftOut(keyVar)}bbl::ir::PropertyCache uncached; const auto ${valVar} = bbl::ir::native_map_get(${tmp}, ${keyVar}); bbl::ir::define(${object}, ${keyVar}, ${this.convert(valVar, dictVal, "value", node)}, uncached); } }`,
            };
        }
        const opt = optionalOf(kind);
        if (opt) {
            const tmp = this.temporary();
            const inner = emitNative(opt.value, `(*${tmp})`, node);
            if (inner !== undefined)
                return {
                    statement: `{ const auto ${tmp} = ${cpp}; if (${tmp}.has_value()) { ${inner.statement} } }`,
                };
            return undefined;
        }
        const variant = variantOf(kind);
        if (
            variant &&
            variant.members.length > 0 &&
            variant.members.every(
                (member) =>
                    structOf(member) !== undefined ||
                    dictionaryOf(member) !== undefined,
            )
        ) {
            const tmp = this.temporary();
            const arm = this.temporary();
            const branches = variant.members.map(
                (member) =>
                    `if constexpr (std::is_same_v<T, ${this.heldType(member)}>) { ${emitNative(member, arm, node)!.statement} }`,
            );
            return {
                statement: `{ const auto ${tmp} = ${cpp}; std::visit([&]([[maybe_unused]] const auto& ${arm}) { using T = std::decay_t<decltype(${arm})>; ${branches.join(" else ")} }, ${tmp}); }`,
            };
        }
        return undefined;
    };
    if (
        raw.kind === "conditional" &&
        (this.hasNativeDynamicSpread(raw.then) ||
            this.hasNativeDynamicSpread(raw.otherwise))
    ) {
        const cond = this.test(raw.test, scope);
        return {
            statement: `if (${cond.cpp}) { ${this.dynamicObjectSpread(object, member, raw.then, scope).statement} } else { ${this.dynamicObjectSpread(object, member, raw.otherwise, scope).statement} }`,
        };
    }
    if (
        raw.kind === "logical" &&
        raw.operator === "&&" &&
        this.hasNativeDynamicSpread(raw.right)
    ) {
        const cond = this.test(raw.left, scope);
        return {
            statement: `if (${cond.cpp}) { ${this.dynamicObjectSpread(object, member, raw.right, scope).statement} }`,
        };
    }
    if (
        raw.kind === "logical" &&
        raw.operator === "??" &&
        (this.hasNativeDynamicSpread(raw.left) ||
            this.hasNativeDynamicSpread(raw.right))
    ) {
        const leftOp = this.operand(raw.left, scope);
        const leftTemp = this.temporary();
        const leftNullish = this.nullish(
            { cpp: leftTemp, held: leftOp.held },
            "nullish",
        );
        const leftBody =
            emitNative(leftOp.held, leftTemp, raw.left.node) ??
            (() => {
                this.dynamicReceiver(raw.left, "A spread", raw.left.node);
                return define(leftTemp, leftOp.held, raw.left.node);
            })();
        return {
            statement: `{ const auto ${leftTemp} = ${leftOp.cpp}; if (!(${leftNullish.cpp})) { ${leftBody.statement} } else { ${this.dynamicObjectSpread(object, member, raw.right, scope).statement} } }`,
        };
    }
    const source = this.operand(expr, scope);
    const native = emitNative(source.held, source.cpp, expr.node);
    if (native !== undefined) return native;
    this.dynamicReceiver(expr, "A spread", expr.node);
    return define(source.cpp, source.held, expr.node);
}

/** A native class's accessor `name`, where the struct is a class's. */
export function nativeAccessor(
    this: ProgramEmitter,
    struct: number,
    name: string,
): IrAccessor | undefined {
    return this.structClass(struct)?.accessors.get(name);
}

export function nativeStruct(this: ProgramEmitter, id: number): IrNativeStruct {
    return this.nativeStructs.get(id)!;
}

/** A native struct's field as a place, through the struct reference `holder` holds. */
export function structFieldPlace(
    this: ProgramEmitter,
    holder: { readonly prelude: readonly string[]; readonly cpp: string },
    field: { readonly cpp: string; readonly held: Held },
    // The key a store adds to the object (`IrNativeStruct.keyed`).
    key?: string,
): SpelledPlace {
    const write = (value: string): string =>
        `${holder.cpp}->${field.cpp} = ${value};`;
    return {
        prelude: holder.prelude,
        read: `${holder.cpp}->${field.cpp}`,
        write:
            key === undefined
                ? write
                : (value) => `${write(value)} ${addKeyCpp(holder.cpp, key)}`,
        held: field.held,
        lvalue: key === undefined,
    };
}

/** A native struct's field by name, its place among them and its member. */
export function structField(
    this: ProgramEmitter,
    struct: number,
    name: string,
): StructField | undefined {
    let fields = this.structFields.get(struct);
    if (!fields) {
        fields = new Map(
            this.nativeStruct(struct).fields.map((field, index) => [
                field.name,
                { field, index, cpp: nativeFieldName(field.name, index) },
            ]),
        );
        this.structFields.set(struct, fields);
    }
    return fields.get(name);
}

/** Whether a store of field `name` may add its key to an object that keeps them (`IrNativeStruct.keyed`). */
export function addsKey(
    this: ProgramEmitter,
    struct: number,
    name: string,
): boolean {
    return (
        this.nativeStruct(struct).keyed === true &&
        this.structField(struct, name)?.field.unset === true
    );
}

/** A native struct's field `name`: its member and how it is held. */
export function nativeField(
    this: ProgramEmitter,
    struct: number,
    name: string,
    node: ts.Node,
): { readonly cpp: string; readonly held: Held } {
    const { cpp, field } =
        this.structField(struct, name) ??
        refuse(
            node,
            `The native struct of this object has no field '${name}'.`,
        );
    return { cpp, held: this.storedHeld(field.representation) };
}

/**
 * The fields a copy may give the objects of a struct. One it has none of
 * is of the other literals of the source's struct: no object copied here
 * has it, nor one nothing sets, a copy of a set one included (`neverSet`).
 */
export function copiedInto(
    this: ProgramEmitter,
    struct: number,
): ReadonlySet<string> {
    return new Set(
        this.nativeStruct(struct).fields.flatMap((each) =>
            each.neverSet ? [] : [each.name],
        ),
    );
}

/** What copying the field `name` of `object`, one some literals of its struct lack, reads: whether the object has it, and its value then. */
export function setField(
    this: ProgramEmitter,
    struct: number,
    object: string,
    name: string,
    node: ts.Node,
): { readonly test: string; readonly cpp: string; readonly held: Held } {
    const field = this.nativeField(struct, name, node);
    const cpp = `${object}->${field.cpp}`;
    const { held } = field;
    if (this.nativeStruct(struct).keyed)
        return { test: hasKeyCpp(object, name), cpp, held };
    // One its literal lacks: none, which no store gives, is not set.
    const optional = optionalOf(held);
    if (optional?.absent === "undefined")
        return {
            test: `${cpp}.has_value()`,
            cpp: `*${cpp}`,
            held: optional.value,
        };
    const of = structOf(held);
    if (of !== undefined && this.nativeStruct(of).absent === "undefined")
        return { test: cpp, cpp, held };
    if (held === "value")
        return { test: `!${cpp}.is<bbl::js::Undefined>()`, cpp, held };
    return refuse(
        node,
        `A copy of a field some literals lack, held as ${formatHeld(held)}, is not spelled.`,
    );
}

/** How a stored value is held: `void` stores as a value. */
export function storedHeld(
    this: ProgramEmitter,
    representation: IrRepresentation,
): Held {
    const kind = held(representation);
    return kind === "void" ? "value" : kind;
}

/**
 * A new native struct by value (`Spelled.stack`): the object literal
 * `value` is under its views, or the call of its function's body
 * (`StackStructs.calls`).
 */
export function stackStruct(
    this: ProgramEmitter,
    value: IrExpression,
    scope: Scope,
): Spelled {
    const made = unview(value);
    if (made.kind === "call" && this.stackStructs.calls.has(made))
        return this.call(made, scope, false, true);
    if (made.kind === "object" && structOf(this.heldOf(made)) !== undefined)
        return this.objectLiteral(made, scope, true);
    throw new Error("No native struct is made by value here.");
}

/**
 * A literal: its layout's shape, the values in order (a braced list
 * evaluates in order). `stack`: a native struct's, by value
 * (`Spelled.stack`).
 */
export function objectLiteral(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "object" },
    scope: Scope,
    stack = false,
): Spelled {
    const kind = this.madeOf(expression);
    // A dictionary (`Record<string, V>`), empty or initialized with fields in order.
    const dictValue = dictionaryOf(kind);
    if (dictValue !== undefined) {
        const type = this.heldType(kind);
        if (expression.fields.length === 0)
            return { cpp: `${type}()`, held: kind };
        const { value: fields, awaitNode } = this.trackAwait(() =>
            expression.layout.fields.map((field, index) =>
                [
                    `std::string(${stringLiteral(field.name)})`,
                    this.expression(
                        expression.fields[index]!,
                        dictValue,
                        scope,
                    ),
                ].join(", "),
            ),
        );
        const dict = this.temporary();
        return {
            cpp:
                (awaitNode
                    ? undefined
                    : chainedLiteral(
                          `bbl::js::DictionaryLiteral<std::string, ${this.heldType(dictValue)}>(${fields.length}u)`,
                          fields.map((field) => `.with(${field})`),
                      )) ??
                this.immediate(
                    type,
                    {
                        run: `${type} ${dict}; ${dict}.reserve(${fields.length}u); ${fields.map((field) => `${dict}.set(${field});`).join(" ")}`,
                        value: dict,
                        made: true,
                    },
                    awaitNode,
                ),
            held: kind,
        };
    }
    const native = structOf(kind);
    if (native !== undefined)
        return this.nativeStructLiteral(
            expression.layout.fields.map((field, index) => ({
                name: field.name,
                value: expression.fields[index]!,
            })),
            native,
            expression.node,
            scope,
            stack,
            expression.layout,
        );
    const layout = expression.layout;
    const shape = this.literalShape(layout);
    if (!shape || expression.fields.length !== layout.fields.length)
        return refuse(
            expression.node,
            "An object literal gives one value per field of its literal layout.",
        );
    const values = expression.fields.map((field) =>
        this.expression(field, "value", scope),
    );
    return {
        cpp: `bbl::ir::make_object(${shape}(), ${literalValuesCpp(values)})`,
        held: "value",
    };
}

/**
 * A literal of fields and spreads storage holds as a native struct: its
 * members in order, a field's value stored, a spread's native struct
 * (none: nothing) copying each of its fields.
 */
export function spreadStructLiteral(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "object-members" },
    struct: number,
    scope: Scope,
): Spelled {
    const node = expression.node;
    const kind: Held = heldStruct(struct);
    const object = this.temporary();
    const keyed = this.nativeStruct(struct).keyed;
    // The fields a member surely sets, and those a spread may.
    const set = new Set<string>();
    const maybe = new Set<string>();
    // The fields a later member sets: no spread copies them.
    let overwritten: ReadonlySet<string> = new Set();
    // The fields the member at hand leaves out of what it copies.
    let excluded: readonly string[] = [];
    const emitSpreadExpr = (
        expr: IrExpression,
    ): {
        readonly cpp: string;
        readonly guaranteed: ReadonlySet<string>;
    } => {
        const raw = unview(expr);
        if (isNoOpSpreadSource(raw)) return { cpp: "", guaranteed: new Set() };
        if (this.storage.readsLacked(raw))
            return {
                cpp: `static_cast<void>(${this.operand(raw, scope).cpp});`,
                guaranteed: new Set(),
            };
        if (raw.kind === "conditional") {
            const cond = this.test(raw.test, scope);
            const thenPart = emitSpreadExpr(raw.then);
            const elsePart = emitSpreadExpr(raw.otherwise);
            const guaranteed = new Set<string>();
            for (const name of thenPart.guaranteed)
                if (elsePart.guaranteed.has(name)) guaranteed.add(name);
            return {
                cpp: `if (${cond.cpp}) { ${thenPart.cpp} } else { ${elsePart.cpp} }`,
                guaranteed,
            };
        }
        if (raw.kind === "logical" && raw.operator === "&&") {
            const cond = this.test(raw.left, scope);
            const rightPart = emitSpreadExpr(raw.right);
            return {
                cpp: `if (${cond.cpp}) { ${rightPart.cpp} }`,
                guaranteed: new Set(),
            };
        }
        if (raw.kind === "logical" && raw.operator === "??") {
            const rightPart = emitSpreadExpr(raw.right);
            if (this.storage.readsLacked(raw.left))
                return {
                    ...rightPart,
                    cpp: `${emitSpreadExpr(raw.left).cpp} ${rightPart.cpp}`,
                };
            const left = emitObjectCopies(raw.left);
            const guaranteed = new Set<string>();
            for (const name of left.guaranteed)
                if (rightPart.guaranteed.has(name)) guaranteed.add(name);
            return {
                cpp: `{ ${left.cpp} else { ${rightPart.cpp} } }`,
                guaranteed,
            };
        }
        const copies = emitObjectCopies(expr);
        // Its type says the object is there; where a read out of range
        // may give none, the fields it was to set are checked to be.
        const typed = absentOf(expr.type) === "none";
        const missing =
            typed && copies.guaranteed.size > 0 && !surelyPresent(expr)
                ? ` else { throw bbl::ir::Unsupported("A spread of an object its type does not say may be absent."); }`
                : "";
        return {
            cpp: `{ ${copies.cpp}${missing} }`,
            guaranteed: typed ? copies.guaranteed : new Set(),
        };
    };
    // The source, then a branch copying it where it is an object: one
    // for each struct a dynamic place may hold boxed, and one for any
    // other object.
    const emitObjectCopies = (
        expr: IrExpression,
    ): {
        readonly cpp: string;
        readonly guaranteed: ReadonlySet<string>;
    } => {
        const source = this.operand(expr, scope);
        const copied = this.temporary();
        const boxed = source.held === "value" ? this.storage.boxed(expr) : [];
        if (
            source.held === "json" ||
            (source.held === "value" && boxed.length === 0)
        ) {
            const copy = emitNamedCopy(copied, source.held, expr);
            return {
                ...copy,
                cpp: `const auto ${copied} = ${source.cpp}; if (${source.held === "json" ? `${copied}.is_object()` : `bbl::ir::is_object_like(${copied})`}) { ${copy.cpp} }`,
            };
        }
        const structs = (
            source.held === "value" ? boxed.map(held) : [source.held]
        ).map((each) => structOf(optionalOf(each)?.value ?? each));
        const branches = structs.map((from) => {
            if (from === undefined) return undefined;
            if (source.held !== "value") {
                const optional = optionalOf(source.held) !== undefined;
                return {
                    test: optional
                        ? `${copied}.has_value() && (*${copied})`
                        : copied,
                    ...emitStructCopy(
                        from,
                        optional ? `(*${copied})` : copied,
                        expr,
                    ),
                };
            }
            const unboxed = this.temporary();
            return {
                test: `const auto ${unboxed} = bbl::ir::native_if<${this.heldType(heldStruct(from))}>(${copied}); ${unboxed} && *${unboxed}`,
                ...emitStructCopy(from, `(*${unboxed})`, expr),
            };
        });
        const [first, ...others] = branches;
        if (!first || branches.includes(undefined))
            return refuse(
                expr.node,
                `A spread of a ${formatHeld(source.held)} into a native struct is not spelled.`,
            );
        // What else a dynamic place holds is copied by name.
        if (source.held === "value") {
            const named = {
                test: `bbl::ir::is_object_like(${copied})`,
                ...emitNamedCopy(copied, "value", expr),
            };
            others.push(named);
            branches.push(named);
        }
        return {
            cpp: `const auto ${copied} = ${source.cpp}; ${branches.map((each) => `if (${each!.test}) { ${each!.cpp} }`).join(" else ")}`,
            guaranteed: new Set(
                [...first.guaranteed].filter((name) =>
                    others.every((each) => each!.guaranteed.has(name)),
                ),
            ),
        };
    };
    // The own fields of parsed JSON, or of an object held dynamically, that
    // the literal has, each read as its place is (`convert`): one it lacks
    // reads as absent, except over what an earlier member gave.
    const emitNamedCopy = (
        copied: string,
        from: "json" | "value",
        spread: IrExpression,
    ): {
        readonly cpp: string;
        readonly guaranteed: ReadonlySet<string>;
    } => {
        const guaranteed = new Set<string>();
        const unnamed: string[] = [];
        const copies = this.nativeStruct(struct).fields.flatMap(
            ({ name, neverSet }) => {
                if (excluded.includes(name) || overwritten.has(name)) return [];
                if (!this.storage.givesField(spread, name)) {
                    unnamed.push(stringLiteral(name));
                    return [];
                }
                if (neverSet) return [];
                const target = this.nativeField(struct, name, node);
                const key = stringLiteral(name);
                const read =
                    from === "json"
                        ? `${copied}.get(${key})`
                        : `bbl::ir::get(${copied}, ${key}, ${this.cache("PropertyCache")})`;
                const has =
                    from === "json"
                        ? `${copied}.has_own(${key})`
                        : `bbl::ir::has_own(${copied}, ${key})`;
                const store = `${object}->${target.cpp} = ${this.convert(read, from, target.held, spread.node)};`;
                if (!set.has(name) && !maybe.has(name)) {
                    guaranteed.add(name);
                    return [store];
                }
                maybe.add(name);
                return [`if (${has}) { ${store} }`];
            },
        );
        // A field its type does not name is none of the object's.
        if (unnamed.length > 0)
            copies.unshift(
                `for (const char* const key : {${unnamed.join(", ")}}) if (${from === "json" ? `${copied}.has_own(key)` : `bbl::ir::has_own(${copied}, key)`}) throw bbl::ir::Unsupported("A spread gives the field '" + std::string(key) + "', which its type does not name.");`,
            );
        if (keyed) this.keysFrom.data.add(struct);
        if (keyed)
            copies.unshift(
                `bbl::ir::add_document_keys(${object}->keys_, ${copied}, ${this.heldKeys(struct)}${excluded.length > 0 ? `, {${excluded.map(stringLiteral).join(", ")}}` : ""});`,
            );
        return { cpp: copies.join(" "), guaranteed };
    };
    const emitStructCopy = (
        from: number,
        copiedExpr: string,
        spread: IrExpression,
    ): {
        readonly cpp: string;
        readonly guaranteed: ReadonlySet<string>;
    } => {
        const guaranteed = new Set<string>();
        const own = this.copiedInto(struct);
        const source = this.nativeStruct(from);
        const copies = source.fields
            .filter(
                (each) =>
                    !each.neverSet &&
                    own.has(getterProperty(each.name) ?? each.name) &&
                    !excluded.includes(getterProperty(each.name) ?? each.name),
            )
            .map((each) => {
                // A getter's property is copied as what it gives.
                const property = getterProperty(each.name);
                if (property !== undefined) {
                    if (this.storage.lacksField(spread, each.name)) return "";
                    const given = this.nativeGetterRead(
                        from,
                        copiedExpr,
                        each.name,
                        node,
                    );
                    if (overwritten.has(property))
                        return `if (${given.present}) static_cast<void>(${given.cpp});`;
                    const target = this.nativeField(struct, property, node);
                    if (given.present === "true") guaranteed.add(property);
                    return `if (${given.present}) { ${keyed && !source.keyed ? `${addKeyCpp(object, property)} ` : ""}${object}->${target.cpp} = ${this.convertSpelled(given, target.held, node)}; }`;
                }
                const target = this.nativeField(struct, each.name, node);
                const read = this.nativeField(from, each.name, node);
                const value = `${copiedExpr}->${read.cpp}`;
                const key =
                    keyed && !source.keyed
                        ? `${addKeyCpp(object, each.name)} `
                        : "";
                const copy = (cpp: string, kind: Held): string =>
                    key + copyField(cpp, kind);
                const copyField = (cpp: string, kind: Held): string => {
                    if (overwritten.has(each.name)) return "";
                    const into = `${object}->${target.cpp} =`;
                    // The literals the spread reads may never fill a field
                    // others of its struct do: nothing sets it, or it
                    // holds its absent value.
                    if (heldEquals(kind, target.held)) return `${into} ${cpp};`;
                    if (this.storage.lacksField(spread, each.name)) return "{}";
                    const optional = optionalOf(kind);
                    const given = optional?.value ?? kind;
                    const taken = optionalOf(target.held)?.value ?? target.held;
                    // A field its type does not name, held as another
                    // object of its struct holds it, is none of its own.
                    if (
                        kind !== "value" &&
                        taken !== "value" &&
                        !heldEquals(given, taken) &&
                        !this.storage.namesField(spread, each.name)
                    )
                        return `throw bbl::ir::Unsupported("A spread gives the field '" ${stringLiteral(each.name)} "', which its type does not name.");`;
                    const held = structOf(given);
                    if (
                        held === undefined ||
                        !this.storage.holdsNoObject(spread, each.name)
                    )
                        return `${into} ${this.convert(cpp, kind, target.held, node)};`;
                    const [first, second] = [
                        ...new Set([
                            this.nativeStruct(held).absent,
                            optional?.absent ?? "none",
                        ]),
                    ]
                        .filter((absent) => absent !== "none")
                        .map((absent) =>
                            this.convert(
                                absent === "null"
                                    ? NULL_VALUE_CPP
                                    : UNDEFINED_VALUE_CPP,
                                "value",
                                target.held,
                                node,
                                absent === "null" ? "null" : "undefined",
                            ),
                        );
                    if (first === undefined) return "{}";
                    return `${into} ${second === undefined ? first : `${cpp}.has_value() ? ${first} : ${second}`};`;
                };
                if (!each.unset) {
                    guaranteed.add(each.name);
                    return copy(value, read.held);
                }
                maybe.add(each.name);
                const set = this.setField(
                    from,
                    copiedExpr,
                    each.name,
                    spread.node,
                );
                return `if (${set.test}) { ${copy(set.cpp, set.held)} }`;
            });
        if (keyed && source.keyed)
            copies.unshift(
                this.keysCopy(
                    { struct, ref: object },
                    { struct: from, ref: copiedExpr },
                    excluded,
                    overwritten,
                ),
            );
        return { cpp: copies.join(" "), guaranteed };
    };
    const { value: statements, awaitNode } = this.trackAwait(() =>
        expression.members.map((member, index) => {
            if (member.kind === "field") {
                const name = expression.layout.fields[member.field]!.name;
                const field = this.nativeField(struct, name, node);
                set.add(name);
                return `${object}->${field.cpp} = ${this.expression(member.value, field.held, scope)};${keyed && name !== PROXIED_FIELD ? ` ${addKeyCpp(object, getterProperty(name) ?? name)}` : ""}`;
            }
            if (!isCopy(member))
                return refuse(
                    node,
                    "A native literal's computed or accessor member is not spelled.",
                );
            overwritten = fieldsSetAfter(expression, index);
            excluded = member.kind === "rest" ? member.excluded : [];
            const spreadResult = emitSpreadExpr(member.value);
            for (const name of spreadResult.guaranteed) set.add(name);
            return spreadResult.cpp;
        }),
    );
    // A field a spread may leave unset reads undefined, as its type
    // admits.
    const structFields = this.nativeStruct(struct).fields;
    const unset = expression.layout.fields.find((each) => {
        if (set.has(each.name)) return false;
        if (structFields.find((f) => f.name === each.name)?.neverSet)
            return false;
        const held = this.nativeField(struct, each.name, node).held;
        const fieldStruct = structOf(held);
        return (
            held !== "value" &&
            optionalOf(held)?.absent !== "undefined" &&
            !(
                fieldStruct !== undefined &&
                this.nativeStruct(fieldStruct).absent === "undefined"
            )
        );
    });
    if (unset)
        return refuse(
            node,
            `A native literal's field '${unset.name}' no member surely sets.`,
        );
    return {
        cpp: this.immediate(
            this.heldType(kind),
            {
                run: `auto ${object} = bbl::js::make_ref<native_${struct}>(native_${struct}{}); ${statements.join(" ")}`,
                value: object,
                made: true,
            },
            awaitNode,
        ),
        held: kind,
    };
}

/**
 * A literal storage holds natively: its struct, the values evaluated in
 * the literal's order, into temporaries where the struct's differs; a
 * reference to it, or with `stack` the struct itself (`Spelled.stack`).
 */
export function nativeStructLiteral(
    this: ProgramEmitter,
    entries: readonly {
        readonly name: string;
        readonly value: IrExpression;
    }[],
    struct: number,
    node: ts.Node,
    scope: Scope,
    stack = false,
    layout?: IrLayout,
): Spelled {
    const kind: Held = heldStruct(struct);
    const type = `native_${struct}`;
    const made = (value: string): string =>
        stack ? value : `bbl::js::make_ref<${type}>(${value})`;
    const form = stack ? { stack: true as const } : {};
    const structMeta = this.nativeStruct(struct);
    const fields = structMeta.fields;
    const { value: values, awaitNode } = this.trackAwait(() =>
        entries.map((entry) => {
            const member = this.nativeField(struct, entry.name, node);
            return {
                member,
                order: this.structField(struct, entry.name)!.index,
                ...this.operandOf(
                    entry.value,
                    this.spelledAs(entry.value, member.held, scope),
                ),
            };
        }),
    );
    // The struct's fields evaluate in its order: a value which that moves past
    // a write, or past a throw it may not follow, is evaluated before.
    const writes = values.some((value) => value.effects && !value.onlyThrows);
    const ordered = values.filter(
        (value, index) =>
            value.effects ||
            (writes && !value.constant) ||
            mayReadAbsent(entries[index]!.value),
    );
    const byOrder = new Map(
        values.map((value, index) => [value.order, { value, index }]),
    );
    const initializers = (spell: (index: number) => string): string =>
        [
            ...fields.flatMap((field, fieldIndex) => {
                if (isElidedNeverSetField(structMeta, field)) return [];
                const provided = byOrder.get(fieldIndex);
                if (provided)
                    return [
                        `.${provided.value.member.cpp} = ${spell(provided.index)}`,
                    ];
                const member = this.nativeField(struct, field.name, node);
                return [`.${member.cpp} = {}`];
            }),
            ...(structMeta.keyed
                ? [
                      `.keys_ = &${(layout && this.literalShape(layout)) ?? refuse(node, "A keyed native struct is made by a literal alone.")}()`,
                  ]
                : []),
        ].join(", ");
    if (
        ordered.every(
            (value, index) =>
                index === 0 || ordered[index - 1]!.order < value.order,
        )
    )
        return {
            cpp: made(
                `${type}{${initializers((index) => values[index]!.cpp)}}`,
            ),
            held: kind,
            ...form,
            ...(awaitNode ? { awaitNode } : {}),
        };
    const temporaries = new Map(
        ordered.map((value) => [value, this.temporary()]),
    );
    const spell = (index: number): string => {
        const value = values[index]!;
        const temporary = temporaries.get(value);
        if (!temporary) return value.cpp;
        return copiesTrivially(value.held)
            ? temporary
            : `std::move(${temporary})`;
    };
    return {
        cpp: this.immediate(
            this.spelledType({ cpp: type, held: kind, ...form }),
            {
                run: ordered
                    .map(
                        (value) =>
                            `auto ${temporaries.get(value)!} = ${value.cpp};`,
                    )
                    .join(" "),
                // Each was moved from: its end does nothing.
                open: true,
                value: made(`${type}{${initializers(spell)}}`),
            },
            awaitNode,
        ),
        held: kind,
        ...form,
    };
}

export function arrayLiteral(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "array" },
    scope: Scope,
): Spelled {
    const kind = this.madeOf(expression);
    // A tuple's struct: its elements, by index.
    const tuple = structOf(kind);
    if (tuple !== undefined)
        return this.nativeStructLiteral(
            expression.elements.map((element, index) => ({
                name: String(index),
                value: element.value,
            })),
            tuple,
            expression.node,
            scope,
        );
    return this.listOf(expression.elements, kind, scope);
}

/** A new array of `given`, each spread one's elements in its place, held as `kind`. */
export function listOf(
    this: ProgramEmitter,
    given: readonly IrArgument[],
    kind: Held,
    scope: Scope,
): Spelled {
    const native = elementsOf(kind);
    if (native) {
        // Spread native arrays, sets and maps' keys or values: their
        // elements appended in order.
        if (given.some((element) => element.spread)) {
            const values = this.temporary();
            const append = (value: IrExpression): LiteralItem => {
                const iter = mapIteration(value);
                const set = this.presentNativeOperand(
                    this.operand(iter?.receiver ?? value, scope),
                    value.node,
                );
                const map = entriesOf(set.held);
                if (iter && map) {
                    const entry = this.temporary();
                    const [part, held] =
                        iter.part === "keys"
                            ? ["first", map.key]
                            : ["second", map.value];
                    return {
                        statement: `for (const auto& ${entry} : ${set.cpp}) ${values}.push_back(${this.convert(`${entry}.${part}`, held, native, value.node)});`,
                    };
                }
                const source = { ...set, spread: false, constant: undefined };
                const spelling = this.intrinsicSpelling(value.node, scope);
                const items = spreadItems(native, source, spelling);
                return {
                    statement: appendItems(values, native, source, spelling),
                    ...(items ? { call: `.spread(${items.arguments})` } : {}),
                };
            };
            const { value: items, awaitNode } = this.trackAwait(() =>
                given.map((element): LiteralItem => {
                    if (element.spread) return append(element.value);
                    const item = this.expression(element.value, native, scope);
                    return {
                        statement: `${values}.push_back(${item});`,
                        call: `.with(${item})`,
                    };
                }),
            );
            return {
                cpp:
                    (awaitNode
                        ? undefined
                        : chainedLiteral(
                              `bbl::js::ArrayLiteral<${this.heldType(native)}>()`,
                              items.map(({ call }) => call),
                          )) ??
                    this.immediate(
                        this.heldType(kind),
                        {
                            run: `${this.heldType(kind)} ${values}; ${items.map(({ statement }) => statement).join(" ")}`,
                            value: values,
                            made: true,
                        },
                        awaitNode,
                    ),
                held: kind,
            };
        }
        return {
            cpp: `${this.heldType(kind)}{${given.map((element) => this.expression(element.value, native, scope)).join(", ")}}`,
            held: kind,
        };
    }
    const { value: elements, awaitNode } = this.trackAwait(() =>
        given.map((element) => this.expression(element.value, "value", scope)),
    );
    if (given.every((element) => !element.spread) && elements.length <= 256)
        return {
            cpp: `bbl::ir::make_array({${elements.join(", ")}})`,
            held: "value",
            ...(awaitNode ? { awaitNode } : {}),
        };
    const array = this.arrayOfValues(
        elements.map((cpp, index) => ({ cpp, spread: given[index]!.spread })),
        awaitNode,
    );
    return { cpp: `bbl::ir::Value(${array})`, held: "value" };
}
