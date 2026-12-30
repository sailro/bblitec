/** Collect only the layout and source a reached pick needs. Storage data stays live in the IR. */
import ts from "typescript";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import {
    executeApplicationFunction,
    runApplicationModel,
    type ExecutedArgument,
} from "../compiler/executed-application-function.js";
import { packagedFetchText } from "../compiler/static-document.js";
import type { PickDiscardRuleManifest } from "../compiler/types.js";
import {
    finalObjectField,
    generationValue,
    heldValue,
    literalStores,
    isChangedLiteral,
    objectFields,
    possibleExpressions,
    programCallee,
    returnedLast,
    UNKNOWN_AT_GENERATION,
    withPathValues,
} from "./engine.js";
import { argumentChoices, type ReachState } from "./engine-reach-state.js";
import { isLayout, isArraySite, type Allocation } from "./storage-types.js";
import type { StorageFlowResult } from "./storage-flow.js";
import {
    frozenArgument,
    unview,
    type IrExpression,
    type IrLocal,
    type IrProgram,
    isCopy,
    leavesOut,
} from "./model.js";
import { memo } from "./memo.js";
import { refuse } from "./refusal.js";
import { walkFunction } from "./walk.js";
import {
    bindCallArguments,
    closedBuilder,
    closedGenerationValue,
    closedRunContext,
    toGenerationValue,
} from "./shader-builders.js";

/** Only data descriptors cross from the builder realm. Do not invoke application getters. */
function member(owner: unknown, key: string): unknown {
    if (!owner || typeof owner !== "object") return UNKNOWN_AT_GENERATION;
    const field = Object.getOwnPropertyDescriptor(owner, key);
    if (!field) return undefined;
    return "value" in field ? field.value : UNKNOWN_AT_GENERATION;
}

/**
 * Project a builder argument, retaining record/array shape even where a field
 * (a per-draw callback or buffer, for example) belongs to the running program.
 * Follow a factory's returned field without running its other scene setup.
 */
function project(
    state: ReachState,
    source: IrExpression,
    field?: string,
    depth = 0,
    role: "argument" | "rule" | "storage" = "argument",
    inputs = state.pickInputs,
): unknown {
    if (depth > 32) return UNKNOWN_AT_GENERATION;
    const read = unview(source);
    // For rule and binding objects the mutable callbacks are not read.
    // Validate their static fields against the solved aliases instead.
    if (
        role === "argument" &&
        read.kind === "local" &&
        isChangedLiteral(read.local)
    )
        return UNKNOWN_AT_GENERATION;
    const value = heldValue(read);
    const next = (expr: IrExpression, key?: string, child = role) =>
        project(state, expr, key, depth + 1, child, inputs);
    const frozen = frozenArgument(value);
    if (frozen) return next(frozen, field);
    if (value.kind === "await") return next(value.value, field);
    if (value.kind === "local" && value !== read) return next(value, field);
    if (value.kind === "array") {
        guard(inputs, value, []);
        const list: unknown[] = [];
        for (const element of value.elements) {
            const item = next(element.value);
            if (!element.spread) list.push(item);
            else if (Array.isArray(item))
                for (const each of item) list.push(each);
            else return UNKNOWN_AT_GENERATION;
        }
        return field === undefined ? list : member(list, field);
    }
    if (field !== undefined) {
        const selected = finalObjectField(value, field);
        if (selected) {
            guard(inputs, value, [field]);
            return next(selected);
        }
    }
    const fields = objectFields(value);
    if (fields) {
        if (field !== undefined) return undefined;
        if (role === "argument") guard(inputs, value, fields.keys());
        if (role === "storage") guard(inputs, value, slotFields);
        return Object.fromEntries(
            [...fields].map(([name, expr]) => [
                name,
                next(
                    expr,
                    undefined,
                    role === "rule" && name === "storage"
                        ? "storage"
                        : "argument",
                ),
            ]),
        );
    }
    if (value.kind === "property") {
        guard(inputs, value.object, [value.name]);
        const known = closedGenerationValue(value, state.checker);
        const held =
            known === UNKNOWN_AT_GENERATION
                ? next(value.object, value.name)
                : known;
        return field === undefined ? held : member(held, field);
    }
    if (value.kind === "call" && !value.arguments.some((arg) => arg.spread)) {
        const fn = programCallee(value);
        const returned = fn && returnedLast(fn)?.returned;
        const literal = returned && heldValue(returned);
        const selected =
            literal &&
            (field !== undefined
                ? finalObjectField(literal, field)
                : objectFields(literal) && literal);
        if (fn && !fn.generator && selected) {
            const bound = bindCallArguments(
                state.checker,
                fn,
                value.arguments,
                (expr) => {
                    const known = closedGenerationValue(expr, state.checker);
                    if (
                        known !== UNKNOWN_AT_GENERATION ||
                        !(
                            unview(expr).kind === "property" ||
                            objectFields(expr)
                        )
                    )
                        return known;
                    // An incomplete factory argument never enters the bindings.
                    // Its runtime fields cannot affect the selected return member.
                    const reads = new Map<IrExpression, Set<string>>();
                    const projected = toGenerationValue(
                        project(
                            state,
                            expr,
                            undefined,
                            depth + 1,
                            "argument",
                            reads,
                        ),
                    );
                    if (projected !== UNKNOWN_AT_GENERATION)
                        for (const [source, names] of reads)
                            guard(inputs, source, names);
                    return projected;
                },
            );
            if (bound) return withPathValues(bound, () => next(selected));
        }
        // A closed loader can supply constants to a shader builder. Keep the
        // live fetch and use only packaged bytes in the generation realm.
        if (
            field !== undefined &&
            fn?.async &&
            ts.isFunctionDeclaration(fn.declaration) &&
            ts.isSourceFile(fn.declaration.parent)
        ) {
            const args = value.arguments.map((arg) =>
                closedGenerationValue(arg.value, state.checker),
            );
            if (args.every((arg): arg is string => typeof arg === "string")) {
                return executeApplicationFunction(
                    {
                        ...closedRunContext(state.checker),
                        packagedText: (url) => packagedFetchText(state, url),
                    },
                    fn.declaration,
                    args,
                    "pickAsync discard document",
                    [field],
                );
            }
        }
        // An engine-keyed factory may keep its record in module state. Its first
        // result is checked against the live key and layout by prepare_pick_discard.
        if (
            field !== undefined &&
            fn &&
            ts.isCallExpression(value.node) &&
            value.arguments.length > 0 &&
            value.arguments.every((arg) => pinnedHandleKind(arg.value.type))
        ) {
            const run = runApplicationModel(
                {
                    ...closedRunContext(state.checker),
                    model: true,
                    opaque: (id) =>
                        pinnedHandleKind(
                            state.checker.getTypeAtLocation(id),
                        ) !== undefined,
                },
                value.node,
                [],
                "pickAsync discard factory",
            );
            return member(run.value, field);
        }
    }
    const known = closedGenerationValue(value, state.checker);
    return field === undefined ? known : member(known, field);
}

/** Guard every unknown lane in the closed realm: the builder can capture it, never read it. */
function buildRule(state: ReachState, source: IrExpression): unknown {
    const builder = closedBuilder(source);
    if (
        !builder ||
        builder.arguments.some(
            (arg) =>
                state.checker.getSignaturesOfType(
                    arg.value.type,
                    ts.SignatureKind.Call,
                ).length > 0,
        )
    )
        return project(state, source, undefined, 0, "rule");
    const unread = new Map<number, { lanes: string[][]; message: string }>();
    const args = builder.arguments.map(({ value }, index) => {
        const lanes: string[][] = [];
        const copy = (data: unknown, path: string[]): ExecutedArgument => {
            if (
                data === null ||
                typeof data === "boolean" ||
                typeof data === "string" ||
                (typeof data === "number" &&
                    Number.isFinite(data) &&
                    !Object.is(data, -0))
            )
                return data;
            if (path.length > 32)
                return refuse(
                    value.node,
                    "pickAsync discard builder argument is recursive or too deep.",
                );
            if (Array.isArray(data))
                return Array.from({ length: data.length }, (_, i) =>
                    copy(member(data, String(i)), [...path, String(i)]),
                );
            if (data && typeof data === "object" && !ArrayBuffer.isView(data))
                return Object.fromEntries(
                    Object.keys(data).map((key) => [
                        key,
                        copy(member(data, key), [...path, key]),
                    ]),
                );
            if (path.length === 0)
                return refuse(
                    value.node,
                    "pickAsync discard builder needs a generation-known argument.",
                );
            lanes.push(path);
            return null;
        };
        const data = project(state, value);
        const arg = data === undefined ? undefined : copy(data, []);
        if (lanes.length)
            unread.set(index, { lanes, message: "read a runtime field" });
        return arg;
    });
    const run = runApplicationModel(
        {
            ...closedRunContext(state.checker),
            readOnlyArguments: true,
            unreadNumbers: unread,
        },
        builder.declaration,
        args,
        "pickAsync discard builder",
    );
    if (!run.isPlain(run.value))
        return refuse(
            source.node,
            "pickAsync discard builder must return a plain rule.",
        );
    return run.value;
}

function ruleOf(
    state: ReachState,
    source: IrExpression,
): PickDiscardRuleManifest {
    const fail = (name: string): never =>
        refuse(
            source.node,
            `pickAsync discard '${name}' must be known at generation.`,
        );
    const rule = buildRule(state, source);
    const text = (owner: unknown, name: string) => {
        const value = member(owner, name);
        return value == null
            ? undefined
            : typeof value === "string"
              ? value
              : fail(name);
    };
    const key = text(rule, "key") ?? fail("key");
    const wgsl = text(rule, "wgsl") ?? fail("wgsl");
    const worldAdjustWgsl = text(rule, "worldAdjustWgsl");
    const vertexData = text(rule, "vertexData");
    if (
        vertexData !== undefined &&
        !["normal", "uv", "tangent", "color"].includes(vertexData)
    )
        refuse(
            source.node,
            `pickAsync discard vertexData '${vertexData}' is not supported.`,
        );
    const list = member(rule, "storage");
    const storage: PickDiscardRuleManifest["storage"] = [];
    if (list != null) {
        if (!Array.isArray(list)) return fail("storage");
        for (let i = 0; i < list.length; i++) {
            const entry = member(list, String(i));
            const vertex = member(entry, "vertex");
            if (vertex != null && typeof vertex !== "boolean")
                return fail("vertex");
            storage.push({
                name: text(entry, "name") ?? fail("name"),
                type: text(entry, "type") ?? fail("type"),
                vertex: vertex === true,
            });
        }
    }
    return {
        key,
        wgsl,
        ...(worldAdjustWgsl !== undefined ? { worldAdjustWgsl } : {}),
        ...(vertexData !== undefined ? { vertexData } : {}),
        storage,
    };
}

const ruleFields = ["key", "wgsl", "worldAdjustWgsl", "vertexData", "storage"];
const slotFields = ["name", "type", "vertex"];
/** Guard only the fields entering a static pipeline. Guarding an array protects its membership and order. */
function guard<T>(
    inputs: Map<T, Set<string>>,
    source: T,
    names: Iterable<string>,
): void {
    const fields = inputs.get(source) ?? new Set<string>();
    for (const name of names) fields.add(name);
    inputs.set(source, fields);
}

/** What a program does with the object a local is declared with. */
interface BuiltLocal {
    made: boolean;
    shared: boolean;
    reads: number;
    /** The reads naming a part of the object, or returning it. */
    known: number;
}

function builtLocals(program: IrProgram): (local: IrLocal) => BuiltLocal {
    const built = new Map<IrLocal, BuiltLocal>();
    const of = (local: IrLocal): BuiltLocal =>
        memo(built, local, () => ({
            made: false,
            shared: false,
            reads: 0,
            known: 0,
        }));
    const partOf = (whole: IrExpression): void => {
        const read = unview(whole);
        if (read.kind === "local") of(read.local).known++;
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "local") {
                    const facts = of(value.local);
                    facts.reads++;
                    if (fn !== value.local.function) facts.shared = true;
                } else if (
                    value.kind === "property" ||
                    value.kind === "element"
                )
                    partOf(value.object);
                else if (
                    value.kind === "assign" &&
                    (value.target.kind === "property" ||
                        value.target.kind === "element")
                )
                    partOf(value.target.object);
            },
            (statement) => {
                if (statement.kind === "return" && statement.value)
                    partOf(statement.value);
                else if (statement.kind === "declare" && statement.initializer)
                    of(statement.local).made = [
                        "object",
                        "object-members",
                    ].includes(unview(statement.initializer).kind);
            },
        );
    return of;
}

/** Match writes against actual creation sites, not structurally compatible TS types. */
export function validatePickInputs(
    program: IrProgram,
    inputs: ReadonlyMap<IrExpression, ReadonlySet<string>>,
    flow: StorageFlowResult,
): void {
    if (!inputs.size) return;
    const guarded = new Map<Allocation, Set<string>>();
    for (const [input, names] of inputs)
        for (const owner of flow.storedNode(input)?.values ?? []) {
            if (!isLayout(owner) && !isArraySite(owner)) continue;
            guard(guarded, owner, names);
            if (!isLayout(owner) || !names.has("storage")) continue;
            for (const list of flow.fields.get(`${owner.id}.storage`)?.values ??
                []) {
                if (!isArraySite(list)) continue;
                guard(guarded, list, []);
                for (const slot of list.element.values)
                    if (isLayout(slot)) guard(guarded, slot, slotFields);
            }
        }
    const writes = literalStores(program);
    const targets = (expr: IrExpression) => flow.storedNode(expr)?.values ?? [];

    // A direct return and a final field overriding a spread are more precise
    // than a union of every call and every source of the spread.
    function exactReceivers(
        object: IrExpression,
    ): readonly Allocation[] | undefined {
        const read = heldValue(object);
        if (read.kind === "call" && !read.arguments.some((arg) => arg.spread)) {
            const fn = programCallee(read);
            const returned =
                fn &&
                fn.body.statements.length === 1 &&
                returnedLast(fn)?.returned;
            if (
                fn &&
                returned &&
                returned.kind === "local" &&
                !returned.local.reassigned
            ) {
                const index = fn.parameters.findIndex(
                    (p) =>
                        p.local === returned.local && !p.rest && !p.initializer,
                );
                const argument = read.arguments[index];
                if (argument) return targets(argument.value);
            }
        }
        if (read.kind === "property") {
            const base = heldValue(read.object);
            if (base.kind === "object-members") {
                const selected = finalObjectField(base, read.name);
                if (
                    selected &&
                    !writes.some(
                        (w) =>
                            (w.name === undefined || w.name === read.name) &&
                            targets(w.object).includes(base.layout),
                    )
                )
                    return targets(selected);
            }
        }
        return undefined;
    }
    let built: ReturnType<typeof builtLocals> | undefined;
    /**
     * Whether a write is to an object its function still builds: held by one
     * local of the function, given as a whole by its `return`s alone, so that
     * nothing reads the object before its last write.
     */
    const fillsNewObject = (object: IrExpression): boolean => {
        const written = unview(object);
        if (written.kind !== "local" || written.local.reassigned) return false;
        const { made, shared, reads, known } = (built ??= builtLocals(program))(
            written.local,
        );
        return made && !shared && reads === known;
    };
    // Only refine the receiver of a write that can reach a guarded field.
    for (const { object, name } of writes) {
        for (const target of targets(object)) {
            const fields = guarded.get(target);
            if (
                !fields ||
                (name !== undefined &&
                    !isArraySite(target) &&
                    !fields.has(name))
            )
                continue;
            const exact = exactReceivers(object);
            if (exact?.length && !exact.includes(target)) continue;
            if (fillsNewObject(object)) break;
            return refuse(
                object.node,
                "pickAsync cannot compose a mutated discard rule.",
            );
        }
    }
}

function choices(
    source: IrExpression,
    active = new Set<IrExpression>(),
): IrExpression[] {
    const read = unview(source);
    if (active.has(read))
        return refuse(source.node, "Circular pickAsync options.");
    active.add(read);
    try {
        if (read.kind === "local") {
            const init = heldValue(read);
            if (init !== read) return choices(init, active);
        }
        return (possibleExpressions(read) ?? [read]).flatMap((value) =>
            argumentChoices(value).flatMap((arm) =>
                unview(arm) === read ? [read] : choices(arm, active),
            ),
        );
    } finally {
        active.delete(read);
    }
}

export function reachPickOptions(
    state: ReachState,
    options: IrExpression | undefined,
): void {
    if (!options) return;
    // Resolve only the field that defines a pipeline. A spread that omits it
    // leaves the earlier value live; an explicit undefined replaces it.
    const seen = new Set<IrExpression>();
    const visit = (discard: IrExpression): void => {
        for (const source of choices(discard)) {
            if (seen.has(source) || generationValue(source) == null) continue;
            seen.add(source);
            guard(state.pickInputs, source, ruleFields);
            state.sceneManifest.recordPickDiscardRule(
                ruleOf(state, source),
                source.node,
            );
        }
    };
    const active = new Set<IrExpression>();
    const collect = (expression: IrExpression): boolean => {
        if (active.has(expression))
            return refuse(expression.node, "Circular pickAsync options.");
        active.add(expression);
        let alwaysSets = true;
        for (const source of choices(expression)) {
            if (generationValue(source) == null) {
                alwaysSets = false;
                continue;
            }
            guard(state.pickInputs, source, ["discard"]);
            const fields = objectFields(source);
            if (fields) {
                const discard = fields.get("discard");
                if (discard) visit(discard);
                else alwaysSets = false;
                continue;
            }
            if (source.kind !== "object-members")
                return refuse(
                    source.node,
                    "pickAsync options must have generation-known discard alternatives.",
                );
            let sets = false;
            for (let i = source.members.length - 1; i >= 0 && !sets; --i) {
                const member = source.members[i]!;
                if (isCopy(member))
                    sets =
                        !leavesOut(member, "discard") && collect(member.value);
                else if (member.kind === "keyed")
                    return refuse(
                        source.node,
                        "pickAsync options cannot use a runtime key.",
                    );
                else if (
                    source.layout.fields[member.field]!.name === "discard"
                ) {
                    if (member.kind !== "field")
                        return refuse(
                            source.node,
                            "pickAsync discard cannot use a getter.",
                        );
                    visit(member.value);
                    sets = true;
                }
            }
            if (!sets) alwaysSets = false;
        }
        active.delete(expression);
        return alwaysSets;
    };
    collect(options);
}
