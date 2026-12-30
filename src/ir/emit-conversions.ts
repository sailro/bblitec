/**
 * How a value is held in C++ (`heldType`) and the conversion of a spelled
 * value from one held kind to another (`conversion`).
 */
import { memo } from "./memo.js";
import ts from "typescript";
import { stringLiteral } from "../cpp-literals.js";
import { jsNumberPart, jsOptionalPart } from "../compiler/js-cpp-spelling.js";
import { engineObjectCppType } from "../compiler/data-types/handles.js";
import {
    optionalOf,
    closureOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    entryOf,
    formatHeld,
    functionRefOf,
    handleOf,
    heldEquals,
    heldOptional,
    isPrimitiveVariant,
    membersOf,
    promiseOf,
    structOf,
    typedOf,
    variantOf,
    type Held,
} from "./intrinsics.js";
import type { IrExpression, IrRepresentation, IrStored } from "./model.js";
import { getterProperty } from "./model.js";
import { refuse, refuseEngine } from "./refusal.js";
import { STORED_ENGINE_CPP } from "./engine-dispatch.js";
import { ownContainers } from "./engine.js";
import { cppPrecedence as CPP_PRECEDENCE } from "../lowering/pinned-numeric-expression.js";
import { inPlaceCpp, namesStorage, readOften } from "../cpp-in-place.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    unboxedTypes,
    isSceneNodeBridge,
    held,
    siteLiteral,
    isElidedNeverSetField,
    nativeHeld,
    holdsNull,
    asOperand,
    type Spelled,
    type Operand,
    NULL_VALUE_CPP,
    UNDEFINED_VALUE_CPP,
    engineObjectLabel,
} from "./emit-spelled.js";

/** The longest C++ `convert` keeps the origin of. */
const REVERSIBLE_CHARACTERS = 2000;

// ── conversions ───────────────────────────────────────────────────

/**
 * The C++ type of a value held as `kind` at `site` (the value, or the
 * local, parameter or function holding it): an engine handle's is the
 * engine spelling's.
 */
export function heldType(this: ProgramEmitter, kind: Held): string {
    // The engine anywhere but the local its creation is declared in is a
    // `bbl::StoredEngine` (its handle type), which an operation dereferences.
    // Its type names no engine: a program reaching no engine operation
    // holds engine objects too (a typed list of them).
    const handle = handleOf(kind);
    if (handle) return engineObjectCppType(handle);
    const struct = structOf(kind);
    if (struct !== undefined) return `bbl::js::Ref<native_${struct}>`;
    const elements = elementsOf(kind);
    if (elements) return `bbl::js::Array<${this.heldType(elements)}>`;
    const entries = entriesOf(kind);
    if (entries)
        return entries.weak
            ? `bbl::js::WeakMap<${this.heldType(entries.value)}>`
            : `bbl::js::Map<${this.heldType(entries.key)}, ${this.heldType(entries.value)}>`;
    const entry = entryOf(kind);
    if (entry)
        return `std::pair<${this.heldType(entry.key)}, ${this.heldType(entry.value)}>`;
    const members = membersOf(kind);
    if (members) return `bbl::js::Set<${this.heldType(members)}>`;
    const values = dictionaryOf(kind);
    if (values)
        return `bbl::js::Dictionary<std::string, ${this.heldType(values)}>`;
    const typed = typedOf(kind);
    if (typed) return `bbl::js::TypedArray<${typed}>`;
    if (kind === "dataview") return "bbl::js::DataView";
    if (kind === "json") return "bbl::js::JsonValue";
    const optional = optionalOf(kind);
    if (optional) return `std::optional<${this.heldType(optional.value)}>`;
    const prom = promiseOf(kind);
    if (prom) return `bbl::js::Promise<${this.heldType(prom)}>`;
    const variant = variantOf(kind);
    if (variant) {
        const parts = [
            ...(variant.absent === "undefined" || variant.absent === "both"
                ? ["bbl::ir::Undefined"]
                : []),
            ...(variant.absent === "null" || variant.absent === "both"
                ? ["bbl::ir::Null"]
                : []),
            ...variant.members.map((member) => this.heldType(member)),
        ];
        return `std::variant<${parts.join(", ")}>`;
    }
    const closure = closureOf(kind);
    if (closure !== undefined)
        return this.closureEnvType(this.closureFunction(closure));
    const fnRef = functionRefOf(kind);
    if (fnRef !== undefined)
        return `bbl::js::FunctionRef<${this.heldType(fnRef.result)}(${fnRef.parameters.map((param) => this.heldType(param)).join(", ")}), ${this.callableKind(fnRef)}>`;
    return kind === "void"
        ? "void"
        : (unboxedTypes.get(kind) ?? "bbl::ir::Value");
}

/** The C++ type of a stored value (a local, a parameter): `void` stores as a `Value`. */
export function storedType(
    this: ProgramEmitter,
    representation: IrRepresentation,
): string {
    const kind = held(representation);
    return this.heldType(kind === "void" ? "value" : kind);
}

/** How a value is held, as storage represents it. */
export function heldOf(this: ProgramEmitter, value: IrStored): Held {
    return held(this.storage.representation(value));
}

/** How the object a literal or a library call makes is held, before its use boxes it. */
export function madeOf(this: ProgramEmitter, value: IrExpression): Held {
    const made = this.storage.made(value);
    return made ? held(made) : this.heldOf(value);
}

/** Strips any optional wrappers from a native held kind. */
export function unwrapNativeHeld(this: ProgramEmitter, kind: Held): Held {
    let current = kind;
    let opt = optionalOf(current);
    while (opt) {
        current = opt.value;
        opt = optionalOf(current);
    }
    return nativeHeld(current) ? current : kind;
}

/** An optional's value, present as its program says: an array's element (`Spelled.element`) is read as itself. */
function presentCpp(cpp: string, node: ts.Node, element?: string): string {
    const site = siteLiteral(node);
    return element
        ? `bbl::ir::native_element_present${element}, ${site})`
        : `bbl::ir::present_optional(${cpp}, ${site})`;
}

/**
 * Whether an optional held as `from` is made `to` by its value, present
 * (`presentCpp`): a reference and a function have an undefined of their
 * own, which their use finds.
 */
export function takesPresent(
    this: ProgramEmitter,
    from: Held,
    to: Held,
): boolean {
    const optional = optionalOf(from);
    if (!optional || !heldEquals(to, optional.value)) return false;
    if (optional.absent !== "undefined") return true;
    const struct = structOf(to);
    return struct === undefined
        ? functionRefOf(to) === undefined && closureOf(to) === undefined
        : this.nativeStruct(struct).absent !== "undefined";
}

/**
 * How a read consuming a struct at once reads the element `spelled` is,
 * made `to`, present as its program says: in place.
 */
export function borrowedElement(
    this: ProgramEmitter,
    { element, held }: Spelled,
    to: Held,
    node: ts.Node,
): { readonly borrowed?: string } {
    return element && structOf(to) !== undefined && this.takesPresent(held, to)
        ? {
              borrowed: `bbl::ir::native_element_present_in${element}, ${siteLiteral(node)})`,
          }
        : {};
}

/** Unwraps an optional native value to its present native value (`presentCpp`). */
export function presentNative(
    this: ProgramEmitter,
    spelled: Spelled,
    node: ts.Node,
): Spelled {
    const inner = this.unwrapNativeHeld(spelled.held);
    if (heldEquals(inner, spelled.held)) return spelled;
    return {
        ...this.borrowedElement(spelled, inner, node),
        cpp: this.convertSpelled(spelled, inner, node),
        held: inner,
    };
}

/** Unwraps an optional native operand to its present native value (`present_optional`). */
export function presentNativeSpelled(
    this: ProgramEmitter,
    spelled: Spelled,
    node: ts.Node,
): Spelled {
    const inner = this.unwrapNativeHeld(spelled.held);
    if (heldEquals(inner, spelled.held)) return spelled;
    const { element, ...rest } = spelled;
    return {
        ...rest,
        ...this.borrowedElement(spelled, inner, node),
        cpp: this.convertSpelled(spelled, inner, node),
        held: inner,
    };
}

export function presentNativeOperand(
    this: ProgramEmitter,
    operand: Operand,
    node: ts.Node,
): Operand {
    const inner = this.unwrapNativeHeld(operand.held);
    if (heldEquals(inner, operand.held)) return operand;
    const {
        identifier: _identifier,
        borrowed: _borrowed,
        local: _local,
        element,
        ...rest
    } = operand;
    void _identifier;
    void _borrowed;
    void _local;
    return {
        ...rest,
        ...this.borrowedElement(operand, inner, node),
        cpp: this.convertSpelled(operand, inner, node),
        held: inner,
        effects: true,
        // Finding none throws.
        onlyThrows: !operand.effects || operand.onlyThrows === true,
        constant: false,
    };
}

/** Records the structs reading plain data as `kind` makes. */
export function readsData(this: ProgramEmitter, kind: Held): void {
    const struct = structOf(kind);
    if (struct !== undefined) {
        if (this.readStructs.has(struct)) return;
        this.readStructs.add(struct);
        const native = this.nativeStruct(struct);
        for (const field of native.fields) {
            const held = this.storedHeld(field.representation);
            if (!isElidedNeverSetField(native, field) && this.isData(held))
                this.readsData(held);
        }
        return;
    }
    for (const inner of [
        optionalOf(kind)?.value,
        elementsOf(kind),
        dictionaryOf(kind),
        ...(variantOf(kind)?.members ?? []),
    ])
        if (inner) this.readsData(inner);
}

/**
 * Whether plain data, or a copy of a message's, may be a value held as
 * `kind`: no function, class instance, engine object nor collection. A struct's field that is one of
 * them is one no data gives, which the struct may lack.
 */
export function isData(
    this: ProgramEmitter,
    kind: Held,
    within = new Set<number>(),
): boolean {
    if (typeof kind === "string" || typedOf(kind) !== undefined) return true;
    const struct = structOf(kind);
    if (struct !== undefined) {
        if (within.has(struct)) return true;
        within.add(struct);
        const native = this.nativeStruct(struct);
        return (
            (native.literalOnly === true || native.length !== undefined) &&
            native.fields.every(
                (field) =>
                    isElidedNeverSetField(native, field) ||
                    field.unset === true ||
                    this.isData(this.storedHeld(field.representation), within),
            )
        );
    }
    const variant = variantOf(kind);
    if (variant)
        return variant.members.every((each) => this.isData(each, within));
    const inner =
        optionalOf(kind)?.value ?? elementsOf(kind) ?? dictionaryOf(kind);
    return inner !== undefined && this.isData(inner, within);
}

/** `cpp`, a value of parsed JSON, as the native object the program holds there. */
export function readParsed(
    this: ProgramEmitter,
    cpp: string,
    to: Held,
    node: ts.Node,
): string {
    if (variantOf(to))
        return refuse(
            node,
            `Parsed JSON is used as a ${formatHeld(to)}; the IR states no conversion.`,
        );
    this.readsData(to);
    return `bbl::ir::read_document<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
}

/** The structs, closures and functions the program holds natively, and their members' and dynamic forms. */
export function nativePieces(this: ProgramEmitter) {
    this.spellingForms = true;
    const members = this.nativeMemberPieces();
    const functionPieces = this.boxedFunctionPieces();
    this.spellingForms = false;
    const memberPieces = [...members, ...this.readStructPieces()];
    const read = this.readStructs.size;
    // First of the types: a closure a field holds is registered there.
    const structPieces = this.nativeStructPieces();
    const envPieces = this.closureEnvPieces();
    if (this.readStructs.size !== read)
        refuse(
            this.program.entry.declaration,
            "A closure's environment reads plain data its structs do not state.",
        );
    return { memberPieces, structPieces, functionPieces, envPieces };
}

/** The field `name` of a native struct where its objects have a place for it. */
export function heldField(this: ProgramEmitter, id: number, name: string) {
    const own = this.structField(id, name);
    return own && !isElidedNeverSetField(this.nativeStruct(id), own.field)
        ? own
        : undefined;
}

/** The names whose values a native struct has a field for. */
export function heldNames(this: ProgramEmitter, id: number): string[] {
    const struct = this.nativeStruct(id);
    return struct.fields
        .filter((field) => !isElidedNeverSetField(struct, field))
        .map((field) => getterProperty(field.name) ?? field.name);
}

/** `heldNames` as a C++ list. */
export function heldKeys(this: ProgramEmitter, id: number): string {
    return `{${this.heldNames(id).map(stringLiteral).join(", ")}}`;
}

/** The value under `name`, one no field of the struct names, of an object that keeps its keys: undefined unless data gave it. */
export function unnamedRead(
    this: ProgramEmitter,
    id: number,
    object: string,
    name: string,
): string | undefined {
    if (!this.nativeStruct(id).keyed || this.heldField(id, name))
        return undefined;
    this.keysFrom.asked.add(id);
    return `bbl::ir::unnamed_member(${object}->keys_, ${stringLiteral(name)}).value_or(${UNDEFINED_VALUE_CPP})`;
}

/** The statement copying the own keys of `from` into `to`: `overwritten`, the names a later member sets. */
export function keysCopy(
    this: ProgramEmitter,
    to: { readonly struct: number; readonly ref: string },
    from: { readonly struct: number; readonly ref: string },
    excluded: readonly string[] = [],
    overwritten: ReadonlySet<string> = new Set(),
): string {
    const { copies } = this.keysFrom;
    copies.set(
        from.struct,
        (copies.get(from.struct) ?? new Set()).add(to.struct),
    );
    const given = new Set(this.heldNames(from.struct));
    const lacking = this.heldNames(to.struct).filter(
        (name) => !given.has(name) && !overwritten.has(name),
    );
    return `bbl::ir::copy_keys(${to.ref}, ${from.ref}, {${excluded.map(stringLiteral).join(", ")}}, {${lacking.map(stringLiteral).join(", ")}});`;
}

/**
 * The structs whose objects hold what data gives under keys no field of
 * theirs names (`bbl::ir::OwnKeys`): data reaches them, itself or by a
 * copy, and so does what asks for a value by its key.
 */
export function unnamedHolders(this: ProgramEmitter): ReadonlySet<number> {
    const { data, asked, copies } = this.keysFrom;
    const reached = new Set([...data, ...this.readStructs]);
    for (const from of reached)
        for (const to of copies.get(from) ?? []) reached.add(to);
    const wanted = new Set([...asked, ...this.boxedStructs]);
    const sources = new Map<number, number[]>();
    for (const [from, targets] of copies)
        for (const to of targets) memo(sources, to, () => []).push(from);
    for (const to of wanted)
        for (const from of sources.get(to) ?? []) wanted.add(from);
    return new Set(
        [...reached].filter(
            (id) => wanted.has(id) && this.nativeStruct(id).keyed,
        ),
    );
}

/** Each struct's reader from plain data (`bbl::ir::read_document`): its fields, by name. */
export function readStructPieces(this: ProgramEmitter): {
    readonly name: string;
    readonly prototypes: string;
    readonly body: string;
}[] {
    const { declaration: node } = this.program.entry;
    return [...this.readStructs].map((id) => {
        const struct = this.nativeStruct(id);
        const name = `native_${id}`;
        const reference = `const bbl::js::Ref<${name}>& object`;
        // From a document, or a dynamic value the program holds as plain data.
        const readers = ["bbl::js::JsonValue", "bbl::ir::Value"].map(
            (source) =>
                `void read_fields(${reference}, const ${source}& source)`,
        );
        return {
            name,
            prototypes: `${readers.join(";\n")};`,
            body: [
                `template <typename Source> static void read_fields_of([[maybe_unused]] ${reference}, [[maybe_unused]] const Source& source) {`,
                ...(struct.keyed
                    ? [
                          `    bbl::ir::add_document_keys(object->keys_, source, ${this.heldKeys(id)});`,
                      ]
                    : []),
                ...struct.fields.flatMap((field) => {
                    if (isElidedNeverSetField(struct, field)) return [];
                    const { cpp, held } = this.nativeField(
                        id,
                        field.name,
                        node,
                    );
                    const absent = optionalOf(held)?.absent === "null";
                    return [
                        `    bbl::ir::read_member<&${name}::${cpp}>(object, source, ${stringLiteral(field.name)}, ${stringLiteral(`field '${field.name}'`)}${absent ? ", true" : ""});`,
                    ];
                }),
                "}",
                ...readers.map(
                    (each) => `${each} { read_fields_of(object, source); }`,
                ),
            ].join("\n"),
        };
    });
}

/** `undefined` as `kind` holds it. */
export function undefinedAs(
    this: ProgramEmitter,
    kind: Held,
    node: ts.Node,
): string {
    return this.convert(UNDEFINED_VALUE_CPP, "value", kind, node, "undefined");
}

/** What a call gives a `FunctionRef`'s parameter, held as `kind`, that no closure the call reaches has. */
export function unreadArgument(
    this: ProgramEmitter,
    kind: Held,
    node: ts.Node,
): string {
    return kind === "value" || optionalOf(kind)?.absent === "undefined"
        ? this.undefinedAs(kind, node)
        : `bbl::ir::unread_argument<${this.heldType(kind)}>()`;
}

/** `cpp`, held as `from`, as `to`: boxed or unboxed at the boundary; no implicit JavaScript conversion. */
export function convert(
    this: ProgramEmitter,
    cpp: string,
    from: Held,
    to: Held,
    node: ts.Node,
    absent?: "null" | "undefined",
    element?: string,
): string {
    if (heldEquals(from, to)) return cpp;
    const dynamic = from === "value" || to === "value";
    const known =
        dynamic && absent === undefined && cpp.length <= REVERSIBLE_CHARACTERS;
    const source = known ? this.conversions.get(cpp) : undefined;
    if (source) {
        // What a box or an unboxing was made of, where it is what is asked.
        const present = (kind: Held): Held => optionalOf(kind)?.value ?? kind;
        if (heldEquals(source.held, to)) return source.cpp;
        if (from === "value" && heldEquals(present(source.held), present(to)))
            return this.conversion(
                source.cpp,
                source.held,
                to,
                node,
                undefined,
                source.element,
            );
    }
    const converted = this.conversion(cpp, from, to, node, absent, element);
    if (known && converted.length <= REVERSIBLE_CHARACTERS)
        this.conversions.set(converted, {
            cpp,
            held: from,
            ...(element ? { element } : {}),
        });
    return converted;
}

/** `convert` of a spelled value, by what its spelling tells of it. */
export function convertSpelled(
    this: ProgramEmitter,
    spelled: Spelled,
    to: Held,
    node: ts.Node,
): string {
    // An empty slot boxes as what the pin's holds.
    const slot =
        spelled.emptySlot && to === "value"
            ? heldOptional(spelled.emptySlot, spelled.held)
            : undefined;
    return this.convert(
        slot
            ? this.convert(spelled.cpp, spelled.held, slot, node)
            : spelled.cpp,
        slot ?? spelled.held,
        to,
        node,
        spelled.absent,
        spelled.element,
    );
}

/** A native value just boxed, before its box; another as it is. */
export function unboxedSource(this: ProgramEmitter, value: Spelled): Spelled {
    const source =
        value.held === "value" ? this.conversions.get(value.cpp) : undefined;
    return source && nativeHeld(source.held) ? { ...value, ...source } : value;
}

export function conversion(
    this: ProgramEmitter,
    cpp: string,
    from: Held,
    to: Held,
    node: ts.Node,
    absent?: "null" | "undefined",
    element?: string,
): string {
    if (to === "void") return `static_cast<void>(${cpp})`;
    if (from === "void") return `(${cpp}, ${this.undefinedAs(to, node)})`;
    if (from === "json") {
        if (to === "value") return `bbl::ir::from_json(${cpp})`;
        if (to === "number") return `(${cpp}).to_number()`;
        if (to === "string") return `(${cpp}).to_string()`;
        if (to === "boolean") return `(${cpp}).truthy()`;
        // Several primitives, which a JSON value holds as it is.
        if (isPrimitiveVariant(to))
            return this.convert(
                `bbl::ir::from_json(${cpp})`,
                "value",
                to,
                node,
            );
        return this.readParsed(cpp, to, node);
    }
    const withAbsent = (synthesized: string): string =>
        cpp === UNDEFINED_VALUE_CPP || cpp === NULL_VALUE_CPP
            ? synthesized
            : `(static_cast<void>(${cpp}), ${synthesized})`;
    if (to === "json") {
        if (from === "number") return `bbl::js::JsonValue::from_number(${cpp})`;
        if (from === "string") return `bbl::js::JsonValue::from_string(${cpp})`;
        if (from === "boolean")
            return `bbl::js::JsonValue::from_boolean(${cpp})`;
        if (from === "value") {
            if (absent === "undefined")
                return withAbsent("bbl::js::JsonValue{}");
            if (absent === "null")
                return withAbsent("bbl::js::JsonValue::null_value()");
            return `bbl::ir::to_json(${cpp})`;
        }
    }
    const fromVariant = variantOf(from);
    const toVariant = variantOf(to);
    if (fromVariant || toVariant) {
        const hasAbsent = (
            v: { readonly absent: "none" | "null" | "undefined" | "both" },
            a: "null" | "undefined",
        ): boolean => v.absent === a || v.absent === "both";
        if (fromVariant && to === "value")
            return isPrimitiveVariant(from)
                ? `bbl::ir::box_variant(${cpp})`
                : this.boxNative(cpp, from, node);
        if (toVariant && from === "value") {
            if (absent !== undefined && hasAbsent(toVariant, absent))
                return withAbsent(
                    `${this.heldType(to)}(std::in_place_type<${absent === "null" ? "bbl::ir::Null" : "bbl::ir::Undefined"}>)`,
                );
            return isPrimitiveVariant(to)
                ? `bbl::ir::unbox_variant<${this.heldType(to)}>(${cpp})`
                : this.unboxNative(cpp, to, node);
        }
        if (toVariant && !fromVariant) {
            if (toVariant.members.some((m) => heldEquals(m, from))) {
                if (
                    structOf(from) !== undefined &&
                    toVariant.absent !== "none"
                ) {
                    const noneTag =
                        toVariant.absent === "undefined"
                            ? "bbl::ir::Undefined"
                            : "bbl::ir::Null";
                    return readOften(
                        cpp,
                        "r",
                        (r) =>
                            `${r} ? ${this.heldType(to)}(std::in_place_type<${this.heldType(from)}>, ${r}) : ${this.heldType(to)}(std::in_place_type<${noneTag}>)`,
                    );
                }
                return `${this.heldType(to)}(std::in_place_type<${this.heldType(from)}>, ${cpp})`;
            }
            const fromOpt = optionalOf(from);
            // One that may be null, and itself undefined.
            if (
                fromOpt &&
                (optionalOf(fromOpt.value) ?? variantOf(fromOpt.value))
            ) {
                if (!hasAbsent(toVariant, fromOpt.absent))
                    return this.convert(
                        presentCpp(cpp, node, element),
                        fromOpt.value,
                        to,
                        node,
                    );
                return readOften(
                    cpp,
                    "outer",
                    (outer) =>
                        `${outer}.has_value() ? ${this.convert(`*${outer}`, fromOpt.value, to, node)} : ${this.heldType(to)}(std::in_place_type<${fromOpt.absent === "null" ? "bbl::ir::Null" : "bbl::ir::Undefined"}>)`,
                );
            }
            if (
                fromOpt &&
                toVariant.members.some((m) => heldEquals(m, fromOpt.value))
            ) {
                if (hasAbsent(toVariant, fromOpt.absent)) {
                    const noneTag =
                        fromOpt.absent === "null"
                            ? "bbl::ir::Null"
                            : "bbl::ir::Undefined";
                    return readOften(
                        cpp,
                        "opt",
                        (opt) =>
                            `${opt}.has_value() ? ${this.heldType(to)}(std::in_place_type<${this.heldType(fromOpt.value)}>, *${opt}) : ${this.heldType(to)}(std::in_place_type<${noneTag}>)`,
                    );
                }
                return `${this.heldType(to)}(std::in_place_type<${this.heldType(fromOpt.value)}>, bbl::ir::present_optional(${cpp}, ${siteLiteral(node)}))`;
            }
        }
        if (fromVariant && !toVariant) {
            if (fromVariant.members.some((m) => heldEquals(m, to))) {
                const id = structOf(to);
                const none =
                    id === undefined ? "none" : this.nativeStruct(id).absent;
                // An object's reference is null where it is absent.
                return none !== "none" && hasAbsent(fromVariant, none)
                    ? `bbl::ir::variant_as_optional<${this.heldType(to)}>(${cpp}, ${none === "null"}, ${siteLiteral(node)}).value_or(${this.heldType(to)}{})`
                    : `bbl::ir::variant_as<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
            }
            const toOpt = optionalOf(to);
            if (
                toOpt &&
                fromVariant.members.some((m) => heldEquals(m, toOpt.value))
            )
                return `bbl::ir::variant_as_optional<${this.heldType(toOpt.value)}>(${cpp}, ${toOpt.absent === "null"}, ${siteLiteral(node)})`;
            if (isPrimitiveVariant(from) && unboxedTypes.has(to))
                return this.convert(
                    `bbl::ir::box_variant(${cpp})`,
                    "value",
                    to,
                    node,
                );
        }
        if (fromVariant && toVariant) {
            const absentSubset =
                fromVariant.absent === "none" ||
                (fromVariant.absent === "null" &&
                    hasAbsent(toVariant, "null")) ||
                (fromVariant.absent === "undefined" &&
                    hasAbsent(toVariant, "undefined")) ||
                (fromVariant.absent === "both" && toVariant.absent === "both");
            const memberSubset = fromVariant.members.every((m) =>
                toVariant.members.some((t) => heldEquals(m, t)),
            );
            if (absentSubset && memberSubset)
                return `bbl::ir::variant_widen<${this.heldType(to)}>(${cpp})`;
            return `bbl::ir::variant_narrow<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
        }
        return refuse(
            node,
            `A ${formatHeld(from)} is used as a ${formatHeld(to)}; the IR states no conversion.`,
        );
    }
    // An AssetContainer the program built as an object of its own
    // (`bbl::ir::Container`).
    if (
        handleOf(optionalOf(to)?.value ?? to) === "asset" &&
        structOf(optionalOf(from)?.value ?? from) !== undefined
    )
        return this.convert(
            this.convert(cpp, from, "value", node, absent, element),
            "value",
            to,
            node,
            absent,
        );
    // A primitive or native value that may be absent: a primitive boxed
    // as its value or its absent one, unboxed from undefined or null (the
    // one it stands for); its value where narrowing proved it present;
    // made of its value.
    const fromOptional = optionalOf(from);
    const toOptional = optionalOf(to);
    if (fromOptional || toOptional) {
        const boxes = (optional: { readonly value: Held }) =>
            unboxedTypes.has(optional.value);
        const optFromHandle = fromOptional
            ? handleOf(fromOptional.value)
            : undefined;
        const optToHandle = toOptional ? handleOf(toOptional.value) : undefined;
        // None is the absent constant it stands for.
        if (fromOptional && to === "value" && absent === fromOptional.absent)
            return withAbsent(
                fromOptional.absent === "null"
                    ? NULL_VALUE_CPP
                    : UNDEFINED_VALUE_CPP,
            );
        if (fromOptional && to === "value" && boxes(fromOptional))
            return `bbl::ir::box_optional(${cpp}, ${fromOptional.absent === "null"})`;
        if (fromOptional && to === "value" && optFromHandle !== undefined) {
            const targetType =
                optFromHandle === "engine"
                    ? "bbl::StoredEngine"
                    : this.heldType(fromOptional.value);
            return `bbl::ir::box_optional_engine<${targetType}>(${cpp}, ${fromOptional.absent === "null"})`;
        }
        // The absent constant it stands for is none; null, where a
        // struct reference stands for undefined, a reference to none.
        if (toOptional && from === "value" && absent === toOptional.absent)
            return withAbsent(`${this.heldType(to)}()`);
        // The other absent constant: present, as its value holds it (a
        // struct reference to none, an inner optional's none).
        if (
            toOptional &&
            from === "value" &&
            absent !== undefined &&
            (structOf(toOptional.value) !== undefined ||
                optionalOf(toOptional.value) !== undefined)
        )
            return `${this.heldType(to)}(${this.convert(cpp, "value", toOptional.value, node, absent)})`;
        const optToTyped = toOptional ? typedOf(toOptional.value) : undefined;
        if (toOptional && from === "value" && boxes(toOptional))
            return `bbl::ir::unbox_optional<${this.heldType(toOptional.value)}>(${cpp}, ${toOptional.absent === "null"})`;
        if (toOptional && from === "value" && optToHandle !== undefined)
            return `bbl::ir::unbox_optional_engine<${this.heldType(toOptional.value)}>(${cpp}, ${toOptional.absent === "null"}, ${stringLiteral(engineObjectLabel(optToHandle))})`;
        if (toOptional && from === "value" && optToTyped !== undefined)
            return `bbl::ir::optional_typed_array<${optToTyped}>(${cpp}, "A typed array", ${toOptional.absent === "null"})`;
        if (fromOptional && to === "value")
            return this.boxNative(cpp, from, node);
        if (toOptional && from === "value")
            return this.unboxNative(cpp, to, node);
        if (fromOptional && heldEquals(to, fromOptional.value)) {
            if (!this.takesPresent(from, to))
                return `${cpp}.value_or(${this.heldType(to)}{})`;
            // The value inside the storage it reads, which it keeps.
            const present = presentCpp(cpp, node, element);
            if (this.unchanging.has(cpp)) this.unchanging.add(present);
            return present;
        }
        if (toOptional && heldEquals(from, toOptional.value))
            return optToHandle !== undefined &&
                !(holdsNull(from) && toOptional.absent === "undefined")
                ? `bbl::ir::optional_engine_handle<${this.heldType(toOptional.value)}>(${cpp})`
                : toOptional.absent === "undefined" && this.nonNullStruct(from)
                  ? `bbl::ir::optional_nonnull_ref(${cpp})`
                  : `${this.heldType(to)}(${cpp})`;
        // Same outer absence tag wrapping/unwrapping an inner optional (e.g.
        // `optional<undefined, T>` <-> `optional<undefined, optional<null, T>>`).
        if (
            fromOptional &&
            toOptional &&
            fromOptional.absent === toOptional.absent
        ) {
            const toInner = optionalOf(toOptional.value);
            if (toInner && heldEquals(fromOptional.value, toInner.value)) {
                const type = this.heldType(to);
                const inner = this.heldType(toOptional.value);
                if (namesStorage(cpp))
                    return `(${cpp}.has_value() ? ${type}(${inner}(*${cpp})) : ${type}())`;
                const tmp = this.temporary();
                return inPlaceCpp({
                    type,
                    body: {
                        run: `auto ${tmp} = ${cpp};`,
                        test: `${tmp}.has_value()`,
                        then: { value: `${inner}(std::move(*${tmp}))` },
                        otherwise: { value: `${type}()` },
                    },
                });
            }
            const fromInner = optionalOf(fromOptional.value);
            if (fromInner && heldEquals(fromInner.value, toOptional.value)) {
                // The inner optional is the storage it reads, which it keeps.
                const inner = `bbl::ir::present_inner(${cpp}, ${siteLiteral(node)})`;
                if (this.unchanging.has(cpp)) this.unchanging.add(inner);
                return inner;
            }
        }
        // An optional of an optional: its value, present, as the other.
        if (fromOptional && optionalOf(fromOptional.value) && to !== "value")
            return this.convert(
                presentCpp(cpp, node, element),
                fromOptional.value,
                to,
                node,
            );
        if (toOptional && optionalOf(toOptional.value) && from !== "value")
            return `${this.heldType(to)}(${this.convert(cpp, from, toOptional.value, node, absent, element)})`;
        // One standing for the other absent value: through its box.
        if (
            fromOptional &&
            toOptional &&
            heldEquals(fromOptional.value, toOptional.value) &&
            (boxes(fromOptional) || optFromHandle !== undefined)
        )
            return this.conversion(
                this.convert(cpp, from, "value", node, absent),
                "value",
                to,
                node,
                absent,
            );
        // Another: present, as its type says it is not the absent one.
        if (
            fromOptional &&
            toOptional &&
            fromOptional.absent !== toOptional.absent &&
            heldEquals(fromOptional.value, toOptional.value)
        )
            return `${this.heldType(to)}(${presentCpp(cpp, node, element)})`;
        // A value of several kinds that may be absent, as one of them.
        if (
            fromOptional &&
            toOptional &&
            fromOptional.absent === toOptional.absent &&
            variantOf(fromOptional.value)
        )
            return readOften(
                cpp,
                "given",
                (given) =>
                    `${given}.has_value() ? ${this.heldType(to)}(${this.convert(`*${given}`, fromOptional.value, toOptional.value, node)}) : ${this.heldType(to)}()`,
            );
        // A scene node and a node handle it unites, when either or both
        // sides may be absent: checked through the union's handle or box.
        if (
            fromOptional &&
            toOptional &&
            isSceneNodeBridge(optFromHandle, optToHandle)
        )
            return this.conversion(
                this.convert(cpp, from, "value", node, absent),
                "value",
                to,
                node,
                absent,
            );
        if (
            fromOptional &&
            !toOptional &&
            isSceneNodeBridge(optFromHandle, handleOf(to))
        )
            return this.convert(
                presentCpp(cpp, node, element),
                fromOptional.value,
                to,
                node,
            );
        if (
            !fromOptional &&
            toOptional &&
            isSceneNodeBridge(handleOf(from), optToHandle)
        )
            return `bbl::ir::optional_engine_handle<${this.heldType(toOptional.value)}>(${this.convert(cpp, from, toOptional.value, node, absent)})`;
        return refuse(
            node,
            `A ${formatHeld(from)} is used as a ${formatHeld(to)}; the IR states no conversion.`,
        );
    }
    // A SpriteAtlas the pin takes as data, which a program may build as a
    // plain object: the engine's atlas of it, made once (`sprite_atlas_of`).
    if (
        handleOf(to) === "sprite-atlas" &&
        (from === "value" || structOf(from) !== undefined) &&
        this.engineProgram
    )
        return `bbl::ir::sprite_atlas_of(${STORED_ENGINE_CPP}, ${this.convert(cpp, from, "value", node)})`;
    // An object native code holds is the same object in a dynamic place,
    // its reference boxed. An absent constant is a struct reference to none.
    if (nativeHeld(from) || nativeHeld(to)) {
        // A field declared without a value holds its closure once set, and
        // one its object lacks is none, which a call finds no function.
        if (
            (structOf(to) !== undefined ||
                closureOf(to) !== undefined ||
                functionRefOf(to) !== undefined) &&
            from === "value" &&
            absent !== undefined
        )
            return withAbsent(`${this.heldType(to)}{}`);
        // A dynamic typed array where native ones are (storage's
        // `unboxedTyped`): its native handle, sharing its elements.
        const typed = typedOf(to);
        if (from === "value" && typed)
            return `bbl::ir::typed_array<${typed}>(${cpp}, "A typed array")`;
        if (to === "value") return this.boxNative(cpp, from, node);
        if (from === "value") return this.unboxNative(cpp, to, node);
        // An array an operation makes of a document's elements, held
        // with the program's.
        const read = elementsOf(to);
        if (elementsOf(from) === "json" && read) {
            this.readsData(read);
            return `bbl::ir::read_elements<${this.heldType(read)}>(${cpp}, ${siteLiteral(node)})`;
        }
        return refuse(
            node,
            `A native ${formatHeld(from)} is used as a ${formatHeld(to)}; storage holds no conversion.`,
        );
    }
    // An engine object is its native handle; in a dynamic place, its handle
    // boxed (`bbl::ir::EngineObject`) as its held type (a loaded file
    // texture as the stored texture a texture handle is), unboxed checked
    // to be one of `to`.
    const fromHandle = handleOf(from);
    const toHandle = handleOf(to);
    if (fromHandle || toHandle) {
        if (fromHandle && to === "value")
            // The engine boxes as its stored engine, from whichever form
            // spells it (its creation's owner, a reference, the stored one).
            return fromHandle === "engine"
                ? `bbl::ir::box_engine<bbl::StoredEngine>(bbl::StoredEngine(${cpp}))`
                : `bbl::ir::box_engine<${this.heldType(from)}>(${cpp})`;
        if (toHandle && from === "value") {
            // Loaded, or the program's own object: read for the operation alone.
            if (toHandle === "asset" && ownContainers(this.program).length)
                return `bbl::ir::Container(${cpp}, ${stringLiteral(engineObjectLabel(toHandle))})`;
            const unboxed = `bbl::ir::unbox_engine<${this.heldType(to)}>(${cpp}, ${stringLiteral(engineObjectLabel(toHandle))})`;
            // A scene's operations take it by reference: the unboxed view
            // of its shared state as an lvalue (`as_lvalue`).
            return toHandle === "scene"
                ? `bbl::ir::as_lvalue(${unboxed})`
                : unboxed;
        }
        // A scene node and a node handle it unites, either way (a type
        // guard's narrowing): through its engine object, checked.
        if (isSceneNodeBridge(fromHandle, toHandle))
            return `bbl::ir::unbox_engine<${this.heldType(to)}>(bbl::ir::box_engine<${this.heldType(from)}>(${cpp}), ${stringLiteral(engineObjectLabel(toHandle!))})`;
        return refuseEngine(
            node,
            `An engine object (${formatHeld(from)}) is used as a ${formatHeld(to)}.`,
        );
    }
    if (to === "value")
        return `bbl::ir::${entryOf(from) ? "box_native" : "box"}(${cpp})`;
    if (from === "value") return `bbl::ir::unbox<${this.heldType(to)}>(${cpp})`;
    return refuse(
        node,
        `A ${formatHeld(from)} is used as a ${formatHeld(to)}; the IR states no conversion.`,
    );
}

export function boxed(
    this: ProgramEmitter,
    operand: Spelled,
    node: ts.Node,
): string {
    return this.convertSpelled(operand, "value", node);
}

/** ToNumber of the value, for the operators that convert. */
export function numeric(
    this: ProgramEmitter,
    operand: Spelled,
    node: ts.Node,
): string {
    if (operand.exact) return this.numeric(operand.exact(), node);
    if (variantOf(operand.held))
        return `bbl::ir::variant_to_number(${operand.cpp})`;
    const opt = optionalOf(operand.held);
    if (opt?.value === "number") {
        const absentVal =
            opt.absent === "null"
                ? "0.0"
                : "std::numeric_limits<double>::quiet_NaN()";
        return `${asOperand(operand, CPP_PRECEDENCE.postfix)}.value_or(${absentVal})`;
    }
    switch (operand.held) {
        case "number":
            return operand.cpp;
        case "boolean":
            return `(${asOperand(operand, CPP_PRECEDENCE.logicalOr)} ? 1.0 : 0.0)`;
        case "string":
            return `bbl::js::number_from_string(${operand.cpp})`;
        case "json":
            return `${asOperand(operand, CPP_PRECEDENCE.postfix)}.to_number()`;
        case "bigint":
            return refuse(node, "A BigInt mixed with numbers is not spelled.");
        default:
            return `bbl::ir::to_number(${this.boxed(operand, node)})`;
    }
}

/** An operand of a concatenation, spelled into its text where the native form allows it. */
export function concatPart(
    this: ProgramEmitter,
    cpp: string,
    kind: Held,
    node: ts.Node,
): string {
    if (kind === "number") return jsNumberPart(cpp);
    const optional = optionalOf(kind);
    switch (optional?.value) {
        case "number":
            return jsOptionalPart(cpp, "number", optional.absent);
        case "string":
        case "boolean":
            return jsOptionalPart(cpp, "text", optional.absent);
        default:
            return this.stringOf({ cpp, held: kind }, node);
    }
}

/** ToString of the value. */
export function stringOf(
    this: ProgramEmitter,
    operand: Spelled,
    node: ts.Node,
): string {
    if (operand.exact) return this.stringOf(operand.exact(), node);
    if (variantOf(operand.held))
        return `bbl::ir::variant_to_string(${operand.cpp})`;
    const optional = optionalOf(operand.held);
    switch (optional?.value) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            return `bbl::ir::optional_to_string(${operand.cpp}, "${optional.absent}")`;
    }
    switch (operand.held) {
        case "string":
            return operand.cpp;
        case "number":
        case "boolean":
        case "bigint":
            return `bbl::ir::to_string(${operand.cpp})`;
        case "json":
            return `${asOperand(operand, CPP_PRECEDENCE.postfix)}.to_string()`;
        default:
            return `bbl::ir::to_string(${this.boxed(operand, node)})`;
    }
}
