import { basename } from "node:path";
import type ts from "typescript";
import type {
    IrAccessor,
    IrArgument,
    IrBlock,
    IrCallee,
    IrClass,
    IrExpression,
    IrFunction,
    IrLayout,
    IrLocal,
    IrObjectMember,
    IrPlace,
    IrPrivateName,
    IrProgram,
    IrStatement,
} from "./model.js";

/**
 * A stable text dump of an IR program, for tests and debugging: its
 * layouts, classes and functions in id order, each function's parameters,
 * captures, locals and statements, every expression spelled with its kind
 * (`binary(+, local(x#1), constant(1))`).
 *
 * Names: a local is `name#id`, a function `name@id`, a class `Name:cid`,
 * a layout `Lid`.
 */
export function printProgram(
    program: IrProgram,
    checker: ts.TypeChecker,
): string {
    const lines: string[] = [];
    const type = (of: ts.Type): string => checker.typeToString(of);
    for (const layout of program.layouts)
        lines.push(
            `layout ${layoutName(layout)} ${layout.kind}${layout.class ? ` ${className(layout.class)}` : ""} ${site(layout.site)} { ${layout.fields
                .map((field) => `${field.name}: ${type(field.type)}`)
                .join(", ")} }`,
        );
    for (const irClass of program.classes) {
        lines.push(
            `class ${className(irClass)} layout ${layoutName(irClass.layout)}${irClass.base ? ` extends ${className(irClass.base)}` : ""}${irClass.libraryBase ? ` extends library ${irClass.libraryBase}` : ""}${irClass.construct ? ` construct ${functionName(irClass.construct)}` : ""}`,
        );
        for (const [name, method] of irClass.methods)
            lines.push(`  method ${name} = ${functionName(method)}`);
        for (const [name, accessor] of irClass.accessors)
            lines.push(`  accessor ${name} = ${accessorText(accessor)}`);
        for (const method of irClass.keyedMethods)
            lines.push(
                `  method${method.static ? " static" : ""} [${localName(method.key)}] = ${functionName(method.function)}`,
            );
        for (const name of irClass.privates)
            lines.push(
                `  private${name.static ? " static" : ""} ${name.name} = ${
                    name.member.kind === "field"
                        ? "field"
                        : name.member.kind === "method"
                          ? `method ${functionName(name.member.function)}`
                          : accessorText(name.member)
                }`,
            );
        for (const [name, local] of irClass.statics)
            lines.push(`  static ${name} = ${localName(local)}`);
    }
    for (const fn of program.functions) printFunction(fn, lines, type);
    return lines.join("\n") + "\n";
}

function printFunction(
    fn: IrFunction,
    lines: string[],
    type: (of: ts.Type) => string,
): void {
    const parameters = fn.parameters.map(
        (parameter) =>
            `${parameter.rest ? "..." : ""}${localName(parameter.local)}: ${type(parameter.local.type)}${parameter.initializer ? ` = ${expression(parameter.initializer)}` : ""}`,
    );
    lines.push(
        `function ${functionName(fn)}(${parameters.join(", ")}) -> ${type(fn.returnType)}${fn.async ? " async" : ""}${fn.generator ? " generator" : ""}${fn.owner ? ` owner ${className(fn.owner)}` : ""}`,
    );
    if (fn.captures.length > 0)
        lines.push(`  captures ${fn.captures.map(localName).join(", ")}`);
    for (const local of fn.locals)
        lines.push(
            `  local ${localName(local)}: ${type(local.type)}${local.captured ? " captured" : ""}${local.reassigned ? " reassigned" : ""}`,
        );
    for (const parameter of fn.parameters)
        if (parameter.local.captured || parameter.local.reassigned)
            lines.push(
                `  parameter ${localName(parameter.local)}${parameter.local.captured ? " captured" : ""}${parameter.local.reassigned ? " reassigned" : ""}`,
            );
    block(fn.body, "  ", lines);
}

function block(body: IrBlock, indent: string, lines: string[]): void {
    for (const statement of body.statements)
        printStatement(statement, indent, lines);
}

function printStatement(
    statement: IrStatement,
    indent: string,
    lines: string[],
): void {
    const inner = indent + "  ";
    const label = (name: string | undefined): string =>
        name === undefined ? "" : ` ${name}:`;
    switch (statement.kind) {
        case "expression":
            lines.push(`${indent}${expression(statement.value)}`);
            return;
        case "declare":
            lines.push(
                `${indent}declare ${localName(statement.local)}${statement.initializer ? ` = ${expression(statement.initializer)}` : ""}`,
            );
            return;
        case "block":
            lines.push(`${indent}block`);
            block(statement.body, inner, lines);
            return;
        case "if":
            lines.push(`${indent}if ${expression(statement.test)}`);
            block(statement.then, inner, lines);
            if (statement.otherwise) {
                lines.push(`${indent}else`);
                block(statement.otherwise, inner, lines);
            }
            return;
        case "loop":
            lines.push(
                `${indent}loop${label(statement.label)}${statement.test ? ` ${statement.testAfter ? "until-not" : "while"} ${expression(statement.test)}` : ""}${statement.update ? ` update ${expression(statement.update)}` : ""}`,
            );
            block(statement.body, inner, lines);
            return;
        case "for-of":
            lines.push(
                `${indent}for-${statement.await ? "await-" : ""}of${label(statement.label)} ${localName(statement.local)} of ${expression(statement.iterable)}`,
            );
            block(statement.body, inner, lines);
            return;
        case "for-in":
            lines.push(
                `${indent}for-in${label(statement.label)} ${localName(statement.local)} in ${expression(statement.object)}`,
            );
            block(statement.body, inner, lines);
            return;
        case "switch":
            lines.push(
                `${indent}switch${label(statement.label)} ${expression(statement.discriminant)}`,
            );
            for (const entry of statement.cases) {
                lines.push(
                    `${inner}${entry.test ? `case ${expression(entry.test)}` : "default"}`,
                );
                block(entry.body, inner + "  ", lines);
            }
            return;
        case "labeled":
            lines.push(`${indent}labeled ${statement.label}:`);
            block(statement.body, inner, lines);
            return;
        case "break":
        case "continue":
            lines.push(
                `${indent}${statement.kind}${statement.label === undefined ? "" : ` ${statement.label}`}`,
            );
            return;
        case "return":
            lines.push(
                `${indent}return${statement.value ? ` ${expression(statement.value)}` : ""}`,
            );
            return;
        case "throw":
            lines.push(`${indent}throw ${expression(statement.value)}`);
            return;
        case "try":
            lines.push(`${indent}try`);
            block(statement.body, inner, lines);
            if (statement.handler) {
                lines.push(
                    `${indent}catch${statement.catchLocal ? ` ${localName(statement.catchLocal)}` : ""}`,
                );
                block(statement.handler, inner, lines);
            }
            if (statement.finalizer) {
                lines.push(`${indent}finally`);
                block(statement.finalizer, inner, lines);
            }
            return;
    }
}

/** One expression, spelled `kind(operands)`. */
function expression(value: IrExpression): string {
    switch (value.kind) {
        case "constant":
            return `constant(${constant(value.value)})`;
        case "local":
            return `local(${localName(value.local)})`;
        case "this":
            return "this";
        case "global":
            return `global(${value.name})`;
        case "unbound":
            return `unbound(${value.name})`;
        case "class":
            return `class(${className(value.class)})`;
        case "property":
            return `property${value.optional ? "?" : ""}(${expression(value.object)}, ${value.name})`;
        case "element":
            return `element${value.optional ? "?" : ""}(${expression(value.object)}, ${expression(value.index)})`;
        case "call":
            return `call${value.optional ? "?" : ""}(${callee(value.callee)}${argumentList(value.arguments)})`;
        case "new":
            return `new(${className(value.class)}${argumentList(value.arguments)})`;
        case "new-intrinsic":
            return `new-intrinsic(${value.name}${argumentList(value.arguments)})`;
        case "object":
            return `object(${layoutName(value.layout)}${value.fields
                .map(
                    (field, index) =>
                        `, ${value.layout.fields[index]?.name}: ${expression(field)}`,
                )
                .join("")})`;
        case "object-members":
            return `object-members(${layoutName(value.layout)}${value.members
                .map((member) => `, ${objectMember(member, value.layout)}`)
                .join("")})`;
        case "iterated":
            return `iterated(${expression(value.value)}, ${value.count}${value.rest ? ", ...rest" : ""})`;
        case "delete":
            return `delete(${place(value.target)})`;
        case "optional-chain":
            return `optional-chain(${expression(value.value)})`;
        case "regexp":
            return `regexp(/${value.pattern}/${value.flags})`;
        case "construct":
            return `construct(${expression(value.target)}${argumentList(value.arguments)})`;
        case "tagged-template":
            return `tagged-template(${callee(value.callee)}, ${JSON.stringify(value.strings)}${value.values.map((part) => `, ${expression(part)}`).join("")})`;
        case "yield":
            return `yield${value.delegate ? "*" : ""}(${value.value ? expression(value.value) : ""})`;
        case "super-property":
            return `super-property(${className(value.class)}, ${value.name}, ${expression(value.receiver)})`;
        case "has-private":
            return `has-private(${privateName(value.name)}, ${expression(value.object)})`;
        case "private":
            return `private${value.optional ? "?" : ""}(${expression(value.object)}, ${privateName(value.name)})`;
        case "array":
            return `array(${value.elements.map(argument).join(", ")})`;
        case "closure":
            return `closure(${functionName(value.function)})`;
        case "unary":
            return `unary(${value.operator}, ${expression(value.operand)})`;
        case "binary":
        case "logical":
            return `${value.kind}(${value.operator}, ${expression(value.left)}, ${expression(value.right)})`;
        case "conditional":
            return `conditional(${expression(value.test)}, ${expression(value.then)}, ${expression(value.otherwise)})`;
        case "assign":
            return `assign(${place(value.target)}${value.operator ? `, ${value.operator}=` : ""}, ${expression(value.value)})`;
        case "update":
            return `update(${value.prefix ? "prefix" : "postfix"} ${value.operator}, ${place(value.target)})`;
        case "template": {
            const parts = value.strings.flatMap((text, index) => {
                const between = value.values[index];
                return between
                    ? [JSON.stringify(text), expression(between)]
                    : [JSON.stringify(text)];
            });
            return `template(${parts.join(", ")})`;
        }
        case "await":
        case "view":
            return `${value.kind}(${expression(value.value)})`;
        case "dynamic-import":
            return `dynamic-import(${expression(value.specifier)})`;
        case "sequence":
            return `sequence(${value.expressions.map(expression).join(", ")})`;
    }
}

function objectMember(member: IrObjectMember, layout: IrLayout): string {
    switch (member.kind) {
        case "field":
            return `${layout.fields[member.field]?.name}: ${expression(member.value)}`;
        case "spread":
            return `...${expression(member.value)}`;
        case "rest":
            return `...rest(${expression(member.value)}${member.excluded.map((key) => `, -${key}`).join("")})`;
        case "keyed":
            return `[${expression(member.key)}]: ${expression(member.value)}`;
        case "accessor":
            return `${layout.fields[member.field]?.name}: ${accessorText(member)}`;
    }
}

function accessorText(accessor: IrAccessor): string {
    return `accessor(${[
        accessor.get ? `get ${functionName(accessor.get)}` : "",
        accessor.set ? `set ${functionName(accessor.set)}` : "",
    ]
        .filter(Boolean)
        .join(", ")})`;
}

function callee(target: IrCallee): string {
    switch (target.kind) {
        case "function":
            return `function(${functionName(target.function)}${target.receiver ? `, ${expression(target.receiver)}` : ""})`;
        case "private":
            return `private${target.optional ? "?" : ""}(${expression(target.receiver)}, ${privateName(target.name)})`;
        case "keyed-method":
            return `keyed-method${target.optional ? "?" : ""}(${expression(target.receiver)}, ${expression(target.key)})`;
        case "super-library":
            return `super-library(${target.name})`;
        case "method":
            return `method${target.optional ? "?" : ""}(${expression(target.receiver)}, ${target.name})`;
        case "value":
            return `value(${expression(target.value)})`;
        case "intrinsic":
            return `intrinsic${target.optional ? "?" : ""}(${target.name}${target.receiver ? `, ${expression(target.receiver)}` : ""})`;
        case "super":
            return `super(${className(target.class)})`;
        case "super-method":
            return `super-method(${className(target.class)}, ${target.name}, ${expression(target.receiver)})`;
    }
}

function place(target: IrPlace): string {
    switch (target.kind) {
        case "local":
            return `local(${localName(target.local)})`;
        case "static":
            return `static(${localName(target.local)})`;
        case "property":
            return `property(${expression(target.object)}, ${target.name})`;
        case "element":
            return `element(${expression(target.object)}, ${expression(target.index)})`;
        case "private":
            return `private(${expression(target.object)}, ${privateName(target.name)})`;
    }
}

function argument(value: IrArgument): string {
    return `${value.spread ? "..." : ""}${expression(value.value)}`;
}

function argumentList(values: readonly IrArgument[]): string {
    return values.map((value) => `, ${argument(value)}`).join("");
}

function constant(
    value: number | string | boolean | bigint | null | undefined,
): string {
    if (typeof value === "string") return JSON.stringify(value);
    if (typeof value === "bigint") return `${value}n`;
    if (typeof value === "number" && Object.is(value, -0)) return "-0";
    return String(value);
}

/** A private name, `#x@Class:c0`: two classes' `#x` are two names. */
function privateName(name: IrPrivateName): string {
    return `${name.name}@${className(name.class)}`;
}

function localName(local: IrLocal): string {
    return `${local.name}#${local.id}`;
}

function functionName(fn: IrFunction): string {
    return `${fn.name}@${fn.id}`;
}

function className(irClass: IrClass): string {
    return `${irClass.name}:c${irClass.id}`;
}

function layoutName(layout: IrLayout): string {
    return `L${layout.id}`;
}

const sites = new WeakMap<ts.Node, string>();

/** A node's source position: file, line, column. */
export function site(node: ts.Node): string {
    let known = sites.get(node);
    if (known === undefined) sites.set(node, (known = position(node)));
    return known;
}

function position(node: ts.Node): string {
    const file = node.getSourceFile();
    const { line, character } = file.getLineAndCharacterOfPosition(
        node.getStart(file),
    );
    return `${basename(file.fileName)}:${line + 1}:${character + 1}`;
}
