/**
 * Functions whose parameters' types leave open what they take, one copy for
 * each types their calls give them: a function of `T` called with houses and
 * with animals becomes two, each with the types, the literals and the
 * closures of its own. Storage then
 * holds what each copy handles as it does where the function names its
 * types, instead of holding the objects of every caller in one place. A
 * parameter of anything (`unknown`, `object`, `Record<string, unknown>`)
 * tells the copies apart as a type parameter does, and so does a key a call
 * names (`rows(save, "homes")`), which the copy then reads as that name, the
 * kind of list one is given for any (`ArrayLike<number>`), or the objects of
 * more than a parameter names (a house for `{ id?: number }`).
 *
 * One given as a value (`rows.map(renumber)`) has the types its place asks
 * for; a call through a value the program computes keeps the function.
 */
import ts from "typescript";
import { keyIndex } from "../compiler/syntax.js";
import {
    isOneList,
    isOpenType,
    saysMore,
    stringLiteralValues,
    takesAnyList,
} from "../compiler/type-facts.js";
import { dropUnreached } from "./engine.js";
import {
    engineCallName,
    freshFunctionId,
    freshLocalId,
    unview,
} from "./model.js";
import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrLayout,
    IrLocal,
    IrParameter,
    IrProgram,
    IrStatement,
} from "./model.js";
import { engineHandleKind } from "./storage-types.js";
import { nestedBlocks, walkFunction } from "./walk.js";

/** What a type is in a copy: its function's type parameters replaced. */
type Instantiate = (type: ts.Type) => ts.Type;

const same: Instantiate = (type) => type;

const instantiations = new WeakMap<ts.Node, Instantiate>();

/**
 * What the checker answers for a node of a copied function, as the copy
 * has it: `type` in the function the program states.
 */
export function typeInCopy(node: ts.Node, type: ts.Type): ts.Type {
    return (instantiations.get(node) ?? same)(type);
}

/**
 * The copy's own node: what is keyed by a node tells the copies apart. It
 * reads as the original, which the checker finds from it as it does from
 * any node a transformation makes (`ts.getOriginalNode`).
 */
function copiedNode(node: ts.Node, instantiate: Instantiate): ts.Node {
    const copy = Object.create(node, {
        original: { value: node },
        flags: { value: node.flags | ts.NodeFlags.Synthesized },
    }) as ts.Node;
    instantiations.set(copy, instantiate);
    return copy;
}

/** A node of its own standing where `node` does, for an expression a transformation makes of type `type`. */
export const nodeOfType = (node: ts.Node, type: ts.Type): ts.Node =>
    copiedNode(node, () => type);

/** What a resolved call's signature holds of its type arguments, which the public type leaves out. */
interface ResolvedSignature extends ts.Signature {
    readonly mapper?: unknown;
}
interface SignatureArguments {
    getTypeArgumentsForResolvedSignature(
        signature: ts.Signature,
    ): readonly ts.Type[] | undefined;
}

/** Where a local is declared. */
interface Declaration {
    readonly block: IrBlock;
    readonly statement: IrStatement & { kind: "declare" };
}

/** The types a use of a generic function gives its parameters, and what they make of its types. */
interface GivenTypes {
    readonly arguments: readonly ts.Type[];
    readonly instantiate: Instantiate;
}

/** What `mapper` makes of a type, `signature` being any the checker knows. */
function instantiation(
    checker: ts.TypeChecker,
    signature: ts.Signature,
    mapper: unknown,
): Instantiate {
    const known = new Map<ts.Type, ts.Type>();
    return (type) => {
        let found = known.get(type);
        if (!found) {
            // The checker instantiates a signature's result as it does any
            // type; a signature of `type` asks it for this one.
            const target = { resolvedReturnType: type };
            found = checker.getReturnTypeOfSignature(
                Object.assign(Object.create(signature) as ts.Signature, {
                    target,
                    mapper,
                    resolvedReturnType: undefined,
                }),
            );
            known.set(type, found);
        }
        return found;
    };
}

/** The type arguments of a call of `fn`. */
function typesOfCall(
    checker: ts.TypeChecker & Partial<SignatureArguments>,
    call: ts.Node,
    fn: IrFunction,
): GivenTypes | undefined {
    const node = ts.getOriginalNode(call);
    if (!ts.isCallExpression(node)) return undefined;
    const signature: ResolvedSignature | undefined =
        checker.getResolvedSignature(node);
    if (
        !signature?.mapper ||
        signature.getDeclaration() !== ts.getOriginalNode(fn.declaration)
    )
        return undefined;
    const given = checker.getTypeArgumentsForResolvedSignature?.(signature);
    return (
        given && {
            arguments: given,
            instantiate: instantiation(checker, signature, signature.mapper),
        }
    );
}

/** The checker's own mapper of `sources` to `targets`. */
const ARRAY_MAPPER = 1;

/**
 * The type arguments `fn` has where it is given as a value
 * (`rows.map(renumber)`): those that make its parameters the ones of the
 * function its place asks for.
 */
function typesOfValue(
    checker: ts.TypeChecker,
    value: ts.Node,
    fn: IrFunction,
): GivenTypes | undefined {
    const node = ts.getOriginalNode(value);
    const declaration = ts.getOriginalNode(fn.declaration);
    if (!ts.isExpression(node) || !ts.isFunctionLike(declaration))
        return undefined;
    const context = checker.getContextualType(node);
    const [asked, another] = context
        ? checker.getNonNullableType(context).getCallSignatures()
        : [];
    const signature = checker.getSignatureFromDeclaration(declaration);
    if (!asked || another || !signature) return undefined;
    const sources = signature.typeParameters ?? [];
    const found = new Map<ts.Type, ts.Type>();
    const infer = (own: ts.Type, given: ts.Type): void => {
        if (sources.some((each) => each === own)) {
            if (!found.has(own)) found.set(own, given);
            return;
        }
        if (!isReference(own) || !isReference(given)) return;
        if (own.target !== given.target) return;
        const types = checker.getTypeArguments(given);
        checker
            .getTypeArguments(own)
            .forEach((each, index) => infer(each, types[index]!));
    };
    signature.parameters.forEach((parameter, index) => {
        const given = asked.parameters[index];
        if (given)
            infer(
                checker.getTypeOfSymbol(parameter),
                checker.getTypeOfSymbol(given),
            );
    });
    const targets = sources.map((each) => found.get(each));
    if (!targets.every((each) => each !== undefined)) return undefined;
    return {
        arguments: targets,
        instantiate: instantiation(checker, signature, {
            kind: ARRAY_MAPPER,
            sources,
            targets,
        }),
    };
}

const isReference = (type: ts.Type): type is ts.TypeReference =>
    ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;

/** The copies of one function: past them, as where one calls itself with ever other types, calls keep the function. */
const MAX_COPIES = 64;

/** Whether a local is a parameter of type `string` that keeps what a call gives it. */
const isStringParameter = (local: IrLocal): boolean =>
    !local.reassigned &&
    (local.type.flags & ts.TypeFlags.String) !== 0 &&
    local.function.parameters.some(
        (parameter) => parameter.local === local && !parameter.initializer,
    );

/** Whether a part of the program is a statement, an expression or a place. */
const isModel = (
    value: unknown,
): value is Record<string, unknown> & { readonly kind: unknown } =>
    typeof value === "object" && value !== null && "kind" in value;

/** Whether a type tells the copies of a function apart. */
const isInformative = (type: ts.Type): boolean =>
    (type.flags &
        (ts.TypeFlags.Any |
            ts.TypeFlags.Unknown |
            ts.TypeFlags.Never |
            ts.TypeFlags.TypeParameter)) ===
    0;

/** Gives each types a generic function is called with a copy of it. */
export function specializeGenerics(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const functions = [...program.functions];
    let nextFunctionId = freshFunctionId(functions);
    const { layouts } = program;
    let localId = freshLocalId(program);

    // Each function's own and those declared in it.
    const byDeclaration = new Map(
        functions.map((fn) => [fn.declaration, fn] as const),
    );
    const within = new Map<IrFunction, IrFunction[]>();
    for (const fn of functions)
        for (
            let at: ts.Node | undefined = fn.declaration;
            at !== undefined;
            at = at.parent
        ) {
            const outer = byDeclaration.get(at);
            if (!outer) continue;
            const inner = within.get(outer);
            if (inner) inner.push(fn);
            else within.set(outer, [fn]);
        }
    const holdsClass = new Set<IrFunction>();
    for (const { declaration } of program.classes)
        for (
            let at: ts.Node | undefined = declaration;
            at !== undefined;
            at = at.parent
        ) {
            const outer = byDeclaration.get(at);
            if (outer) holdsClass.add(outer);
        }
    /** Whether a parameter's type says nothing of the object it takes. */
    const isOpen = ({ local, rest }: IrParameter): boolean =>
        !rest && isOpenType(checker, checker.getNonNullableType(local.type));
    /** Whether a parameter takes lists of any kind, and keeps the one a call gives it. */
    const isList = ({ local, rest, initializer }: IrParameter): boolean =>
        !rest &&
        !initializer &&
        !local.reassigned &&
        takesAnyList(checker, local.type);
    /** Whether a parameter keeps what a call gives it, which may be objects of the program of more than its type names. */
    const isPartial = ({ local, rest, initializer }: IrParameter): boolean =>
        !rest &&
        !initializer &&
        !local.reassigned &&
        engineHandleKind(checker.getNonNullableType(local.type)) ===
            undefined &&
        (checker.getNonNullableType(local.type).flags &
            (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !==
            0;
    // The parameters of type `string` an object is read or written under,
    // in their function or in one it passes them to.
    const keys = new Set<IrLocal>();
    const passed: [IrLocal, IrLocal][] = [];
    const isKey = (local: IrLocal): boolean => keys.has(local);
    for (const fn of functions) {
        const keyed = (index: IrExpression): void => {
            const read = unview(index);
            if (read.kind === "local" && isStringParameter(read.local))
                keys.add(read.local);
        };
        walkFunction(fn, (value) => {
            if (value.kind === "element") keyed(value.index);
            if (
                (value.kind === "assign" ||
                    value.kind === "update" ||
                    value.kind === "delete") &&
                value.target.kind === "element"
            )
                keyed(value.target.index);
            if (value.kind !== "call" || value.callee.kind !== "function")
                return;
            const { parameters } = value.callee.function;
            value.arguments.forEach((argument, index) => {
                const read = unview(argument.value);
                const into = parameters[index]?.local;
                if (read.kind === "local" && into && !argument.spread)
                    passed.push([read.local, into]);
            });
        });
    }
    for (let grew = true; grew;) {
        grew = false;
        for (const [given, into] of passed)
            if (
                keys.has(into) &&
                !keys.has(given) &&
                isStringParameter(given)
            ) {
                keys.add(given);
                grew = true;
            }
    }

    const copyable = new Map<IrFunction, boolean>();
    // An engine operation is one site of the scene, whatever calls it.
    const isCopyable = (fn: IrFunction): boolean => {
        let known = copyable.get(fn);
        if (known === undefined) {
            const { declaration } = fn;
            known =
                !fn.owner &&
                ts.isFunctionLike(declaration) &&
                ((declaration.typeParameters?.length ?? 0) > 0 ||
                    fn.parameters.some(
                        (parameter) =>
                            isOpen(parameter) ||
                            isKey(parameter.local) ||
                            isList(parameter) ||
                            isPartial(parameter),
                    )) &&
                !holdsClass.has(fn);
            if (known)
                for (const each of within.get(fn) ?? [fn])
                    walkFunction(each, (value) => {
                        if (engineCallName(value) !== undefined) known = false;
                    });
            copyable.set(fn, known);
        }
        return known;
    };

    // Where each local a closure initializes is declared.
    const declared = new Map<IrLocal, Declaration>();
    const recordDeclarations = (fn: IrFunction): void => {
        const visit = (block: IrBlock): void => {
            for (const statement of block.statements)
                if (statement.kind === "declare")
                    declared.set(statement.local, { block, statement });
        };
        visit(fn.body);
        walkFunction(
            fn,
            () => {},
            (statement) => {
                for (const block of nestedBlocks(statement)) visit(block);
            },
        );
    };
    functions.forEach(recordDeclarations);

    const copies = new Map<
        IrFunction,
        {
            readonly given: readonly (ts.Type | undefined)[];
            readonly fn: IrFunction;
        }[]
    >();
    /** The function each copy is of. */
    const originals = new Map<IrFunction, IrFunction>();
    /** The copies with types or names of their own: a call giving others calls the function. */
    const typedCopies = new Set<IrFunction>();
    const work: { fn: IrFunction; instantiate: Instantiate }[] = functions.map(
        (fn) => ({ fn, instantiate: same }),
    );

    /** `fn` and the functions in it, with the types `instantiate` gives, its parameters `named` those. */
    const copy = (
        fn: IrFunction,
        instantiate: Instantiate,
        named: ReadonlyMap<IrLocal, ts.Type>,
    ): IrFunction => {
        const inner = within.get(fn) ?? [];
        const made = new Map<IrFunction, IrFunction>();
        const locals = new Map<IrLocal, IrLocal>();
        const madeLayouts = new Map<IrLayout, IrLayout>();
        const nodes = new Map<ts.Node, ts.Node>();
        const node = (value: ts.Node): ts.Node => {
            let found = nodes.get(value);
            if (!found)
                nodes.set(value, (found = copiedNode(value, instantiate)));
            return found;
        };
        for (const each of inner) {
            const copiedFn: IrFunction = {
                ...each,
                id: nextFunctionId++,
                declaration: node(each.declaration),
                parameters: [],
                locals: [],
                captures: [],
                body: { statements: [] },
                returnType: instantiate(each.returnType),
            };
            functions.push(copiedFn);
            made.set(each, copiedFn);
        }
        const functionOf = (value: IrFunction): IrFunction =>
            made.get(value) ?? value;
        for (const [each, own] of made)
            within.set(own, (within.get(each) ?? []).map(functionOf));
        const localOf = (value: IrLocal): IrLocal => locals.get(value) ?? value;
        const layoutOf = (value: IrLayout): IrLayout => {
            if (value.class) return value;
            let found = madeLayouts.get(value);
            if (!found) {
                found = {
                    ...value,
                    id: layouts.length,
                    site: node(value.site),
                    fields: value.fields.map(({ name, type }) => ({
                        name,
                        type: instantiate(type),
                    })),
                };
                layouts.push(found);
                madeLayouts.set(value, found);
            }
            return found;
        };
        /** A part of the program as the copy has it, by what the model names it. */
        const part = (name: string, value: unknown): unknown => {
            if (Array.isArray(value))
                return value.map((each: unknown) => part("", each));
            if (typeof value !== "object" || value === null) return value;
            switch (name) {
                case "local":
                case "catchLocal":
                    return localOf(value as IrLocal);
                case "function":
                case "get":
                case "set":
                    return functionOf(value as IrFunction);
                case "layout":
                    return layoutOf(value as IrLayout);
                case "node":
                    return node(value as ts.Node);
                case "type":
                case "made":
                    return instantiate(value as ts.Type);
                // A class is no copy's own, nor a private name.
                case "class":
                case "name":
                    return value;
                default:
                    return tree(value);
            }
        };
        /** The one name a call gives a key. */
        const nameOf = (value: unknown): string | undefined => {
            const type =
                isModel(value) &&
                value.kind === "local" &&
                named.get(value.local as IrLocal);
            return type && type.isStringLiteral() ? type.value : undefined;
        };
        const tree = (value: object): object => {
            // A member read under it is the one it names, as the program could write it.
            if (isModel(value) && value.kind === "element") {
                const name = nameOf(unview(value.index as IrExpression));
                if (name !== undefined && keyIndex(name) === undefined) {
                    const { index: _, ...member } = value;
                    return tree({ ...member, kind: "property", name });
                }
            }
            const name = "type" in value ? nameOf(value) : undefined;
            if (name !== undefined)
                return {
                    kind: "constant",
                    value: name,
                    node: part("node", (value as IrExpression).node),
                    type: (value as IrExpression).type,
                };
            const parts = Object.entries(value).map(([name, each]) => [
                name,
                part(name, each),
            ]);
            const local = "local" in value && (value.local as IrLocal);
            const key = local && named.get(local);
            if (key && "type" in value) {
                if (value.type === local.type) parts.push(["type", key]);
                else if (value.type === checker.getNonNullableType(local.type))
                    parts.push(["type", checker.getNonNullableType(key)]);
            }
            return Object.fromEntries(parts) as object;
        };
        const treeOf = <T extends object>(value: T): T => tree(value) as T;
        for (const [each, own] of made) {
            const ownLocal = (local: IrLocal): IrLocal => {
                const result: IrLocal = {
                    ...local,
                    id: localId++,
                    type: named.get(local) ?? instantiate(local.type),
                    declaration: node(local.declaration),
                    function: functionOf(local.function),
                };
                locals.set(local, result);
                return result;
            };
            own.locals.push(...each.locals.map(ownLocal));
            for (const parameter of each.parameters)
                own.parameters.push({
                    ...parameter,
                    local: ownLocal(parameter.local),
                });
        }
        for (const [each, own] of made) {
            own.captures.push(...each.captures.map(localOf));
            own.parameters.forEach((parameter, index) => {
                if (parameter.initializer)
                    own.parameters[index] = {
                        ...parameter,
                        initializer: treeOf(parameter.initializer),
                    };
            });
            own.body.statements.push(...each.body.statements.map(treeOf));
            recordDeclarations(own);
            work.push({ fn: own, instantiate });
        }
        const result = functionOf(fn);
        originals.set(result, fn);
        return result;
    };

    /** The copy of `fn` a use of it, a call or a value, gives types to; undefined where it keeps the function. */
    const copyFor = (
        use: IrExpression,
        typesOf: typeof typesOfCall,
        used: IrFunction,
        instantiate: Instantiate,
    ): IrFunction | undefined => {
        // A copy that calls itself with other types calls another.
        const fn = originals.get(used) ?? used;
        if (!isCopyable(fn)) return undefined;
        const types = typesOf(checker, use.node, fn);
        // What the call gives each parameter that leaves it open.
        const named = new Map<IrLocal, ts.Type>();
        const taken = fn.parameters.map((parameter, index) => {
            const argument =
                use.kind === "call" ? use.arguments[index] : undefined;
            if (!argument || argument.spread) return undefined;
            const given = unview(argument.value);
            // The model holds a constant as its general type.
            const type =
                given.kind === "constant" && typeof given.value === "string"
                    ? checker.getStringLiteralType(given.value)
                    : checker.getNonNullableType(argument.value.type);
            if (isKey(parameter.local)) {
                if (!stringLiteralValues(type)?.size) return undefined;
                named.set(parameter.local, type);
                return type;
            }
            if (isList(parameter)) {
                if (!isOneList(checker, type)) return undefined;
                named.set(parameter.local, type);
                return type;
            }
            if (
                isPartial(parameter) &&
                saysMore(checker, type, parameter.local.type)
            ) {
                named.set(parameter.local, argument.value.type);
                return argument.value.type;
            }
            return isOpen(parameter) &&
                type.flags &
                    (ts.TypeFlags.Object | ts.TypeFlags.Intersection) &&
                !isOpenType(checker, type)
                ? type
                : undefined;
        });
        const given = [...(types?.arguments.map(instantiate) ?? []), ...taken];
        const kept = typedCopies.has(used) ? fn : undefined;
        if (!given.some((type) => type && isInformative(type))) return kept;
        let known = copies.get(fn);
        if (!known) copies.set(fn, (known = []));
        const found = known.find((each) =>
            each.given.every((type, index) => type === given[index]),
        );
        if (found) return found.fn;
        if (known.length === MAX_COPIES) return kept;
        const entry = { given, fn };
        known.push(entry);
        // The first types a function that names its own takes are the function's.
        const typed = types !== undefined || named.size > 0;
        if (typed || known.length > 1)
            entry.fn = copy(
                fn,
                (type) => instantiate(types?.instantiate(type) ?? type),
                named,
            );
        if (typed) typedCopies.add(entry.fn);
        return entry.fn;
    };

    // A copy is made of a function as the program states it: what the
    // copies change is changed once all are made.
    const edits: (() => void)[] = [];
    /** The functions a use of which now is of a copy: the storage of one no other use keeps would hold nothing. */
    const replaced = new Set<IrFunction>();
    /** The local holding each copy of a closure a local holds. */
    const holders = new Map<IrLocal, Map<IrFunction, IrLocal>>();
    /** `read`, in `user`, of the copy a use of the closure it holds gives types to. */
    const readOfCopy = (
        use: IrExpression,
        typesOf: typeof typesOfCall,
        read: IrExpression,
        user: IrFunction,
        instantiate: Instantiate,
    ): IrExpression | undefined => {
        if (read.kind !== "local" || read.local.reassigned) return undefined;
        const { local } = read;
        const place = declared.get(local);
        const initializer = place?.statement.initializer;
        const closure = initializer && unview(initializer);
        if (!place || closure?.kind !== "closure") return undefined;
        const made = copyFor(use, typesOf, closure.function, instantiate);
        if (!made) return undefined;
        replaced.add(closure.function);
        let held = holders.get(local);
        if (!held) {
            held = new Map();
            holders.set(local, held);
        }
        let holder = held.get(made);
        if (!holder) {
            holder = { ...local, id: localId++, captured: false };
            held.set(made, holder);
            const added = holder;
            edits.push(() => {
                local.function.locals.push(added);
                place.block.statements.splice(
                    place.block.statements.indexOf(place.statement) + 1,
                    0,
                    {
                        kind: "declare",
                        local: added,
                        initializer: { ...closure, function: made },
                    },
                );
            });
        }
        // The user, and each function between it and the local's own,
        // captures the copy where it does the closure.
        const captured = holder;
        if (user !== local.function) {
            captured.captured = true;
            edits.push(() => {
                for (const each of functions)
                    if (
                        each.captures.includes(local) &&
                        !each.captures.includes(captured) &&
                        encloses(each, user)
                    )
                        each.captures.push(captured);
            });
        }
        return { ...read, local: holder };
    };
    for (let next = work.pop(); next; next = work.pop()) {
        const { fn, instantiate } = next;
        const uses: IrExpression[] = [];
        walkFunction(fn, (value) => {
            if (
                value.kind === "call" ||
                value.kind === "closure" ||
                value.kind === "local"
            )
                uses.push(value);
        });
        for (const use of uses) {
            if (use.kind === "closure") {
                const made = copyFor(
                    use,
                    typesOfValue,
                    use.function,
                    instantiate,
                );
                if (made) {
                    replaced.add(use.function);
                    edits.push(() => Object.assign(use, { function: made }));
                }
            } else if (use.kind !== "call") {
                const read = readOfCopy(
                    use,
                    typesOfValue,
                    use,
                    fn,
                    instantiate,
                );
                if (read) edits.push(() => Object.assign(use, read));
            } else if (use.callee.kind === "value") {
                const read = readOfCopy(
                    use,
                    typesOfCall,
                    unview(use.callee.value),
                    fn,
                    instantiate,
                );
                if (read)
                    edits.push(() =>
                        Object.assign(use, {
                            callee: { kind: "value", value: read },
                        }),
                    );
            } else if (use.callee.kind === "function" && !use.callee.receiver) {
                const made = copyFor(
                    use,
                    typesOfCall,
                    use.callee.function,
                    instantiate,
                );
                if (made) {
                    replaced.add(use.callee.function);
                    edits.push(() =>
                        Object.assign(use, {
                            callee: { kind: "function", function: made },
                        }),
                    );
                }
            }
        }
    }
    for (const edit of edits) edit();
    program.functions = functions;
    dropCopied(program, holders.keys(), declared);
    dropUnreached(program, [...replaced]);
}

/** Drops the closures of `locals` whose every use now reads a copy. */
function dropCopied(
    program: IrProgram,
    locals: Iterable<IrLocal>,
    declared: ReadonlyMap<IrLocal, Declaration>,
): void {
    const unread = new Set(locals);
    if (unread.size === 0) return;
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "local") unread.delete(value.local);
        });
    for (const local of unread) {
        const { block, statement } = declared.get(local)!;
        block.statements.splice(block.statements.indexOf(statement), 1);
        const { locals } = local.function;
        locals.splice(locals.indexOf(local), 1);
    }
    for (const fn of program.functions)
        if (fn.captures.some((each) => unread.has(each)))
            fn.captures.splice(
                0,
                fn.captures.length,
                ...fn.captures.filter((each) => !unread.has(each)),
            );
}

/** Whether `inner` is `outer` or declared in it. */
function encloses(outer: IrFunction, inner: IrFunction): boolean {
    for (
        let at: ts.Node | undefined = ts.getOriginalNode(inner.declaration);
        at !== undefined;
        at = at.parent
    )
        if (at === ts.getOriginalNode(outer.declaration)) return true;
    return false;
}
