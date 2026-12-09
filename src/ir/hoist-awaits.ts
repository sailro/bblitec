/**
 * Hoists `await` expressions nested inside short-circuiting or compound
 * expressions (e.g. `a && await b()`, `a ?? new Blob([await r.arrayBuffer()])`,
 * `f(a(), await b())`) into sequential statements in their enclosing `async`
 * function, so C++ emission never places `co_await` inside an inline lambda.
 */
import ts from "typescript";
import type {
    IrArgument,
    IrBlock,
    IrCallee,
    IrExpression,
    IrLocal,
    IrPlace,
    IrProgram,
    IrStatement,
} from "./model.js";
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
 * Rewrites async functions in `program` so `await` expressions only appear at
 * statement top level (`const t = await x;` / `t = await x;`), preserving
 * JavaScript left-to-right evaluation and short-circuiting semantics.
 */
export function hoistNestedAwaits(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    let nextId =
        Math.max(
            0,
            ...program.functions.flatMap((fn) => [
                ...fn.locals.map((local) => local.id),
                ...fn.parameters.map((parameter) => parameter.local.id),
            ]),
        ) + 1;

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
        ): IrExpression => {
            const lowered = lowerExpr(expr, out, true);
            if (lowered.kind === "local" || lowered.kind === "constant")
                return lowered;
            const temp = makeTemp(lowered.node, lowered.type, false);
            out.push({
                kind: "declare",
                local: temp,
                initializer: lowered,
            });
            return ref(temp, lowered.node);
        };

        const lowerArgs = (
            args: readonly IrArgument[],
            out: IrStatement[],
        ): readonly IrArgument[] => {
            let lastAwait = -1;
            for (let i = 0; i < args.length; i++) {
                if (containsAwait(args[i]!.value)) lastAwait = i;
            }
            if (lastAwait < 0) return args;
            return args.map((arg, i) =>
                i <= lastAwait
                    ? { spread: arg.spread, value: hoistValue(arg.value, out) }
                    : arg,
            );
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
                    return { ...callee, receiver: step(callee.receiver) };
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
                    const test: IrExpression =
                        expr.operator === "&&"
                            ? ref(temp, expr.node)
                            : expr.operator === "||"
                              ? {
                                    kind: "unary",
                                    operator: "!",
                                    operand: ref(temp, expr.node),
                                    node: expr.node,
                                    type: checker.getBooleanType(),
                                }
                              : {
                                    kind: "binary",
                                    operator: "==",
                                    left: ref(temp, expr.node),
                                    right: {
                                        kind: "constant",
                                        value: null,
                                        node: expr.node,
                                        type: checker.getNullType(),
                                    },
                                    node: expr.node,
                                    type: checker.getBooleanType(),
                                };
                    const branchStmts: IrStatement[] = [];
                    const rightVal = lowerExpr(expr.right, branchStmts, false);
                    branchStmts.push({
                        kind: "expression",
                        value: {
                            kind: "assign",
                            target: { kind: "local", local: temp },
                            value: rightVal,
                            node: expr.node,
                            type: expr.type,
                        },
                    });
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
                    thenStmts.push({
                        kind: "expression",
                        value: {
                            kind: "assign",
                            target: { kind: "local", local: temp },
                            value: thenVal,
                            node: expr.node,
                            type: expr.type,
                        },
                    });
                    const elseStmts: IrStatement[] = [];
                    const elseVal = lowerExpr(expr.otherwise, elseStmts, false);
                    elseStmts.push({
                        kind: "expression",
                        value: {
                            kind: "assign",
                            target: { kind: "local", local: temp },
                            value: elseVal,
                            node: expr.node,
                            type: expr.type,
                        },
                    });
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
                    const value = lowerExpr(
                        expr.value,
                        out,
                        expr.operator !== undefined,
                    );
                    return { ...expr, target, value };
                }
                case "call": {
                    const argsHave = expr.arguments.some((a) =>
                        containsAwait(a.value),
                    );
                    const callee = lowerCallee(expr.callee, out, argsHave);
                    const args = lowerArgs(expr.arguments, out);
                    return { ...expr, callee, arguments: args };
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
                    let lastAwait = -1;
                    for (let i = 0; i < expr.elements.length; i++) {
                        if (containsAwait(expr.elements[i]!.value))
                            lastAwait = i;
                    }
                    if (lastAwait < 0) return expr;
                    return {
                        ...expr,
                        elements: expr.elements.map((el, i) =>
                            i <= lastAwait
                                ? {
                                      spread: el.spread,
                                      value: hoistValue(el.value, out),
                                  }
                                : el,
                        ),
                    };
                }
                case "object": {
                    let lastAwait = -1;
                    for (let i = 0; i < expr.fields.length; i++) {
                        if (containsAwait(expr.fields[i]!)) lastAwait = i;
                    }
                    if (lastAwait < 0) return expr;
                    return {
                        ...expr,
                        fields: expr.fields.map((f, i) =>
                            i <= lastAwait ? hoistValue(f, out) : f,
                        ),
                    };
                }
                case "object-members": {
                    let lastAwait = -1;
                    for (let i = 0; i < expr.members.length; i++) {
                        const m = expr.members[i]!;
                        if (
                            (m.kind === "field" && containsAwait(m.value)) ||
                            (m.kind === "spread" && containsAwait(m.value)) ||
                            (m.kind === "keyed" &&
                                (containsAwait(m.key) ||
                                    containsAwait(m.value)))
                        )
                            lastAwait = i;
                    }
                    if (lastAwait < 0) return expr;
                    return {
                        ...expr,
                        members: expr.members.map((m, i) => {
                            if (i > lastAwait) return m;
                            if (m.kind === "field" || m.kind === "spread")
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
                        }),
                    };
                }
                case "property":
                    return {
                        ...expr,
                        object: lowerExpr(expr.object, out, true),
                    };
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
                    let lastAwait = -1;
                    for (let i = 0; i < expr.values.length; i++) {
                        if (containsAwait(expr.values[i]!)) lastAwait = i;
                    }
                    if (lastAwait < 0) return expr;
                    return {
                        ...expr,
                        values: expr.values.map((v, i) =>
                            i <= lastAwait ? hoistValue(v, out) : v,
                        ),
                    };
                }
                case "optional-chain": {
                    const inner = lowerExpr(expr.value, out, true);
                    return { ...expr, value: inner };
                }
                case "sequence": {
                    const lowered = expr.expressions.map((e, i) =>
                        lowerExpr(
                            e,
                            out,
                            i < expr.expressions.length - 1 ? true : nested,
                        ),
                    );
                    return { ...expr, expressions: lowered };
                }
                default:
                    return expr;
            }
        };

        const lowerBlock = (block: IrBlock): IrBlock => {
            const statements: IrStatement[] = [];
            for (const stmt of block.statements) {
                switch (stmt.kind) {
                    case "declare":
                        if (
                            stmt.initializer &&
                            containsAwait(stmt.initializer)
                        ) {
                            const init = lowerExpr(
                                stmt.initializer,
                                statements,
                                false,
                            );
                            statements.push({ ...stmt, initializer: init });
                        } else {
                            statements.push(stmt);
                        }
                        break;
                    case "expression":
                        if (containsAwait(stmt.value)) {
                            const val = lowerExpr(
                                stmt.value,
                                statements,
                                false,
                            );
                            statements.push({ ...stmt, value: val });
                        } else {
                            statements.push(stmt);
                        }
                        break;
                    case "return":
                        if (stmt.value && containsAwait(stmt.value)) {
                            const val = lowerExpr(
                                stmt.value,
                                statements,
                                false,
                            );
                            statements.push({ ...stmt, value: val });
                        } else {
                            statements.push(stmt);
                        }
                        break;
                    case "throw":
                        if (containsAwait(stmt.value)) {
                            const val = lowerExpr(
                                stmt.value,
                                statements,
                                false,
                            );
                            statements.push({ ...stmt, value: val });
                        } else {
                            statements.push(stmt);
                        }
                        break;
                    case "if": {
                        const test = containsAwait(stmt.test)
                            ? lowerExpr(stmt.test, statements, true)
                            : stmt.test;
                        statements.push({
                            ...stmt,
                            test,
                            then: lowerBlock(stmt.then),
                            ...(stmt.otherwise
                                ? { otherwise: lowerBlock(stmt.otherwise) }
                                : {}),
                        });
                        break;
                    }
                    case "block":
                        statements.push({
                            ...stmt,
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    case "labeled":
                        statements.push({
                            ...stmt,
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    case "loop":
                        statements.push({
                            ...stmt,
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    case "for-of": {
                        const iterable = containsAwait(stmt.iterable)
                            ? lowerExpr(stmt.iterable, statements, true)
                            : stmt.iterable;
                        statements.push({
                            ...stmt,
                            iterable,
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    }
                    case "for-in": {
                        const object = containsAwait(stmt.object)
                            ? lowerExpr(stmt.object, statements, true)
                            : stmt.object;
                        statements.push({
                            ...stmt,
                            object,
                            body: lowerBlock(stmt.body),
                        });
                        break;
                    }
                    case "switch": {
                        const discriminant = containsAwait(stmt.discriminant)
                            ? lowerExpr(stmt.discriminant, statements, true)
                            : stmt.discriminant;
                        statements.push({
                            ...stmt,
                            discriminant,
                            cases: stmt.cases.map((c) => ({
                                ...c,
                                body: lowerBlock(c.body),
                            })),
                        });
                        break;
                    }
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
