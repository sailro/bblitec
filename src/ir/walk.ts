import {
    unview,
    type IrArgument,
    type IrBlock,
    type IrCallee,
    type IrExpression,
    type IrFunction,
    type IrLocal,
    type IrObjectMember,
    type IrProgram,
    type IrPlace,
    type IrStatement,
} from "./model.js";

/**
 * Visits every expression (and, with `visitStatement` and `visitBlock`,
 * every statement and block) of an IR tree; a closure's body is its own
 * function's.
 */
export function walker(
    visit: (expression: IrExpression) => void,
    visitStatement?: (statement: IrStatement) => void,
    visitBlock?: (block: IrBlock) => void,
): {
    readonly expression: (value: IrExpression) => void;
    readonly block: (value: IrBlock) => void;
} {
    const place = (value: IrPlace): void => {
        if (value.kind === "property" || value.kind === "private")
            expression(value.object);
        else if (value.kind === "element") {
            expression(value.object);
            expression(value.index);
        }
    };
    const expression = (value: IrExpression): void => {
        visit(value);
        switch (value.kind) {
            case "property":
                expression(value.object);
                break;
            case "element":
                expression(value.object);
                expression(value.index);
                break;
            case "call": {
                const callee = value.callee;
                if (
                    callee.kind === "method" ||
                    callee.kind === "super-method" ||
                    callee.kind === "private"
                )
                    expression(callee.receiver);
                else if (callee.kind === "keyed-method") {
                    expression(callee.receiver);
                    expression(callee.key);
                } else if (callee.kind === "function" && callee.receiver)
                    expression(callee.receiver);
                else if (callee.kind === "value") expression(callee.value);
                else if (callee.kind === "intrinsic" && callee.receiver)
                    expression(callee.receiver);
                const args = value.arguments;
                for (let i = 0; i < args.length; i++)
                    expression(args[i]!.value);
                break;
            }
            case "new":
            case "new-intrinsic": {
                const args = value.arguments;
                for (let i = 0; i < args.length; i++)
                    expression(args[i]!.value);
                break;
            }
            case "array": {
                const elements = value.elements;
                for (let i = 0; i < elements.length; i++)
                    expression(elements[i]!.value);
                break;
            }
            case "object": {
                const fields = value.fields;
                for (let i = 0; i < fields.length; i++) expression(fields[i]!);
                break;
            }
            case "object-members": {
                const members = value.members;
                for (let i = 0; i < members.length; i++) {
                    const member = members[i]!;
                    if (member.kind === "keyed") expression(member.key);
                    if (member.kind !== "accessor") expression(member.value);
                }
                break;
            }
            case "construct": {
                expression(value.target);
                const args = value.arguments;
                for (let i = 0; i < args.length; i++)
                    expression(args[i]!.value);
                break;
            }
            case "tagged-template": {
                if (value.callee.kind === "method")
                    expression(value.callee.receiver);
                else if (value.callee.kind === "value")
                    expression(value.callee.value);
                const values = value.values;
                for (let i = 0; i < values.length; i++) expression(values[i]!);
                break;
            }
            case "yield":
                if (value.value) expression(value.value);
                break;
            case "super-property":
                expression(value.receiver);
                break;
            case "has-private":
            case "private":
                expression(value.object);
                break;
            case "regexp":
                break;
            case "iterated":
                expression(value.value);
                break;
            case "delete":
                place(value.target);
                break;
            case "optional-chain":
                expression(value.value);
                break;
            case "unary":
                expression(value.operand);
                break;
            case "dynamic-import":
                expression(value.specifier);
                break;
            case "binary":
            case "logical":
                expression(value.left);
                expression(value.right);
                break;
            case "conditional":
                expression(value.test);
                expression(value.then);
                expression(value.otherwise);
                break;
            case "assign":
                place(value.target);
                expression(value.value);
                break;
            case "update":
                place(value.target);
                break;
            case "template": {
                const values = value.values;
                for (let i = 0; i < values.length; i++) expression(values[i]!);
                break;
            }
            case "await":
            case "view":
                expression(value.value);
                break;
            case "sequence": {
                const expressions = value.expressions;
                for (let i = 0; i < expressions.length; i++)
                    expression(expressions[i]!);
                break;
            }
            case "constant":
            case "unbound":
            case "local":
            case "this":
            case "global":
            case "class":
            case "closure":
                break;
        }
    };
    const statement = (value: IrStatement): void => {
        visitStatement?.(value);
        switch (value.kind) {
            case "expression":
            case "throw":
                expression(value.value);
                break;
            case "declare":
                if (value.initializer) expression(value.initializer);
                break;
            case "block":
            case "labeled":
                block(value.body);
                break;
            case "if":
                expression(value.test);
                block(value.then);
                if (value.otherwise) block(value.otherwise);
                break;
            case "loop":
                if (value.test) expression(value.test);
                if (value.update) expression(value.update);
                block(value.body);
                break;
            case "for-of":
                expression(value.iterable);
                block(value.body);
                break;
            case "for-in":
                expression(value.object);
                block(value.body);
                break;
            case "switch": {
                expression(value.discriminant);
                const cases = value.cases;
                for (let i = 0; i < cases.length; i++) {
                    const clause = cases[i]!;
                    if (clause.test) expression(clause.test);
                    block(clause.body);
                }
                break;
            }
            case "return":
                if (value.value) expression(value.value);
                break;
            case "try":
                block(value.body);
                if (value.handler) block(value.handler);
                if (value.finalizer) block(value.finalizer);
                break;
            case "break":
            case "continue":
                break;
        }
    };
    const block = (value: IrBlock): void => {
        visitBlock?.(value);
        const statements = value.statements;
        for (let i = 0; i < statements.length; i++) statement(statements[i]!);
    };
    return { expression, block };
}

/** Visits a function's own expressions: its parameters' defaults and its body. */
export function walkFunction(
    fn: IrFunction,
    visit: (expression: IrExpression) => void,
    visitStatement?: (statement: IrStatement) => void,
    visitBlock?: (block: IrBlock) => void,
): void {
    const walk = walker(visit, visitStatement, visitBlock);
    for (const parameter of fn.parameters)
        if (parameter.initializer) walk.expression(parameter.initializer);
    walk.block(fn.body);
}

/** Whether any expression of a program's functions satisfies `test`. */
export function someExpression(
    program: IrProgram,
    test: (expression: IrExpression) => boolean,
): boolean {
    let found = false;
    for (const fn of program.functions) {
        walkFunction(fn, (expression) => {
            if (!found && test(expression)) found = true;
        });
        if (found) return true;
    }
    return false;
}

/**
 * Rewrites a function's expressions in place, its parameters' defaults
 * included: an expression `replace` answers for becomes the answer (not
 * entered); the expressions and statements holding one are rebuilt, each
 * block's statement replaced; every other expression keeps its identity.
 * A closure's body is its own function's. `rebuilt` hears of each expression
 * rebuilt around an answer, what is recorded on it staying the caller's to carry.
 */
export function rewriteFunction(
    fn: IrFunction,
    replace: (expression: IrExpression) => IrExpression | undefined,
    rebuilt?: (from: IrExpression, to: IrExpression) => void,
): void {
    rewriter(replace, rebuilt).rewriteOf(fn);
}

/**
 * `rewriteFunction`'s rewrite of one expression or one literal's member
 * (rebuilt where `replace` answers for one it holds, else itself), and of
 * one block or one function, in place.
 */
export function rewriter(
    replace: (expression: IrExpression) => IrExpression | undefined,
    rebuilt?: (from: IrExpression, to: IrExpression) => void,
): {
    readonly expression: (value: IrExpression) => IrExpression;
    readonly member: (value: IrObjectMember) => IrObjectMember;
    readonly block: (value: IrBlock) => void;
    readonly rewriteOf: (fn: IrFunction) => void;
} {
    /** `values` each mapped, or `values` itself when none changed. */
    function each<T>(values: readonly T[], map: (value: T) => T): readonly T[] {
        let copy: T[] | undefined;
        for (let i = 0; i < values.length; i++) {
            const item = values[i]!;
            const next = map(item);
            if (copy) copy.push(next);
            else if (next !== item) {
                copy = values.slice(0, i);
                copy.push(next);
            }
        }
        return copy ?? values;
    }
    const argument = (value: IrArgument): IrArgument => {
        const inner = expression(value.value);
        return inner === value.value ? value : { ...value, value: inner };
    };
    const target = <P extends IrPlace>(value: P): P | IrPlace => {
        if (value.kind === "property" || value.kind === "private") {
            const object = expression(value.object);
            return object === value.object ? value : { ...value, object };
        }
        if (value.kind === "element") {
            const object = expression(value.object);
            const index = expression(value.index);
            return object === value.object && index === value.index
                ? value
                : { ...value, object, index };
        }
        return value;
    };
    const callee = (value: IrCallee): IrCallee => {
        switch (value.kind) {
            case "method":
            case "super-method":
            case "private": {
                const receiver = expression(value.receiver);
                return receiver === value.receiver
                    ? value
                    : { ...value, receiver };
            }
            case "keyed-method": {
                const receiver = expression(value.receiver);
                const key = expression(value.key);
                return receiver === value.receiver && key === value.key
                    ? value
                    : { ...value, receiver, key };
            }
            case "function":
            case "intrinsic": {
                const receiver = optional(value.receiver);
                return receiver === value.receiver
                    ? value
                    : { ...value, ...(receiver && { receiver }) };
            }
            case "value": {
                const inner = expression(value.value);
                return inner === value.value
                    ? value
                    : { ...value, value: inner };
            }
            case "super":
            case "super-library":
                return value;
        }
    };
    const member = (value: IrObjectMember): IrObjectMember => {
        switch (value.kind) {
            case "accessor":
                return value;
            case "keyed": {
                const key = expression(value.key);
                const inner = expression(value.value);
                return key === value.key && inner === value.value
                    ? value
                    : { ...value, key, value: inner };
            }
            case "field":
            case "rest":
            case "spread": {
                const inner = expression(value.value);
                return inner === value.value
                    ? value
                    : { ...value, value: inner };
            }
        }
    };
    const optional = (value: IrExpression | undefined) =>
        value && expression(value);
    const expression = (value: IrExpression): IrExpression => {
        const replaced = replace(value);
        if (replaced) return replaced;
        const next = withChildren(value);
        if (next !== value) rebuilt?.(value, next);
        return next;
    };
    /** An expression over its children's rewrites: itself when none changed. */
    const withChildren = (value: IrExpression): IrExpression => {
        switch (value.kind) {
            case "property":
            case "private":
            case "has-private": {
                const object = expression(value.object);
                return object === value.object ? value : { ...value, object };
            }
            case "element": {
                const object = expression(value.object);
                const index = expression(value.index);
                return object === value.object && index === value.index
                    ? value
                    : { ...value, object, index };
            }
            case "call":
            case "tagged-template": {
                const called = callee(value.callee);
                if (value.kind === "call") {
                    const args = each(value.arguments, argument);
                    return called === value.callee && args === value.arguments
                        ? value
                        : { ...value, callee: called, arguments: args };
                }
                const values = each(value.values, expression);
                return called === value.callee && values === value.values
                    ? value
                    : { ...value, callee: called, values };
            }
            case "new":
            case "new-intrinsic": {
                const args = each(value.arguments, argument);
                return args === value.arguments
                    ? value
                    : { ...value, arguments: args };
            }
            case "construct": {
                const constructed = expression(value.target);
                const args = each(value.arguments, argument);
                return constructed === value.target && args === value.arguments
                    ? value
                    : { ...value, target: constructed, arguments: args };
            }
            case "array": {
                const elements = each(value.elements, argument);
                return elements === value.elements
                    ? value
                    : { ...value, elements };
            }
            case "object": {
                const fields = each(value.fields, expression);
                return fields === value.fields ? value : { ...value, fields };
            }
            case "object-members": {
                const members = each(value.members, member);
                return members === value.members
                    ? value
                    : { ...value, members };
            }
            case "template": {
                const values = each(value.values, expression);
                return values === value.values ? value : { ...value, values };
            }
            case "sequence": {
                const expressions = each(value.expressions, expression);
                return expressions === value.expressions
                    ? value
                    : { ...value, expressions };
            }
            case "yield": {
                const inner = optional(value.value);
                return inner === value.value
                    ? value
                    : { ...value, ...(inner && { value: inner }) };
            }
            case "super-property": {
                const receiver = expression(value.receiver);
                return receiver === value.receiver
                    ? value
                    : { ...value, receiver };
            }
            case "iterated":
            case "optional-chain":
            case "await":
            case "view": {
                const inner = expression(value.value);
                return inner === value.value
                    ? value
                    : { ...value, value: inner };
            }
            case "unary": {
                const operand = expression(value.operand);
                return operand === value.operand
                    ? value
                    : { ...value, operand };
            }
            case "dynamic-import": {
                const specifier = expression(value.specifier);
                return specifier === value.specifier
                    ? value
                    : { ...value, specifier };
            }
            case "binary":
            case "logical": {
                const left = expression(value.left);
                const right = expression(value.right);
                return left === value.left && right === value.right
                    ? value
                    : { ...value, left, right };
            }
            case "conditional": {
                const test = expression(value.test);
                const then = expression(value.then);
                const otherwise = expression(value.otherwise);
                return test === value.test &&
                    then === value.then &&
                    otherwise === value.otherwise
                    ? value
                    : { ...value, test, then, otherwise };
            }
            case "delete": {
                const deleted = target(value.target);
                return deleted === value.target ||
                    (deleted.kind !== "property" && deleted.kind !== "element")
                    ? value
                    : { ...value, target: deleted };
            }
            case "assign": {
                const assigned = target(value.target);
                const inner = expression(value.value);
                return assigned === value.target && inner === value.value
                    ? value
                    : { ...value, target: assigned, value: inner };
            }
            case "update": {
                const updated = target(value.target);
                return updated === value.target
                    ? value
                    : { ...value, target: updated };
            }
            case "constant":
            case "unbound":
            case "local":
            case "this":
            case "global":
            case "class":
            case "closure":
            case "regexp":
                return value;
        }
    };
    const statement = (value: IrStatement): IrStatement => {
        switch (value.kind) {
            case "expression":
            case "throw": {
                const inner = expression(value.value);
                return inner === value.value
                    ? value
                    : { ...value, value: inner };
            }
            case "return": {
                const inner = optional(value.value);
                return inner === value.value
                    ? value
                    : { ...value, ...(inner && { value: inner }) };
            }
            case "declare": {
                const initializer = optional(value.initializer);
                return initializer === value.initializer
                    ? value
                    : { ...value, ...(initializer && { initializer }) };
            }
            case "block":
            case "labeled":
                block(value.body);
                return value;
            case "if": {
                const test = expression(value.test);
                block(value.then);
                if (value.otherwise) block(value.otherwise);
                return test === value.test ? value : { ...value, test };
            }
            case "loop": {
                const test = optional(value.test);
                const update = optional(value.update);
                block(value.body);
                return test === value.test && update === value.update
                    ? value
                    : {
                          ...value,
                          ...(test && { test }),
                          ...(update && { update }),
                      };
            }
            case "for-of": {
                const iterable = expression(value.iterable);
                block(value.body);
                return iterable === value.iterable
                    ? value
                    : { ...value, iterable };
            }
            case "for-in": {
                const object = expression(value.object);
                block(value.body);
                return object === value.object ? value : { ...value, object };
            }
            case "switch": {
                const discriminant = expression(value.discriminant);
                const cases = each(value.cases, (clause) => {
                    const test = optional(clause.test);
                    block(clause.body);
                    return test === clause.test
                        ? clause
                        : { ...clause, ...(test && { test }) };
                });
                return discriminant === value.discriminant &&
                    cases === value.cases
                    ? value
                    : { ...value, discriminant, cases };
            }
            case "try":
                block(value.body);
                if (value.handler) block(value.handler);
                if (value.finalizer) block(value.finalizer);
                return value;
            case "break":
            case "continue":
                return value;
        }
    };
    const block = (value: IrBlock): void => {
        const statements = value.statements;
        for (let i = 0; i < statements.length; i++) {
            const child = statements[i]!;
            const next = statement(child);
            if (next !== child) statements[i] = next;
        }
    };
    const rewriteOf = (fn: IrFunction): void => {
        fn.parameters.forEach((parameter, index) => {
            const initializer = optional(parameter.initializer);
            if (initializer !== parameter.initializer)
                fn.parameters[index] = {
                    ...parameter,
                    ...(initializer && { initializer }),
                };
        });
        block(fn.body);
    };
    return { expression, member, block, rewriteOf };
}

/**
 * Replaces every read of a local in `locals` inside `expression` with a
 * shallow copy of its mapped expression, without mutating the original IR.
 */
export function substituteLocals(
    expression: IrExpression,
    locals: ReadonlyMap<IrLocal, IrExpression>,
): IrExpression {
    if (locals.size === 0) return expression;
    return rewriter((node) => {
        if (node.kind === "local") {
            const replacement = locals.get(node.local);
            return replacement ? { ...replacement } : undefined;
        }
        return undefined;
    }).expression(expression);
}

/** Whether a function reads its own `this`. */
export const readsThis = (fn: IrFunction): boolean => {
    let found = false;
    walkFunction(fn, (value) => {
        if (value.kind === "this") found = true;
    });
    return found;
};

/** The blocks a statement holds directly. */
export function nestedBlocks(statement: IrStatement): IrBlock[] {
    switch (statement.kind) {
        case "block":
        case "labeled":
        case "loop":
        case "for-of":
        case "for-in":
            return [statement.body];
        case "if":
            return statement.otherwise
                ? [statement.then, statement.otherwise]
                : [statement.then];
        case "switch":
            return statement.cases.map((each) => each.body);
        case "try":
            return [
                statement.body,
                ...(statement.handler ? [statement.handler] : []),
                ...(statement.finalizer ? [statement.finalizer] : []),
            ];
        case "expression":
        case "declare":
        case "break":
        case "continue":
        case "return":
        case "throw":
            return [];
    }
}

/** A nested statement can return from this function; a closure cannot. */
export function containsReturn(statement: IrStatement): boolean {
    return (
        statement.kind === "return" ||
        nestedBlocks(statement).some((block) =>
            block.statements.some(containsReturn),
        )
    );
}

/** Whether a statement holds a `throw`; a closure's is its own. */
export function containsThrow(statement: IrStatement): boolean {
    return (
        statement.kind === "throw" ||
        nestedBlocks(statement).some((block) =>
            block.statements.some(containsThrow),
        )
    );
}

/** Whether a statement leaves the function on every path, by a return or a throw. */
export function leavesFunction(statement: IrStatement): boolean {
    switch (statement.kind) {
        case "return":
        case "throw":
            return true;
        case "block":
            return !mayFallThrough(statement.body);
        case "if":
            return (
                statement.otherwise !== undefined &&
                !mayFallThrough(statement.then) &&
                !mayFallThrough(statement.otherwise)
            );
        default:
            return false;
    }
}

/** Whether a body may end without a return or a throw. */
export function mayFallThrough(block: IrBlock): boolean {
    return !block.statements.some(leavesFunction);
}

/** The values a program function's `return` statements return. */
export function returnedValues(fn: IrFunction): IrExpression[] {
    const returns: IrExpression[] = [];
    walker(
        () => undefined,
        (statement) => {
            if (statement.kind === "return" && statement.value)
                returns.push(statement.value);
        },
    ).block(fn.body);
    return returns;
}

/**
 * The argument a call passes in place at `index`; undefined for a call that
 * passes none there, or spreads one at or before it.
 */
export function argumentAt(
    call: IrExpression,
    index: number,
): IrExpression | undefined {
    return (call.kind === "call" || call.kind === "new") &&
        !call.arguments.slice(0, index + 1).some((each) => each.spread)
        ? call.arguments[index]?.value
        : undefined;
}

/** Whether each of `calls` passes every argument in place, to a parameter of `fn` that takes it alone. */
export function bindsByPosition(
    fn: IrFunction,
    calls: readonly IrExpression[],
): boolean {
    return (
        !fn.parameters.some((parameter) => parameter.rest) &&
        calls.every(
            (call) =>
                call.kind === "call" &&
                call.arguments.length <= fn.parameters.length &&
                !call.arguments.some((argument) => argument.spread),
        )
    );
}

/** What each local `functions` declare and never reassign is declared with; `visit` is given each of their expressions. */
export function declaredValues(
    functions: readonly IrFunction[],
    visit: (expression: IrExpression) => void = () => undefined,
): ReadonlyMap<IrLocal, IrExpression> {
    const values = new Map<IrLocal, IrExpression>();
    for (const fn of functions)
        walkFunction(fn, visit, (statement) => {
            if (
                statement.kind === "declare" &&
                statement.initializer &&
                !statement.local.reassigned
            )
                values.set(statement.local, unview(statement.initializer));
        });
    return values;
}
