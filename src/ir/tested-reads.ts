/**
 * Reads a test of the program proves of one primitive kind: `v` after
 * `if (typeof v !== "number") throw ...`, `raw.e` in
 * `typeof raw.e === "number" ? { e: raw.e } : {}`, or in what follows
 * `finite(raw.e)`, a type predicate that makes such a test. The checker
 * narrows a read by its declared type too, and by an assertion, which prove
 * nothing of a value: only a test that ran does.
 */
import ts from "typescript";
import { declaredSymbol } from "../compiler/symbols.js";
import {
    equalityOperator,
    functionOwner,
    writeSites,
} from "../compiler/syntax.js";
import { memo } from "./memo.js";
import type { IrExpression } from "./model.js";

type Tested = "number" | "string" | "boolean" | "bigint";

const TESTED: ReadonlySet<string> = new Set<Tested>([
    "number",
    "string",
    "boolean",
    "bigint",
]);
/** What a test leaves a value to be: of one of these kinds. */
type Proof = ReadonlySet<Tested | "null" | "undefined">;

/** The library's own tests that answer true to a number alone. */
const NUMBER_TESTS: ReadonlySet<string> = new Set([
    "isFinite",
    "isInteger",
    "isSafeInteger",
]);

const skipParentheses = (node: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(node)
        ? skipParentheses(node.expression)
        : node;

/** The property a node names by a constant key, and the object it reads it of; `chained`, by an optional chain too. */
function propertyOf(
    node: ts.Node,
    chained = false,
): { readonly object: ts.Expression; readonly name: string } | undefined {
    if (
        ts.isPropertyAccessExpression(node) &&
        (chained || !node.questionDotToken)
    )
        return {
            object: skipParentheses(node.expression),
            name: node.name.text,
        };
    return ts.isElementAccessExpression(node) &&
        (chained || !node.questionDotToken) &&
        ts.isStringLiteralLike(node.argumentExpression)
        ? {
              object: skipParentheses(node.expression),
              name: node.argumentExpression.text,
          }
        : undefined;
}

export class TestedReads {
    private readonly known = new WeakMap<ts.Node, Proof | null>();
    private readonly predicates = new Map<ts.Node, Proof | null>();
    /** The variables the program assigns, and the properties each function does, by name. */
    private readonly assigned = new WeakMap<ts.Node, ReadonlySet<string>>();

    private readonly quietFunctions = new Map<ts.Node, boolean>();
    private readonly guards = new Map<ts.Node, readonly ts.IfStatement[]>();
    /** The properties the program writes by name (`.name`), and the types of the objects it writes by key. */
    private writes:
        | {
              readonly names: ReadonlySet<string>;
              readonly keyed: readonly ts.Type[];
          }
        | undefined;

    constructor(
        private readonly checker: ts.TypeChecker,
        private readonly files: readonly ts.SourceFile[],
    ) {}

    /** The primitive kind a test proves `value` of, undefined where none does. */
    kind(value: IrExpression): Tested | undefined {
        const [kind, ...others] = this.kinds(value) ?? [];
        return kind !== undefined &&
            others.length === 0 &&
            kind !== "null" &&
            kind !== "undefined"
            ? kind
            : undefined;
    }

    /** The kinds a test proves `value` of one of (`v === null || typeof v === "string"`), undefined where none does. */
    kinds(value: IrExpression): Proof | undefined {
        if (value.kind !== "local" && value.kind !== "property")
            return undefined;
        if (value.kind === "local" && value.local.reassigned) return undefined;
        const node = ts.getOriginalNode(value.node);
        // An expression a transformation makes stands at another's node.
        if (
            value.kind === "local"
                ? !ts.isIdentifier(node) || node.text !== value.local.name
                : propertyOf(node)?.name !== value.name
        )
            return undefined;
        let known = this.known.get(node);
        if (known === undefined)
            this.known.set(
                node,
                (known = this.provenAt(node as ts.Expression) ?? null),
            );
        return known ?? undefined;
    }

    /**
     * Whether what a test asks of is the variable `read` reads, or the same
     * property of it: `a?.b` is `a.b` wherever that read answers.
     */
    private same(asked: ts.Expression, read: ts.Expression): boolean {
        if (ts.isIdentifier(asked))
            return (
                ts.isIdentifier(read) &&
                asked.text === read.text &&
                declaredSymbol(this.checker, asked) ===
                    declaredSymbol(this.checker, read)
            );
        const one = propertyOf(asked, true);
        const other = propertyOf(read);
        return (
            !!one &&
            !!other &&
            one.name === other.name &&
            this.same(one.object, other.object)
        );
    }

    /** Whether the variable `read` starts at is assigned but where it is declared, or a property on its way in `within`. */
    private changes(read: ts.Expression, within: ts.Node): boolean {
        const names: string[] = [];
        let root = read;
        for (let at = propertyOf(root); at; at = propertyOf(root)) {
            names.push(at.name);
            root = at.object;
        }
        if (!ts.isIdentifier(root)) return true;
        const declaration = declaredSymbol(
            this.checker,
            root,
        )?.valueDeclaration;
        if (
            !declaration ||
            !(
                ts.isVariableDeclaration(declaration) ||
                ts.isBindingElement(declaration) ||
                ts.isParameter(declaration)
            ) ||
            (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0
        ) {
            // A parameter, or a `let`: the assignments of its function tell.
            const scope = declaration && functionOwner(declaration);
            if (!scope || this.assignments(scope).has(root.text)) return true;
        }
        const assigned = this.assignments(within);
        return (
            names.length > 0 &&
            (assigned.has(".") ||
                names.some((name) => assigned.has(`.${name}`)))
        );
    }

    /** What `scope` assigns: a variable by its name, a property by `.name`, one by a key only the run time knows as `.`. */
    private assignments(scope: ts.Node): ReadonlySet<string> {
        let known = this.assigned.get(scope);
        if (known) return known;
        const found = new Set<string>();
        const visit = (node: ts.Node): void => {
            for (const { target } of writeSites(node))
                if (ts.isIdentifier(target)) found.add(target.text);
                else if (ts.isPropertyAccessExpression(target))
                    found.add(`.${target.name.text}`);
                else if (ts.isElementAccessExpression(target)) {
                    const key = target.argumentExpression;
                    found.add(
                        ts.isStringLiteralLike(key)
                            ? `.${key.text}`
                            : ts.isNumericLiteral(key)
                              ? "0"
                              : ".",
                    );
                }
            ts.forEachChild(node, visit);
        };
        visit(scope);
        this.assigned.set(scope, (known = found));
        return known;
    }

    /** The kinds the tests that ran before `read` prove it of. */
    private provenAt(read: ts.Expression): Proof | undefined {
        const scope = functionOwner(read);
        if (this.changes(read, scope)) return undefined;
        const variable = ts.isIdentifier(read);
        for (
            let child: ts.Node = read, at = read.parent as ts.Node | undefined;
            at;
            child = at, at = at.parent as ts.Node | undefined
        ) {
            // A property may change before a function reading it runs.
            if (ts.isFunctionLike(at) && !variable) return undefined;
            const proof = this.before(read, child, at);
            if (proof)
                return variable || !this.changedSince(proof.test, read, scope)
                    ? proof.kinds
                    : undefined;
        }
        return undefined;
    }

    /** Whether a call that runs after `test` and before `read` may write a property on `read`'s way. */
    private changedSince(
        test: ts.Expression,
        read: ts.Expression,
        scope: ts.Node,
    ): boolean {
        // A loop the test is not in runs again up to its end before the read.
        let end = read.pos;
        for (let at = read.parent; at !== scope; at = at.parent)
            if (ts.isIterationStatement(at, false) && test.pos < at.pos)
                end = at.end;
        const calls = (node: ts.Node): boolean =>
            node.end > test.end &&
            node.pos < end &&
            !ts.isFunctionLike(node) &&
            ((ts.isCallOrNewExpression(node) &&
                node.end <= end &&
                node.pos >= test.end &&
                !this.quiet(node)) ||
                (ts.forEachChild(node, calls) ?? false));
        if (!(ts.forEachChild(scope, calls) ?? false)) return false;
        for (let at = propertyOf(read); at; at = propertyOf(at.object))
            if (this.written(at.name)) return true;
        return false;
    }

    /** Whether a call writes nothing: the library's test of a number, or a function that only makes such tests. */
    private quiet(call: ts.CallExpression | ts.NewExpression): boolean {
        const callee = skipParentheses(call.expression);
        if (
            ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            (callee.expression.text === "Number" ||
                callee.expression.text === "Math")
        )
            return true;
        const fn = this.checker.getResolvedSignature(call)?.declaration;
        if (!fn || !("body" in fn) || !fn.body) return false;
        let quiet = this.quietFunctions.get(fn);
        if (quiet === undefined) {
            this.quietFunctions.set(fn, false);
            const runs = (node: ts.Node): boolean =>
                (ts.isCallOrNewExpression(node) && !this.quiet(node)) ||
                (ts.forEachChild(node, runs) ?? false);
            quiet = this.assignments(fn).size === 0 && !runs(fn.body);
            this.quietFunctions.set(fn, quiet);
        }
        return quiet;
    }

    /** Whether the program writes or deletes a property `name`, by its name or by a key only the run time knows. */
    private written(name: string): boolean {
        this.writes ??= this.programWrites();
        return (
            this.writes.names.has(`.${name}`) ||
            this.writes.keyed.some((type) => type.getProperty(name))
        );
    }

    private programWrites(): NonNullable<TestedReads["writes"]> {
        const names = new Set<string>();
        const keyed = new Set<ts.Type>();
        const visit = (node: ts.Node): void => {
            for (const { target } of writeSites(node))
                if (
                    ts.isElementAccessExpression(target) &&
                    !ts.isStringLiteralLike(target.argumentExpression) &&
                    !ts.isNumericLiteral(target.argumentExpression)
                )
                    keyed.add(
                        this.checker.getTypeAtLocation(target.expression),
                    );
            ts.forEachChild(node, visit);
        };
        for (const file of this.files) {
            for (const name of this.assignments(file)) names.add(name);
            visit(file);
        }
        return {
            names,
            keyed: [...keyed].filter(
                (type) => !this.checker.isArrayLikeType(type),
            ),
        };
    }

    /** The statements of a list that leave it where their test holds. */
    private guardsOf(
        list: ts.Block | ts.SourceFile | ts.CaseOrDefaultClause,
    ): readonly ts.IfStatement[] {
        return memo(this.guards, list, () =>
            list.statements.filter(
                (statement): statement is ts.IfStatement =>
                    ts.isIfStatement(statement) &&
                    !statement.elseStatement &&
                    leaves(statement.thenStatement),
            ),
        );
    }

    /** The kinds proven of `read` by what runs in `at` before its part `child`, and the test that proves it. */
    private before(
        read: ts.Expression,
        child: ts.Node,
        at: ts.Node,
    ): { readonly kinds: Proof; readonly test: ts.Expression } | undefined {
        const proof = (test: ts.Expression, truth: boolean) => {
            const kinds = this.proves(test, truth, read);
            return kinds && { kinds, test };
        };
        if (ts.isBinaryExpression(at) && at.right === child)
            return at.operatorToken.kind ===
                ts.SyntaxKind.AmpersandAmpersandToken
                ? proof(at.left, true)
                : at.operatorToken.kind === ts.SyntaxKind.BarBarToken
                  ? proof(at.left, false)
                  : undefined;
        if (ts.isConditionalExpression(at) && at.condition !== child)
            return proof(at.condition, at.whenTrue === child);
        if (ts.isIfStatement(at) && at.expression !== child)
            return proof(at.expression, at.thenStatement === child);
        if (
            ts.isBlock(at) ||
            ts.isSourceFile(at) ||
            ts.isCaseOrDefaultClause(at)
        )
            for (const guard of this.guardsOf(at)) {
                if (guard.pos >= child.pos) return undefined;
                const found = proof(guard.expression, false);
                if (found) return found;
            }
        return undefined;
    }

    /** The kinds `test`, having answered `truth`, proves `read` of. */
    private proves(
        test: ts.Expression,
        truth: boolean,
        read: ts.Expression,
    ): Proof | undefined {
        const node = skipParentheses(test);
        if (
            ts.isPrefixUnaryExpression(node) &&
            node.operator === ts.SyntaxKind.ExclamationToken
        )
            return this.proves(node.operand, !truth, read);
        if (ts.isBinaryExpression(node)) {
            const operator = node.operatorToken.kind;
            const both = operator === ts.SyntaxKind.AmpersandAmpersandToken;
            if (both || operator === ts.SyntaxKind.BarBarToken) {
                const left = this.proves(node.left, truth, read);
                // Each part answered so, or only one of them did.
                if (both === truth)
                    return left ?? this.proves(node.right, truth, read);
                const right = left && this.proves(node.right, truth, read);
                return right && new Set([...left, ...right]);
            }
            const equality = equalityOperator(operator);
            if (!equality || equality.negated === truth) return undefined;
            const asked = skipParentheses(node.left);
            if (this.same(asked, read)) {
                const absent = absentKind(skipParentheses(node.right));
                return absent && !equality.loose
                    ? new Set([absent])
                    : undefined;
            }
            return ts.isTypeOfExpression(asked) &&
                this.same(skipParentheses(asked.expression), read) &&
                ts.isStringLiteralLike(node.right) &&
                TESTED.has(node.right.text)
                ? new Set([node.right.text as Tested])
                : undefined;
        }
        if (!truth || !ts.isCallExpression(node)) return undefined;
        const at = node.arguments.findIndex((argument) =>
            this.same(skipParentheses(argument), read),
        );
        if (at < 0) return undefined;
        const callee = node.expression;
        if (
            ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            callee.expression.text === "Number"
        )
            return at === 0 && NUMBER_TESTS.has(callee.name.text)
                ? new Set(["number"])
                : undefined;
        const declaration =
            this.checker.getResolvedSignature(node)?.declaration;
        const parameter = declaration?.parameters[at];
        return parameter &&
            !ts.isJSDocParameterTag(parameter) &&
            ts.isIdentifier(parameter.name) &&
            !parameter.dotDotDotToken
            ? this.predicate(parameter, parameter.name)
            : undefined;
    }

    /** The kinds a function that returns true proves its `parameter` of. */
    private predicate(
        parameter: ts.ParameterDeclaration,
        name: ts.Identifier,
    ): Proof | undefined {
        const known = this.predicates.get(parameter);
        if (known !== undefined) return known ?? undefined;
        this.predicates.set(parameter, null);
        const fn = parameter.parent;
        const body = "body" in fn ? fn.body : undefined;
        const [only, ...others] =
            body && ts.isBlock(body) ? body.statements : [];
        const returned =
            body && !ts.isBlock(body)
                ? body
                : only && others.length === 0 && ts.isReturnStatement(only)
                  ? only.expression
                  : undefined;
        const kinds =
            returned && !this.assignments(fn).has(name.text)
                ? this.proves(returned, true, name)
                : undefined;
        this.predicates.set(parameter, kinds ?? null);
        return kinds;
    }
}

/** The absent value a node names. */
function absentKind(node: ts.Expression): "null" | "undefined" | undefined {
    return node.kind === ts.SyntaxKind.NullKeyword
        ? "null"
        : ts.isIdentifier(node) && node.text === "undefined"
          ? "undefined"
          : undefined;
}

/** Whether nothing after `statement` runs once it did. */
function leaves(statement: ts.Statement): boolean {
    if (ts.isBlock(statement)) {
        const last = statement.statements.at(-1);
        return last !== undefined && leaves(last);
    }
    return (
        ts.isReturnStatement(statement) ||
        ts.isThrowStatement(statement) ||
        ts.isContinueStatement(statement) ||
        ts.isBreakStatement(statement)
    );
}
