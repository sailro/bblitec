import type {
    IrBlock,
    IrExpression,
    IrFunction,
    IrPlace,
    IrStatement,
} from "./model.js";

/**
 * Visits every expression (and, with `visitStatement`, every statement) of
 * an IR tree; a closure's body is its own function's.
 */
export function walker(
    visit: (expression: IrExpression) => void,
    visitStatement?: (statement: IrStatement) => void,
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
                value.arguments.forEach((argument) =>
                    expression(argument.value),
                );
                break;
            }
            case "new":
            case "new-intrinsic":
                value.arguments.forEach((argument) =>
                    expression(argument.value),
                );
                break;
            case "array":
                value.elements.forEach((element) => expression(element.value));
                break;
            case "object":
                value.fields.forEach(expression);
                break;
            case "object-members":
                for (const member of value.members) {
                    if (member.kind === "keyed") expression(member.key);
                    if (member.kind !== "accessor") expression(member.value);
                }
                break;
            case "construct":
                expression(value.target);
                value.arguments.forEach((argument) =>
                    expression(argument.value),
                );
                break;
            case "tagged-template":
                if (value.callee.kind === "method")
                    expression(value.callee.receiver);
                else if (value.callee.kind === "value")
                    expression(value.callee.value);
                value.values.forEach(expression);
                break;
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
            case "object-rest":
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
            case "template":
                value.values.forEach(expression);
                break;
            case "await":
            case "view":
                expression(value.value);
                break;
            case "sequence":
                value.expressions.forEach(expression);
                break;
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
            case "switch":
                expression(value.discriminant);
                value.cases.forEach((clause) => {
                    if (clause.test) expression(clause.test);
                    block(clause.body);
                });
                break;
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
    const block = (value: IrBlock): void => value.statements.forEach(statement);
    return { expression, block };
}

/** Visits a function's own expressions: its parameters' defaults and its body. */
export function walkFunction(
    fn: IrFunction,
    visit: (expression: IrExpression) => void,
    visitStatement?: (statement: IrStatement) => void,
): void {
    const walk = walker(visit, visitStatement);
    for (const parameter of fn.parameters)
        if (parameter.initializer) walk.expression(parameter.initializer);
    walk.block(fn.body);
}
