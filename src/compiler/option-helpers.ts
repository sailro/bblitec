import { EmissionSet, writable } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import type { BindingLookup } from "./binding-scopes.js";
import type { ConditionLowerer } from "./conditions.js";
import type { DataLowerer } from "./data-lowering.js";
// Shared option-lowering helpers.
//
// The option compilers agree on three small contracts: an options
// object may only carry the properties the reached lowering reads, a
// count lowers to a positive integer literal (or the engine's own
// msaaSamples), and an optional flag folds to a static boolean. They
// are declared once here so every per-domain option module states the
// same rule instead of carrying its own copy.
import ts from "typescript";
import { absenceOf, knownCondition } from "./values/model.js";
import { traceSourceNode } from "./source-trace.js";
import {
    engineSampleCountCpp,
    knownEngineSampleCount,
} from "./engine-samples.js";
import {
    isExpressionWrapper,
    jsonScalarLiteral,
    notJson,
    unwrapExpression,
    literalMember,
    lastWriter,
    objectLiteralMembers,
    plainDataMembers,
} from "./syntax.js";
import { optionalPresentCpp, optionalValueCpp, type Value } from "./types.js";
import type { DataType } from "./data-types.js";
import { pinCpp } from "./evaluation-order.js";
import { isJsonValue } from "./json-bridge.js";
import {
    foldMathCall,
    MATH_CONSTANTS,
    mathMemberAccess,
    mathMemberCall,
} from "./math-intrinsics.js";
import {
    foldNumericBinary,
    foldNumericUnary,
} from "../lowering/pinned-operators.js";
import { holdsOnly, presentMembers, undefinedOnly } from "./type-facts.js";
import { namedMember } from "./symbols.js";

export interface ObjectValidationContext extends Pick<
    LoweringServices,
    "propertyName" | "fail" | "objectProperties"
> {}

export function validateObjectProperties(
    context: ObjectValidationContext,
    object: ts.ObjectLiteralExpression,
    supported: readonly string[],
    message: string,
): void {
    const supportedNames = new EmissionSet(supported);
    for (const property of context.objectProperties(object)) {
        const name =
            ts.isPropertyAssignment(property) ||
            ts.isShorthandPropertyAssignment(property)
                ? context.propertyName(property.name)
                : undefined;
        if (!name || !supportedNames.has(name)) {
            context.fail(property, message);
        }
        traceSourceNode(property);
    }
}

/**
 * Split a finite conditional spread into ordinary option dictionaries. Moving
 * its predicate ahead of earlier members is legal only when they commute and
 * the predicate has no observable effects. Each selected dictionary still
 * evaluates its members once; conflicting evaluations require retained options.
 */
export function conditionalOptionObjects(
    context: Pick<
        LoweringServices,
        | "objectProperties"
        | "unwrap"
        | "expectObjectLiteral"
        | "evaluationOrder"
        | "fail"
    >,
    object: ts.ObjectLiteralExpression,
):
    | {
          condition: ts.Expression;
          whenTrue: ts.ObjectLiteralExpression;
          whenFalse: ts.ObjectLiteralExpression;
      }
    | undefined {
    const properties = context.objectProperties(object);
    for (const [index, property] of properties.entries()) {
        if (!ts.isSpreadAssignment(property)) continue;
        const expression = context.unwrap(property.expression);
        if (!ts.isConditionalExpression(expression)) continue;
        const prefix = properties.slice(0, index);
        const { condition } = expression;
        if (
            context.evaluationOrder.writesStorage(condition) ||
            context.evaluationOrder.hasModuleEffects(condition) ||
            prefix.some(
                (member) =>
                    context.evaluationOrder.operandsToPin([
                        member,
                        condition,
                    ])[0],
            )
        ) {
            context.fail(
                property,
                "Conditional static options require a side-effect-free predicate independent of earlier option evaluations.",
            );
        }
        const branch = (arm: ts.Expression): ts.ObjectLiteralExpression => {
            const selected = context.expectObjectLiteral(arm);
            const result = ts.factory.updateObjectLiteralExpression(object, [
                ...prefix,
                ...context.objectProperties(selected),
                ...properties.slice(index + 1),
            ]);
            writable(result).parent = object.parent;
            return result;
        };
        return {
            condition,
            whenTrue: branch(expression.whenTrue),
            whenFalse: branch(expression.whenFalse),
        };
    }
    return undefined;
}

export interface ConditionalOptionsContext extends Pick<
    LoweringServices,
    | "objectProperties"
    | "unwrap"
    | "expectObjectLiteral"
    | "evaluationOrder"
    | "fail"
    | "conditions"
    | "captureEmittedLines"
> {}

/**
 * The options an options literal resolves to under its conditional spreads
 * (`conditionalOptionObjects`): `resolve` reads one plain literal into
 * every option's C++, and an option the two arms of a spread resolve apart
 * is selected by the spread's condition where the option is read. Both
 * arms' values are spelled, so they are plain expressions: one that needs
 * statements of its own refuses. `fixed` options decide generated
 * artifacts and resolve alike in both arms. `resolve` compiles a member
 * through `once`, so a member both arms keep is compiled once.
 */
export function resolveConditionalOptions(
    context: ConditionalOptionsContext,
    options: ts.ObjectLiteralExpression,
    resolve: (
        options: ts.ObjectLiteralExpression,
        once: (member: ts.Expression, compile: () => string) => string,
    ) => Record<string, string>,
    fixed: readonly string[] = [],
    compiled = new Map<ts.Expression, string>(),
): Record<string, string> {
    const once = (member: ts.Expression, compile: () => string): string => {
        let cpp = compiled.get(member);
        if (cpp === undefined) compiled.set(member, (cpp = compile()));
        return cpp;
    };
    const selection = conditionalOptionObjects(context, options);
    if (!selection) return resolve(options, once);
    let resolved!: Record<string, string>;
    const lines = context.captureEmittedLines(() => {
        const condition = context.conditions.compileCondition(
            selection.condition,
        );
        const arm = (
            literal: ts.ObjectLiteralExpression,
        ): Record<string, string> =>
            resolveConditionalOptions(
                context,
                literal,
                resolve,
                fixed,
                compiled,
            );
        const known = knownCondition(condition);
        if (known !== undefined) {
            resolved = arm(known ? selection.whenTrue : selection.whenFalse);
            return;
        }
        const whenTrue = arm(selection.whenTrue);
        const whenFalse = arm(selection.whenFalse);
        resolved = Object.fromEntries(
            Object.entries(whenTrue).map(([name, selected]) => {
                const other = whenFalse[name]!;
                if (selected !== other && fixed.includes(name))
                    context.fail(
                        options,
                        `Option '${name}' decides generated resources: a run-time condition cannot select it.`,
                    );
                return [
                    name,
                    selected === other
                        ? selected
                        : `(${condition} ? ${selected} : ${other})`,
                ];
            }),
        );
    });
    if (lines.length > 0)
        context.fail(
            options,
            "Options under a conditional spread take plain values.",
        );
    return resolved;
}

export interface BooleanOptionsContext extends Pick<
    LoweringServices,
    | "checker"
    | "unwrap"
    | "conditions"
    | "compileValue"
    | "allocateTemporaryCppName"
    | "emit"
    | "emitDiscardedValue"
    | "cppString"
    | "dataTypes"
    | "fail"
> {}

/** How one options dictionary names itself in refusals and temporaries. */
export interface BooleanOptionsSpelling {
    /** "Event listener options". */
    readonly subject: string;
    /** "event option", for a member without a boolean conversion. */
    readonly member: string;
    /** What a non-literal value must be: "a represented options record". */
    readonly forms: string;
    /** The temporaries' name stem. */
    readonly temporary: string;
    /**
     * Defaults for undefined members, constant or a C++ condition; other
     * members use boolean conversion.
     */
    readonly undefinedDefaults?: Readonly<Record<string, boolean | string>>;
    /** Additional typed dictionary members read after ordinary object evaluation. */
    readonly consume?: Readonly<
        Record<string, (value: Value, present?: string) => void>
    >;
}

/**
 * A dictionary member (a `consume` value) read once, in dictionary order, as
 * `T | undefined` into a temporary named after `label`: empty while the
 * options (`present`) or the member are absent. Returns the temporary.
 */
export function optionalOptionMember(
    lowerer: Pick<DataLowerer, "compileKnownValueForSink" | "context">,
    value: Value,
    present: string | undefined,
    inner: DataType,
    label: string,
    site: ts.Expression,
): string {
    const type: DataType = { kind: "optional", inner };
    const converted = lowerer.compileKnownValueForSink(value, type, site);
    const cppType = lowerer.context.dataTypes.cppType(type);
    return pinCpp(
        lowerer.context,
        present
            ? `${present} ? ${cppType}{${converted}} : ${cppType}{}`
            : converted,
        label,
        `const ${cppType}`,
    );
}

/** An `optionalOptionMember` temporary's value, or `fallback` while it is empty. */
export function optionalOptionValue(held: string, fallback: string): string {
    return `(${optionalPresentCpp(held)} ? ${optionalValueCpp(held)} : ${fallback})`;
}

/**
 * The boolean members `names` of an options dictionary, each read once in
 * source order into a `const bool`: from an object literal (shorthand
 * included, its other members still evaluated and ignored, as Web IDL
 * dictionaries ignore them) or from a represented options record or
 * struct. Absent or nullish options leave every member unset.
 */
export function compileBooleanOptions<N extends string>(
    context: BooleanOptionsContext,
    values: Pick<DataLowerer, "truthinessCondition" | "leafValue">,
    expression: ts.Expression | undefined,
    names: readonly N[],
    spelling: BooleanOptionsSpelling,
): Partial<Record<N, string>> {
    const result: Partial<Record<N, string>> = {};
    if (!expression) return result;
    const type = context.checker.getTypeAtLocation(expression);
    if (presentMembers(type).length === 0) {
        context.emitDiscardedValue(context.compileValue(expression));
        return result;
    }
    const named = (name: string): name is N =>
        names.some((candidate) => candidate === name);
    const store = (name: N, condition: string): void => {
        const cpp = context.allocateTemporaryCppName(spelling.temporary);
        context.emit({
            kind: "declaration",
            type: "const bool",
            name: cpp,
            initializer: condition,
        });
        result[name] = cpp;
    };
    const condition = (name: N, value: Value): string => {
        const converted = values.truthinessCondition(value);
        if (converted === undefined)
            return context.fail(
                expression,
                `The ${spelling.member} '${name}' has no native boolean conversion.`,
            );
        const fallback = spelling.undefinedDefaults?.[name];
        if (fallback === undefined) return converted;
        if (isJsonValue(value))
            return `(${value.cpp}.is_undefined() ? ${fallback} : ${converted})`;
        if (absenceOf(value) === "undefined") return String(fallback);
        if (
            value.dataType?.kind !== "optional" ||
            !value.dataType.undefinedOnly
        )
            return converted;
        if (value.dataType.inner.kind === "boolean")
            return `${value.cpp}.value_or(${fallback})`;
        const cpp = context.allocateTemporaryCppName(spelling.temporary);
        const truth = values.truthinessCondition(
            values.leafValue(cpp, value.dataType),
        );
        return `([&]() { const auto ${cpp} = ${value.cpp}; return ${optionalPresentCpp(cpp)} ? ${truth} : ${fallback}; }())`;
    };
    const source = context.unwrap(expression);
    if (
        !ts.isObjectLiteralExpression(source) ||
        source.properties.some(ts.isSpreadAssignment)
    ) {
        const owner = context.compileValue(expression);
        if (owner.kind === "json-null") {
            context.emitDiscardedValue(owner);
            return result;
        }
        const properties: Record<string, Value> = {};
        let present: string | undefined;
        const recordType =
            owner.dataType?.kind === "optional"
                ? owner.dataType.inner
                : owner.dataType;
        if (owner.kind === "record") {
            if (
                Object.keys(owner.recordGetters ?? {}).length !== 0 ||
                Object.keys(owner.recordSetters ?? {}).length !== 0
            )
                context.fail(
                    expression,
                    `${spelling.subject} require named data properties.`,
                );
            Object.assign(properties, owner.recordProperties);
        } else if (owner.kind === "data" && recordType?.kind === "struct") {
            const cpp = context.allocateTemporaryCppName(
                `${spelling.temporary}s`,
            );
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: cpp,
                initializer: owner.cpp,
                attributes: "[[maybe_unused]] ",
            });
            const reference = context.dataTypes.isReferenceStruct(
                recordType.name,
            );
            const object =
                owner.dataType?.kind === "optional" ? `(*${cpp})` : cpp;
            present =
                owner.dataType?.kind === "optional"
                    ? optionalPresentCpp(cpp)
                    : reference
                      ? `static_cast<bool>(${cpp})`
                      : undefined;
            const member = context.dataTypes.memberAccess(recordType.name);
            for (const field of context.dataTypes.structFields(
                recordType.name,
                expression,
            ))
                properties[field.sourceName] = values.leafValue(
                    `${object}${member}${field.name}`,
                    field.type,
                );
        } else if (isJsonValue(owner)) {
            const cpp = context.allocateTemporaryCppName(
                `${spelling.temporary}s`,
            );
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: cpp,
                initializer: owner.cpp,
            });
            present = `(!${cpp}.is_undefined() && !${cpp}.is_null())`;
            context.emit(
                `if (${present} && !${cpp}.is_object() && !${cpp}.is_array()) std::rethrow_exception(bbl::js::make_error("TypeError", ${context.cppString(`${spelling.subject} require ${spelling.forms}.`)}));`,
            );
            const declared = context.checker.getNonNullableType(type);
            for (const name of new Set([
                ...names,
                ...Object.keys(spelling.consume ?? {}).filter((name) =>
                    declared.getProperty(name),
                ),
            ])) {
                const member = context.allocateTemporaryCppName(
                    spelling.temporary,
                );
                context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: member,
                    initializer: `${present} ? ${cpp}.read_property(${context.cppString(name)}) : bbl::js::JsonValue{}`,
                });
                properties[name] = values.leafValue(member, { kind: "json" });
            }
        } else
            context.fail(
                expression,
                `${spelling.subject} require ${spelling.forms}.`,
            );
        for (const [name, consume] of Object.entries(spelling.consume ?? {}))
            if (properties[name]) consume(properties[name], present);
        for (const name of names) {
            const property = properties[name];
            if (!property) continue;
            const value = condition(name, property);
            store(
                name,
                present
                    ? `(${present} ? ${value} : ${spelling.undefinedDefaults?.[name] ?? false})`
                    : value,
            );
        }
        return result;
    }
    for (const property of source.properties) {
        if (
            (!ts.isPropertyAssignment(property) &&
                !ts.isShorthandPropertyAssignment(property)) ||
            (!ts.isIdentifier(property.name) &&
                !ts.isStringLiteral(property.name))
        )
            context.fail(
                property,
                `${spelling.subject} require named data properties.`,
            );
        const name = property.name.text;
        const initializer = ts.isShorthandPropertyAssignment(property)
            ? property.name
            : property.initializer;
        const consume = spelling.consume?.[name];
        if (consume) consume(context.compileValue(initializer));
        else if (named(name)) {
            if (spelling.undefinedDefaults?.[name] === undefined)
                store(name, context.conditions.compileCondition(initializer));
            else {
                const value = context.compileValue(initializer);
                if (
                    undefinedOnly(
                        context.checker.getTypeAtLocation(initializer),
                    )
                ) {
                    context.emitDiscardedValue(value);
                    store(name, String(spelling.undefinedDefaults[name]));
                } else store(name, condition(name, value));
            }
        }
        // Object construction still evaluates unused properties.
        else context.emitDiscardedValue(context.compileValue(initializer));
    }
    return result;
}

/** What evaluating an option the pin never reads needs. */
export interface DiscardOptionContext extends Pick<
    LoweringServices,
    | "evaluationOrder"
    | "objectProperties"
    | "compileValue"
    | "emitDiscardedValue"
    | "fail"
> {}

/**
 * Evaluates `option`, a property of `object` the pin never reads, for its
 * effects alone. A pure value has none and is dropped. An effectful one runs
 * before the call that reads its siblings, which keeps source order only
 * while no sibling written before it shares state with a later one; that
 * case refuses.
 */
export function discardOption(
    context: DiscardOptionContext,
    object: ts.ObjectLiteralExpression,
    option: ts.Expression,
): void {
    if (context.evaluationOrder.isPureExpression(option)) return;
    const siblings = context
        .objectProperties(object)
        .flatMap((property) =>
            ts.isPropertyAssignment(property)
                ? [property.initializer]
                : ts.isShorthandPropertyAssignment(property)
                  ? [property.name]
                  : [],
        );
    const index = siblings.indexOf(option);
    if (
        context.evaluationOrder
            .operandsToPin(siblings)
            .slice(0, index)
            .some(Boolean)
    ) {
        context.fail(
            option,
            "An unread option with effects cannot keep its source order: an option written before it shares state with a later one.",
        );
    }
    context.emitDiscardedValue(context.compileValue(option));
}

/** What the static folds read, as a lowering context carries it. */
export interface PositiveIntegerContext extends Pick<
    LoweringServices,
    | "resolveStaticExpression"
    | "libraryGlobal"
    | "fail"
    | "bindings"
    | "checker"
> {}

/**
 * The folds' own parameter: the same reads with the name lookups alone, so a
 * caller may narrow them -- a resource loop hides its own index, and the
 * static evaluator folds through its lookup closures.
 */
export interface StaticFoldContext extends Omit<
    PositiveIntegerContext,
    "bindings"
> {
    readonly bindings: BindingLookup;
    /** A static record field's number; a fold that supplies it decides what it reads. */
    readonly staticProperty?: (
        expression: ts.PropertyAccessExpression,
    ) => number | undefined;
}

/** The same fold, reading no record field: its answer must not depend on one. */
export function foldingNoRecordFields(
    context: PositiveIntegerContext,
): StaticFoldContext {
    return {
        checker: context.checker,
        libraryGlobal: (expression) => context.libraryGlobal(expression),
        resolveStaticExpression: (expression, resolving) =>
            context.resolveStaticExpression(expression, resolving),
        bindings: context.bindings,
        fail: (node, message, reason) => context.fail(node, message, reason),
        staticProperty: () => undefined,
    };
}

/** A compiled sample count: its C++, and its value when generation knows it. */
export interface CompiledSampleCount {
    cpp: string;
    count: 1 | 4 | undefined;
}

/** `engine.msaaSamples`: the engine's own sample count; undefined for another expression. */
function engineSampleCount(
    context: StaticFoldContext,
    expression: ts.Expression,
): CompiledSampleCount | undefined {
    const unwrapped = context.resolveStaticExpression(expression);
    if (
        ts.isPropertyAccessExpression(unwrapped) &&
        ts.isIdentifier(unwrapped.expression) &&
        unwrapped.name.text === "msaaSamples" &&
        context.bindings.lookup(unwrapped.expression).kind === "engine"
    ) {
        const engine = context.bindings.lookup(unwrapped.expression);
        return {
            cpp: engineSampleCountCpp(engine),
            count: knownEngineSampleCount(engine),
        };
    }
    return undefined;
}

/** The sample counts WebGPU takes, as the pin types them (`1 | 4`). */
export function isSampleCount(count: number): count is 1 | 4 {
    return count === 1 || count === 4;
}

/**
 * A render attachment's `samples`, the WebGPU texture `sampleCount` the pin
 * passes through: 1 or 4. The engine's own count, a count generation knows,
 * or one the run decides, which `bbl::render_target_sample_count` checks
 * where the attachment is made.
 */
export function compileRenderTargetSampleCount(
    context: StaticFoldContext & Pick<LoweringServices, "compileNumber">,
    expression: ts.Expression,
): CompiledSampleCount {
    const engineCount = engineSampleCount(context, expression);
    if (engineCount) return engineCount;
    const count = staticNumberValue(context, expression);
    if (count === undefined)
        return {
            cpp: `bbl::render_target_sample_count(${context.compileNumber(expression, "double")})`,
            count: undefined,
        };
    if (!isSampleCount(count))
        context.fail(
            context.resolveStaticExpression(expression),
            "A render target's sample count is 1 or 4.",
        );
    return { cpp: `${count}u`, count };
}

export function compilePositiveInteger(
    context: StaticFoldContext,
    expression: ts.Expression,
): string {
    const unwrapped = context.resolveStaticExpression(expression);
    return positiveCountLiteral(
        compileStaticNumber(context, unwrapped, "A count"),
        (message) => context.fail(unwrapped, message),
    );
}

/** A positive count as its native literal (`512u`); `fail` refuses another number. */
export function positiveCountLiteral(
    value: number,
    fail: (message: string) => never,
): string {
    if (!Number.isInteger(value) || value <= 0)
        fail("Expected a positive integer literal.");
    // The literal is a 32-bit native count.
    if (value > 0xffff_ffff)
        fail(
            `A count of ${value} exceeds the 32-bit native count (4294967295).`,
        );
    return `${value}u`;
}

export interface StaticBooleanContext extends Pick<
    LoweringServices,
    "resolveStaticExpression" | "compileBoolean" | "fail"
> {}

interface StaticNumberSelectionContext
    extends StaticFoldContext, Pick<LoweringServices, "probeEmission"> {
    /** The condition compiler the fold asks. */
    readonly conditions: Pick<ConditionLowerer, "compileCondition">;
}

/**
 * A static number after following any statically settled conditional arms.
 *
 * Query-derived options commonly bind a `1 | 4` value through a conditional.
 * `resolveStaticExpression` gets us to that conditional, while this helper
 * performs the shared control-flow fold before `staticNumberValue` evaluates
 * the selected arithmetic expression. A live condition remains a miss so the
 * caller can issue its domain-specific generation-time refusal.
 */
export function selectedStaticNumberValue(
    context: StaticNumberSelectionContext,
    expression: ts.Expression,
): number | undefined {
    const selected = selectedStaticExpression(context, expression);
    return selected && staticNumberValue(context, selected);
}

/**
 * An expression with every generation-settled conditional already selected.
 *
 * The fold on its own, because a conditional is not only a number's problem:
 * a scene selects an ARRAY the same way -- scene 140 writes both its caster
 * list and its shadow-light list as `flag ? [...] : [...]` behind a query
 * that folds. Undefined when a condition stays live, so each caller keeps
 * its own domain-specific refusal rather than inheriting a number's.
 */
export interface StaticSelectionContext extends Pick<
    LoweringServices,
    "resolveStaticExpression" | "probeEmission"
> {
    /** The condition compiler the fold asks. */
    readonly conditions: Pick<ConditionLowerer, "compileCondition">;
}

export function selectedStaticExpression(
    context: StaticSelectionContext,
    expression: ts.Expression,
): ts.Expression | undefined {
    let selected = context.resolveStaticExpression(expression);
    while (ts.isConditionalExpression(selected)) {
        // Probed: a condition that emits a temporary and then fails to
        // fold leaves no trace in a lowering that falls through.
        const test = selected.condition;
        const condition = context.probeEmission(
            () => context.conditions.compileCondition(test),
            (folded) => knownCondition(folded) !== undefined,
        );
        if (knownCondition(condition) === undefined) {
            return undefined;
        }
        selected = context.resolveStaticExpression(
            knownCondition(condition) === true
                ? selected.whenTrue
                : selected.whenFalse,
        );
    }
    return selected;
}

/**
 * A boolean option as the value it settles to, or the fallback when unset.
 *
 * Every caller spends this on a generation-time decision -- which fragment
 * the pin composes, which arm the generated loader carries, whether a
 * registrar starts its systems -- so an expression that does not settle is
 * refused. Reading it as `false` would compile a scene to a picture nobody
 * asked for, which is the failure this is here to prevent.
 */
export function compileOptionalStaticBoolean(
    context: StaticBooleanContext,
    expression: ts.Expression | undefined,
    fallback: boolean,
    what = "This option",
): boolean {
    if (!expression) return fallback;
    const compiled = context.compileBoolean(
        context.resolveStaticExpression(expression),
    );
    if (knownCondition(compiled) === undefined) {
        context.fail(
            expression,
            `${what} must be a static boolean: generation decides on it.`,
        );
    }
    return knownCondition(compiled) === true;
}

/**
 * A number an option carries as a value rather than as an expression.
 *
 * Most options lower to a native expression, but some have to be *known* at
 * generation: a shader the pin composes from an option's value, and the
 * effect parameter table a post-process record carries, are both settled
 * before any native code exists. Anything `staticNumberValue` cannot fold is
 * refused rather than defaulted.
 */
export function compileStaticNumber(
    context: StaticFoldContext,
    expression: ts.Expression,
    label: string,
): number {
    const value = staticNumberValue(context, expression);
    if (value === undefined) {
        context.fail(
            context.resolveStaticExpression(expression),
            `${label} must be a static number.`,
        );
    }
    return value;
}

/** What reading a JSON literal out of the source needs. */
export interface StaticJsonContext extends Pick<
    LoweringServices,
    "resolveStaticExpression"
> {}

/**
 * One JSON value out of the source, or `notJson`.
 *
 * Two families read a document straight out of the scene's own text — a node
 * material's graph and a node particle's — and both draw the same line: a
 * literal is data and cannot drift, so it is folded, while anything the
 * source computes is a module generation runs instead. With `leaf`, a part
 * that is not JSON holds what `leaf` reads it as, `notJson` where nothing.
 */
export function staticJsonValue(
    context: StaticJsonContext,
    expression: ts.Expression,
    leaf?: (expression: ts.Expression) => unknown,
): unknown {
    const value = staticJsonData(context, expression, leaf);
    return value === notJson && leaf ? leaf(expression) : value;
}

function staticJsonData(
    context: StaticJsonContext,
    expression: ts.Expression,
    leaf: ((expression: ts.Expression) => unknown) | undefined,
): unknown {
    const node = context.resolveStaticExpression(expression);
    if (ts.isObjectLiteralExpression(node)) {
        // A `__proto__` setter, spread, method or run-time key is no JSON.
        const members = plainDataMembers(node);
        if (!members) return notJson;
        const value: Record<string, unknown> = {};
        for (const { kind, key, value: initializer } of members) {
            if (kind !== "property") return notJson;
            const member = staticJsonValue(context, initializer, leaf);
            if (member === notJson) return notJson;
            // An own `["__proto__"]` key is data; `=` would set the prototype.
            Object.defineProperty(value, key, {
                value: member,
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }
        return value;
    }
    if (ts.isArrayLiteralExpression(node)) {
        const values: unknown[] = [];
        for (const element of node.elements) {
            if (
                ts.isSpreadElement(element) ||
                ts.isOmittedExpression(element)
            ) {
                return notJson;
            }
            const member = staticJsonValue(context, element, leaf);
            if (member === notJson) return notJson;
            values.push(member);
        }
        return values;
    }
    return jsonScalarLiteral(node);
}

/**
 * The member name a `SomeEnum.MEMBER` argument names, by resolved import
 * symbol rather than by the identifier's spelling.
 *
 * Three families take a pinned enum member as an argument --
 * `PhysicsShapeType`, `GeometryTextureType` and `AnimationGroupMaskMode` --
 * and each was asking the same three-clause question before checking its own
 * membership rule. Which members are reachable is the caller's; that the
 * expression is a member of the pinned enum at all is this.
 */
export function pinnedEnumMemberName(
    context: {
        readonly symbols: { importedName(node: ts.Node): string | undefined };
        fail(node: ts.Node, message: string): never;
    },
    expression: ts.Expression,
    enumName: string,
): string {
    return (
        pinnedEnumMember(context.symbols, expression, enumName) ??
        context.fail(
            expression,
            `Expected a member of the pinned ${enumName} enum.`,
        )
    );
}

/**
 * The member of the pinned `enumName` an expression names: the member it
 * reads (`PhysicsShapeType.SPHERE`), else the one whose value it has where
 * the caller knows it (`value`).
 */
export function pinnedEnumMemberNamed(
    symbols: {
        importedName(node: ts.Node): string | undefined;
        pinnedEnumMemberForValue(
            expression: ts.Expression,
            enumName: string,
            value: number,
        ): string | undefined;
    },
    expression: ts.Expression,
    enumName: string,
    value: number | undefined,
): string | undefined {
    return (
        pinnedEnumMember(symbols, expression, enumName) ??
        (value === undefined
            ? undefined
            : symbols.pinnedEnumMemberForValue(expression, enumName, value))
    );
}

/** The member of the pinned `enumName` an expression reads, or undefined when it reads none. */
export function pinnedEnumMember(
    symbols: { importedName(node: ts.Node): string | undefined },
    expression: ts.Expression,
    enumName: string,
): string | undefined {
    return ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        symbols.importedName(expression.expression) === enumName
        ? expression.name.text
        : undefined;
}

/**
 * A number the source computes from constants, evaluated here.
 *
 * `compileStaticNumber` folds a literal and a named constant; this folds the
 * arithmetic between them, which is how the corpus writes a camera angle
 * (`-Math.PI / 2`). The evaluation is JavaScript's own on doubles, so a
 * value that travels back out as a literal is the value the source had.
 * Returns undefined for anything that is not constant, so a caller can
 * refuse by name rather than substituting.
 */
export function staticNumberValue(
    context: StaticFoldContext,
    expression: ts.Expression,
): number | undefined {
    const node = context.resolveStaticExpression(expression);
    if (ts.isNumericLiteral(node)) {
        const value = Number(node.text);
        return Number.isFinite(value) ? value : undefined;
    }
    if (isExpressionWrapper(node)) {
        return staticNumberValue(context, unwrapExpression(node));
    }
    if (ts.isPrefixUnaryExpression(node)) {
        const operand = staticNumberValue(context, node.operand);
        return operand === undefined
            ? undefined
            : foldNumericUnary(node.operator, operand);
    }
    if (ts.isBinaryExpression(node)) {
        const left = staticNumberValue(context, node.left);
        const right = staticNumberValue(context, node.right);
        if (left === undefined || right === undefined) return undefined;
        return foldNumericBinary(node.operatorToken.kind, left, right);
    }
    if (ts.isElementAccessExpression(node)) {
        // A constant tuple indexed by a constant -- the corpus writes its
        // colours that way (`PARTICLE_TINT[0]`).
        const target = context.resolveStaticExpression(node.expression);
        const index = staticNumberValue(context, node.argumentExpression);
        if (
            ts.isIdentifier(target) &&
            index !== undefined &&
            Number.isInteger(index)
        ) {
            const entry = staticTupleElements(context, target)?.[index];
            if (entry?.kind === "number" && entry.staticNumber !== undefined) {
                return entry.staticNumber;
            }
        }
        if (index === undefined || !Number.isInteger(index)) return undefined;
        const element = literalMember(target, index);
        return element ? staticNumberValue(context, element) : undefined;
    }
    const libraryGlobal = (expression: ts.Expression): string | undefined =>
        context.libraryGlobal(expression);
    const member = (read: ts.Node) => namedMember(context.checker, read);
    const constant = mathMemberAccess(node, libraryGlobal, member);
    if (constant) {
        // The constants `StaticEvaluator.compileNumber` folds when it emits
        // one of these as text; a Math CALL is folded by the arm below.
        return MATH_CONSTANTS.get(constant.name)?.value;
    }
    const mathCall = mathMemberCall(node, libraryGlobal, member);
    if (mathCall) {
        const values = mathCall.call.arguments.map((argument) =>
            staticNumberValue(context, argument),
        );
        return values.every((value): value is number => value !== undefined)
            ? foldMathCall(mathCall.name, values)
            : undefined;
    }
    // A string generation knows has a known length.
    if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === "length" &&
        ts.isIdentifier(node.expression)
    ) {
        const text = context.bindings.lookupOptional(node.expression);
        if (text?.staticString !== undefined && !text.parameterBinding)
            return text.staticString.length;
    }
    if (ts.isPropertyAccessExpression(node) && context.staticProperty) {
        return context.staticProperty(node);
    }
    if (ts.isIdentifier(node)) {
        const global = context.libraryGlobal(node);
        if (global === "Infinity") return Infinity;
        if (global === "NaN") return NaN;
        // A miss, not a failure: one caller is an optional probe, and an
        // identifier this scope has no binding for is simply not a constant.
        const value = context.bindings.lookupOptional(node);
        // Writable inline parameters have native storage. Their call-site
        // metadata is only the initial value, not a proof about later reads.
        return value?.parameterBinding ? undefined : value?.staticNumber;
    }
    return undefined;
}

/**
 * The two numbers an `[x, y]` literal or a current tuple snapshot states,
 * or undefined where the scene computes one.
 *
 * `staticVec3Value` beside it reads the `{ x, y, z }` object the pin uses for
 * positions; a layer direction is an array in the pinned props, so it reads
 * that shape. Both answer the same question the emitted C++ cannot: the value,
 * not the expression.
 */
export function staticNumberPair(
    context: StaticFoldContext,
    expression: ts.Expression,
): readonly [number, number] | undefined {
    const node = context.resolveStaticExpression(expression);
    const elements = staticTupleElements(context, node);
    if (elements) {
        if (elements.length !== 2) return undefined;
        const [x, y] = elements.map((element) => element.staticNumber);
        return x === undefined || y === undefined ? undefined : [x, y];
    }
    if (!ts.isArrayLiteralExpression(node) || node.elements.length !== 2) {
        return undefined;
    }
    const [x, y] = node.elements.map((element) =>
        staticNumberValue(context, element),
    );
    return x === undefined || y === undefined ? undefined : [x, y];
}

/** Read the current tuple snapshot; native writes invalidate it through aliases. */
export function staticTupleElements(
    context: StaticFoldContext,
    expression: ts.Expression,
): readonly Value[] | undefined {
    if (!ts.isIdentifier(expression)) return undefined;
    const value = context.bindings.lookupOptional(expression);
    return (
        value?.tupleElements ??
        value?.staticElementsOwner?.staticElements ??
        value?.staticElements
    );
}

/**
 * A static `{ x, y, z }` record, or undefined when any component is not a
 * constant.
 *
 * Two compile-time records read a vector this way -- a camera's target and a
 * node-particle emitter -- and both need the VALUE rather than the native
 * expression `compileVec3` emits.
 */
export function staticVec3Value(
    context: StaticFoldContext,
    expression: ts.Expression,
): readonly [number, number, number] | undefined {
    const node = context.resolveStaticExpression(expression);
    if (!ts.isObjectLiteralExpression(node)) return undefined;
    // A missing axis is 0; one a spread or run-time key may write is unknown.
    const members = objectLiteralMembers(node);
    const axis = (name: "x" | "y" | "z"): number | undefined => {
        const writer = lastWriter(members, name);
        if (writer === undefined) return 0;
        return writer !== "unknown" && writer.value
            ? staticNumberValue(context, writer.value)
            : undefined;
    };
    const x = axis("x");
    const y = axis("y");
    const z = axis("z");
    return x === undefined || y === undefined || z === undefined
        ? undefined
        : [x, y, z];
}

/** A boolean expression's native condition; any other type refuses. */
export function booleanCondition(
    context: Pick<LoweringServices, "checker" | "fail" | "conditions">,
    expression: ts.Expression,
): string {
    if (!holdsOnly(context.checker.getTypeAtLocation(expression), ["boolean"]))
        context.fail(expression, "Expected a boolean.");
    return context.conditions.compileCondition(expression);
}
