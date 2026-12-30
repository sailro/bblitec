/**
 * The C++ of an expression (`spell`), stored as the kind its reader holds
 * (`spellStored`), and the order its operands are evaluated in (`sequenced`).
 */
import { site as irSite } from "./site.js";
import ts from "typescript";
import { stringLiteralValues, absentOf } from "../compiler/type-facts.js";
import { declarationOrigin } from "../compiler/symbols.js";
import { stringLiteral } from "../cpp-literals.js";
import { windowInterfaceTypeof } from "../compiler/dom-targets.js";
import {
    IR_INTRINSICS,
    optionalOf,
    regexpLiteralCpp,
    elementsOf,
    entryOf,
    formatHeld,
    handleOf,
    heldEquals,
    heldHandle,
    indexedElements,
    promiseOf,
    structOf,
    variantNumbers,
    variantOf,
    type Held,
    type IntrinsicConstant,
} from "./intrinsics.js";
import { getterProperty, type IrExpression, type IrLocal } from "./model.js";
import { refuse } from "./refusal.js";
import {
    containerLiteralEntity,
    nativeTypeof,
    pinnedWgslTemplate,
    isDecodedDocument,
    objectFields,
    renderTargetColorWrap,
    unview,
} from "./engine.js";
import { texture2DParts } from "../compiler/data-sinks/resources.js";
import { domViewOf } from "./emit-dom.js";
import {
    nativeUiStyleProperty,
    uiGetStylePropertyCpp,
} from "../compiler/ui-style-properties.js";
import { givesTheSameAnytime, hasEffects } from "./effects.js";
import { walker } from "./walk.js";
import { cppPrecedence as CPP_PRECEDENCE } from "../lowering/pinned-numeric-expression.js";
import { constantIndex } from "./storage.js";
import { constantOf } from "./constant-folding.js";
import type { ProgramEmitter } from "./emit-cpp.js";
import {
    held,
    siteLiteral,
    containerOf,
    nativeHeld,
    endsSilently,
    neverNullish,
    holdsNull,
    numberLiteral,
    asOperand,
    type Spelled,
    type Operand,
    type SelectorValueCache,
    type Scope,
    NULL_VALUE_CPP,
    UNDEFINED_VALUE_CPP,
} from "./emit-spelled.js";

function isConstant(expression: IrExpression): boolean {
    return (
        constantOf(expression) !== undefined || expression.kind === "closure"
    );
}

// ── expressions ───────────────────────────────────────────────────

/** The expression's C++ held as `target` (as storage holds it by default). */
export function expression(
    this: ProgramEmitter,
    expression: IrExpression,
    target: Held | undefined,
    scope: Scope,
): string {
    return this.spelledAs(expression, target, scope).cpp;
}

/** The expression held as `target` (as storage holds it by default), and whether evaluating it may throw. */
export function spelledAs(
    this: ProgramEmitter,
    expression: IrExpression,
    target: Held | undefined,
    scope: Scope,
): Spelled {
    // The pin's container of one entity held as an asset container: the
    // asset the native runtime holds the cloned hierarchy as
    // (`containerLiteralEntity`).
    const entity =
        target && handleOf(target) === "asset"
            ? containerLiteralEntity(expression)
            : undefined;
    if (entity && target)
        return {
            cpp: `bbl::cloned_asset_container(${this.expression(entity, heldHandle("scene-node"), scope)})`,
            held: target,
            throws: true,
        };
    const spelled = this.spell(expression, scope);
    if (!target) return spelled;
    const throws =
        spelled.throws || conversionThrows(spelled.held, target)
            ? { throws: true as const }
            : {};
    const unread = this.unreadResult(expression.type, spelled, target);
    if (unread) return { cpp: unread, held: target, ...throws };
    // An operation asks presence of a value whose type says nothing.
    if (absentOf(expression.type) !== "none")
        this.requireAbsence(expression, spelled.held, target);
    return {
        cpp: this.converted(spelled, target, expression.node),
        held: target,
        ...throws,
    };
}

/** Whether taking a value held as `held` for a `kind` may find it is none. */
function conversionThrows(held: Held, kind: Held): boolean {
    const optional = optionalOf(kind);
    return (
        !heldEquals(held, kind) &&
        kind !== "value" &&
        kind !== "void" &&
        !(optional !== undefined && heldEquals(held, optional.value))
    );
}

/**
 * What a function typed `void` gives (a callback's `list.push(x)`),
 * which nothing reads, where an optional takes it: undefined.
 */
export function unreadResult(
    this: ProgramEmitter,
    type: ts.Type,
    { cpp, held }: Spelled,
    to: Held,
): string | undefined {
    return (type.flags & ts.TypeFlags.Void) !== 0 &&
        optionalOf(to)?.absent === "undefined" &&
        !heldEquals(held, to)
        ? `(static_cast<void>(${cpp}), ${this.heldType(to)}())`
        : undefined;
}

/** Records a value held as `from`, absent as its type says it may be, made `to`, which holds no absence. */
export function requireAbsence(
    this: ProgramEmitter,
    expression: IrExpression,
    from: Held,
    to: Held,
): void {
    const absent = optionalOf(from)?.absent ?? variantOf(from)?.absent;
    if (absent === undefined || absent === "none") return;
    if (
        typeof to === "string"
            ? to !== "number" && to !== "string" && to !== "boolean"
            : optionalOf(to) !== undefined ||
              (variantOf(to)?.absent ?? "none") !== "none" ||
              structOf(to) !== undefined
    )
        return;
    const { type } = expression;
    if (
        absentOf(type) === "none" &&
        (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0
    )
        return;
    this.narrowedAbsence.set(
        irSite(expression.node),
        `${formatHeld(from)} made ${formatHeld(to)}`,
    );
}

/**
 * `convertSpelled` of a value a consumer takes: a read unboxed from where it is
 * (`Spelled.borrowed`), the conversion reading it at once.
 */
export function converted(
    this: ProgramEmitter,
    spelled: Spelled,
    to: Held,
    node: ts.Node,
): string {
    // A native element read unboxed directly without constructing a Value.
    if (
        spelled.held === "value" &&
        spelled.directUnbox &&
        heldEquals(to, spelled.directUnbox.held)
    )
        return spelled.directUnbox.cpp;
    if (spelled.nothing && !this.isDynamicBoxable(to))
        return this.absentNative(spelled.cpp, to, node);
    if (to === "value" && spelled.exact) {
        const boxed = this.converted(spelled.exact(), to, node);
        // Unboxed again, it is the read itself.
        this.conversions.set(boxed, spelled);
        return boxed;
    }
    // A read unboxed as a number without a value between.
    if (to === "number" && spelled.held === "value" && spelled.checked)
        return spelled.checked;
    return this.convertSpelled(
        spelled.held === "value" && to !== "value" && spelled.borrowed
            ? { ...spelled, cpp: spelled.borrowed }
            : spelled,
        to,
        node,
    );
}

/** A dynamic value that holds no object, as a native kind no value unboxes to: its absence. */
export function absentNative(
    this: ProgramEmitter,
    cpp: string,
    to: Held,
    node: ts.Node,
): string {
    return `bbl::ir::absent_native<${this.heldType(to)}>(${cpp}, ${siteLiteral(node)})`;
}

/** The expression held as storage decided for it. */
export function spell(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
    tested = false,
): Spelled {
    const spelled = this.spellStored(expression, scope, tested);
    return spelled.held === "value" &&
        spelled.absent === undefined &&
        this.storage.holdsNothing(expression)
        ? { ...spelled, nothing: true }
        : spelled;
}

/**
 * A read a test narrows to a primitive where only native objects are
 * stored: its branch never runs, so that a value there throws. One that
 * may be undefined still is, where nothing is.
 */
export function unstoredPrimitive(
    this: ProgramEmitter,
    read: IrExpression,
    { cpp, held }: Spelled,
    to: Held,
): string | undefined {
    if (
        read.kind !== "local" &&
        read.kind !== "property" &&
        read.kind !== "element"
    )
        return undefined;
    const from = optionalOf(held);
    const optional = optionalOf(to);
    const primitive = optional?.value ?? to;
    if (
        !(
            primitive === "number" ||
            primitive === "string" ||
            primitive === "boolean"
        ) ||
        elementsOf(from?.value ?? held) === undefined ||
        (from && optional && from.absent !== optional.absent)
    )
        return undefined;
    const thrown = `bbl::ir::unbox<${this.heldType(primitive)}>(bbl::ir::Value())`;
    if (!optional) return `(static_cast<void>(${cpp}), ${thrown})`;
    const type = this.heldType(to);
    return from
        ? `(${cpp}.has_value() ? ${type}(${thrown}) : ${type}())`
        : `(static_cast<void>(${cpp}), ${type}(${thrown}))`;
}

/**
 * Whether a value held as `natural` may be absent where `kind`, what its
 * checked type gives, holds none.
 */
function losesAbsence(natural: Held, kind: Held): boolean {
    return (
        (natural === "value" || optionalOf(natural) !== undefined) &&
        (structOf(kind) !== undefined ||
            (natural === "value" &&
                (variantOf(kind) ?? optionalOf(kind))?.absent === "null") ||
            variantOf(kind)?.absent === "none" ||
            holdsNull(kind) ||
            neverNullish(kind))
    );
}

/**
 * `tested`: only whether the value is absent, or its truth, is asked of
 * it, or decides what it is replaced by. An absence its checked type
 * rules out (an object asserted to be of that type) is then found, where
 * any other use of it throws.
 */
export function spellStored(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
    tested: boolean,
): Spelled {
    const kind = this.heldOf(expression);
    const { value: natural, awaitNode: tracked } = this.trackAwait(() =>
        this.natural(expression, kind, scope),
    );
    const awaitNode = natural.awaitNode ?? tracked;
    const awaited = awaitNode ? { awaitNode } : {};
    if (
        kind === "number" &&
        (natural.held === "value" || natural.numeric !== undefined) &&
        this.storage.lenient(expression)
    )
        return {
            cpp: natural.numeric ?? `bbl::ir::number_or_nan(${natural.cpp})`,
            held: "number",
            ...(natural.throws ? { throws: true as const } : {}),
            ...awaited,
        };
    const optional = optionalOf(natural.held);
    if (
        kind === "number" &&
        optional?.value === "number" &&
        optional.absent === "undefined" &&
        this.storage.lenient(expression)
    )
        return {
            cpp: natural.element
                ? `bbl::ir::native_number_or_nan${natural.element})`
                : this.numeric(natural, expression.node),
            held: "number",
            ...(natural.throws ? { throws: true as const } : {}),
            ...awaited,
        };
    if (tested && natural.exact) return { ...natural.exact(), ...awaited };
    // A read held as it is naturally keeps its borrowed spelling and metadata.
    if (heldEquals(natural.held, kind))
        return {
            cpp: natural.cpp,
            held: kind,
            ...(natural.borrowed ? { borrowed: natural.borrowed } : {}),
            ...(natural.element ? { element: natural.element } : {}),
            ...(natural.exact ? { exact: natural.exact } : {}),
            ...(natural.checked ? { checked: natural.checked } : {}),
            ...(natural.directUnbox
                ? { directUnbox: natural.directUnbox }
                : {}),
            ...(natural.parts ? { parts: natural.parts } : {}),
            ...(natural.emptySlot ? { emptySlot: natural.emptySlot } : {}),
            ...(natural.meshWalkFill
                ? { meshWalkFill: natural.meshWalkFill }
                : {}),
            ...(natural.precedence !== undefined
                ? { precedence: natural.precedence }
                : {}),
            ...(natural.identifier ? { identifier: true as const } : {}),
            ...(natural.simple ? { simple: true as const } : {}),
            ...(natural.absent !== undefined ? { absent: natural.absent } : {}),
            ...(natural.throws ? { throws: true as const } : {}),
            ...awaited,
        };
    if (tested && losesAbsence(natural.held, kind))
        return awaitNode ? { ...natural, awaitNode } : natural;
    // A struct's field is held as all its stores say, though its type
    // may say more.
    const read = unview(expression);
    if (
        read.kind !== "property" ||
        structOf(this.unwrapNativeHeld(this.heldOf(read.object))) === undefined
    )
        this.requireAbsence(expression, natural.held, kind);
    const unstored = this.unstoredPrimitive(read, natural, kind);
    if (unstored)
        return { cpp: unstored, held: kind, throws: true, ...awaited };
    const absent =
        natural.absent !== undefined &&
        optionalOf(kind)?.absent === natural.absent
            ? natural.absent
            : undefined;
    // An element's read boxed, then taken back as it was (`conversions`).
    const source =
        natural.held === "value"
            ? this.conversions.get(natural.cpp)
            : undefined;
    const throws =
        natural.throws === true ||
        (conversionThrows(natural.held, kind) &&
            !(natural.held === "value" && absent !== undefined));
    return {
        // Only reuse a borrowed read or direct unbox. A native array's
        // bounds check throws a catchable error; an invalid unbox must propagate.
        cpp:
            natural.held === "value" &&
            natural.directUnbox &&
            heldEquals(kind, natural.directUnbox.held)
                ? natural.directUnbox.cpp
                : natural.borrowed
                  ? this.converted(natural, kind, expression.node)
                  : this.convertSpelled(natural, kind, expression.node),
        held: kind,
        ...(natural.exact ? { exact: natural.exact } : {}),
        ...this.borrowedElement(natural, kind, expression.node),
        ...(source?.element && heldEquals(source.held, kind)
            ? { element: source.element }
            : {}),
        ...(absent !== undefined ? { absent } : {}),
        ...(throws ? { throws: true as const } : {}),
        ...awaited,
    };
}

/**
 * The expression as it is naturally held, without the conversion to the
 * representation its checked type gives: `typeof` inspects what the
 * value is, which a narrowed type may not say.
 */
export function unconverted(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): Operand {
    const { value: natural, awaitNode: tracked } = this.trackAwait(() =>
        this.natural(expression, this.heldOf(expression), scope),
    );
    const awaitNode = natural.awaitNode ?? tracked;
    return this.operandOf(
        expression,
        awaitNode ? { ...natural, awaitNode } : natural,
    );
}

/** Whether `value` reads a member of parsed JSON. */
export function readsDocument(
    this: ProgramEmitter,
    value: IrExpression,
): boolean {
    const read = unview(value);
    return (
        (read.kind === "property" || read.kind === "element") &&
        this.unwrapNativeHeld(this.heldOf(read.object)) === "json"
    );
}

export function operand(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
    tested = false,
): Operand {
    return this.operandOf(expression, this.spell(expression, scope, tested));
}

/** The longest text a `std::string` holds in itself, in bytes, in every standard library. */
const INLINE_TEXT = 15;

/** Whether making a constant costs no more than testing whether to: a number, a boolean, a text no `std::string` allocates. */
function isCheapLiteral(value: unknown): boolean {
    return (
        typeof value === "number" ||
        typeof value === "boolean" ||
        (typeof value === "string" && Buffer.byteLength(value) <= INLINE_TEXT)
    );
}

/** An expression's spelling as an operand: its effects, the local it reads, the locals it assigns (`sequenced`). */
export function operandOf(
    this: ProgramEmitter,
    expression: IrExpression,
    spelled: Spelled,
): Operand {
    const assigns = new Set<IrLocal>();
    let readsCheckedBinding = false;
    walker((value) => {
        if (
            (value.kind === "assign" || value.kind === "update") &&
            value.target.kind === "local"
        )
            assigns.add(value.target.local);
        if (value.kind === "local") {
            if (
                (this.globals.has(value.local)
                    ? !this.statics.has(value.local) &&
                      !this.isEngineLocal(value.local)
                    : this.celled(value.local)) &&
                !this.holdsValue(value.local, value.node)
            )
                readsCheckedBinding = true;
        }
    }).expression(expression);
    const writes = this.expressionHasEffects(expression);
    const effects = spelled.throws === true || readsCheckedBinding || writes;
    return {
        ...spelled,
        node: expression.node,
        effects,
        onlyThrows: effects && !writes,
        constant:
            !effects &&
            (isConstant(expression) || givesTheSameAnytime(expression)),
        ...(expression.kind === "local" && !spelled.throws
            ? { local: expression.local }
            : {}),
        assigns,
    };
}

/**
 * Operands JavaScript evaluates left to right, combined. C++ leaves the
 * order of a call's arguments and of an operator's operands unspecified,
 * so where one operand may write what another reads, or two may throw,
 * they are evaluated into temporaries first.
 */
export function sequenced(
    this: ProgramEmitter,
    operands: readonly Operand[],
    combine: (values: string[]) => Spelled,
    bindOnce?: ReadonlySet<number>,
): Spelled {
    const operandAwait = operands.find(
        (operand) => operand.awaitNode,
    )?.awaitNode;
    const withAwait = (spelled: Spelled): Spelled => {
        const awaitNode = operandAwait ?? spelled.awaitNode;
        return awaitNode ? { ...spelled, awaitNode } : spelled;
    };
    const hasBindOnce = (bindOnce?.size ?? 0) > 0;
    const reading = operands.filter((operand) => !operand.constant).length;
    const effects = operands.filter((operand) => operand.effects);
    if (
        !hasBindOnce &&
        (reading < 2 ||
            effects.length === 0 ||
            (effects.length === 1 && effects[0]!.onlyThrows))
    )
        return withAwait(combine(operands.map((operand) => operand.cpp)));
    // One operand that is not stable, which assigns no local another
    // reads, is the only one whose value its order changes: the others'
    // reads are the same before and after it, so none needs a copy (and
    // an await in it stays in the coroutine).
    const unstable = operands.filter(
        (_, index) => !this.stableOperand(operands, index, bindOnce),
    );
    if (
        !hasBindOnce &&
        unstable.length <= 1 &&
        operands.every(
            (operand) =>
                operand.local === undefined ||
                unstable.every(
                    (other) =>
                        other === operand ||
                        !other.assigns?.has(operand.local!),
                ),
        )
    )
        return withAwait(combine(operands.map((operand) => operand.cpp)));
    const { names, declarations, open } = this.boundOperands(
        operands,
        bindOnce,
    );
    const { value: combined, awaitNode: combineAwait } = this.trackAwait(() =>
        combine(names),
    );
    const liftFirstAwait =
        operands.length > 0 &&
        operands[0]!.awaitNode !== undefined &&
        names[0] !== operands[0]!.cpp;
    const bodyDeclarations = liftFirstAwait
        ? declarations.slice(1)
        : declarations;
    const restAwait =
        operands.slice(1).find((operand) => operand.awaitNode)?.awaitNode ??
        combined.awaitNode ??
        combineAwait;
    return {
        cpp: this.immediate(
            this.spelledType(combined),
            { run: bodyDeclarations.join(" "), open, value: combined.cpp },
            liftFirstAwait ? restAwait : (operandAwait ?? restAwait),
            liftFirstAwait
                ? {
                      type: "[[maybe_unused]] auto",
                      name: names[0]!,
                      argument: operands[0]!.cpp,
                  }
                : undefined,
        ),
        held: combined.held,
        ...(liftFirstAwait ? { awaitNode: operands[0]!.awaitNode } : {}),
        ...(combined.promise ? { promise: true as const } : {}),
        ...(combined.stack ? { stack: true as const } : {}),
    };
}

/**
 * Whether the operand at `index` keeps its value while the later ones
 * run, so it needs no copy (a long string's would cost its length): a
 * constant, or a read of a local no function writes (neither captured
 * nor global) that no later operand assigns. None in `bindOnce` is.
 */
export function stableOperand(
    this: ProgramEmitter,
    operands: readonly Operand[],
    index: number,
    bindOnce?: ReadonlySet<number>,
): boolean {
    const operand = operands[index]!;
    if (bindOnce?.has(index) || operand.effects) return false;
    const local = operand.local;
    return (
        operand.constant ||
        (local !== undefined &&
            !local.captured &&
            !this.globals.has(local) &&
            operands
                .slice(index + 1)
                .every((later) => !later.assigns?.has(local)))
    );
}

/**
 * Operands evaluated in order before what combines them: each one's
 * C++ where it is stable (`stableOperand`), else the temporary that
 * takes its value, with the temporaries' declarations.
 */
export function boundOperands(
    this: ProgramEmitter,
    operands: readonly Operand[],
    bindOnce?: ReadonlySet<number>,
): {
    readonly names: string[];
    readonly declarations: string[];
    /** `InPlace.open` of them. */
    readonly open: boolean;
} {
    const stable = operands.map((_, index) =>
        this.stableOperand(operands, index, bindOnce),
    );
    const names = operands.map((operand, index) =>
        stable[index] ? operand.cpp : this.temporary(),
    );
    const declarations = operands.flatMap((operand, index) =>
        stable[index]
            ? []
            : [
                  this.evaluatedOnce("auto", names[index]!, operand.cpp, {
                      maybeUnused: true,
                  }),
              ],
    );
    const open = operands.every(
        (operand, index) =>
            stable[index] ||
            this.unchanging.has(operand.cpp) ||
            endsSilently(operand),
    );
    return { names, declarations, open };
}

/** The C++ type of a spelled value. */
export function spelledType(this: ProgramEmitter, spelled: Spelled): string {
    if (spelled.stack) return this.stackStructType(spelled.held);
    const type = this.heldType(spelled.held);
    return spelled.promise ? `bbl::js::Promise<${type}>` : type;
}

/** The native struct `kind` holds a reference to, as the stack holds it (`StackStructs`). */
export function stackStructType(this: ProgramEmitter, kind: Held): string {
    const struct = structOf(kind);
    if (struct === undefined)
        throw new Error(`No native struct is held as ${formatHeld(kind)}.`);
    return `native_${struct}`;
}

/** The expression's C++ as it is naturally held; one a fold took a value for is compared with it (`folded-read`). */
export function natural(
    this: ProgramEmitter,
    expression: IrExpression,
    kind: Held,
    scope: Scope,
): Spelled {
    const folded = this.engineProgram?.foldedRead(expression);
    const spelled = this.spellNatural(expression, kind, scope);
    return folded
        ? {
              cpp: `bbl::ir::folded_read<${folded.fold}>(${this.convertSpelled(spelled, "number", expression.node)}, ${numberLiteral(folded.value)})`,
              held: "number",
          }
        : spelled;
}

export function spellNatural(
    this: ProgramEmitter,
    expression: IrExpression,
    kind: Held,
    scope: Scope,
): Spelled {
    const node = expression.node;
    switch (expression.kind) {
        case "constant":
            if (isDecodedDocument(expression))
                return refuse(
                    node,
                    "A JSON document generation decoded is read at run time.",
                );
            return this.constant(expression.value);
        case "local": {
            const read = this.readLocal(expression.local, scope, node);
            if (this.storage.boxedRead(expression))
                return {
                    cpp: this.convertSpelled(read, "value", node),
                    held: "value",
                };
            const narrowed = this.heldOf(expression);
            if (
                variantOf(read.held) !== undefined &&
                !heldEquals(read.held, narrowed) &&
                narrowed !== "value" &&
                narrowed !== "void"
            )
                return {
                    cpp: this.convertSpelled(read, narrowed, node),
                    held: narrowed,
                };
            return this.slotRead(expression, read);
        }
        case "this":
            if (!scope.self)
                return refuse(node, "`this` outside a method is not spelled.");
            return {
                cpp: "self",
                held: this.selfHeld(scope.function),
                identifier: true,
            };
        case "unbound":
            return {
                cpp: `([]() -> bbl::ir::Value { throw bbl::js::NamedError("ReferenceError", ${stringLiteral(`${expression.name} is not defined`)}); }())`,
                held: "value",
            };
        case "dynamic-import":
            return refuse(node, "A dynamic import is not spelled yet.");
        case "global":
            return this.globalValue(
                expression.name,
                node,
                scope,
                expression.windowUse !== undefined,
            );
        case "class":
            return {
                cpp: `bbl::ir::class_value(${this.classNames.get(expression.class)!})`,
                held: "value",
            };
        case "object-members":
            return this.objectMembers(expression, scope);
        case "iterated":
            return {
                cpp: `bbl::ir::iterated(${this.expression(expression.value, "value", scope)}, ${numberLiteral(expression.count)}, ${expression.rest})`,
                held: "value",
            };
        case "delete":
            return this.deletion(expression.target, scope, node);
        case "construct": {
            const target = this.operand(expression.target, scope);
            const { operands, array } = this.dynamicCallArguments(
                expression.arguments,
                scope,
                node,
            );
            return this.sequenced(
                [
                    {
                        ...target,
                        cpp: this.boxed(target, node),
                        held: "value",
                    },
                    ...operands,
                ],
                ([constructor, ...values]) => ({
                    cpp: `bbl::ir::construct(${constructor!}, ${array(values)})`,
                    held: "value",
                }),
            );
        }
        case "super-property":
            return {
                cpp: `bbl::ir::super_property(${this.classNames.get(expression.class)!}, ${stringLiteral(expression.name)}, ${this.expression(expression.receiver, "value", scope)})`,
                held: "value",
            };
        case "has-private":
            return {
                cpp: `bbl::ir::has_private(${this.expression(expression.object, "value", scope)}, ${this.privateNames.get(expression.name)!})`,
                held: "boolean",
            };
        case "private":
            if (expression.optional)
                return refuse(
                    node,
                    "An optional link outside its optional chain is not spelled.",
                );
            return this.privateRead(
                this.expression(expression.object, "value", scope),
                expression.name,
                scope,
                node,
            );
        case "regexp":
            return {
                cpp: regexpLiteralCpp(
                    expression.pattern,
                    expression.flags,
                    // A literal's source is its text between its slashes.
                    stringLiteral(
                        node
                            .getText()
                            .slice(1, node.getText().lastIndexOf("/")),
                    ),
                    "literals",
                    { refuse: (message) => refuse(node, message) },
                ),
                held: "value",
            };
        // The pin's `wgsl` tag is a template literal's join (`pinnedWgslTemplate`).
        case "tagged-template":
            return pinnedWgslTemplate(expression)
                ? this.template(
                      {
                          node: expression.node,
                          type: expression.type,
                          kind: "template",
                          strings: expression.strings,
                          values: expression.values,
                      },
                      scope,
                  )
                : refuse(node, "A tagged template is not spelled yet.");
        // A yield is a statement (`yieldStatement`): its value is what `next(v)` passes in.
        case "yield":
            return refuse(
                node,
                "The value of a yield (what next(v) passes in) is not spelled yet.",
            );
        case "optional-chain":
            return this.optionalChain(expression.value, kind, scope, node);
        case "property": {
            if (expression.optional)
                return refuse(
                    node,
                    "An optional link outside its optional chain is not spelled.",
                );
            // A field of the struct a call's body returns by value.
            const owner = unview(expression.object);
            if (this.stackStructs.calls.has(owner)) {
                const struct = this.stackStruct(owner, scope);
                const member = this.nativeField(
                    structOf(struct.held)!,
                    expression.name,
                    node,
                );
                return {
                    cpp: `${struct.cpp}.${member.cpp}`,
                    held: member.held,
                };
            }
            // A field of a struct on the stack, read through the
            // local's address: its own, whatever an engine object's
            // property of that name is.
            if (
                owner.kind === "local" &&
                this.stackStructs.locals.has(owner.local)
            ) {
                const struct = this.readLocal(owner.local, scope, node);
                const member = this.nativeField(
                    structOf(struct.held)!,
                    expression.name,
                    node,
                );
                return {
                    cpp: `${struct.cpp}->${member.cpp}`,
                    held: member.held,
                };
            }
            // A read the engine reach spelled whole, its object unread.
            const whole =
                this.engineProgram &&
                this.engine(node, scope).wholeRead(expression);
            if (whole)
                return this.engineResult(whole, this.heldOf(expression), node);
            const surface = this.surfaceCanvasRead(expression, scope);
            if (surface) return surface;
            const path = this.enginePathRead(expression, scope);
            if (path) return path;
            // A lane's component of an engine object (`mesh.position.y`).
            const lane = this.engineVectorComponentRead(expression, scope);
            if (lane) return lane;
            const target = this.renderTaskTargetRead(expression, scope);
            if (target) return target;
            // A dynamic CSSStyleDeclaration (e.g. `getComputedStyle(el)` or
            // a parameter accepting either `el.style` or a computed style):
            // dispatch between retained element inline style and JS object read.
            if (
                domViewOf(expression.object) === "style" &&
                this.heldOf(expression.object) === "value"
            ) {
                const styleVal = this.expression(
                    expression.object,
                    "value",
                    scope,
                );
                const engineCpp = this.intrinsicSpelling(node, scope).engine();
                const cssProp = stringLiteral(
                    nativeUiStyleProperty(expression.name),
                );
                const jsProp = stringLiteral(expression.name);
                const cache = this.cache("PropertyCache");
                if (engineCpp) {
                    return {
                        cpp: `[&](const bbl::ir::Value& s) -> std::string { if (const auto h = bbl::ir::engine_handle_if<bbl::UiElementRef>(s)) return ${uiGetStylePropertyCpp(engineCpp, "*h", cssProp)}; return bbl::ir::to_string(bbl::ir::get(s, ${jsProp}, ${cache})); }(${styleVal})`,
                        held: "string",
                    };
                }
                return {
                    cpp: `bbl::ir::to_string(bbl::ir::get(${styleVal}, ${jsProp}, ${cache}))`,
                    held: "string",
                };
            }
            // An engine object's property is the engine's.
            if (this.engineTypeOf(expression.object, true))
                return this.slotRead(
                    expression,
                    this.engineResult(
                        this.engine(node, scope).read(
                            this.propertyObjectOperand(
                                expression.object,
                                scope,
                            ),
                            expression.name,
                            expression,
                        ),
                        this.heldOf(expression),
                        node,
                    ),
                );
            const kindRead = this.engineKindRead(expression, scope);
            if (kindRead) return kindRead;
            const object = this.spell(expression.object, scope);
            return this.propertyRead(
                expression.object.kind === "local"
                    ? { ...object, local: expression.object.local }
                    : object,
                expression.name,
                node,
                expression,
                scope.selecting ? scope.selectorReads : undefined,
                scope.selecting ? scope.selectorValues : undefined,
            );
        }
        case "element": {
            if (expression.optional)
                return refuse(
                    node,
                    "An optional link outside its optional chain is not spelled.",
                );
            // A read the engine reach spelled whole, its object unread.
            const whole =
                this.engineProgram &&
                this.engine(node, scope).wholeRead(expression, () =>
                    this.engineOperand(expression.index, scope),
                );
            if (whole)
                return this.engineResult(whole, this.heldOf(expression), node);
            const named = this.namedEngineRead(expression, scope);
            if (named) return named;
            const container = this.unwrapNativeHeld(
                held(this.storage.representation(expression.object)),
            );
            // A map entry's key or value.
            const entry = entryOf(container);
            if (entry) {
                const at = constantIndex(expression.index);
                if (at !== 0 && at !== 1)
                    return refuse(
                        node,
                        "A native map entry is read at its index 0 or 1.",
                    );
                const object = this.operand(expression.object, scope);
                return this.sequenced([object], ([pair]) => ({
                    cpp: `${pair!}.${at === 0 ? "first" : "second"}`,
                    held: at === 0 ? entry.key : entry.value,
                }));
            }
            const record = structOf(container);
            if (record !== undefined) {
                const object = this.presentNativeOperand(
                    this.operand(expression.object, scope),
                    node,
                );
                // A tuple's element at a constant index: its field.
                const at = constantIndex(expression.index);
                if (
                    at !== undefined &&
                    this.nativeStruct(record).length !== undefined
                ) {
                    const field = this.nativeField(record, String(at), node);
                    return this.sequenced([object], ([values]) => ({
                        cpp: `${values!}->${field.cpp}`,
                        held: field.held,
                    }));
                }
                const index = this.operand(expression.index, scope);
                // At a key its type names a field of: that field.
                const names = stringLiteralValues(expression.index.type);
                if (names) {
                    const kind = held(this.storage.representation(expression));
                    return this.sequenced([object, index], ([values, key]) => ({
                        cpp: this.keyedFieldRead(
                            record,
                            values!,
                            this.convert(key!, index.held, "string", node),
                            names,
                            kind,
                            node,
                        ),
                        held: kind,
                    }));
                }
                return this.sequenced([object, index], ([values, key]) =>
                    this.recordRead(
                        record,
                        values!,
                        key!,
                        index.held,
                        held(this.storage.representation(expression)),
                        node,
                    ),
                );
            }
            const elements =
                indexedElements(container) ?? variantNumbers(container);
            if (elements)
                return this.nativeElementRead(expression, elements, scope);
            this.dynamicReceiver(expression.object, "An element read", node);
            // A string a function indexes, through its code units.
            const indexed = unview(expression.object);
            if (
                indexed.kind === "local" &&
                this.hasStringIndex(scope.function, indexed.local) &&
                this.heldOf(expression.index) === "number"
            )
                return {
                    cpp: `bbl::ir::string_element(${this.localName(indexed.local)}_units, ${this.expression(expression.index, "number", scope)})`,
                    held: "value",
                };
            const object = this.operand(expression.object, scope);
            const key = this.operand(expression.index, scope);
            const boxedArray = object.held === "value" && key.held === "number";
            return this.sequenced([object, key], ([held, value]) => {
                if (
                    boxedArray &&
                    this.storage.mayBox(expression.object).length > 0
                )
                    return this.boxedNativeRead(
                        expression,
                        [
                            (held === object.cpp
                                ? object.borrowed
                                : undefined) ?? held!,
                            value!,
                        ],
                        ([from, at]) =>
                            this.elementRead(
                                { cpp: from!, held: "value" },
                                { cpp: at!, held: "number", simple: true },
                                node,
                                true,
                                expression.object.type,
                            ),
                        (native, [values, at]) => {
                            const elements = indexedElements(native);
                            return (
                                elements &&
                                this.nativeElement(
                                    values!,
                                    at!,
                                    elements,
                                    this.heldOf(expression),
                                    node,
                                )
                            );
                        },
                    );
                return this.elementRead(
                    {
                        cpp: held!,
                        held: object.held,
                        // Read in place (no temporary took it first).
                        ...(held === object.cpp && object.borrowed
                            ? { borrowed: object.borrowed }
                            : {}),
                    },
                    {
                        cpp: value!,
                        held: key.held,
                        ...(value === key.cpp
                            ? {
                                  ...(key.identifier
                                      ? { identifier: true as const }
                                      : {}),
                                  ...(key.simple
                                      ? { simple: true as const }
                                      : {}),
                              }
                            : { identifier: true as const }),
                    },
                    node,
                    !key.effects || key.constant,
                    expression.object.type,
                    key.held === "number"
                        ? this.typedHandle(expression.object, scope)
                        : undefined,
                );
            });
        }
        case "call":
            return this.call(expression, scope);
        case "new":
            return this.construction(expression, scope);
        // A library construction (`new Error(m)`) is its intrinsic row.
        case "new-intrinsic":
            return this.intrinsicCall(
                expression.name,
                undefined,
                expression.arguments,
                scope,
                expression,
            );
        case "object":
            return this.objectLiteral(expression, scope);
        case "array":
            return this.arrayLiteral(expression, scope);
        case "closure": {
            // A native closure is its cells; a FunctionRef is a typed trampoline + optional GC env.
            // One made in a dynamic place is boxed there: the same function wherever it is native.
            const kind = this.madeOf(expression);
            if (
                this.isNativeCallable(kind) &&
                this.heldOf(expression) === "value"
            )
                return {
                    cpp: this.boxNative(
                        this.nativeClosure(expression, kind, scope).cpp,
                        kind,
                        node,
                    ),
                    held: "value",
                };
            return this.nativeClosure(expression, kind, scope);
        }
        case "unary": {
            // `typeof context.createStereoPanner`: a method the
            // platform declares on an engine object, a function.
            const tested = unview(expression.operand);
            const declaration =
                tested.kind === "property"
                    ? tested.type.getSymbol()?.declarations?.[0]
                    : undefined;
            if (
                expression.operator === "typeof" &&
                tested.kind === "property" &&
                !tested.optional &&
                this.engineTypeOf(tested.object) &&
                declaration &&
                ts.isMethodSignature(declaration) &&
                declarationOrigin(declaration) === "dom"
            )
                return {
                    cpp: hasEffects(tested.object, true)
                        ? `(static_cast<void>(${this.unconverted(tested.object, scope).cpp}), std::string("function"))`
                        : 'std::string("function")',
                    held: "string",
                };
            // `typeof ResizeObserver`: a Window interface native
            // represents; `typeof navigator.getGamepads`: a function it
            // calls.
            const represented =
                expression.operator === "typeof" && tested.kind === "global"
                    ? (windowInterfaceTypeof(
                          tested.name,
                          this.engineProgram?.facts.realm === true,
                      ) ??
                      (tested.name.includes(".") &&
                      IR_INTRINSICS.has(tested.name) &&
                      tested.type.getCallSignatures().length > 0
                          ? "function"
                          : undefined))
                    : undefined;
            const native =
                expression.operator === "typeof"
                    ? nativeTypeof(expression.operand)
                    : undefined;
            if (represented ?? native)
                return {
                    cpp: `std::string(${stringLiteral((represented ?? native)!)})`,
                    held: "string",
                };
            return this.unary(
                expression.operator,
                expression.operator === "typeof"
                    ? this.unconverted(expression.operand, scope)
                    : this.operand(
                          expression.operand,
                          scope,
                          expression.operator === "!",
                      ),
                node,
            );
        }
        case "binary":
            // The class operand of instanceof is a class of the program, not a value.
            if (expression.operator === "instanceof")
                return this.instanceOf(
                    this.operand(expression.left, scope),
                    expression.right,
                    node,
                    scope,
                );
            return (
                this.pointerLockComparison(expression, scope) ??
                this.binary(
                    expression.operator,
                    ...this.binaryOperands(expression, scope),
                    node,
                    expression,
                )
            );
        case "logical": {
            const rightConst = constantOf(expression.right);
            const read =
                expression.right.kind === "local" &&
                !this.celled(expression.right.local) &&
                !this.globals.has(expression.right.local)
                    ? this.localHeld(expression.right.local)
                    : undefined;
            const rightCheap =
                rightConst !== undefined && isCheapLiteral(rightConst.value)
                    ? "literal"
                    : read === "number" || read === "boolean"
                      ? "local"
                      : undefined;
            return this.logical(
                expression.operator,
                this.spell(expression.left, scope, true),
                this.spell(expression.right, scope),
                kind,
                node,
                rightCheap,
            );
        }
        case "conditional": {
            // Flatten right-nested conditional chains (`a ? x : b ? y : ...`)
            // into a single immediate lambda with flat `if (...) return ...;`
            // statements once deep enough, so multi-variant case-split chains
            // stay below MSVC's 128-level nested block/expression limit (C1061)
            // without altering small 1-3 arm ternaries.
            const branches: {
                test: IrExpression;
                then: IrExpression;
            }[] = [];
            let tail: IrExpression = expression;
            while (tail.kind === "conditional") {
                branches.push({ test: tail.test, then: tail.then });
                tail = tail.otherwise;
            }
            if (branches.length >= 4) {
                const cachesBefore = this.caches.length;
                const tempsBefore = this.temporaries;
                const selector = this.selectorScope(scope, branches);
                const localSelectorReads =
                    !selector && branches.length >= 16
                        ? new Map<string, string>()
                        : undefined;
                const selectorValues: SelectorValueCache | undefined =
                    (selector || localSelectorReads) &&
                    this.canHoistSelectorValues(branches)
                        ? {
                              entries: new Map(),
                              localIndex: selector !== undefined,
                          }
                        : undefined;
                const testScope: Scope = selector
                    ? {
                          ...selector,
                          selectorValues,
                      }
                    : localSelectorReads
                      ? {
                            ...scope,
                            selectorReads: localSelectorReads,
                            selectorValues,
                            selecting: true,
                        }
                      : { ...scope, selectorValues: undefined };
                const factored = this.factorConditionalArms(
                    branches.map((branch) => branch.then),
                    tail,
                    scope,
                );
                const armScope: Scope = factored.map.size
                    ? { ...scope, factoredCalls: factored.map }
                    : scope;
                const allArms = [
                    ...branches.map((branch) => branch.then),
                    tail,
                ];
                const classes: IrExpression[] = [];
                const armClass: number[] = [];
                for (const arm of allArms) {
                    let found = -1;
                    for (let c = 0; c < classes.length; c++) {
                        if (this.sameLoweredExpr(classes[c]!, arm, armScope)) {
                            found = c;
                            break;
                        }
                    }
                    if (found < 0) {
                        found = classes.length;
                        classes.push(arm);
                    }
                    armClass.push(found);
                }
                const {
                    value: { tests, classCpp },
                    awaitNode: branchAwait,
                } = this.trackAwait(() => ({
                    tests: branches.map((branch) =>
                        this.test(branch.test, testScope),
                    ),
                    classCpp: classes.map((rep) =>
                        this.expression(rep, kind, armScope),
                    ),
                }));
                const emitted = branches.map((_, index) => ({
                    test: tests[index]!,
                    then: classCpp[armClass[index]!]!,
                }));
                const tailClass = armClass[branches.length]!;
                const otherwise = classCpp[tailClass]!;
                if (branchAwait === undefined) {
                    const localPrologue: string[] = [];
                    for (const cacheName of localSelectorReads?.values() ?? [])
                        localPrologue.push(
                            `[[maybe_unused]] auto& ${cacheName} = ${this.cache("PropertyCache")};`,
                        );
                    if (!selector && selectorValues)
                        localPrologue.push(
                            ...this.selectorValuePrologue(
                                selectorValues.entries,
                            ),
                        );
                    localPrologue.push(...factored.helpers);
                    let body: string;
                    if (selector) {
                        body = this.selectedBranch(
                            scope,
                            emitted,
                            otherwise,
                            selectorValues?.entries,
                        );
                    } else if (classes.length === 1) {
                        const runTests = tests.map(
                            (test) => `if (${test.cpp}) return;`,
                        );
                        body = `[&]() -> void {\n${runTests.join("\n")}\n}();\nreturn ${otherwise};`;
                    } else if (classes.length < allArms.length) {
                        const pickLines = tests.map(
                            (test, index) =>
                                `if (${test.cpp}) return ${armClass[index]!};`,
                        );
                        const cases = classCpp.flatMap((cpp, classIndex) =>
                            classIndex === tailClass
                                ? []
                                : [`case ${classIndex}: return ${cpp};`],
                        );
                        body = `switch ([&]() -> int {\n${pickLines.join("\n")}\nreturn ${tailClass};\n}()) {\n${cases.join("\n")}\ndefault: return ${otherwise};\n}`;
                    } else {
                        body = [
                            ...emitted.map(
                                ({ test, then }) =>
                                    `if (${test.cpp}) return ${then};`,
                            ),
                            `return ${otherwise};`,
                        ].join("\n");
                    }
                    const fullBody = localPrologue.length
                        ? `${localPrologue.join("\n")}\n${body}`
                        : body;
                    return {
                        cpp: this.immediate(
                            this.heldType(kind),
                            `\n${fullBody}\n`,
                            undefined,
                        ),
                        held: kind,
                    };
                }
                // Fallback when an arm awaits: rewind caches/temps from the
                // discarded pass and re-emit without local lambda-scoped
                // helpers/selector reads so the ternary stays valid in the coroutine.
                if (localSelectorReads?.size || factored.helpers.length) {
                    this.caches.length = cachesBefore;
                    this.temporaries = tempsBefore;
                    const fallback = this.trackAwait(() => ({
                        emitted: branches.map((branch) => ({
                            test: this.test(branch.test, scope),
                            then: this.expression(branch.then, kind, scope),
                        })),
                        otherwise: this.expression(tail, kind, scope),
                    }));
                    let cpp = fallback.value.otherwise;
                    for (
                        let i = fallback.value.emitted.length - 1;
                        i >= 0;
                        i--
                    ) {
                        const { test, then } = fallback.value.emitted[i]!;
                        cpp = `(${asOperand(test, CPP_PRECEDENCE.logicalOr)} ? ${then} : ${cpp})`;
                    }
                    return {
                        cpp,
                        held: kind,
                        ...(fallback.awaitNode !== undefined
                            ? { awaitNode: fallback.awaitNode }
                            : {}),
                    };
                }
                let cpp = otherwise;
                for (let i = emitted.length - 1; i >= 0; i--) {
                    const { test, then } = emitted[i]!;
                    cpp = `(${asOperand(test, CPP_PRECEDENCE.logicalOr)} ? ${then} : ${cpp})`;
                }
                return {
                    cpp,
                    held: kind,
                    awaitNode: branchAwait,
                };
            }
            const {
                value: { test, then, otherwise },
                awaitNode: branchAwait,
            } = this.trackAwait(() => ({
                test: this.test(expression.test, scope),
                then: this.expression(expression.then, kind, scope),
                otherwise: this.expression(expression.otherwise, kind, scope),
            }));
            // A class type's branches are values of it.
            const classType =
                kind === "value" ||
                kind === "string" ||
                kind === "bigint" ||
                optionalOf(kind) !== undefined;
            if (classType && branchAwait === undefined)
                return {
                    cpp: this.immediate(
                        this.heldType(kind),
                        {
                            test: asOperand(test, CPP_PRECEDENCE.logicalOr),
                            then: { value: then },
                            otherwise: { value: otherwise },
                        },
                        undefined,
                    ),
                    held: kind,
                };
            return {
                cpp: `(${asOperand(test, CPP_PRECEDENCE.logicalOr)} ? ${then} : ${otherwise})`,
                held: kind,
                ...(branchAwait ? { awaitNode: branchAwait } : {}),
            };
        }
        case "assign":
            return this.assignment(expression, kind, scope);
        case "update":
            return this.update(expression, kind, scope);
        case "template":
            return this.template(expression, scope);
        case "await": {
            if (!scope.async)
                return refuse(node, "An await outside an async function.");
            this.recordAwait(node);
            // The call of an async function whose promise stays native:
            // its coroutine's native promise, awaited directly.
            const awaited = unview(expression.value);
            if (
                awaited.kind === "call" &&
                awaited.callee.kind === "function" &&
                this.storage.settled(awaited.callee.function)
            ) {
                const called = this.call(awaited, scope, true);
                return {
                    cpp: `(co_await ${called.cpp})`,
                    held: called.held,
                    awaitNode: node,
                };
            }
            const closedTargets =
                awaited.kind === "call"
                    ? this.storage.closedMethodTargets(awaited)
                    : undefined;
            if (
                awaited.kind === "call" &&
                closedTargets !== undefined &&
                closedTargets.length === 1 &&
                this.storage.settled(closedTargets[0]!.fn) !== undefined
            ) {
                const called = this.call(awaited, scope);
                const inner = promiseOf(this.unwrapNativeHeld(called.held));
                if (inner !== undefined) {
                    const present = this.presentNative(called, node);
                    return {
                        cpp: `(co_await ${present.cpp})`,
                        held: inner,
                        awaitNode: node,
                    };
                }
            }
            const spelled = this.spell(expression.value, scope);
            const inner = promiseOf(this.unwrapNativeHeld(spelled.held));
            if (inner !== undefined) {
                const present = this.presentNative(spelled, node);
                return {
                    cpp: `(co_await ${present.cpp})`,
                    held: inner,
                    awaitNode: node,
                };
            }
            // A native value no promise is among: itself, a turn later.
            if (nativeHeld(spelled.held) && !variantOf(spelled.held))
                return {
                    cpp: `(co_await bbl::js::Promise<${this.heldType(spelled.held)}>::resolved(${spelled.cpp}))`,
                    held: spelled.held,
                    awaitNode: node,
                };
            return {
                cpp: `(co_await bbl::ir::awaited(${this.convertSpelled(spelled, "value", node)}))`,
                held: "value",
                awaitNode: node,
            };
        }
        case "view": {
            // A literal of a Texture2D's GPU parts cast to one (`TEXTURE2D_PARTS`),
            // or a facade wrapping a RenderTarget's `_colorView`.
            const isTextureView = this.engineTypeOf(expression) === "texture";
            const parts = isTextureView
                ? objectFields(expression.value)
                : undefined;
            if (parts && texture2DParts(parts))
                return this.engineResult(
                    this.engine(node, scope).partsTexture(
                        (name) => this.engineOperand(parts.get(name)!, scope),
                        node,
                    ),
                    kind,
                    node,
                );
            const rtWrap = isTextureView
                ? renderTargetColorWrap(expression.value, scope.visible)
                : undefined;
            if (rtWrap)
                return this.engineResult(
                    this.engine(node, scope).renderTargetColorTexture(
                        this.engineOperand(rtWrap, scope),
                        node,
                    ),
                    kind,
                    node,
                );
            return this.spell(expression.value, scope);
        }
        case "sequence": {
            const parts = expression.expressions.map((part) =>
                this.spell(part, scope),
            );
            const last = parts.at(-1) ?? refuse(node, "An empty sequence.");
            return {
                cpp: `(${[...parts.slice(0, -1).map((part) => `static_cast<void>(${part.cpp})`), last.cpp].join(", ")})`,
                held: last.held,
            };
        }
    }
}

export function constant(
    this: ProgramEmitter,
    value: IntrinsicConstant,
): Spelled {
    switch (typeof value) {
        case "number":
            return {
                cpp: numberLiteral(value),
                held: "number",
                simple: true,
            };
        case "string":
            return {
                cpp: `std::string(${stringLiteral(value)})`,
                held: "string",
                simple: true,
            };
        case "boolean":
            return { cpp: String(value), held: "boolean", simple: true };
        case "bigint":
            return {
                cpp: `bbl::js::BigInt::from_string(${stringLiteral(value.toString())})`,
                held: "bigint",
                simple: true,
            };
        default:
            return {
                cpp: value === null ? NULL_VALUE_CPP : UNDEFINED_VALUE_CPP,
                held: "value",
                simple: true,
                absent: value === null ? "null" : "undefined",
            };
    }
}

/** Whether `object` is a native data value that runs no getter where its property `name` is read, or any where it has none. */
export function isPlainObject(
    this: ProgramEmitter,
    object: IrExpression,
    name: string | undefined,
): boolean {
    const receiver = this.unwrapNativeHeld(this.heldOf(object));
    const struct = structOf(receiver);
    if (struct !== undefined)
        return name === undefined
            ? (this.structClass(struct)?.accessors.size ?? 0) === 0 &&
                  !this.nativeStruct(struct).fields.some(
                      (field) => getterProperty(field.name) !== undefined,
                  )
            : this.nativeAccessor(struct, name) === undefined;
    return (
        receiver === "string" ||
        receiver === "number" ||
        receiver === "boolean" ||
        receiver === "dataview" ||
        receiver === "json" ||
        containerOf(receiver)
    );
}

/** Whether evaluating `expression` may run code or invoke a program accessor. */
export function expressionHasEffects(
    this: ProgramEmitter,
    expression: IrExpression,
): boolean {
    return hasEffects(expression, this.unwritten, this.plainObject);
}
