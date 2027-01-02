/**
 * Hoists `await` expressions nested inside short-circuiting or compound
 * expressions (e.g. `a && await b()`, `a ?? new Blob([await r.arrayBuffer()])`,
 * `f(a(), await b())`) into sequential statements in their enclosing `async`
 * function, so C++ emission never places `co_await` inside an inline lambda.
 */
import ts from "typescript";
import {
    freshLocalId,
    isNullishConstant,
    unview,
    type IrArgument,
    type IrBlock,
    type IrCallee,
    type IrExpression,
    type IrLocal,
    type IrLogicalOperator,
    type IrPlace,
    type IrPrivateName,
    type IrProgram,
    type IrStatement,
    isCopy,
} from "./model.js";
import { isMemberAccess } from "../compiler/syntax.js";
import {
    nullability,
    stringLiteralValues,
    undefinedOnly,
} from "../compiler/type-facts.js";
import { mayBeAbsent } from "./effects.js";
import { walker } from "./walk.js";

/** Whether `expression` contains an `await` outside nested closures. */
function containsAwait(expression: IrExpression): boolean {
    let found = false;
    walker((each) => {
        if (each.kind === "await") found = true;
    }).expression(expression);
    return found;
}

/**
 * The names of the properties a program stores a function in again after it
 * made their object, each with whether no function stored there reads a `this`.
 */
function replacedMethods(program: IrProgram): ReadonlyMap<string, boolean> {
    const replaced = new Set<string>();
    const readsReceiver = new Set<string>();
    const note = (name: string, value: IrExpression): void => {
        const stored = unview(value);
        if (
            !isNullishConstant(stored) &&
            !(
                stored.kind === "closure" &&
                ts.isArrowFunction(stored.function.declaration)
            )
        )
            readsReceiver.add(name);
    };
    for (const fn of program.functions)
        walker((each) => {
            if (each.kind === "assign" && each.target.kind === "property") {
                note(each.target.name, each.value);
                if (
                    each.target.object.kind !== "this" ||
                    !ts.isClassLike(fn.declaration.parent) ||
                    ts.isMethodDeclaration(fn.declaration)
                )
                    replaced.add(each.target.name);
            } else if (each.kind === "object")
                each.fields.forEach((value, index) =>
                    note(each.layout.fields[index]!.name, value),
                );
            else if (each.kind === "object-members")
                for (const member of each.members)
                    if (member.kind === "field")
                        note(
                            each.layout.fields[member.field]!.name,
                            member.value,
                        );
        }).block(fn.body);
    return new Map(
        [...replaced].map((name) => [name, !readsReceiver.has(name)]),
    );
}

/**
 * Rewrites async functions in `program` so `await` expressions only appear at
 * statement top level (`const t = await x;` / `t = await x;`), preserving
 * JavaScript left-to-right evaluation and short-circuiting semantics.
 */
export function hoistNestedAwaits(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    let nextId = freshLocalId(program);
    let methods: ReadonlyMap<string, boolean> | undefined;

    for (const fn of program.functions) {
        if (!fn.async) continue;
        let hasAny = false;
        walker((each) => {
            if (each.kind === "await") hasAny = true;
        }).block(fn.body);
        if (!hasAny) continue;

        const makeTemp = (
            node: ts.Node,
            type: ts.Type,
            reassigned: boolean,
        ): IrLocal => {
            const id = nextId++;
            const local: IrLocal = {
                id,
                name: `__await_${id}`,
                type,
                declaration: node,
                function: fn,
                captured: false,
                reassigned,
            };
            fn.locals.push(local);
            return local;
        };

        const ref = (local: IrLocal, node: ts.Node): IrExpression => ({
            kind: "local",
            local,
            node,
            type: local.type,
        });

        const hoistValue = (
            expr: IrExpression,
            out: IrStatement[],
        ): IrExpression => hold(lowerExpr(expr, out, true), out);

        /** `lowered`, or the temporary that takes its value now. */
        const hold = (
            lowered: IrExpression,
            out: IrStatement[],
        ): IrExpression => {
            const inner = unview(lowered);
            if (
                inner.kind === "constant" ||
                inner.kind === "this" ||
                inner.kind === "closure" ||
                (inner.kind === "local" && !inner.local.reassigned)
            )
                return lowered;
            const temp = makeTemp(lowered.node, lowered.type, false);
            out.push({
                kind: "declare",
                local: temp,
                initializer: lowered,
            });
            return ref(temp, lowered.node);
        };

        /** The value `place` holds, which `node`, a compound assignment, reads. */
        const placeRead = (place: IrPlace, node: ts.Node): IrExpression => {
            const target = ts.isBinaryExpression(node) ? node.left : node;
            const at = {
                node: target,
                type: checker.getTypeAtLocation(target),
            };
            switch (place.kind) {
                case "local":
                case "static":
                    return { ...at, kind: "local", local: place.local };
                case "property":
                case "element":
                case "private":
                    return { ...at, ...place, optional: false };
            }
        };

        /** `value == null`, or `!=`. */
        const absentTest = (
            operator: "==" | "!=",
            value: IrExpression,
            node: ts.Node,
        ): IrExpression => ({
            kind: "binary",
            operator,
            left: value,
            right: {
                kind: "constant",
                value: null,
                node,
                type: checker.getNullType(),
            },
            node,
            type: checker.getBooleanType(),
        });

        /** Whether the right operand of `left operator right` runs. */
        const reachesRight = (
            operator: IrLogicalOperator,
            left: IrExpression,
            node: ts.Node,
        ): IrExpression =>
            operator === "&&"
                ? left
                : operator === "||"
                  ? {
                        kind: "unary",
                        operator: "!",
                        operand: left,
                        node,
                        type: checker.getBooleanType(),
                    }
                  : absentTest("==", left, node);

        const assignTemp = (
            temp: IrLocal,
            value: IrExpression,
            node: ts.Node,
            type: ts.Type,
        ): IrStatement => ({
            kind: "expression",
            value: {
                kind: "assign",
                target: { kind: "local", local: temp },
                value,
                node,
                type,
            },
        });

        const hoistThrough = <T>(
            items: readonly T[],
            has: (item: T) => boolean,
            hoist: (item: T) => T,
        ): readonly T[] | undefined => {
            let lastAwait = -1;
            for (let i = 0; i < items.length; i++) {
                if (has(items[i]!)) lastAwait = i;
            }
            if (lastAwait < 0) return undefined;
            return items.map((item, i) =>
                i <= lastAwait ? hoist(item) : item,
            );
        };

        const lowerArgs = (
            args: readonly IrArgument[],
            out: IrStatement[],
        ): readonly IrArgument[] =>
            hoistThrough(
                args,
                (arg) => containsAwait(arg.value),
                (arg) => ({
                    spread: arg.spread,
                    value: hoistValue(arg.value, out),
                }),
            ) ?? args;

        /**
         * The object the method `name` is found on before the call's arguments
         * await: absent, where its type or an assertion lets it be, it throws
         * there.
         */
        const foundOn = (
            object: IrExpression,
            name: string,
            out: IrStatement[],
        ): IrExpression => {
            if (!mayBeAbsent(object)) return hold(object, out);
            const { node } = object;
            const read = unview(object);
            const type = checker.getNullableType(
                checker.getNonNullableType(read.type),
                nullability(read.type).null
                    ? ts.TypeFlags.Null
                    : ts.TypeFlags.Undefined,
            );
            const held = hold({ ...read, type }, out);
            const any = checker.getAnyType();
            out.push({
                kind: "if",
                test: absentTest("==", held, node),
                then: {
                    statements: [
                        {
                            kind: "expression",
                            value: {
                                kind: "property",
                                object: { ...held, type: any },
                                name,
                                optional: false,
                                node,
                                type: any,
                            },
                        },
                    ],
                },
            });
            return { ...held, type: checker.getNonNullableType(object.type) };
        };

        const lowerCallee = (
            callee: IrCallee,
            out: IrStatement[],
            forceHoist: boolean,
        ): IrCallee => {
            const step = (e: IrExpression): IrExpression =>
                forceHoist ? hoistValue(e, out) : lowerExpr(e, out, true);
            switch (callee.kind) {
                case "value":
                    return { ...callee, value: step(callee.value) };
                case "method":
                    return {
                        ...callee,
                        receiver: forceHoist
                            ? foundOn(
                                  lowerExpr(callee.receiver, out, true),
                                  callee.name,
                                  out,
                              )
                            : step(callee.receiver),
                    };
                case "private":
                    return { ...callee, receiver: step(callee.receiver) };
                case "keyed-method": {
                    const keyHas = containsAwait(callee.key);
                    const receiver =
                        forceHoist || keyHas
                            ? hoistValue(callee.receiver, out)
                            : lowerExpr(callee.receiver, out, true);
                    const key =
                        forceHoist || keyHas
                            ? hoistValue(callee.key, out)
                            : callee.key;
                    return { ...callee, receiver, key };
                }
                case "intrinsic":
                    return callee.receiver
                        ? { ...callee, receiver: step(callee.receiver) }
                        : callee;
                default:
                    return callee;
            }
        };

        /** The type `call`'s callee has as a value. */
        const calleeType = (call: ts.Node): ts.Type =>
            ts.isCallExpression(call)
                ? checker.getTypeAtLocation(call.expression)
                : checker.getAnyType();

        /** The properties `callee`, that `call` calls, may name, as its receiver's type declares them; none where that does not say. */
        const calleeSymbols = (
            callee: IrCallee,
            call: ts.Node,
        ): readonly ts.Symbol[] => {
            const names =
                callee.kind === "method"
                    ? [callee.name]
                    : callee.kind === "keyed-method"
                      ? [...(stringLiteralValues(callee.key.type) ?? [])]
                      : [];
            if (!ts.isCallExpression(call) || !isMemberAccess(call.expression))
                return [];
            const receiver = checker.getNonNullableType(
                checker.getTypeAtLocation(call.expression.expression),
            );
            const symbols = names.map((name) =>
                checker.getPropertyOfType(receiver, name),
            );
            return symbols.every((symbol) => symbol !== undefined)
                ? symbols
                : [];
        };

        /** Whether `call` is of a method its object always has: one its class declares, or a key naming only members it does. */
        const isMethod = (callee: IrCallee, call: ts.Node): boolean => {
            const symbols = calleeSymbols(callee, call);
            return (
                symbols.length > 0 &&
                symbols.every(
                    ({ flags }) => (flags & ts.SymbolFlags.Optional) === 0,
                ) &&
                symbols.some(
                    ({ flags }) => (flags & ts.SymbolFlags.Method) !== 0,
                )
            );
        };

        /**
         * The method `call` finds before its arguments await, called with its
         * receiver: the one its object has after them, unless the program
         * may have replaced it.
         */
        const heldMethod = (
            callee: IrCallee & { readonly kind: "method" },
            call: ts.Node,
            out: IrStatement[],
        ): {
            readonly callee: IrCallee;
            readonly receiver: readonly IrArgument[];
        } => {
            const [named] = calleeSymbols(callee, call);
            methods ??= replacedMethods(program);
            const lexical = methods.get(callee.name);
            if (
                lexical === undefined ||
                !named ||
                !(named.flags & ts.SymbolFlags.Property) ||
                named.declarations?.some(
                    (each) => each.getSourceFile().isDeclarationFile,
                )
            )
                return { callee, receiver: [] };
            const method = hold(
                {
                    kind: "property",
                    object: callee.receiver,
                    name: callee.name,
                    optional: false,
                    node: call,
                    type: checker.getNonNullableType(calleeType(call)),
                },
                out,
            );
            return lexical
                ? { callee: { kind: "value", value: method }, receiver: [] }
                : {
                      callee: {
                          kind: "intrinsic",
                          name: "Function.prototype.call",
                          receiver: method,
                          optional: false,
                      },
                      receiver: [{ value: callee.receiver, spread: false }],
                  };
        };

        const lowerExpr = (
            expr: IrExpression,
            out: IrStatement[],
            nested: boolean,
        ): IrExpression => {
            if (!containsAwait(expr)) return expr;
            switch (expr.kind) {
                case "await": {
                    const inner = lowerExpr(expr.value, out, true);
                    const awaited: IrExpression = { ...expr, value: inner };
                    if (!nested) return awaited;
                    const temp = makeTemp(expr.node, expr.type, false);
                    out.push({
                        kind: "declare",
                        local: temp,
                        initializer: awaited,
                    });
                    return ref(temp, expr.node);
                }
                case "view": {
                    const inner = lowerExpr(expr.value, out, nested);
                    return { ...expr, value: inner };
                }
                case "logical": {
                    const left = lowerExpr(expr.left, out, true);
                    if (!containsAwait(expr.right)) {
                        return { ...expr, left };
                    }
                    const temp = makeTemp(expr.node, expr.type, true);
                    out.push({
                        kind: "declare",
                        local: temp,
                        initializer: left,
                    });
                    const test = reachesRight(
                        expr.operator,
                        ref(temp, expr.node),
                        expr.node,
                    );
                    const branchStmts: IrStatement[] = [];
                    const rightVal = lowerExpr(expr.right, branchStmts, false);
                    branchStmts.push(
                        assignTemp(temp, rightVal, expr.node, expr.type),
                    );
                    out.push({
                        kind: "if",
                        test,
                        then: { statements: branchStmts },
                    });
                    return ref(temp, expr.node);
                }
                case "conditional": {
                    const test = lowerExpr(expr.test, out, true);
                    if (
                        !containsAwait(expr.then) &&
                        !containsAwait(expr.otherwise)
                    ) {
                        return { ...expr, test };
                    }
                    const temp = makeTemp(expr.node, expr.type, true);
                    out.push({
                        kind: "declare",
                        local: temp,
                    });
                    const thenStmts: IrStatement[] = [];
                    const thenVal = lowerExpr(expr.then, thenStmts, false);
                    thenStmts.push(
                        assignTemp(temp, thenVal, expr.node, expr.type),
                    );
                    const elseStmts: IrStatement[] = [];
                    const elseVal = lowerExpr(expr.otherwise, elseStmts, false);
                    elseStmts.push(
                        assignTemp(temp, elseVal, expr.node, expr.type),
                    );
                    out.push({
                        kind: "if",
                        test,
                        then: { statements: thenStmts },
                        otherwise: { statements: elseStmts },
                    });
                    return ref(temp, expr.node);
                }
                case "unary":
                    return {
                        ...expr,
                        operand: lowerExpr(expr.operand, out, true),
                    };
                case "binary": {
                    const rightHas = containsAwait(expr.right);
                    const left = rightHas
                        ? hoistValue(expr.left, out)
                        : lowerExpr(expr.left, out, true);
                    const right = rightHas
                        ? lowerExpr(expr.right, out, true)
                        : expr.right;
                    return { ...expr, left, right };
                }
                case "assign": {
                    const valHas = containsAwait(expr.value);
                    let target: IrPlace = expr.target;
                    if (expr.target.kind === "property") {
                        target = {
                            ...expr.target,
                            object: valHas
                                ? hoistValue(expr.target.object, out)
                                : lowerExpr(expr.target.object, out, true),
                        };
                    } else if (expr.target.kind === "element") {
                        const idxHas = containsAwait(expr.target.index);
                        target = {
                            ...expr.target,
                            object:
                                valHas || idxHas
                                    ? hoistValue(expr.target.object, out)
                                    : lowerExpr(expr.target.object, out, true),
                            index: valHas
                                ? hoistValue(expr.target.index, out)
                                : lowerExpr(expr.target.index, out, true),
                        };
                    } else if (expr.target.kind === "private") {
                        target = {
                            ...expr.target,
                            object: valHas
                                ? hoistValue(expr.target.object, out)
                                : lowerExpr(expr.target.object, out, true),
                        };
                    }
                    const { operator, ...store } = expr;
                    if (!valHas) return { ...expr, target };
                    if (operator === undefined)
                        return {
                            ...expr,
                            target,
                            value: lowerExpr(expr.value, out, false),
                        };
                    // What the target holds is read before the value awaits.
                    const current = hold(placeRead(target, expr.node), out);
                    if (
                        operator !== "&&" &&
                        operator !== "||" &&
                        operator !== "??"
                    )
                        return {
                            ...store,
                            target,
                            value: {
                                kind: "binary",
                                operator,
                                left: current,
                                right: lowerExpr(expr.value, out, true),
                                node: expr.node,
                                type: expr.type,
                            },
                        };
                    const result = makeTemp(expr.node, expr.type, true);
                    const then: IrStatement[] = [];
                    out.push(
                        {
                            kind: "declare",
                            local: result,
                            initializer: current,
                        },
                        {
                            kind: "if",
                            test: reachesRight(operator, current, expr.node),
                            then: { statements: then },
                        },
                    );
                    then.push(
                        assignTemp(
                            result,
                            {
                                ...store,
                                target,
                                value: lowerExpr(expr.value, then, false),
                            },
                            expr.node,
                            expr.type,
                        ),
                    );
                    return ref(result, expr.node);
                }
                case "call": {
                    const argsHave = expr.arguments.some((a) =>
                        containsAwait(a.value),
                    );
                    const lowered = lowerCallee(expr.callee, out, argsHave);
                    const { callee, receiver } =
                        argsHave && lowered.kind === "method"
                            ? heldMethod(lowered, expr.node, out)
                            : { callee: lowered, receiver: [] };
                    const args = lowerArgs(expr.arguments, out);
                    return {
                        ...expr,
                        callee,
                        arguments: [...receiver, ...args],
                    };
                }
                case "new":
                    return {
                        ...expr,
                        arguments: lowerArgs(expr.arguments, out),
                    };
                case "construct": {
                    const argsHave = expr.arguments.some((a) =>
                        containsAwait(a.value),
                    );
                    const target = argsHave
                        ? hoistValue(expr.target, out)
                        : lowerExpr(expr.target, out, true);
                    return {
                        ...expr,
                        target,
                        arguments: lowerArgs(expr.arguments, out),
                    };
                }
                case "array": {
                    const elements = hoistThrough(
                        expr.elements,
                        (el) => containsAwait(el.value),
                        (el) => ({
                            spread: el.spread,
                            value: hoistValue(el.value, out),
                        }),
                    );
                    return elements ? { ...expr, elements } : expr;
                }
                case "object": {
                    const fields = hoistThrough(
                        expr.fields,
                        containsAwait,
                        (f) => hoistValue(f, out),
                    );
                    return fields ? { ...expr, fields } : expr;
                }
                case "object-members": {
                    const members = hoistThrough(
                        expr.members,
                        (m) =>
                            ((m.kind === "field" || isCopy(m)) &&
                                containsAwait(m.value)) ||
                            (m.kind === "keyed" &&
                                (containsAwait(m.key) ||
                                    containsAwait(m.value))),
                        (m) => {
                            if (m.kind === "field" || isCopy(m))
                                return {
                                    ...m,
                                    value: hoistValue(m.value, out),
                                };
                            if (m.kind === "keyed")
                                return {
                                    ...m,
                                    key: hoistValue(m.key, out),
                                    value: hoistValue(m.value, out),
                                };
                            return m;
                        },
                    );
                    return members ? { ...expr, members } : expr;
                }
                case "property":
                case "private":
                    return {
                        ...expr,
                        object: lowerExpr(expr.object, out, true),
                    };
                case "element": {
                    const idxHas = containsAwait(expr.index);
                    const object = idxHas
                        ? hoistValue(expr.object, out)
                        : lowerExpr(expr.object, out, true);
                    const index = idxHas
                        ? lowerExpr(expr.index, out, true)
                        : expr.index;
                    return { ...expr, object, index };
                }
                case "template":
                case "tagged-template": {
                    const values = hoistThrough(
                        expr.values,
                        containsAwait,
                        (v) => hoistValue(v, out),
                    );
                    return values ? { ...expr, values } : expr;
                }
                case "optional-chain":
                    return lowerChain(expr, out);
                case "sequence": {
                    // What comes before an await runs before it.
                    const last = expr.expressions.reduce(
                        (found, each, index) =>
                            containsAwait(each) ? index : found,
                        0,
                    );
                    for (const each of expr.expressions.slice(0, last))
                        out.push({
                            kind: "expression",
                            value: lowerExpr(each, out, false),
                        });
                    const [awaiting, ...rest] = expr.expressions.slice(last);
                    const lowered = lowerExpr(
                        awaiting!,
                        out,
                        rest.length > 0 || nested,
                    );
                    return rest.length === 0
                        ? lowered
                        : { ...expr, expressions: [lowered, ...rest] };
                }
                default:
                    return expr;
            }
        };

        /**
         * A chain with an await past an optional link: each such link is
         * tested, and the rest of the chain, its awaits first, is the branch
         * of the value it finds. An optional link no await follows stays one.
         */
        const lowerChain = (
            chain: IrExpression & { readonly kind: "optional-chain" },
            out: IrStatement[],
        ): IrExpression => {
            const nothing = undefinedOnly(chain.type);
            const undefinedValue: IrExpression = {
                kind: "constant",
                value: undefined,
                node: chain.node,
                type: checker.getUndefinedType(),
            };
            let statements = out;
            let result: IrLocal | undefined;
            let optional = false;
            /** What follows runs where `value` is present. */
            const branch = (value: IrExpression): void => {
                if (statements === out && !nothing) {
                    result = makeTemp(chain.node, chain.type, true);
                    out.push({
                        kind: "declare",
                        local: result,
                        initializer: undefinedValue,
                    });
                }
                const then: IrStatement[] = [];
                statements.push({
                    kind: "if",
                    test: absentTest("!=", value, value.node),
                    then: { statements: then },
                });
                statements = then;
            };
            /** The object of a link whose own parts await where `awaits`; `before` where that or a later one does. */
            const object = (
                value: IrExpression,
                tested: boolean,
                awaits: boolean,
                before: boolean,
                method?: string,
            ): IrExpression => {
                const lowered = link(value, before);
                if (tested && before) {
                    const held = hold(lowered, statements);
                    branch(held);
                    return {
                        ...held,
                        type: checker.getNonNullableType(held.type),
                    };
                }
                optional ||= tested;
                return !awaits
                    ? lowered
                    : method === undefined
                      ? hold(lowered, statements)
                      : foundOn(lowered, method, statements);
            };
            const link = (
                each: IrExpression,
                before: boolean,
            ): IrExpression => {
                switch (each.kind) {
                    case "view":
                        return { ...each, value: link(each.value, before) };
                    case "property":
                    case "private":
                        return {
                            ...each,
                            object: object(
                                each.object,
                                each.optional,
                                false,
                                before,
                            ),
                            optional: each.optional && !before,
                        };
                    case "element": {
                        const awaits = containsAwait(each.index);
                        const after = awaits || before;
                        return {
                            ...each,
                            object: object(
                                each.object,
                                each.optional,
                                awaits,
                                after,
                            ),
                            index: lowerExpr(each.index, statements, true),
                            optional: each.optional && !after,
                        };
                    }
                    case "call":
                        return call(each, before);
                    default:
                        return lowerExpr(each, statements, true);
                }
            };
            const call = (
                each: IrExpression & { readonly kind: "call" },
                before: boolean,
            ): IrExpression => {
                const { callee } = each;
                const awaits = each.arguments.some((argument) =>
                    containsAwait(argument.value),
                );
                const after = awaits || before;
                const finish = (called: IrCallee): IrExpression => {
                    optional ||= each.optional && !after;
                    const { callee, receiver } =
                        awaits && called.kind === "method"
                            ? heldMethod(called, each.node, statements)
                            : { callee: called, receiver: [] };
                    const given = lowerArgs(each.arguments, statements);
                    return {
                        ...each,
                        callee,
                        arguments: [...receiver, ...given],
                        optional: each.optional && !after,
                    };
                };
                if (callee.kind === "value")
                    return finish({
                        ...callee,
                        value: object(
                            callee.value,
                            each.optional,
                            awaits,
                            after,
                        ),
                    });
                if (!("optional" in callee) || !callee.receiver)
                    return finish(lowerCallee(callee, statements, awaits));
                const keyAwaits =
                    callee.kind === "keyed-method" && containsAwait(callee.key);
                const tests =
                    each.optional && after && !isMethod(callee, each.node);
                const receiver = object(
                    callee.receiver,
                    callee.optional,
                    awaits || keyAwaits || tests,
                    after || keyAwaits,
                    callee.kind === "method" ? callee.name : undefined,
                );
                const stops = callee.optional && !(after || keyAwaits);
                /** The method `?.()` finds, tested. */
                const testMethod = (
                    read:
                        | { readonly kind: "property"; readonly name: string }
                        | {
                              readonly kind: "private";
                              readonly name: IrPrivateName;
                          }
                        | {
                              readonly kind: "element";
                              readonly index: IrExpression;
                          },
                ): void => {
                    if (tests)
                        branch({
                            ...read,
                            object: receiver,
                            optional: false,
                            node: each.node,
                            type: calleeType(each.node),
                        });
                };
                switch (callee.kind) {
                    case "keyed-method": {
                        const lowered = lowerExpr(callee.key, statements, true);
                        const key =
                            awaits || tests
                                ? hold(lowered, statements)
                                : lowered;
                        testMethod({ kind: "element", index: key });
                        return finish({
                            ...callee,
                            receiver,
                            optional: stops,
                            key,
                        });
                    }
                    case "method":
                        testMethod({ kind: "property", name: callee.name });
                        return finish({ ...callee, receiver, optional: stops });
                    case "private":
                        testMethod({ kind: "private", name: callee.name });
                        return finish({ ...callee, receiver, optional: stops });
                    case "intrinsic":
                        return finish({ ...callee, receiver, optional: stops });
                }
            };
            const value = link(chain.value, false);
            const lowered: IrExpression = optional
                ? { ...chain, value }
                : value;
            if (statements === out) return lowered;
            statements.push(
                result
                    ? assignTemp(result, lowered, chain.node, chain.type)
                    : { kind: "expression", value: lowered },
            );
            return result ? ref(result, chain.node) : undefinedValue;
        };

        const lowerBlock = (block: IrBlock): IrBlock => {
            const statements: IrStatement[] = [];
            for (const stmt of block.statements) {
                switch (stmt.kind) {
                    case "declare":
                        statements.push(
                            stmt.initializer && containsAwait(stmt.initializer)
                                ? {
                                      ...stmt,
                                      initializer: lowerExpr(
                                          stmt.initializer,
                                          statements,
                                          false,
                                      ),
                                  }
                                : stmt,
                        );
                        break;
                    case "expression":
                    case "throw":
                        statements.push(
                            containsAwait(stmt.value)
                                ? {
                                      ...stmt,
                                      value: lowerExpr(
                                          stmt.value,
                                          statements,
                                          false,
                                      ),
                                  }
                                : stmt,
                        );
                        break;
                    case "return":
                        statements.push(
                            stmt.value && containsAwait(stmt.value)
                                ? {
                                      ...stmt,
                                      value: lowerExpr(
                                          stmt.value,
                                          statements,
                                          false,
                                      ),
                                  }
                                : stmt,
                        );
                        break;
                    case "if":
                        statements.push({
                            ...stmt,
                            test: lowerExpr(stmt.test, statements, true),
                            then: lowerBlock(stmt.then),
                            ...(stmt.otherwise
                                ? { otherwise: lowerBlock(stmt.otherwise) }
                                : {}),
                        });
                        break;
                    case "block":
                    case "labeled":
                        statements.push({
                            ...stmt,
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    case "loop": {
                        const body = lowerBlock(stmt.body);
                        const { test, update, ...plain } = stmt;
                        const updates = update && containsAwait(update);
                        if (!updates && !(test && containsAwait(test))) {
                            statements.push({ ...stmt, body });
                            break;
                        }
                        // The statements the awaits need run each time the
                        // test or the update does: at the start of the body.
                        const before: IrStatement[] = [];
                        const tested = test && lowerExpr(test, before, true);
                        if (
                            before.length === 0 &&
                            !updates &&
                            !stmt.testAfter
                        ) {
                            statements.push({
                                ...stmt,
                                ...(tested ? { test: tested } : {}),
                                body,
                            });
                            break;
                        }
                        if (tested)
                            before.push({
                                kind: "if",
                                test: tested,
                                then: { statements: [] },
                                otherwise: { statements: [{ kind: "break" }] },
                            });
                        const again: IrStatement[] = [];
                        if (updates)
                            again.push({
                                kind: "expression",
                                value: lowerExpr(update, again, false),
                            });
                        if (stmt.testAfter) again.push(...before.splice(0));
                        if (again.length > 0) {
                            // Not before the first run of the body.
                            const { node } = (update ?? test)!;
                            const type = checker.getBooleanType();
                            const ran = makeTemp(node, type, true);
                            const constant = (
                                value: boolean,
                            ): IrExpression => ({
                                kind: "constant",
                                value,
                                node,
                                type,
                            });
                            statements.push({
                                kind: "declare",
                                local: ran,
                                initializer: constant(false),
                            });
                            before.unshift(
                                {
                                    kind: "if",
                                    test: ref(ran, node),
                                    then: { statements: again },
                                },
                                assignTemp(ran, constant(true), node, type),
                            );
                        }
                        statements.push({
                            ...plain,
                            ...(update && !updates ? { update } : {}),
                            testAfter: false,
                            body: {
                                ...body,
                                statements: [...before, ...body.statements],
                            },
                        });
                        break;
                    }
                    case "for-of":
                        statements.push({
                            ...stmt,
                            iterable: lowerExpr(
                                stmt.iterable,
                                statements,
                                true,
                            ),
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    case "for-in":
                        statements.push({
                            ...stmt,
                            object: lowerExpr(stmt.object, statements, true),
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    case "switch":
                        statements.push({
                            ...stmt,
                            discriminant: lowerExpr(
                                stmt.discriminant,
                                statements,
                                true,
                            ),
                            cases: stmt.cases.map((c) => ({
                                ...c,
                                body: lowerBlock(c.body),
                            })),
                        });
                        break;
                    case "try":
                        statements.push({
                            ...stmt,
                            body: lowerBlock(stmt.body),
                            ...(stmt.handler
                                ? { handler: lowerBlock(stmt.handler) }
                                : {}),
                            ...(stmt.finalizer
                                ? { finalizer: lowerBlock(stmt.finalizer) }
                                : {}),
                        });
                        break;
                    default:
                        statements.push(stmt);
                        break;
                }
            }
            return { statements };
        };

        const nextBody = lowerBlock(fn.body);
        fn.body.statements.splice(
            0,
            fn.body.statements.length,
            ...nextBody.statements,
        );
    }
}
