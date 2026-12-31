import ts from "typescript";
import { sameSyntax } from "../compiler/syntax.js";
import { soleDeclaration, type LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import type {
    PinnedBinding,
    PinnedCallSpelling,
    PinnedNumericLowerer,
    PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";

/** A pinned statement the platform answers, with the C++ it emits. */
export type StatementArm = readonly [
    pinned: string,
    emit: (
        lowerer: PinnedNumericLowerer,
        statement: ts.Statement,
    ) => readonly string[],
];

/** The arm of a statement whose effect another arm or a binding carries. */
export const erased = (pinned: string): StatementArm => [pinned, () => []];

/** The arm of a statement one native statement answers. */
export const answered = (pinned: string, ...cpp: string[]): StatementArm => [
    pinned,
    () => cpp,
];

/** The arm of a declaration inside a nested scope, with the ports later reads of it take. */
export const bound = (
    pinned: string,
    ports: readonly (readonly [string, PinnedBinding])[],
    ...cpp: string[]
): StatementArm => [
    pinned,
    (lowerer, statement) => {
        const local = soleDeclaration(statement);
        lowerer.bindPorts(ports, local ?? statement);
        return cpp;
    },
];

/** A pinned local of a native type: `const <name> = …` declares it. */
export interface PinnedLocal {
    /** The native declaration's type, `const` included. */
    readonly type: string;
    /** What later reads of the local see, where it is more than its name. */
    readonly binding?: Partial<PinnedBinding>;
    /** The members later reads reach through it. */
    readonly members?: readonly (readonly [string, PinnedBinding])[];
}

export interface PinnedArmsScope extends Pick<
    PinnedNumericScope,
    "expression" | "methods" | "recordLiteral" | "statement"
> {
    readonly bindings: Iterable<readonly [string, PinnedBinding]>;
    readonly calls?: Iterable<readonly [string, PinnedCallSpelling]>;
    /** Every arm must be reached: a pin that drops its statement refuses. */
    readonly arms?: readonly StatementArm[];
    /** Pinned locals of native types, by name; each must be declared. */
    readonly locals?: Readonly<Record<string, PinnedLocal>>;
    /** Conditions the reached slice settles, as the pin states them. */
    readonly settled?: Readonly<Record<string, boolean>>;
    /** Expressions, and returned values, spelled whole. */
    readonly expressions?: Readonly<Record<string, string>>;
    readonly returns?: Readonly<Record<string, string>>;
    readonly returnValue?: (
        expression: ts.Expression,
        lowerer: PinnedNumericLowerer,
    ) => string;
}

/**
 * A pinned body in its own statement order: the numeric lowerer translates
 * what it can, and `arms` answers the statements that reach native storage or
 * the solver. A statement neither knows refuses, and so does an arm the body
 * no longer states.
 */
export function lowerPinnedArms(
    context: LoweringContext,
    owner: ts.Node,
    statements: readonly ts.Statement[],
    scope: PinnedArmsScope,
): string {
    const arms = scope.arms ?? [];
    const expected = arms.map(
        ([pinned]) =>
            ts.createSourceFile(
                "pinned-arm.ts",
                pinned,
                ts.ScriptTarget.Latest,
                true,
            ).statements[0]!,
    );
    const reached = new Set<number>();
    const declared = new Set<string>();
    const settled = Object.entries(scope.settled ?? {});
    const answeredGuards = new Set<string>();
    const spelled = (
        table: Readonly<Record<string, string>> | undefined,
        expression: ts.Expression,
    ): string | undefined =>
        Object.entries(table ?? {}).find(([pinned]) =>
            context.expressionMatchesShape(expression, pinned),
        )?.[1];
    const lowered = lowerPinnedBody(owner.getSourceFile(), statements, {
        bindings: new Map(scope.bindings),
        calls: new Map(scope.calls),
        ...(scope.methods ? { methods: scope.methods } : {}),
        ...(scope.recordLiteral ? { recordLiteral: scope.recordLiteral } : {}),
        expression: (expression, lowerer) =>
            spelled(scope.expressions, expression) ??
            scope.expression?.(expression, lowerer),
        returnValue: (expression, lowerer) =>
            expression === undefined
                ? ""
                : (spelled(scope.returns, expression) ??
                  (scope.returnValue
                      ? scope.returnValue(expression, lowerer)
                      : lowerer.expression(expression))),
        statement: (statement, lowerer, indent) => {
            const arm = expected.findIndex((shape) =>
                sameSyntax(statement, shape),
            );
            if (arm >= 0) {
                reached.add(arm);
                return arms[arm]![1](lowerer, statement).map(
                    (line) => indent + line,
                );
            }
            if (ts.isIfStatement(statement)) {
                const guard = settled.find(([pinned]) =>
                    context.expressionMatchesShape(
                        statement.expression,
                        pinned,
                    ),
                );
                if (guard) {
                    answeredGuards.add(guard[0]);
                    const branch = guard[1]
                        ? statement.thenStatement
                        : statement.elseStatement;
                    return branch
                        ? lowerer.statements(
                              ts.isBlock(branch) ? branch.statements : [branch],
                              indent,
                          )
                        : [];
                }
            }
            const local = soleDeclaration(statement);
            const native =
                local && ts.isIdentifier(local.name)
                    ? scope.locals?.[local.name.text]
                    : undefined;
            if (local && native && ts.isIdentifier(local.name)) {
                const name = local.name.text;
                declared.add(name);
                const value = local.initializer
                    ? ` = ${lowerer.expression(local.initializer)}`
                    : "{}";
                lowerer.bindLocal(local.name, {
                    cpp: name,
                    type: "opaque",
                    ...native.binding,
                });
                lowerer.bindPorts(native.members ?? [], local);
                return [`${indent}${native.type} ${name}${value};`];
            }
            return scope.statement?.(statement, lowerer, indent);
        },
    });
    const missing = [
        ...arms.flatMap(([pinned], index) =>
            reached.has(index) ? [] : [`statement '${pinned}'`],
        ),
        ...Object.keys(scope.locals ?? {}).flatMap((name) =>
            declared.has(name) ? [] : [`local '${name}'`],
        ),
        ...settled.flatMap(([pinned]) =>
            answeredGuards.has(pinned) ? [] : [`condition '${pinned}'`],
        ),
    ];
    if (missing.length > 0)
        context.contractError(
            owner,
            `Expected the pinned ${missing.join(", ")}.`,
        );
    return lowered;
}
