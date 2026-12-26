/**
 * Proxies that answer some properties of an object themselves and leave it
 * the others (`new Proxy(save, { get(target, key) { if (key === "x")
 * return live(); return target[key]; } })`), written as the literals they
 * stand for: getters for the properties the trap names, and the object
 * proxied, which a read of another property goes through. Storage then
 * holds the proxy as it holds the object. A proxy the program does more
 * with than read, copy and keep stays one.
 */
import ts from "typescript";
import {
    addLiteralLayout,
    fieldSlot,
    namedFields,
    typeFields,
    usedLocals,
} from "./literals.js";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import { PROXIED_FIELD, unview } from "./model.js";
import type {
    IrExpression,
    IrFunction,
    IrLayout,
    IrLocal,
    IrObjectMember,
    IrProgram,
    IrStatement,
} from "./model.js";
import { endedChain } from "./optional-links.js";
import { unionMembers } from "../compiler/type-facts.js";
import { buildStorageFlow, type StorageFlowResult } from "./storage-flow.js";
import { isDictionarySite, isLayout } from "./storage-types.js";
import { readsThis, rewriter, walkFunction } from "./walk.js";

type Construction = IrExpression & { readonly kind: "new-intrinsic" };
type PropertyRead = IrExpression & { readonly kind: "property" };

interface LiteralProxy {
    readonly construction: Construction;
    readonly target: IrExpression;
    readonly trap: IrFunction;
    /** What the trap answers for each property it names. */
    readonly answers: ReadonlyMap<string, IrExpression>;
}

/** The functions a handler's literal gives its traps; undefined where it holds anything else. */
function handlerTraps(
    handler: IrExpression,
): ReadonlyMap<string, IrFunction> | undefined {
    const named = namedFields(handler);
    if (!named) return undefined;
    const traps = new Map<string, IrFunction>();
    for (const [name, value] of named) {
        const trap = unview(value);
        if (trap.kind !== "closure" || readsThis(trap.function))
            return undefined;
        traps.set(name, trap.function);
    }
    return traps;
}

const returned = (statement: IrStatement | undefined) =>
    statement?.kind === "return" ? statement.value : undefined;

const onlyStatement = (statements: readonly IrStatement[]) =>
    statements.length === 1 ? statements[0] : undefined;

/** The traps refusing every write: each returns false. */
const REFUSING_TRAPS: readonly string[] = [
    "set",
    "deleteProperty",
    "defineProperty",
];

function refuses(trap: IrFunction): boolean {
    const answer = returned(onlyStatement(trap.body.statements));
    const read = answer && unview(answer);
    return read?.kind === "constant" && read.value === false;
}

const reads = (value: IrExpression, local: IrLocal | undefined): boolean => {
    const read = unview(value);
    return read.kind === "local" && read.local === local;
};

/** What a `get` trap answers for each property it compares its key with, where it leaves its target every other. */
function trapAnswers(
    trap: IrFunction,
): ReadonlyMap<string, IrExpression> | undefined {
    const [target, key] = trap.parameters.map((each) => each.local);
    const statements = [...trap.body.statements];
    const rest = returned(statements.pop());
    const read = rest && unview(rest);
    if (
        trap.locals.length > 0 ||
        read?.kind !== "element" ||
        read.optional ||
        !reads(read.object, target) ||
        !reads(read.index, key)
    )
        return undefined;
    const answers = new Map<string, IrExpression>();
    for (const statement of statements) {
        const test =
            statement.kind === "if" && !statement.otherwise
                ? unview(statement.test)
                : undefined;
        const answer =
            statement.kind === "if" &&
            returned(onlyStatement(statement.then.statements));
        if (test?.kind !== "binary" || test.operator !== "===" || !answer)
            return undefined;
        const name = [test.left, test.right]
            .map(unview)
            .find((each) => each.kind === "constant");
        if (
            ![test.left, test.right].some((each) => reads(each, key)) ||
            name?.kind !== "constant" ||
            typeof name.value !== "string" ||
            answers.has(name.value) ||
            usedLocals(answer).has(key!)
        )
            return undefined;
        answers.set(name.value, answer);
    }
    return answers.size > 0 ? answers : undefined;
}

/** The proxies of the program a literal could stand for. */
function literalProxies(
    program: IrProgram,
    checker: ts.TypeChecker,
): LiteralProxy[] {
    const found: LiteralProxy[] = [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind !== "new-intrinsic" || value.name !== "Proxy")
                return;
            const [target, handler] = value.arguments;
            const traps =
                target && handler && !target.spread && !handler.spread
                    ? handlerTraps(handler.value)
                    : undefined;
            const trap = traps?.get("get");
            const answers = trap && trapAnswers(trap);
            if (
                !target ||
                !trap ||
                !answers ||
                // Without one of its own, a write reaches the object.
                !REFUSING_TRAPS.every((name) => {
                    const refusing = traps?.get(name);
                    return refusing && refuses(refusing);
                }) ||
                traps!.size !== REFUSING_TRAPS.length + 1 ||
                unionMembers(target.value.type).length !== 1 ||
                ![...answers.keys()].every((name) => {
                    const property = checker.getPropertyOfType(
                        target.value.type,
                        name,
                    );
                    return (
                        property &&
                        (property.flags & ts.SymbolFlags.Optional) === 0
                    );
                })
            )
                return;
            found.push({
                construction: value,
                target: target.value,
                trap,
                answers,
            });
        });
    return found;
}

/** The layouts of the objects a getter answers for: a class's, a literal's own, one a program defines. */
function answeringLayouts(
    program: IrProgram,
    nodes: StorageFlowResult["nodes"],
): ReadonlySet<IrLayout> {
    const answering = new Set<IrLayout>();
    for (const layout of program.layouts)
        for (let owner = layout.class; owner; owner = owner.base)
            if (owner.accessors.size > 0) answering.add(layout);
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "object-members" &&
                value.members.some(({ kind }) => kind === "accessor")
            )
                answering.add(value.layout);
            else if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                /^(?:Object|Reflect)\.definePropert(?:y|ies)$/.test(
                    value.callee.name,
                ) &&
                value.arguments[0]
            )
                for (const held of nodes.get(value.arguments[0].value)
                    ?.values ?? [])
                    if (isLayout(held)) answering.add(held);
        });
    return answering;
}

/** The library operations that keep a value and give it back as it is. */
const KEEPING_CALLS =
    /^(?:(?:Weak)?(?:Map|Set)\.prototype\.(?:get|set|has|add|delete)|Array\.prototype\.(?:push|includes|indexOf))$/;

/** Writes the program's proxies as literals, where all it does is read, copy and keep them. */
export function spellLiteralProxies(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const candidates = literalProxies(program, checker);
    if (candidates.length === 0) return;
    const { nodes, fields } = buildStorageFlow(program, checker);
    const byNode = new Map(
        candidates.map((each) => [each.construction.node, each]),
    );
    const kept = new Set(candidates);
    const proxiesAt = (value: IrExpression): readonly LiteralProxy[] =>
        (nodes.get(value)?.values ?? []).flatMap((each) =>
            isDictionarySite(each) ? (byNode.get(each.node) ?? []) : [],
        );
    const dismiss = (value: IrExpression): void => {
        for (const each of proxiesAt(value)) kept.delete(each);
    };
    // The literal copies its target, whose getters no copy may run.
    const answering = answeringLayouts(program, nodes);
    for (const each of candidates) {
        const place = nodes.get(each.target);
        if (
            !place ||
            place.unknown ||
            place.values.some((held) => !isLayout(held) || answering.has(held))
        )
            kept.delete(each);
    }
    // The proxies one place holds answer the same names there, or stay.
    const agree = (
        value: IrExpression,
        answered: (proxy: LiteralProxy) => string,
    ): void => {
        if (new Set(proxiesAt(value).map(answered)).size > 1) dismiss(value);
    };
    for (const places of [nodes, fields])
        for (const place of places.values())
            if (place.foreign)
                for (const each of place.values)
                    if (isDictionarySite(each)) {
                        const proxy = byNode.get(each.node);
                        if (proxy) kept.delete(proxy);
                    }
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
                    case "element":
                        dismiss(value.object);
                        break;
                    case "property":
                        agree(value.object, ({ answers }) =>
                            String(answers.has(value.name)),
                        );
                        break;
                    case "assign":
                    case "update":
                    case "delete":
                        if ("object" in value.target)
                            dismiss(value.target.object);
                        break;
                    case "binary":
                        if (
                            value.operator === "in" ||
                            value.operator === "instanceof"
                        )
                            dismiss(value.right);
                        break;
                    case "call":
                        if ("receiver" in value.callee && value.callee.receiver)
                            dismiss(value.callee.receiver);
                        if (
                            value.callee.kind === "intrinsic" &&
                            !KEEPING_CALLS.test(value.callee.name)
                        )
                            for (const each of value.arguments)
                                dismiss(each.value);
                        break;
                    case "new-intrinsic":
                        for (const each of value.arguments) dismiss(each.value);
                        break;
                    case "object-members":
                        for (const member of value.members) {
                            if (member.kind === "spread")
                                agree(member.value, ({ answers }) =>
                                    JSON.stringify([...answers.keys()].sort()),
                                );
                            if (
                                member.kind === "rest" ||
                                (member.kind === "spread" &&
                                    (unview(member.value).kind !== "local" ||
                                        unionMembers(member.value.type)
                                            .length !== 1))
                            )
                                dismiss(member.value);
                        }
                        break;
                    case "template":
                        for (const each of value.values) dismiss(each);
                        break;
                }
            },
            (statement) => {
                if (statement.kind === "for-in") dismiss(statement.object);
                else if (statement.kind === "for-of")
                    dismiss(statement.iterable);
            },
        );
    // One held where a copy or a read names its properties otherwise stays.
    if (kept.size === 0) return;
    const functionSymbol = checker.resolveName(
        "Function",
        undefined,
        ts.SymbolFlags.Interface,
        false,
    );
    if (!functionSymbol) return;
    const functionType = checker.getDeclaredTypeOfSymbol(functionSymbol);
    const created = new CreatedFunctions(program);
    const keptAt = (value: IrExpression): readonly LiteralProxy[] =>
        proxiesAt(value).filter((each) => kept.has(each));

    /** `"proxied" in object`, and the object it is then a proxy of. */
    const isProxy = (object: IrExpression): IrExpression => ({
        node: object.node,
        type: checker.getBooleanType(),
        kind: "binary",
        operator: "in",
        left: {
            node: object.node,
            type: checker.getStringType(),
            kind: "constant",
            value: PROXIED_FIELD,
        },
        right: { ...object },
    });
    const proxied = (object: IrExpression): IrExpression => ({
        node: object.node,
        type: checker.getNonNullableType(object.type),
        kind: "property",
        object: { ...object },
        name: PROXIED_FIELD,
        optional: false,
    });
    /** The object itself, or the one it is a proxy of. */
    const direct = (object: IrExpression): IrExpression => {
        const { node, type } = object;
        const fn = created.create("direct", node, type);
        const source = readLocal(node, created.parameter(fn, "source", type));
        const present = checker.getNonNullableType(type) === type;
        fn.body.statements.push({
            kind: "return",
            value: {
                node,
                type,
                kind: "conditional",
                test: present
                    ? isProxy(source)
                    : {
                          node,
                          type: checker.getBooleanType(),
                          kind: "logical",
                          operator: "&&",
                          left: { ...source },
                          right: isProxy(source),
                      },
                then: proxied(source),
                otherwise: { ...source },
            },
        });
        return {
            node,
            type,
            kind: "call",
            callee: { kind: "function", function: fn },
            arguments: [{ value: object, spread: false }],
            optional: false,
        };
    };
    const throughRead = (value: PropertyRead): IrExpression => {
        const object = rewrite.expression(value.object);
        const ended = endedChain(object, checker);
        if (ended) return { ...value, object: direct(ended), optional: true };
        if (value.optional || unview(object).kind !== "local")
            return { ...value, object: direct(object) };
        const { node, type } = value;
        return {
            node,
            type,
            kind: "conditional",
            test: isProxy(object),
            then: { ...value, object: proxied(object) },
            otherwise: { ...value, object: { ...object } },
        };
    };
    /** A copy of what may be a proxy: its object's, with what the proxy answers. */
    const copied = (
        layout: IrLayout,
        member: IrObjectMember,
    ): readonly IrObjectMember[] => {
        if (member.kind !== "spread") return [rewrite.member(member)];
        const proxies = keptAt(member.value);
        if (proxies.length === 0) return [rewrite.member(member)];
        const names = new Set(
            proxies.flatMap((each) => [...each.answers.keys()]),
        );
        const { node, type } = member.value;
        return [
            { ...member, value: direct(member.value) },
            ...[...names].map((name): IrObjectMember => {
                const property = checker.getTypeOfSymbol(
                    checker.getPropertyOfType(type, name)!,
                );
                return {
                    kind: "field",
                    field: fieldSlot(layout, name, property),
                    value: {
                        node,
                        type: property,
                        kind: "property",
                        object: { ...member.value },
                        name,
                        optional: false,
                    },
                };
            }),
        ];
    };
    /** The function making the literal a proxy stands for, of the object it is given. */
    const literalOf = ({
        construction,
        target,
        trap,
        answers,
    }: LiteralProxy): IrExpression => {
        const { node, type } = construction;
        const view = created.create("view", node, type);
        const given = created.parameter(view, "target", target.type);
        given.captured = true;
        const getter = (name: string, answer: IrExpression): IrFunction => {
            const fn = created.create(name, node, answer.type);
            fn.body.statements.push({ kind: "return", value: answer });
            const used = usedLocals(answer);
            fn.captures.push(
                ...[given, ...trap.captures].filter((each) => used.has(each)),
            );
            return fn;
        };
        const [trapped] = trap.parameters;
        const onTarget = rewriter((value) =>
            value.kind === "local" && value.local === trapped!.local
                ? { ...readLocal(value.node, given), node: value.node }
                : undefined,
        );
        const layout = addLiteralLayout(
            program.layouts,
            node,
            typeFields(checker, target.type),
        );
        view.captures.push(...trap.captures);
        view.body.statements.push({
            kind: "return",
            value: {
                node,
                type,
                kind: "object-members",
                layout,
                members: [
                    { kind: "spread", value: readLocal(node, given) },
                    ...[...answers].map(([name, answer]): IrObjectMember => ({
                        kind: "accessor",
                        field: fieldSlot(layout, name, answer.type),
                        get: getter(
                            name,
                            onTarget.expression(rewrite.expression(answer)),
                        ),
                    })),
                    {
                        kind: "field",
                        field: fieldSlot(layout, PROXIED_FIELD, target.type),
                        value: readLocal(node, given),
                    },
                ],
            },
        });
        return {
            node,
            type,
            kind: "call",
            callee: {
                kind: "value",
                value: {
                    node,
                    type: functionType,
                    kind: "closure",
                    function: view,
                },
            },
            arguments: [{ value: rewrite.expression(target), spread: false }],
            optional: false,
        };
    };
    const replace = (value: IrExpression): IrExpression | undefined => {
        if (value.kind === "new-intrinsic") {
            const proxy = byNode.get(value.node);
            return proxy && kept.has(proxy) ? literalOf(proxy) : undefined;
        }
        if (value.kind === "property") {
            const proxies = keptAt(value.object);
            // One the trap answers is the literal's getter's (`callLiteralMembers`).
            return proxies.length > 0 &&
                !proxies.every((each) => each.answers.has(value.name))
                ? throughRead(value)
                : undefined;
        }
        if (
            value.kind === "object-members" &&
            value.members.some(
                (member) =>
                    member.kind === "spread" && keptAt(member.value).length > 0,
            )
        )
            return {
                ...value,
                members: value.members.flatMap((member) =>
                    copied(value.layout, member),
                ),
            };
        return undefined;
    };
    const rewrite = rewriter(replace);
    for (const fn of program.functions) rewrite.rewriteOf(fn);
    created.add();
}
