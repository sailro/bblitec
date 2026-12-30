/**
 * The C++ of places: property and element reads, writes, deletions,
 * assignments and updates.
 */
import ts from "typescript";
import { stringLiteralValues } from "../compiler/type-facts.js";
import { isTopLevelWindow, libraryName } from "../compiler/symbols.js";
import { stringLiteral } from "../cpp-literals.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import {
    IR_CANVAS_HEADER,
    offscreenCanvasSizeCpp,
    offscreenCanvasSizeStoreCpp,
} from "../compiler/canvas.js";
import {
    offscreen2DReadCpp,
    offscreen2DStoreCpp,
} from "../compiler/canvas-2d.js";
import { jsNumberPart, jsStringLength } from "../compiler/js-cpp-spelling.js";
import {
    DOCUMENT_TITLE_CPP,
    optionalOf,
    nativeContainerProperty,
    intrinsicInterface,
    closureOf,
    functionRefOf,
    dictionaryOf,
    elementsOf,
    entriesOf,
    handleOf,
    heldEquals,
    heldHandle,
    heldOptional,
    orUndefined,
    indexedElements,
    joinHeld,
    membersOf,
    structOf,
    typedOf,
    variantNumbers,
    variantOf,
    type Held,
} from "./intrinsics.js";
import { memo } from "./memo.js";
import type { IrArgument, IrExpression, IrLayout, IrPlace } from "./model.js";
import { getterField } from "./model.js";
import { IrRefusal, refuse } from "./refusal.js";
import { unview } from "./engine.js";
import { windowLocationStoreCpp } from "../compiler/window-events.js";
import { type EngineOperand } from "./emit-engine.js";
import { walker } from "./walk.js";
import { cppPrecedence as CPP_PRECEDENCE } from "../lowering/pinned-numeric-expression.js";
import { constantIndex, presentEngineHandleKind } from "./storage.js";
import { isStaticNumberType } from "./storage-types.js";
import {
    inPlaceCpp,
    namesStorage,
    readOften,
    type InPlace,
} from "../cpp-in-place.js";
import { placed } from "./emit-statements.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    directSelectorReadInfo,
    held,
    siteLiteral,
    isElidedNeverSetField,
    isNeverSet,
    nativeHeld,
    neverNullish,
    asOperand,
    type Spelled,
    type Operand,
    type SelectorValueCache,
    type Scope,
    type SpelledPlace,
    NULL_VALUE_CPP,
    UNDEFINED_VALUE_CPP,
    rebound,
} from "./emit-spelled.js";

function selectorReadKey(site: {
    readonly object: IrExpression;
    readonly name: string;
}): string | undefined {
    const segments: string[] = [site.name];
    let current = unview(site.object);
    while (current.kind === "property" || current.kind === "optional-chain") {
        if (current.kind === "optional-chain") {
            current = unview(current.value);
            continue;
        }
        segments.push(current.name);
        current = unview(current.object);
    }
    if (current.kind !== "local") return undefined;
    return `local:${current.local.id}:${segments.reverse().join(".")}`;
}

/** Like `selectorReadKey`, but only for direct non-optional property chains rooted at a local. */
function directSelectorReadKey(site: {
    readonly object: IrExpression;
    readonly name: string;
}): string | undefined {
    return directSelectorReadInfo(site)?.key;
}

/** A declared lane selects a guarded fast path, never a reinterpretation. */
function typedLaneHint(type: ts.Type | undefined): string {
    const lane = type && typedArrayClassElementCpp(libraryName(type) ?? "");
    return lane ? `<${lane}>` : "";
}

function offscreenMember(site: {
    readonly object: IrExpression;
    readonly name: string;
}): string | undefined {
    const type = intrinsicInterface(site.object);
    return type === "OffscreenCanvas" ||
        type === "ImageBitmap" ||
        type === "OffscreenCanvasRenderingContext2D"
        ? type
        : undefined;
}

/** The most native kinds a read of a dynamic object tests it for (`boxedNativeRead`). */
const MAX_BOXED_KINDS = 4;

/**
 * `object.name`: through the object's shape, with the site's inline
 * cache. The one owner of property reads (a proven single-layout site's
 * direct field access comes here).
 */
export function propertyRead(
    this: ProgramEmitter,
    object: Spelled & Pick<Operand, "local">,
    name: string,
    node: ts.Node,
    site?: (IrExpression | IrPlace) & { kind: "property" },
    selectorReads?: Map<string, string>,
    selectorValues?: SelectorValueCache,
): Spelled {
    const canvas = site && offscreenMember(site);
    if (canvas) {
        this.bodyHeaders.push(IR_CANVAS_HEADER);
        const self = this.boxed(object, node);
        if (canvas === "OffscreenCanvasRenderingContext2D") {
            if (name === "canvas")
                return {
                    cpp: `bbl::ir::offscreen_context(${self})`,
                    held: heldHandle("offscreen-canvas"),
                };
            return (
                offscreen2DReadCpp(self, name) ??
                refuse(node, `Offscreen 2D ${name} is not supported.`)
            );
        } else if (name === "width" || name === "height") {
            return {
                cpp:
                    canvas === "ImageBitmap"
                        ? `bbl::ir::image_bitmap(${self}).${name}()`
                        : offscreenCanvasSizeCpp(
                              `bbl::ir::offscreen_canvas(${self})`,
                              name,
                          ),
                held: "number",
            };
        }
    }
    if (object.held === "string" && name === "length")
        return {
            cpp: jsStringLength(object.cpp),
            held: "number",
        };
    // A native struct's field; a native array's length; a native variant's common field.
    object = this.presentNative(object, node);
    const objVariant = variantOf(object.held);
    if (objVariant && objVariant.absent === "none") {
        if (
            name === "length" &&
            objVariant.members.every(
                (m) =>
                    m === "string" ||
                    elementsOf(m) !== undefined ||
                    typedOf(m) !== undefined ||
                    (structOf(m) !== undefined &&
                        this.nativeStruct(structOf(m)!).length !== undefined),
            )
        ) {
            const arms = objVariant.members.map((m) => {
                const cppType = this.heldType(m);
                const expr =
                    m === "string"
                        ? "bbl::js::string_length(item)"
                        : structOf(m) !== undefined
                          ? `${this.nativeStruct(structOf(m)!).length!.toFixed(1)}`
                          : "static_cast<double>(item.size())";
                return `if constexpr (std::is_same_v<U, ${cppType}>) return ${expr};`;
            });
            return {
                cpp: `std::visit([](const auto& item) -> double { using U = std::decay_t<decltype(item)>; ${arms.join(" else ")} }, ${object.cpp})`,
                held: "number",
            };
        }
        if (objVariant.members.every((m) => structOf(m) !== undefined)) {
            interface Arm {
                cppType: string;
                expr: string;
                /** Undefined: a field nothing sets. */
                held: Held | undefined;
            }
            let runsGetter = false;
            const perArm = objVariant.members.map((m): Arm => {
                const sid = structOf(m)!;
                const getter = this.nativeAccessor(sid, name)?.get;
                runsGetter ||= getter !== undefined;
                if (getter)
                    return {
                        cppType: this.heldType(m),
                        expr: `${this.functionNames.get(getter)!}(item)`,
                        held: held(this.resultRepresentation(getter)),
                    };
                const structMeta = this.nativeStruct(sid);
                const unnamed = this.unnamedRead(sid, "item", name);
                if (unnamed)
                    return {
                        cppType: this.heldType(m),
                        expr: unnamed,
                        held: "value",
                    };
                if (isNeverSet(structMeta, this.structField(sid, name)?.field))
                    return {
                        cppType: this.heldType(m),
                        expr: UNDEFINED_VALUE_CPP,
                        held: undefined,
                    };
                const field = this.nativeField(sid, name, node);
                return {
                    cppType: this.heldType(m),
                    expr: `item->${field.cpp}`,
                    held: field.held,
                };
            });
            const kinds = perArm.flatMap((arm) => arm.held ?? []);
            const resultHeld =
                kinds.length === perArm.length &&
                kinds.every((kind) => heldEquals(kind, kinds[0]!))
                    ? kinds[0]!
                    : joinHeld(
                          kinds,
                          new Set(
                              kinds.length < perArm.length
                                  ? (["undefined"] as const)
                                  : [],
                          ),
                      );
            const resultType = this.heldType(resultHeld);
            const branches = perArm.map(
                (arm) =>
                    `if constexpr (std::is_same_v<U, ${arm.cppType}>) return ${arm.held ? this.convert(arm.expr, arm.held, resultHeld, node) : this.convert(arm.expr, "value", resultHeld, node, "undefined")};`,
            );
            return {
                cpp: `std::visit([](const auto& item) -> ${resultType} { using U = std::decay_t<decltype(item)>; ${branches.join(" else ")} }, ${runsGetter ? this.receiverArgument(object) : object.cpp})`,
                held: resultHeld,
            };
        }
    }
    const struct = structOf(object.held);
    // A tuple's length: one a use reads is the same for all its literals.
    const tupleLength =
        struct === undefined ? undefined : this.nativeStruct(struct).length;
    if (name === "length" && tupleLength !== undefined)
        return {
            cpp: `(static_cast<void>(${object.cpp}), ${tupleLength.toFixed(1)})`,
            held: "number",
        };
    if (struct !== undefined) {
        const getter = this.nativeAccessor(struct, name)?.get;
        if (getter)
            return {
                cpp: `${this.functionNames.get(getter)!}(${this.receiverArgument(object)})`,
                held: held(this.resultRepresentation(getter)),
            };
        // A field read at once reads its object in place.
        const from = object.borrowed ?? object.cpp;
        const structMeta = this.nativeStruct(struct);
        const fieldMeta = this.structField(struct, name)?.field;
        // An engine operation's own read of a getter every object has:
        // the program's reads call it as a method (`callLiteralMembers`).
        const accessor = this.structField(struct, getterField(name));
        if (
            (!fieldMeta || fieldMeta.neverSet) &&
            accessor &&
            !accessor.field.unset
        )
            return this.nativeGetterRead(
                struct,
                from,
                accessor.field.name,
                node,
            );
        if (isNeverSet(structMeta, fieldMeta)) {
            if (structMeta.absent !== "none") {
                const present = `bbl::ir::present_object(${from}, ${stringLiteral(`Cannot read properties of ${structMeta.absent} (reading '${name}')`)})`;
                const unnamed = this.unnamedRead(struct, present, name);
                return unnamed
                    ? { cpp: unnamed, held: "value" }
                    : {
                          cpp: `(static_cast<void>(${present}), ${UNDEFINED_VALUE_CPP})`,
                          held: "value",
                          absent: "undefined",
                      };
            }
            const temp = this.temporary();
            const unnamed = this.unnamedRead(struct, temp, name);
            if (unnamed)
                return {
                    cpp: readOften(from, temp, (read) =>
                        this.unnamedRead(struct, read, name)!,
                    ),
                    held: "value",
                };
            return {
                cpp: `(static_cast<void>(${from}), ${UNDEFINED_VALUE_CPP})`,
                held: "value",
                absent: "undefined",
            };
        }
        const field = this.nativeField(struct, name, node);
        const absent =
            site &&
            "type" in site &&
            nativeHeld(this.unwrapNativeHeld(field.held))
                ? this.storage.absentRead(site)
                : undefined;
        if (absent)
            return {
                cpp: `(static_cast<void>(${from}), ${absent === "null" ? NULL_VALUE_CPP : UNDEFINED_VALUE_CPP})`,
                held: "value",
                absent,
            };
        const read = `${from}->${field.cpp}`;
        // A function an object keeps is called where it is, its
        // environment not copied, while what holds the object does.
        if (
            fieldMeta?.fixed &&
            this.unchanging.has(from) &&
            closureOf(this.unwrapNativeHeld(field.held)) !== undefined
        )
            this.unchanging.add(read);
        return {
            cpp: read,
            held: field.held,
            ...(fieldMeta?.neverSet === true && field.held === "value"
                ? { absent: "undefined" as const }
                : {}),
        };
    }
    if (object.held === "json")
        return {
            cpp: `${asOperand(object, CPP_PRECEDENCE.postfix)}.read_property(${stringLiteral(name)})`,
            held: "json",
        };
    const values = dictionaryOf(object.held);
    if (values)
        return dictionaryRead(
            object.cpp,
            `std::string(${stringLiteral(name)})`,
            values,
        );
    // A native container's size, length or byte range
    // (`nativeContainerProperty`).
    const container =
        (entriesOf(object.held) && !entriesOf(object.held)?.weak) ||
        membersOf(object.held)
            ? "collection"
            : object.held === "dataview"
              ? "dataview"
              : typedOf(object.held)
                ? "typed"
                : elementsOf(object.held)
                  ? "array"
                  : undefined;
    if (container) {
        const member = nativeContainerProperty(container, name);
        if (!member)
            return refuse(
                node,
                `A native ${container === "collection" ? "map's or set's" : container === "dataview" ? "DataView's" : "array's"} '${name}' is not spelled yet.`,
            );
        return {
            cpp: `static_cast<double>(${object.cpp}.${member}())`,
            held: "number",
        };
    }
    const receiver = this.receiver(object, node);
    // An array's length, read off its elements.
    if (
        name === "length" &&
        site &&
        this.storage.representation(site.object).kind === "array"
    )
        return {
            cpp: `bbl::ir::length_of(${receiver})`,
            held: "number",
        };
    const key = stringLiteral(name);
    // One layout reaches the object: its field's slot, guarded by its
    // shape (`IrStorage.field`), with no per-site TLS cache.
    const field = site && this.fieldSlot(site);
    if (field)
        return {
            cpp: `bbl::ir::field(${receiver}, ${field}, ${key})`,
            held: "value",
            borrowed: `bbl::ir::field_in(${receiver}, ${field}, ${key})`,
            numeric: `bbl::ir::field_number(${receiver}, ${field}, ${key})`,
            checked: `bbl::ir::field_number_checked(${receiver}, ${field}, ${key})`,
        };
    let cache: string;
    if (selectorReads) {
        const read =
            (site && selectorReadKey(site)) ??
            `bbl::ir::get(${receiver}, ${key})`;
        cache = selectorReads.get(read) ?? `bbl_read_${this.temporaries++}`;
        selectorReads.set(read, cache);
    } else cache = this.cache("PropertyCache");
    if (
        site &&
        site.name !== "setSinkId" &&
        this.nonDynamicEngineHandleObject(site.object)
    ) {
        return {
            cpp: `[&](const bbl::ir::Value& obj) -> bbl::ir::Value { return obj.is<bbl::ir::EngineObject>() ? bbl::ir::Value() : bbl::ir::get(obj, ${key}, ${cache}); }(${receiver})`,
            held: "value",
        };
    }
    if (
        selectorValues &&
        site &&
        this.isPureSelectorProperty(name) &&
        !this.isHostOrEngineReceiver(site.object)
    ) {
        const directRead = directSelectorReadKey(site);
        if (
            directRead !== undefined &&
            (!selectorValues.allowedKeys ||
                selectorValues.allowedKeys.has(directRead))
        ) {
            let entry = selectorValues.entries.get(directRead);
            if (!entry) {
                const id = selectorValues.localIndex
                    ? selectorValues.entries.size
                    : this.temporaries++;
                entry = {
                    valueName: `bbl_v_${id}`,
                    getterName: `bbl_get_${id}`,
                    receiver,
                    key,
                    cache,
                };
                selectorValues.entries.set(directRead, entry);
            }
            const call = `${entry.getterName}()`;
            return {
                cpp: call,
                held: "value",
                borrowed: call,
                numeric: `bbl::ir::number_or_nan(${call})`,
            };
        }
    }
    const read = (from: string): Spelled => ({
        cpp: `bbl::ir::get(${from}, ${key}, ${cache})`,
        held: "value",
        borrowed: `bbl::ir::get_in(${from}, ${key}, ${cache})`,
        numeric: `bbl::ir::number_or_nan(bbl::ir::get_in(${from}, ${key}, ${cache}))`,
    });
    if (site && "type" in site && !selectorReads)
        return this.boxedNativeRead(
            site,
            [receiver],
            ([from]) => read(from!),
            (native, [self]) => {
                const struct = structOf(native);
                if (struct !== undefined) {
                    const meta = this.nativeStruct(struct);
                    const field = this.structField(struct, name)?.field;
                    if (this.structField(struct, getterField(name)))
                        return undefined;
                    if (
                        !this.nativeAccessor(struct, name)?.get &&
                        !(name === "length" && meta.length !== undefined) &&
                        (!field || field.neverSet)
                    )
                        return undefined;
                }
                return this.propertyRead(
                    { cpp: self!, held: native },
                    name,
                    node,
                );
            },
        );
    return read(receiver);
}

/**
 * A read of a dynamic object that may be a native one boxed: each native
 * kind it may be (`IrStorage.mayBox`) is read as itself, `dynamic` where
 * it is none of them. `given`: the object, then the other operands, each
 * number; `native` gives none where the read is the dynamic one's.
 */
export function boxedNativeRead(
    this: ProgramEmitter,
    site: IrExpression & { kind: "property" | "element" },
    given: readonly [string, ...string[]],
    dynamic: (given: readonly string[]) => Spelled,
    native: (kind: Held, given: readonly string[]) => Spelled | undefined,
): Spelled {
    const { node } = site;
    // A native object just boxed is read as it is.
    const source = this.conversions.get(given[0]);
    if (source && nativeHeld(source.held) && /^[\w.()>*-]+$/.test(source.cpp)) {
        const direct = this.spellable(() =>
            native(source.held, [source.cpp, ...given.slice(1)]),
        );
        if (direct && direct.absent === undefined) {
            const cpp = this.spellable(() => this.boxed(direct, node));
            if (cpp !== undefined)
                return {
                    cpp,
                    held: "value",
                    ...(direct.held === "number"
                        ? { numeric: direct.cpp }
                        : {}),
                };
        }
    }
    const read = dynamic(given);
    const kinds = this.storage.mayBox(site.object).map(held);
    if (kinds.length === 0 || kinds.length > MAX_BOXED_KINDS) return read;
    const kind = this.heldOf(site);
    const [object, ...keys] = given.map(() => this.temporary());
    const [boxed, self] = [this.temporary(), this.temporary()];
    const arms = kinds.flatMap((each) => {
        const spelled = this.spellable(() =>
            native(each, [`(*${self})`, ...keys]),
        );
        return spelled && spelled.absent === undefined
            ? [{ kind: each, spelled }]
            : [];
    });
    const otherwise = dynamic([object!, ...keys]);
    /** The read as a `type`, of the natives `spell` spells it for. */
    const guarded = (
        type: string,
        spell: (spelled: Spelled) => string | undefined,
        rest: string,
    ): string | undefined => {
        const cases = arms.flatMap((arm) => {
            const cpp = this.spellable(() => spell(arm.spelled));
            return cpp === undefined
                ? []
                : [
                      `if (const auto* ${self} = ${boxed}->get_if<${this.heldType(arm.kind)}>()) return ${cpp};`,
                  ];
        });
        return cases.length === 0
            ? undefined
            : `[&](${[`const bbl::ir::Value& ${object}`, ...keys.map((key) => `double ${key}`)].join(", ")}) -> ${type} { if (const auto* ${boxed} = ${object}.get_if<bbl::ir::EngineObject>()) { ${cases.join(" ")} } return ${rest}; }(${given.join(", ")})`;
    };
    const numeric = guarded(
        "double",
        (spelled) => (spelled.held === "number" ? spelled.cpp : undefined),
        otherwise.numeric ?? `bbl::ir::number_or_nan(${otherwise.cpp})`,
    );
    const numbers = numeric ? { numeric } : {};
    if (kind === "void") return read;
    if (kind !== "value") {
        const cpp = guarded(
            this.heldType(kind),
            (spelled) => this.converted(spelled, kind, node),
            this.converted(otherwise, kind, node),
        );
        return {
            ...read,
            ...numbers,
            ...(cpp ? { directUnbox: { held: kind, cpp } } : {}),
        };
    }
    const cpp = guarded(
        "bbl::ir::Value",
        (spelled) => this.boxed(spelled, node),
        otherwise.cpp,
    );
    if (!cpp) return read;
    const checked = guarded(
        "double",
        (spelled) => (spelled.held === "number" ? spelled.cpp : undefined),
        this.converted(otherwise, "number", node),
    );
    return {
        cpp,
        held: "value",
        ...numbers,
        ...(checked ? { checked } : {}),
    };
}

/** What `spell` gives, or none where it refuses. */
export function spellable<T>(
    this: ProgramEmitter,
    spell: () => T,
): T | undefined {
    try {
        return spell();
    } catch (error) {
        if (error instanceof IrRefusal) return undefined;
        throw error;
    }
}

/**
 * Whether an unspelled property read's receiver originates from a boxed
 * audio-context handle cast to a JS interface for optional browser feature
 * detection (e.g. `ctx.setSinkId`), which `scene_node_get` never serves.
 */
export function nonDynamicEngineHandleObject(
    this: ProgramEmitter,
    object: IrExpression,
): boolean {
    const isProbeHandle = (type: ts.Type): boolean => {
        const handle = presentEngineHandleKind(type);
        if (handle === "audio-context") return true;
        if (type.isIntersection() || type.isUnion())
            return type.types.some(isProbeHandle);
        return false;
    };
    const raw = unview(object);
    if (isProbeHandle(raw.type)) return true;
    return raw.kind === "local" && this.probeHandleLocals.has(raw.local);
}

/**
 * The function giving a literal layout's shape, defined where emission
 * first reads it; layouts of one key list share one, as `Shape::literal`
 * does.
 */
export function literalShape(
    this: ProgramEmitter,
    layout: IrLayout,
): string | undefined {
    if (layout.kind !== "literal") return undefined;
    return memo(this.literalShapes, layout, () => {
        const keys = layout.fields
            .map((field) => stringLiteral(field.name))
            .join(", ");
        return memo(this.shapesByKeys, keys, () => {
            const name = `shape_${layout.id}`;
            this.shapeDefinitions.push({
                name,
                proto: `const bbl::ir::Shape& ${name}();`,
                // A function-local static: built at its first use, where an
                // allocation failure is the caller's.
                body: `const bbl::ir::Shape& ${name}() { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({${keys}}); return shape; }`,
            });
            return name;
        });
    });
}

/**
 * A property site's field as `shape(), slot` where one layout reaches
 * its object (`IrStorage.field`): a literal's shape, or the shape a
 * class's constructor leaves its fields in.
 */
export function fieldSlot(
    this: ProgramEmitter,
    site: {
        readonly object: IrExpression;
        readonly name: string;
    },
): string | undefined {
    const field = this.storage.field(site);
    if (!field) return undefined;
    const layout = field.layout;
    let shape = this.literalShape(layout);
    if (!shape && layout.class) {
        const cls = layout.class;
        shape = `class_shape_${cls.id}`;
        if (!this.classShapes.has(cls))
            this.classShapes.set(
                cls,
                `inline const bbl::ir::Shape& ${shape}() { static const bbl::ir::Shape& shape = bbl::ir::Shape::root(&${this.classNames.get(cls)!})${layout.fields.map((each) => `.with(${stringLiteral(each.name)})`).join("")}; return shape; }`,
            );
    }
    return shape && `${shape}(), ${field.slot}`;
}

/**
 * The object a read reads from, boxed: a read the object is, borrowed
 * (`Spelled.borrowed`), since the read consumes it at once.
 */
export function receiver(
    this: ProgramEmitter,
    object: Spelled,
    node: ts.Node,
): string {
    return object.borrowed ?? this.boxed(object, node);
}

/** `object.name = value` (the one owner of property writes) at `site`, as `propertyRead`. */
export function propertyWrite(
    this: ProgramEmitter,
    object: string,
    site: { readonly object: IrExpression; readonly name: string },
    value: string,
    scope: Scope,
): string {
    const { name } = site;
    const canvas = offscreenMember(site);
    if (canvas === "OffscreenCanvas" && (name === "width" || name === "height"))
        return this.engineCpp(
            offscreenCanvasSizeStoreCpp(
                `bbl::ir::offscreen_canvas(${object})`,
                name,
                `bbl::ir::to_number(${value})`,
            ),
        );
    const stored =
        canvas === "OffscreenCanvasRenderingContext2D"
            ? offscreen2DStoreCpp(object, name, value)
            : undefined;
    if (stored) {
        this.bodyHeaders.push(IR_CANVAS_HEADER);
        return `${stored};`;
    }
    const field = this.fieldSlot(site);
    return field
        ? `bbl::ir::set_field(${object}, ${field}, ${stringLiteral(name)}, ${value}${scope.strictness});`
        : `bbl::ir::set(${object}, ${stringLiteral(name)}, ${value}, ${this.cache("PropertyCache")}${scope.strictness});`;
}

/**
 * `object[index]`: an array's element directly for a number index.
 * `stateless`: the index evaluates no write (`hasEffects`, `readsNoState`).
 * `typedHandle`: the native handle sharing the elements of the typed
 * array the object is (`findTypedHandles`), which a number reads.
 */
export function elementRead(
    this: ProgramEmitter,
    object: Spelled,
    index: Spelled,
    node: ts.Node,
    stateless = false,
    receiverType?: ts.Type,
    typedHandle?: string,
): Spelled {
    if (object.held === "json") {
        const key =
            index.held === "number" ||
            index.held === "string" ||
            index.held === "json"
                ? index.cpp
                : this.boxed(index, node);
        return {
            cpp: `bbl::ir::json_read_key(${object.cpp}, ${key})`,
            held: "json",
        };
    }
    const values = dictionaryOf(this.unwrapNativeHeld(object.held));
    if (values)
        return dictionaryRead(
            this.presentNative(object, node).cpp,
            this.convertSpelled(index, "string", node),
            values,
        );
    const key = index.held === "number" ? index.cpp : this.boxed(index, node);
    // A string held unboxed is indexed in place, not copied into a value.
    if (object.held === "string" && index.held === "number")
        return {
            cpp: `bbl::ir::string_element(${object.cpp}, ${key})`,
            held: "value",
        };
    // A key that writes nothing (a local, a literal, a stateless
    // computation) cannot store over a borrowed receiver before the read
    // takes it.
    const simple =
        stateless || index.identifier === true || index.simple === true;
    const receiver = simple
        ? this.receiver(object, node)
        : this.boxed(object, node);
    const lane = index.held === "number" ? typedLaneHint(receiverType) : "";
    return {
        cpp: `bbl::ir::element(${receiver}, ${key})`,
        held: "value",
        ...(index.held === "number" && simple
            ? { borrowed: `bbl::ir::element_in(${receiver}, ${key})` }
            : {}),
        ...(index.held === "number"
            ? {
                  numeric: typedHandle
                      ? `bbl::js::number_at(${typedHandle}, ${key})`
                      : `bbl::ir::element_number${lane}(${receiver}, ${key})`,
                  checked: `bbl::ir::element_number_checked${lane}(${receiver}, ${key})`,
              }
            : {}),
    };
}

/**
 * A native array's element: checked to be in range where the read is
 * held as the element is (JavaScript's undefined has no native form),
 * none for a struct, undefined for a dynamic read.
 */
export function nativeElementRead(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "element" },
    elements: Held,
    scope: Scope,
): Spelled {
    const node = expression.node;
    const kind = this.heldOf(expression);
    const object = this.presentNativeOperand(
        this.operand(expression.object, scope),
        node,
    );
    const given = this.operand(expression.index, scope);
    // A key its type says is a number, held dynamically, is read as one.
    const index: Operand =
        given.held === "number" || !isStaticNumberType(expression.index.type)
            ? given
            : {
                  cpp: this.numeric(given, node),
                  held: "number",
                  node: given.node,
                  effects: given.effects,
                  constant: given.constant,
              };
    if (index.held !== "number")
        return refuse(node, "A native array's key is not a number.");
    return this.sequenced(
        [object, index],
        ([values, key]) =>
            this.absentFunction(expression, elements, values!, key!) ??
            this.nativeElement(values!, key!, elements, kind, node),
    );
}

/** What a read of a native array of functions gives where it finds none (`IrStorage.findsNothing`): undefined, `values` and `key` evaluated. */
export function absentFunction(
    this: ProgramEmitter,
    read: IrExpression,
    elements: Held,
    values: string,
    key: string,
): Spelled | undefined {
    return (closureOf(elements) !== undefined ||
        functionRefOf(elements) !== undefined) &&
        this.storage.findsNothing(read)
        ? {
              cpp: `(static_cast<void>(${values}), static_cast<void>(${key}), ${UNDEFINED_VALUE_CPP})`,
              held: "value",
          }
        : undefined;
}

/** `values[key]` of a native array, both evaluated, the read held as `kind` (`nativeElementRead`). */
export function nativeElement(
    this: ProgramEmitter,
    values: string,
    key: string,
    elements: Held,
    kind: Held,
    node: ts.Node,
): Spelled {
    const exact = (): Spelled => {
        const cpp = `bbl::ir::native_element_optional(${values}, ${key})`;
        const found = heldOptional("undefined", elements);
        const held = orUndefined(elements);
        const isAbsent: Spelled["isAbsent"] = (which) =>
            `bbl::ir::native_element_absent<bbl::ir::ElementAbsence::${which === "nullish" ? "either" : which}>(${values}, ${key})`;
        return variantOf(elements)
            ? { cpp: this.convert(cpp, found, held, node), held, isAbsent }
            : { cpp, held: found, element: `(${values}, ${key}`, isAbsent };
    };
    // A read that may be absent held as its value or none (checked before
    // `structOf` so `optional<undefined, struct>` stays `std::nullopt` out of range).
    const optionalKind = optionalOf(kind);
    if (optionalKind && heldEquals(optionalKind.value, elements)) {
        const nullHole = this.nonNullStruct(elements) ? "<true>" : "";
        const read = `${nullHole}(${values}, ${key}`;
        const cpp = `bbl::ir::native_element_optional${read})`;
        return {
            cpp,
            held: kind,
            element: read,
            // None is a hole, or past the end: its elements hold no null.
            ...(optionalKind.absent === "null"
                ? {
                      exact: () => ({
                          cpp,
                          held: orUndefined(elements),
                          element: read,
                      }),
                  }
                : {}),
        };
    }
    if (structOf(elements) !== undefined)
        return {
            cpp: `bbl::ir::native_element_or_none(${values}, ${key})`,
            held: elements,
            borrowed: `bbl::ir::native_element_in(${values}, ${key})`,
            // None is a null its elements hold: a value tells them apart.
            ...(this.absentIsNull(elements) ? { exact } : {}),
        };
    // One of a document's: undefined past the array's end too.
    if (elements === "json")
        return {
            cpp: `bbl::ir::native_element_optional(${values}, ${key}).value_or(bbl::js::JsonValue())`,
            held: elements,
        };
    // One that may be absent: undefined past the array's end too.
    if (optionalOf(elements)?.absent === "undefined")
        return {
            cpp: `bbl::ir::native_element_optional(${values}, ${key}).value_or(std::nullopt)`,
            held: elements,
        };
    // Another kind that holds undefined: that past the array's end.
    const absent = (variantOf(kind) ?? optionalKind)?.absent;
    if (
        kind === "value"
            ? nativeHeld(elements) || this.absentIsNull(elements)
            : (variantOf(elements) ?? optionalOf(elements)) &&
              (absent === "undefined" || absent === "both")
    )
        return {
            cpp: this.convert(
                `bbl::ir::native_element_optional(${values}, ${key})`,
                {
                    kind: "optional",
                    absent: "undefined",
                    value: elements,
                },
                kind,
                node,
            ),
            held: kind,
        };
    // A typed array's element reads as its number.
    const read = `bbl::js::array_index_checked(${values}, ${key}, ${siteLiteral(node)})`;
    const checked =
        elements === "number" ? `static_cast<double>(${read})` : read;
    const numbers =
        elements === "number"
            ? {
                  numeric: `bbl::ir::native_number_or_nan(${values}, ${key})`,
              }
            : {};
    if (kind === "value" && !nativeHeld(elements)) {
        const directUnbox =
            elements === "number" ||
            elements === "string" ||
            elements === "boolean" ||
            elements === "bigint"
                ? {
                      held: elements,
                      cpp: `bbl::ir::native_element_unbox<${this.heldType(elements)}>(${values}, ${key})`,
                  }
                : handleOf(elements) !== undefined
                  ? {
                        held: elements,
                        cpp: this.convert(
                            `bbl::ir::native_element_optional(${values}, ${key})`,
                            {
                                kind: "optional",
                                absent: "undefined",
                                value: elements,
                            },
                            elements,
                            node,
                            undefined,
                            `(${values}, ${key}`,
                        ),
                    }
                  : undefined;
        return {
            cpp: `bbl::ir::native_element(${values}, ${key})`,
            held: "value",
            ...numbers,
            ...(directUnbox ? { directUnbox } : {}),
            ...(elements === "number" ? { checked } : {}),
        };
    }
    return {
        cpp: checked,
        held: elements,
        ...numbers,
        // Null, one its elements hold, is no hole's.
        ...(this.absentIsNull(elements) ||
        variantOf(elements)?.absent === "null"
            ? { exact }
            : {}),
    };
}

// ── places ────────────────────────────────────────────────────────

/**
 * A place an assignment stores to. `settled`: nothing the assignment
 * evaluates after its object (a key, the stored value) has an effect,
 * so a native holder is read in place (`nativeHolder`).
 */
export function place(
    this: ProgramEmitter,
    target: IrPlace,
    scope: Scope,
    node: ts.Node,
    settled = false,
): SpelledPlace {
    const { value, awaitNode } = this.trackAwait(() =>
        this.spellPlace(target, scope, node, settled),
    );
    return awaitNode ? { ...value, awaitNode } : value;
}

export function spellPlace(
    this: ProgramEmitter,
    target: IrPlace,
    scope: Scope,
    node: ts.Node,
    settled: boolean,
): SpelledPlace {
    switch (target.kind) {
        case "local":
        case "static": {
            const name =
                target.kind === "static"
                    ? this.localName(target.local)
                    : this.localReference(target.local, scope, node);
            return {
                prelude: [],
                read: name,
                write: (value) => `${name} = ${value};`,
                held: this.localHeld(target.local),
                lvalue: true,
            };
        }
        case "property": {
            // A library global's member (`Math.random = seed`,
            // `globalThis.fetch = wrapped`): a stage that owns it (a
            // node-particle seed, a browser helper's erasure) consumes
            // the store before emission.
            const library = unview(target.object);
            // A navigating page's location: this document with another
            // query, or another URL.
            const program = this.engineProgram;
            if (
                library.kind === "global" &&
                library.name === "location" &&
                (target.name === "search" || target.name === "href") &&
                program
            ) {
                const member = target.name;
                return {
                    prelude: [],
                    get read(): string {
                        return (
                            program.runtimeLocation?.[member] ??
                            refuse(
                                node,
                                `A compound store to a location.${member} generation knows is not spelled.`,
                            )
                        );
                    },
                    write: (value) =>
                        `${windowLocationStoreCpp(member, value, program.documentUrl)};`,
                    held: "string",
                    lvalue: false,
                };
            }
            if (
                library.kind === "global" &&
                library.name === "document" &&
                target.name === "title"
            ) {
                return {
                    prelude: [],
                    read: DOCUMENT_TITLE_CPP,
                    write: (value) => `${DOCUMENT_TITLE_CPP} = ${value};`,
                    held: "string",
                    lvalue: true,
                };
            }
            if (library.kind === "global") {
                if (isTopLevelWindow(library.name)) {
                    const windowObj = "bbl::ir::window_object()";
                    const cache = this.cache("PropertyCache");
                    return {
                        prelude: [],
                        read: `bbl::ir::get(${windowObj}, ${stringLiteral(target.name)}, ${cache})`,
                        write: (value) =>
                            `bbl::ir::set(${windowObj}, ${stringLiteral(target.name)}, ${value}, ${cache});`,
                        held: "value",
                        lvalue: false,
                    };
                }
                return refuse(
                    node,
                    `A store to the library's '${library.name}.${target.name}' is not spelled yet.`,
                );
            }
            const container = this.unwrapNativeHeld(
                held(this.storage.representation(target.object)),
            );
            if (container === "json") {
                const holder = this.nativeHolder(target.object, scope, settled);
                const key = stringLiteral(target.name);
                return {
                    prelude: holder.prelude,
                    read: `${holder.cpp}.read_property(${key})`,
                    write: (value) =>
                        `bbl::ir::json_set_key(${holder.cpp}, std::string(${key}), ${value});`,
                    held: "json",
                    lvalue: false,
                };
            }
            const values = dictionaryOf(container);
            if (values)
                return this.dictionaryPlace(
                    target.object,
                    `std::string(${stringLiteral(target.name)})`,
                    [],
                    values,
                    scope,
                );
            // A native array's length, set: truncate or grow (`values.length = n`).
            if (target.name === "length" && elementsOf(container)) {
                const holder = this.nativeHolder(target.object, scope, settled);
                return {
                    prelude: holder.prelude,
                    read: `static_cast<double>(${holder.cpp}.size())`,
                    write: (value) =>
                        `bbl::js::array_set_length(${holder.cpp}, ${value});`,
                    held: "number",
                    lvalue: false,
                };
            }
            const struct = structOf(container);
            if (struct !== undefined) {
                // A native class's accessor runs program code that may reassign the
                // receiver binding, so always retain a value copy for accessors.
                const accessor = this.nativeAccessor(struct, target.name);
                const holder = this.nativeHolder(
                    target.object,
                    scope,
                    settled && !accessor,
                );
                if (accessor) {
                    const setter =
                        accessor.set ??
                        refuse(node, `'${target.name}' has no setter.`);
                    const parameter = setter.parameters[0];
                    return {
                        prelude: holder.prelude,
                        read: accessor.get
                            ? `${this.functionNames.get(accessor.get)!}(${holder.cpp})`
                            : refuse(node, `'${target.name}' has no getter.`),
                        write: (value) =>
                            `${this.functionNames.get(setter)!}(${[holder.cpp, ...(parameter ? [value] : [])].join(", ")});`,
                        held: parameter
                            ? this.localHeld(parameter.local)
                            : "value",
                        lvalue: false,
                    };
                }
                return this.structFieldPlace(
                    holder,
                    this.nativeField(struct, target.name, node),
                    this.addsKey(struct, target.name) ? target.name : undefined,
                );
            }
            this.dynamicReceiver(target.object, "A property store", node);
            const holder = this.temporary();
            const read = this.propertyRead(
                { cpp: holder, held: "value" },
                target.name,
                node,
                target,
            );
            return {
                prelude: [this.heldOperand(holder, target.object, scope)],
                read: this.boxed(read, node),
                write: (value) =>
                    this.propertyWrite(holder, target, value, scope),
                held: "value",
                lvalue: false,
            };
        }
        case "private": {
            const holder = this.temporary();
            const name = target.name;
            const spelled = this.privateNames.get(name)!;
            const member = name.member;
            const write = (value: string): string => {
                if (member.kind === "field")
                    return this.privateDefinitions.has(target)
                        ? `bbl::ir::private_define(${holder}, ${spelled}, ${value});`
                        : `bbl::ir::private_set(${holder}, ${spelled}, ${value});`;
                if (member.kind === "accessor" && member.set) {
                    const parameter = member.set.parameters[0];
                    const argument = parameter
                        ? [
                              this.convert(
                                  value,
                                  "value",
                                  this.localHeld(parameter.local),
                                  node,
                              ),
                          ]
                        : [];
                    return `${this.privateMemberCall(member.set, holder, name, argument, scope, node).cpp};`;
                }
                return `static_cast<void>(${value}); bbl::ir::private_unusable(${holder}, ${spelled}, true);`;
            };
            return {
                prelude: [this.heldOperand(holder, target.object, scope)],
                read: this.privateRead(holder, name, scope, node).cpp,
                write,
                held: "value",
                lvalue: false,
            };
        }
        case "element": {
            const container = this.unwrapNativeHeld(
                held(this.storage.representation(target.object)),
            );
            if (container === "json") {
                const holder = this.nativeHolder(target.object, scope, settled);
                const key = this.temporary();
                const keyOp = this.operand(target.index, scope);
                const keyType =
                    keyOp.held === "number"
                        ? "double"
                        : keyOp.held === "string"
                          ? "std::string"
                          : keyOp.held === "json"
                            ? "bbl::js::JsonValue"
                            : "bbl::ir::Value";
                const keyCpp =
                    keyOp.held === "number" ||
                    keyOp.held === "string" ||
                    keyOp.held === "json"
                        ? keyOp.cpp
                        : this.boxed(keyOp, node);
                return {
                    prelude: [
                        ...holder.prelude,
                        this.evaluatedOnce(keyType, key, keyCpp, {
                            isConst: true,
                        }),
                    ],
                    read: `bbl::ir::json_read_key(${holder.cpp}, ${key})`,
                    write: (value) =>
                        `bbl::ir::json_set_key(${holder.cpp}, ${key}, ${value});`,
                    held: "json",
                    lvalue: false,
                };
            }
            const values = dictionaryOf(container);
            if (values) {
                const key = this.temporary();
                return this.dictionaryPlace(
                    target.object,
                    key,
                    [
                        this.evaluatedOnce(
                            "std::string",
                            key,
                            this.expression(target.index, "string", scope),
                            { isConst: true },
                        ),
                    ],
                    values,
                    scope,
                );
            }
            // A native struct at a key its type names a field of, the
            // fields it names held alike: that field, in place.
            const struct = structOf(container);
            // A tuple's element at a constant index: its field.
            const at = constantIndex(target.index);
            if (
                struct !== undefined &&
                at !== undefined &&
                this.nativeStruct(struct).length !== undefined
            ) {
                const holder = this.nativeHolder(target.object, scope, settled);
                return this.structFieldPlace(
                    holder,
                    this.nativeField(struct, String(at), node),
                );
            }
            const names = stringLiteralValues(target.index.type);
            if (struct !== undefined && names) {
                const holder = this.nativeHolder(target.object, scope, settled);
                const key = this.temporary();
                const fields = [...names].map((name) =>
                    this.nativeField(struct, name, node),
                );
                const fieldHeld = fields[0]!.held;
                const alike = fields.every((field) =>
                    heldEquals(field.held, fieldHeld),
                );
                const addKey = [...names].some((name) =>
                    this.addsKey(struct, name),
                )
                    ? ` bbl::ir::add_key(${holder.cpp}->keys_, ${key});`
                    : "";
                const prelude = [
                    ...holder.prelude,
                    this.evaluatedOnce(
                        "std::string",
                        key,
                        this.expression(target.index, "string", scope),
                        { isConst: true },
                    ),
                ];
                if (!alike) {
                    // Held differently: read dynamically, stored as each
                    // field holds it.
                    const kind: Held = "value";
                    const stored = this.temporary();
                    return {
                        prelude,
                        read: this.keyedFieldRead(
                            struct,
                            holder.cpp,
                            key,
                            names,
                            kind,
                            node,
                        ),
                        write: (value) =>
                            `{ const ${this.heldType(kind)} ${stored} = ${value}; ${[
                                ...names,
                            ]
                                .map(
                                    (name, index) =>
                                        `if (${key} == ${stringLiteral(name)}) ${holder.cpp}->${fields[index]!.cpp} = ${this.convert(stored, kind, fields[index]!.held, node)};`,
                                )
                                .join(" else ")}${addKey} }`,
                        held: kind,
                        lvalue: false,
                    };
                }
                const reference = `[&]() -> ${this.heldType(fieldHeld)}& { ${[
                    ...names,
                ]
                    .map(
                        (name, index) =>
                            `if (${key} == ${stringLiteral(name)}) return ${holder.cpp}->${fields[index]!.cpp};`,
                    )
                    .join(
                        " ",
                    )} throw bbl::ir::Unsupported("A key names no field of its native struct."); }()`;
                return {
                    prelude,
                    read: reference,
                    write: (value) => `${reference} = ${value};${addKey}`,
                    held: fieldHeld,
                    lvalue: false,
                };
            }
            const alternatives = variantNumbers(container);
            const elements = indexedElements(container) ?? alternatives;
            if (elements) {
                const holder = this.nativeHolder(target.object, scope, settled);
                const key = this.temporary();
                const typed = typedOf(container) !== undefined;
                return {
                    prelude: [
                        ...holder.prelude,
                        `const double ${key} = ${this.expression(target.index, "number", scope)};`,
                    ],
                    read:
                        typed || alternatives
                            ? `static_cast<double>(bbl::js::array_index_checked(${holder.cpp}, ${key}, ${siteLiteral(node)}))`
                            : elements === "number"
                              ? // An operator takes undefined as NaN.
                                `bbl::ir::native_number_or_nan(${holder.cpp}, ${key})`
                              : `bbl::js::array_index_checked(${holder.cpp}, ${key}, ${siteLiteral(node)})`,
                    // JavaScript grows an array to the index written, and
                    // drops a typed array's store out of its range.
                    write: (value) =>
                        typed || alternatives
                            ? `bbl::js::${typed ? "typed_array_write" : "number_index_write"}(${holder.cpp}, ${key}, ${value});`
                            : `bbl::js::array_element_write(${holder.cpp}, ${key}) = ${value};`,
                    held: elements,
                    absentRead: this.nativeElement(
                        holder.cpp,
                        key,
                        elements,
                        // A struct's reference may be to none.
                        structOf(elements) !== undefined
                            ? elements
                            : orUndefined(elements),
                        node,
                    ),
                    ...(elements === "number" && !typed && !alternatives
                        ? {
                              update: (next: (old: string) => string) => {
                                  const old = this.temporary();
                                  return `bbl::js::array_element_update(${holder.cpp}, ${key}, [&](const double ${old}) { return ${next(old)}; });`;
                              },
                          }
                        : {}),
                    lvalue: false,
                };
            }
            this.dynamicReceiver(target.object, "An element store", node);
            const index = this.spell(target.index, scope);
            const holder = this.temporary();
            const key = this.temporary();
            const keyHeld: Held = index.held === "number" ? "number" : "value";
            // A typed array its function made stores a number through
            // its native handle (`findTypedHandles`).
            const typedHandle =
                keyHeld === "number"
                    ? this.typedHandle(target.object, scope)
                    : undefined;
            return {
                prelude: [
                    this.heldOperand(
                        holder,
                        target.object,
                        scope,
                        typedHandle !== undefined,
                    ),
                    this.evaluatedOnce(
                        this.heldType(keyHeld),
                        key,
                        this.convertSpelled(index, keyHeld, node),
                        { isConst: true },
                    ),
                ],
                read: `bbl::ir::element(${holder}, ${key})`,
                write: (value) =>
                    `bbl::ir::set_element(${holder}, ${key}, ${value}${scope.strictness});`,
                ...(keyHeld === "number"
                    ? {
                          writeNumber: (value: string) =>
                              typedHandle
                                  ? `bbl::js::typed_array_write(${typedHandle}, ${key}, ${value});`
                                  : `bbl::ir::set_element${typedLaneHint(target.object.type)}(${holder}, ${key}, ${value}${scope.strictness});`,
                      }
                    : {}),
                held: "value",
                lvalue: false,
            };
        }
    }
}

/**
 * An operand evaluated once, before what follows it runs, as `name`: a
 * local nothing reassigns is held by reference, the value it keeps.
 * `maybeUnused`: what follows may not read it.
 */
export function heldOperand(
    this: ProgramEmitter,
    name: string,
    expression: IrExpression,
    scope: Scope,
    maybeUnused = false,
): string {
    return this.evaluatedOnce(
        "bbl::ir::Value",
        name,
        this.expression(expression, "value", scope),
        { isConst: true, maybeUnused },
    );
}

/**
 * A native dictionary's value at `key` (a string's C++): undefined where
 * absent, as an optional for native values (a primitive, struct,
 * container, closure, etc.; one that may be null stays null) or a dynamic
 * value otherwise. A missing key naming an inherited member refuses.
 */
function dictionaryRead(object: string, key: string, values: Held): Spelled {
    const found = `bbl::ir::record_find(${object}, ${key})`;
    const absent = optionalOf(values)?.absent;
    if (absent === "undefined")
        return { cpp: `${found}.value_or(std::nullopt)`, held: values };
    return nativeHeld(values) || neverNullish(values) || absent === "null"
        ? { cpp: found, held: heldOptional("undefined", values) }
        : {
              cpp: `bbl::ir::record_value(${object}, ${key})`,
              held: "value",
          };
}

/** A native dictionary's entry at `key` (a string's C++ `prelude` declares): read as `dictionaryRead` reads it, written as an own property. */
export function dictionaryPlace(
    this: ProgramEmitter,
    object: IrExpression,
    key: string,
    prelude: readonly string[],
    values: Held,
    scope: Scope,
): SpelledPlace {
    const holder = this.nativeHolder(object, scope);
    const read = dictionaryRead(holder.cpp, key, values);
    return {
        prelude: [...holder.prelude, ...prelude],
        read: read.cpp,
        write: (value) =>
            `bbl::ir::record_set(${holder.cpp}, ${key}, ${value});`,
        held: read.held,
        writeHeld: values,
        lvalue: false,
    };
}

/**
 * A native object a store writes through, evaluated once: a local is
 * itself; another value a copy of its handle, or (`byReference`, where
 * nothing evaluated after it can change it) the handle itself, no
 * reference count moved.
 */
export function nativeHolder(
    this: ProgramEmitter,
    object: IrExpression,
    scope: Scope,
    byReference = false,
): { readonly prelude: readonly string[]; readonly cpp: string } {
    const spelled = this.spell(object, scope);
    const unwrapped = this.unwrapNativeHeld(spelled.held);
    if (!heldEquals(unwrapped, spelled.held)) {
        const holder = this.temporary();
        return {
            prelude: [
                `auto ${holder} = ${this.convertSpelled(spelled, unwrapped, object.node)};`,
            ],
            cpp: holder,
        };
    }
    if (spelled.identifier) return { prelude: [], cpp: spelled.cpp };
    const holder = this.temporary();
    // A struct's field or settled direct mutable global/celled binding is an
    // lvalue a store writes through without copying its TypedArray/Array handle;
    // narrowed reads (e.g. `present_optional` of a `const` parameter) keep a copy.
    const directMutableLocal =
        object.kind === "local" &&
        (this.globals.has(object.local) || this.celled(object.local)) &&
        heldEquals(this.localHeld(object.local), spelled.held);
    const inPlace =
        byReference &&
        (unview(object).kind === "property" || directMutableLocal);
    return {
        prelude: [`${inPlace ? "auto&&" : "auto"} ${holder} = ${spelled.cpp};`],
        cpp: holder,
    };
}

/** A place's operands, then `body`, as a lambda returning `kind`. */
export function placeLambda(
    this: ProgramEmitter,
    place: SpelledPlace,
    kind: Held,
    body: InPlace,
    bodyAwait?: ts.Node,
): string {
    return this.immediate(
        this.heldType(kind),
        { ...body, run: [...place.prelude, body.run ?? ""].join(" ") },
        place.awaitNode ?? bodyAwait,
    );
}

/**
 * Whether an assignment stores a variable's own value back (`var p = p` of
 * a parameter, `p ??= p`): its place is read alone, as C++ compilers warn
 * of the store.
 */
function storesItself({
    target,
    operator,
    value,
}: IrExpression & { kind: "assign" }): boolean {
    const stored = unview(value);
    return (
        (target.kind === "local" || target.kind === "static") &&
        stored.kind === "local" &&
        stored.local === target.local &&
        (operator === undefined ||
            operator === "&&" ||
            operator === "||" ||
            operator === "??")
    );
}

/**
 * An assignment: the place's operands, then (for a compound one) its
 * old value, then the right side, then the store, as JavaScript orders
 * them; its value is what it stored.
 */
export function assignment(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "assign" },
    kind: Held,
    scope: Scope,
): Spelled {
    const node = expression.node;
    const operator = expression.operator;
    const handleStore = this.engineHandleStore(expression, kind, scope);
    if (handleStore) return handleStore;
    if (this.assignsWorkerListener(expression)) {
        const { value: spelled, awaitNode } = this.trackAwait(() =>
            this.spell(expression.value, scope),
        );
        const listener = this.boxed(spelled, node);
        const install = `bbl::ir::add_message_listener(bbl::ir::box_engine(bbl::ir::WorkerGlobal{}), ${listener})`;
        if (kind === "void") return { cpp: install, held: "void" };
        const tmp = this.temporary();
        return {
            cpp: this.immediate(
                this.heldType(kind),
                {
                    run: `const bbl::ir::Value ${tmp} = ${listener}; bbl::ir::add_message_listener(bbl::ir::box_engine(bbl::ir::WorkerGlobal{}), ${tmp});`,
                    value: this.convert(tmp, "value", kind, node),
                },
                awaitNode,
            ),
            held: kind,
        };
    }
    const place = this.assignedPlace(expression, scope);
    if (storesItself(expression))
        return {
            cpp: this.convert(place.read, place.held, kind, node),
            held: kind,
        };
    // A field's first value no read sees (`overwritten`), where it is
    // held natively: nothing to store.
    if (expression.overwritten && place.held !== "value")
        return {
            cpp: this.undefinedAs(kind, node),
            held: kind,
        };
    const store = (value: Spelled): InPlace & { readonly run: string } => ({
        run: this.writePlace(place, value, node),
        value: this.convertSpelled(value, kind, node),
    });
    // What is stored, taken into a variable first.
    const storing = (stored: Spelled): InPlace => {
        const name = this.temporary();
        const { run, ...given } = store({ cpp: name, held: stored.held });
        return { run: `auto ${name} = ${stored.cpp}; ${run}`, ...given };
    };
    if (operator === undefined) {
        const spelled = this.spell(expression.value, scope);
        const value = this.storedValue(spelled, place, node);
        // A place written in place: the value converted as it stores,
        // the assignment's value as the expression needs it.
        if (place.lvalue && place.prelude.length === 0) {
            const awaitNode = place.awaitNode ?? value.awaitNode;
            return {
                cpp: this.convert(
                    `(${place.read} = ${this.convertSpelled(value, place.held, node)})`,
                    place.held,
                    kind,
                    node,
                ),
                held: kind,
                ...(awaitNode ? { awaitNode } : {}),
            };
        }
        return {
            cpp: this.placeLambda(place, kind, storing(value), value.awaitNode),
            held: kind,
        };
    }
    if (operator === "&&" || operator === "||" || operator === "??") {
        const { current, read } = this.assignedCurrent(place, operator, node);
        const keep = this.keepsCurrent(operator, current);
        let keptCpp = current.cpp;
        let keptHeld = current.held;
        if (operator === "??" || operator === "||") {
            let opt = optionalOf(keptHeld);
            while (opt) {
                keptCpp = `(*${keptCpp})`;
                keptHeld = opt.value;
                opt = optionalOf(keptHeld);
            }
        }
        const value = this.spell(expression.value, scope);
        return {
            cpp: this.placeLambda(
                place,
                kind,
                {
                    run: read,
                    test: keep,
                    then: {
                        value: this.convert(keptCpp, keptHeld, kind, node),
                    },
                    otherwise: storing(value),
                },
                value.awaitNode,
            ),
            held: kind,
        };
    }
    const right = this.operand(expression.value, scope);
    const inPlace = this.assignedInPlace(expression, place, right);
    if (inPlace)
        return {
            cpp: this.convert(`(${inPlace})`, "number", kind, node),
            held: kind,
        };
    const { current, read } = this.assignedCurrent(place, operator, node);
    const result = this.binary(operator, current, right, node, undefined);
    const stored = storing(result);
    return {
        cpp: this.placeLambda(
            place,
            kind,
            { ...stored, run: `${read} ${stored.run}` },
            right.awaitNode ?? result.awaitNode,
        ),
        held: kind,
    };
}

/** Whether an assignment is the worker global's `self.onmessage = listener`. */
export function assignsWorkerListener(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "assign" },
): boolean {
    const target = expression.target;
    if (
        expression.operator !== undefined ||
        target.kind !== "property" ||
        target.name !== "onmessage" ||
        this.engineProgram?.workers?.namespace === undefined
    )
        return false;
    const object = unview(target.object);
    return object.kind === "global" && object.name === "self";
}

/** An assignment's place, settled where neither its value nor its index has effects. */
export function assignedPlace(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "assign" },
    scope: Scope,
): SpelledPlace {
    const target = expression.target;
    return this.place(
        target,
        scope,
        expression.node,
        !this.expressionHasEffects(expression.value) &&
            (target.kind !== "element" ||
                !this.expressionHasEffects(target.index)),
    );
}

/** The value a plain assignment stores: an absent constant stored as a native struct reference is none. */
export function storedValue(
    this: ProgramEmitter,
    spelled: Spelled,
    place: SpelledPlace,
    node: ts.Node,
): Spelled {
    const targetHeld = place.writeHeld ?? place.held;
    return structOf(targetHeld) !== undefined &&
        spelled.held === "value" &&
        spelled.absent !== undefined
        ? {
              cpp: this.convert(
                  spelled.cpp,
                  "value",
                  targetHeld,
                  node,
                  spelled.absent,
              ),
              held: targetHeld,
          }
        : spelled;
}

/** What reading a key an object lacks gives, held as `kind`: no struct, or undefined. */
export function lackedAs(
    this: ProgramEmitter,
    kind: Held,
    node: ts.Node,
): string {
    return structOf(kind) !== undefined
        ? `${this.heldType(kind)}{}`
        : this.undefinedAs(kind, node);
}

/** The field of a native struct a key names, where the key's type names them all, as `kind`. */
export function keyedFieldRead(
    this: ProgramEmitter,
    struct: number,
    object: string,
    key: string,
    names: ReadonlySet<string>,
    kind: Held,
    node: ts.Node,
): string {
    const meta = this.nativeStruct(struct);
    const named = namesStorage(key) ? key : "key";
    const none = structOf(kind) !== undefined;
    // Another key's value, one no field of the object has, is undefined.
    const other: InPlace =
        kind === "value" || none || optionalOf(kind)?.absent === "undefined"
            ? { value: this.lackedAs(kind, node), nothing: true }
            : {
                  throws: 'bbl::ir::Unsupported("A key names no field of its native struct.")',
              };
    const body = [...names].reduceRight<InPlace>((otherwise, name) => {
        const field = this.nativeField(struct, name, node);
        const own = this.structField(struct, name)?.field;
        const read = `${object}->${field.cpp}`;
        const then: InPlace =
            own && isElidedNeverSetField(meta, own)
                ? {
                      value: none
                          ? `${this.heldType(kind)}{}`
                          : this.convert(
                                UNDEFINED_VALUE_CPP,
                                "value",
                                kind,
                                node,
                            ),
                  }
                : own?.neverSet || (field.held === "value" && none)
                  ? {
                        test: `bbl::ir::is_nullish(${read})`,
                        then: { value: `${this.heldType(kind)}{}` },
                        otherwise: {
                            throws: 'bbl::ir::Unsupported("A native struct field is not nullish.")',
                        },
                    }
                  : { value: this.convert(read, field.held, kind, node) };
        return {
            test: `${named} == ${stringLiteral(name)}`,
            then,
            otherwise,
        };
    }, other);
    return inPlaceCpp({
        type: this.heldType(kind),
        body:
            named === key
                ? body
                : { ...body, run: `const std::string& key = ${key};` },
    });
}

/** The statement storing `value` into `place`, a number through its number write. */
export function writePlace(
    this: ProgramEmitter,
    place: SpelledPlace,
    value: Spelled,
    node: ts.Node,
): string {
    return place.writeNumber && value.held === "number"
        ? place.writeNumber(value.cpp)
        : place.write(
              this.convertSpelled(value, place.writeHeld ?? place.held, node),
          );
}

/**
 * What a compound assignment starts from: its place's `current` value,
 * read once. A logical one asks whether it is absent.
 */
export function assignedCurrent(
    this: ProgramEmitter,
    place: SpelledPlace,
    operator: string,
    node: ts.Node,
): { readonly current: Operand; readonly read: string } {
    const logical = operator === "??" || operator === "||" || operator === "&&";
    const { cpp, held } = (logical && place.absentRead) || {
        cpp: place.read,
        held: place.held,
    };
    const old = this.temporary();
    return {
        current: {
            cpp: old,
            held,
            node,
            effects: false,
            constant: true,
        },
        read: this.evaluatedOnce("auto", old, cpp),
    };
}

/** The test under which `&&=`, `||=` or `??=` keeps the place's `current` value. */
export function keepsCurrent(
    this: ProgramEmitter,
    operator: "&&" | "||" | "??",
    current: Operand,
): string {
    return operator === "&&"
        ? this.negateTest(this.truthy(current)).cpp
        : operator === "||"
          ? this.truthy(current).cpp
          : this.negateTest(this.nullish(current, "nullish")).cpp;
}

/**
 * The native typed array whose buffer a view's `buffer` argument reads
 * (`bytes.buffer`): its buffer is its bytes, no ArrayBuffer object.
 */
export function nativeBufferOwner(
    this: ProgramEmitter,
    buffer: IrArgument | undefined,
): IrExpression | undefined {
    if (!buffer || buffer.spread) return undefined;
    const read = unview(buffer.value);
    return read.kind === "property" &&
        read.name === "buffer" &&
        typedOf(this.unwrapNativeHeld(this.heldOf(read.object)))
        ? read.object
        : undefined;
}

/**
 * A view of `source` at its number `bounds` (an offset, a length),
 * evaluated in order: what `view` spells of the source and of the
 * bounds, each led by a comma.
 */
export function nativeBufferView(
    this: ProgramEmitter,
    source: IrExpression,
    bounds: readonly (IrArgument | undefined)[],
    scope: Scope,
    node: ts.Node,
    view: (source: Spelled, bounds: string) => Spelled,
): Spelled {
    const viewed = this.presentNativeOperand(this.operand(source, scope), node);
    const numbers = bounds
        .filter((argument) => argument !== undefined)
        .map((argument) => this.operand(argument.value, scope));
    return this.sequenced([viewed, ...numbers], ([bytes, ...values]) =>
        view(
            { cpp: bytes!, held: viewed.held },
            values
                .map(
                    (value, index) =>
                        `, ${this.convert(value, numbers[index]!.held, "number", node)}`,
                )
                .join(""),
        ),
    );
}

/** `new DataView(buffer, offset, length)` held natively (`bbl::ir::native_data_view`). */
export function nativeDataView(
    this: ProgramEmitter,
    args: readonly IrArgument[],
    scope: Scope,
    node: ts.Node,
): Spelled {
    const [buffer, offset, length] = args;
    if (!buffer || buffer.spread)
        return refuse(node, "A native DataView views a buffer.");
    const owner = this.nativeBufferOwner(buffer);
    return this.nativeBufferView(
        owner ?? buffer.value,
        [offset, length],
        scope,
        node,
        (bytes, bounds) => ({
            cpp: `bbl::ir::native_data_view(${
                owner
                    ? `${bytes.cpp}.buffer()`
                    : `bbl::ir::array_buffer_of(${this.boxed(bytes, node)}, "DataView")`
            }${bounds})`,
            held: "dataview",
        }),
    );
}

/**
 * `new Int32Array(floats.buffer, offset, length)` held natively as
 * `result`, of a native typed array `owner`: a view sharing its bytes.
 */
export function nativeTypedView(
    this: ProgramEmitter,
    owner: IrExpression,
    bounds: readonly IrArgument[],
    result: Held,
    scope: Scope,
    node: ts.Node,
): Spelled {
    return this.nativeBufferView(
        owner,
        bounds,
        scope,
        node,
        (bytes, numbers) => ({
            cpp: `${this.heldType(result)}(${bytes.cpp}.buffer()${numbers})`,
            held: result,
        }),
    );
}

/**
 * `s += part` as a statement, `s` a string local no function writes
 * (neither captured nor global) and `part` a string or a number that
 * neither reads nor writes `s`: appended in place, copying nothing.
 */
export function stringAppend(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): string | undefined {
    if (
        expression.kind !== "assign" ||
        expression.operator !== "+" ||
        expression.target.kind !== "local"
    )
        return undefined;
    const local = expression.target.local;
    if (
        this.localHeld(local) !== "string" ||
        this.celled(local) ||
        this.globals.has(local)
    )
        return undefined;
    let touches = false;
    walker((value) => {
        if (
            (value.kind === "local" && value.local === local) ||
            ((value.kind === "assign" || value.kind === "update") &&
                value.target.kind === "local" &&
                value.target.local === local)
        )
            touches = true;
    }).expression(expression.value);
    const part = this.heldOf(expression.value);
    if (touches || (part !== "string" && part !== "number")) return undefined;
    const value = this.expression(expression.value, part, scope);
    return `bbl::js::concat_append(${this.localName(local)}, ${part === "number" ? jsNumberPart(value) : value});`;
}

/**
 * Statement-context assignment (`x = v;`, `obj.x = v;`, `x += v;`):
 * emits the store directly (or inside a plain `{ ... }` block when the
 * place needs prelude bindings) without wrapping in an IIFE lambda or
 * discarding a returned copy.
 */
export function assignmentStatement(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): readonly string[] | undefined {
    if (expression.kind !== "assign") return undefined;
    const target = expression.target;
    if (target.kind === "property" && this.engineTypeOf(target.object, true))
        return undefined;
    if (this.assignsWorkerListener(expression))
        return [`${this.assignment(expression, "void", scope).cpp};`];
    const node = expression.node;
    const operator = expression.operator;
    const place = this.assignedPlace(expression, scope);
    const itself = `static_cast<void>(${place.read});`;
    if (storesItself(expression)) return [itself];
    if (expression.overwritten && place.held !== "value") return [];
    const writeValue = (value: Spelled): string =>
        this.writePlace(place, value, node);
    if (operator === undefined) {
        const spelled = this.spell(expression.value, scope);
        const value = this.storedValue(spelled, place, node);
        // One of its values may be the variable's own (`x = found ?? x`).
        const stored = placed(value.cpp, (cpp) =>
            (target.kind === "local" || target.kind === "static") &&
            cpp === place.read
                ? itself
                : writeValue(rebound(value, cpp)),
        );
        return place.prelude.length === 0
            ? stored
            : [`{ ${[...place.prelude, ...stored].join(" ")} }`];
    }
    if (operator === "&&" || operator === "||" || operator === "??") {
        const { current, read } = this.assignedCurrent(place, operator, node);
        const keep = this.keepsCurrent(operator, current);
        const value = this.spell(expression.value, scope);
        return [
            `{ ${[...place.prelude, read, `if (!(${keep})) { ${writeValue(value)} }`].join(" ")} }`,
        ];
    }
    const right = this.operand(expression.value, scope);
    const inPlace = this.assignedInPlace(expression, place, right);
    if (inPlace) return [`${inPlace};`];
    if (place.update && right.held === "number" && !right.effects) {
        const stored = place.update((old) =>
            this.convertSpelled(
                this.binary(
                    operator,
                    {
                        cpp: old,
                        held: "number",
                        node,
                        effects: false,
                        constant: true,
                    },
                    right,
                    node,
                    undefined,
                ),
                "number",
                node,
            ),
        );
        return [`{ ${[...place.prelude, stored].join(" ")} }`];
    }
    const { current, read } = this.assignedCurrent(place, operator, node);
    const result = this.binary(operator, current, right, node, undefined);
    return [`{ ${[...place.prelude, read, writeValue(result)].join(" ")} }`];
}

/**
 * A compound assignment C++ spells itself: arithmetic on a number held
 * as an lvalue, its right side a number whose evaluation has no effect.
 */
export function assignedInPlace(
    this: ProgramEmitter,
    { target, operator }: IrExpression & { kind: "assign" },
    place: SpelledPlace,
    right: Operand,
): string | undefined {
    const arithmetic =
        operator === "+" ||
        operator === "-" ||
        operator === "*" ||
        operator === "/";
    const selfAssigns =
        target.kind === "local" && right.assigns?.has(target.local);
    return arithmetic &&
        numberLvalue(place) &&
        right.held === "number" &&
        !right.effects &&
        !selfAssigns
        ? `${place.read} ${operator}= ${right.cpp}`
        : undefined;
}

/** Whether a place is a C++ `double` lvalue, nothing to evaluate before it. */
function numberLvalue(place: SpelledPlace): boolean {
    return (
        place.lvalue && place.prelude.length === 0 && place.held === "number"
    );
}

/**
 * Statement-context update (`i++;`, `--obj.count;`): emits the increment
 * or decrement directly without an IIFE lambda or discarded result copy.
 */
export function updateStatement(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): readonly string[] | undefined {
    if (expression.kind !== "update") return undefined;
    const target = expression.target;
    if (target.kind === "property" && this.engineTypeOf(target.object, true))
        return undefined;
    const node = expression.node;
    const step = expression.operator === "++" ? "+" : "-";
    const place = this.place(
        target,
        scope,
        node,
        target.kind !== "element" || !this.expressionHasEffects(target.index),
    );
    if (numberLvalue(place)) return [`${place.read} ${step}= 1.0;`];
    if (place.update)
        return [
            `{ ${[...place.prelude, place.update((old) => `(${old} ${step} 1.0)`)].join(" ")} }`,
        ];
    const old = this.temporary();
    const body = [
        ...place.prelude,
        `const double ${old} = ${this.numeric({ cpp: place.read, held: place.held }, node)};`,
        place.write(
            this.convert(
                `(${old} ${step} 1.0)`,
                "number",
                place.writeHeld ?? place.held,
                node,
            ),
        ),
    ].join(" ");
    return [`{ ${body} }`];
}

export function update(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "update" },
    kind: Held,
    scope: Scope,
): Spelled {
    const node = expression.node;
    const target = expression.target;
    if (target.kind === "property" && this.engineTypeOf(target.object, true)) {
        const receiver = this.propertyObjectOperand(target.object, scope);
        const obj = this.temporary();
        const objOperand: EngineOperand = { ...receiver, cpp: obj };
        const read = this.engine(node, scope).read(
            objOperand,
            target.name,
            expression,
        );
        if (read.primitive === "number") {
            const old = this.temporary();
            const next = this.temporary();
            const step = expression.operator === "++" ? "+" : "-";
            const write = this.engineCpp(
                this.engine(node, scope).write(
                    objOperand,
                    target.name,
                    {
                        cpp: next,
                        expression,
                        asNumber: () => next,
                    },
                    expression,
                    undefined,
                ),
            );
            return {
                cpp: `[&]() { const auto ${obj} = ${receiver.cpp}; const double ${old} = ${read.cpp}; const double ${next} = ${old} ${step} 1.0; ${write} return ${this.convert(expression.prefix ? next : old, "number", kind, node)}; }()`,
                held: kind,
            };
        }
    }
    const place = this.place(
        target,
        scope,
        node,
        target.kind !== "element" || !this.expressionHasEffects(target.index),
    );
    const step = expression.operator === "++" ? "+" : "-";
    if (numberLvalue(place))
        return {
            cpp: this.convert(
                expression.prefix
                    ? `(${place.read} ${step}= 1.0)`
                    : `(${place.read}${step}${step})`,
                "number",
                kind,
                node,
            ),
            held: kind,
        };
    const old = this.temporary();
    const next = this.temporary();
    return {
        cpp: this.placeLambda(place, kind, {
            run: `const double ${old} = ${this.numeric({ cpp: place.read, held: place.held }, node)}; const double ${next} = ${old} ${step} 1.0; ${place.write(
                this.convert(
                    next,
                    "number",
                    place.writeHeld ?? place.held,
                    node,
                ),
            )}`,
            value: this.convert(
                expression.prefix ? next : old,
                "number",
                kind,
                node,
            ),
        }),
        held: kind,
    };
}

/** `delete o.k`, `delete o[k]`: the object, then the key, then the removal. */
export function deletion(
    this: ProgramEmitter,
    target: IrPlace & { kind: "property" | "element" },
    scope: Scope,
    node: ts.Node,
): Spelled {
    // A DOM element's dataset entry: its attribute removed.
    if (
        target.kind === "property" &&
        this.engineProgram &&
        this.engineTypeOf(target.object, true)
    ) {
        const { value: removal, awaitNode } = this.trackAwait(() =>
            this.engine(node, scope).remove?.(
                this.propertyObjectOperand(target.object, scope),
                target.name,
            ),
        );
        if (removal)
            return {
                cpp: this.immediate(
                    "bool",
                    { run: removal, value: "true" },
                    awaitNode,
                ),
                held: "boolean",
            };
    }
    // A native JSON object's own property: removed; a delete is true.
    if (this.unwrapNativeHeld(this.heldOf(target.object)) === "json") {
        const { value: spelled, awaitNode } = this.trackAwait(() => {
            const holder = this.nativeHolder(target.object, scope);
            const key =
                target.kind === "property"
                    ? `std::string(${stringLiteral(target.name)})`
                    : this.stringOf(this.operand(target.index, scope), node);
            return { holder, key };
        });
        return {
            cpp: this.immediate(
                "bool",
                {
                    run: spelled.holder.prelude.join(" "),
                    value: `bbl::ir::json_delete(${spelled.holder.cpp}, ${spelled.key})`,
                },
                awaitNode,
            ),
            held: "boolean",
        };
    }
    // A native literal's own property: its field holds none; a delete is true.
    const struct = structOf(this.unwrapNativeHeld(this.heldOf(target.object)));
    if (struct !== undefined && target.kind === "property") {
        const { value: holder, awaitNode } = this.trackAwait(() =>
            this.nativeHolder(target.object, scope),
        );
        const object = this.temporary();
        return {
            cpp: this.immediate(
                "bool",
                {
                    run: `${holder.prelude.join(" ")} [[maybe_unused]] const auto& ${object} = ${holder.cpp}; ${this.fieldRemoval(struct, target.name, object)}`,
                    value: "true",
                },
                awaitNode,
            ),
            held: "boolean",
        };
    }
    // A native dictionary's own property: removed; a delete is true.
    if (dictionaryOf(this.unwrapNativeHeld(this.heldOf(target.object)))) {
        const { value: spelled, awaitNode } = this.trackAwait(() => {
            const holder = this.nativeHolder(target.object, scope);
            const key =
                target.kind === "property"
                    ? `std::string(${stringLiteral(target.name)})`
                    : this.expression(target.index, "string", scope);
            return { holder, key };
        });
        return {
            cpp: this.immediate(
                "bool",
                {
                    run: spelled.holder.prelude.join(" "),
                    value: `bbl::ir::record_delete(${spelled.holder.cpp}, ${spelled.key})`,
                },
                awaitNode,
            ),
            held: "boolean",
        };
    }
    this.dynamicReceiver(target.object, "A delete", node);
    const object = this.operand(target.object, scope);
    const boxed: Operand = {
        ...object,
        cpp: this.boxed(object, node),
        held: "value",
    };
    if (target.kind === "property")
        return {
            cpp: `bbl::ir::remove(${boxed.cpp}, ${stringLiteral(target.name)}${scope.strictness})`,
            held: "boolean",
        };
    const key = this.operand(target.index, scope);
    return this.sequenced(
        [boxed, { ...key, cpp: this.boxed(key, node), held: "value" }],
        ([held, value]) => ({
            cpp: `bbl::ir::remove_element(${held!}, ${value!}${scope.strictness})`,
            held: "boolean",
        }),
    );
}
