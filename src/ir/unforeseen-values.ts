import ts from "typescript";
import { bindingReferences } from "../compiler/binding-references.js";
import { valueSymbolOf } from "../compiler/symbols.js";
import {
    isAsyncFunction,
    isDeclaredInside,
    isGeneratorFunction,
    skipParentheses,
    writeSites,
    type WriteSite,
} from "../compiler/syntax.js";
import {
    isNullable,
    nullability,
    unionMembers,
    untyped,
} from "../compiler/type-facts.js";
import { memo } from "./memo.js";
import { Reentry } from "./reentry.js";

/** What the checker's type of an expression leaves out, which its value may be. */
export interface Unforeseen {
    readonly null: boolean;
    readonly undefined: boolean;
    /** The variable's own type, where it may hold a value of another kind (a number narrowed to a text). */
    readonly declared?: ts.Type;
}

const NONE: Unforeseen = { null: false, undefined: false };

const both = (left: Unforeseen, right: Unforeseen): Unforeseen => {
    const declared = left.declared ?? right.declared;
    return {
        null: left.null || right.null,
        undefined: left.undefined || right.undefined,
        ...(declared && { declared }),
    };
};

const absentIn = (type: ts.Type): Unforeseen =>
    untyped(type) ? { null: true, undefined: true } : nullability(type);

/**
 * The values a read of a variable may give and the checker's type leaves out.
 * A test or an assignment narrows the variable for the statements after it,
 * whatever another function they call assigns to it; and one declared without
 * a value is read as if it had one.
 */
export class UnforeseenValues {
    private readonly writes = new Map<ts.Symbol, readonly WriteSite[]>();
    private readonly known = new Map<ts.Expression, Unforeseen>();
    private readonly reentry: Reentry;
    /** The expressions being answered: one asked again adds nothing to its own answer. */
    private readonly asked = new Set<ts.Expression>();

    constructor(
        private readonly program: ts.Program,
        private readonly checker: ts.TypeChecker,
        /** Whether a read may find its variable unset, which its type leaves out. */
        private readonly unset: (read: ts.Identifier) => boolean,
    ) {
        this.reentry = new Reentry(program, checker);
    }

    /** What `node` may give and its type leaves out; undefined for nothing. */
    of(node: ts.Expression): Unforeseen | undefined {
        const found = this.unforeseen(node);
        return found.null || found.undefined || found.declared
            ? found
            : undefined;
    }

    /** What the variable `declaration` declares holds and its type, its first value's, leaves out; undefined for nothing or a type of its own. */
    inferred(declaration: ts.Declaration): Unforeseen | undefined {
        return ts.isVariableDeclaration(declaration) &&
            !declaration.type &&
            declaration.initializer
            ? this.of(declaration.initializer)
            : undefined;
    }

    private unforeseen(node: ts.Expression): Unforeseen {
        const known = this.known.get(node);
        if (known || this.asked.has(node)) return known ?? NONE;
        this.asked.add(node);
        const found = this.find(node);
        this.asked.delete(node);
        // One found on the way to another may lack what that one gives it.
        if (this.asked.size === 0) this.known.set(node, found);
        return found;
    }

    private find(node: ts.Expression): Unforeseen {
        if (ts.isIdentifier(node)) return this.read(node);
        if (
            ts.isParenthesizedExpression(node) ||
            ts.isNonNullExpression(node) ||
            ts.isSatisfiesExpression(node)
        )
            return this.unforeseen(node.expression);
        if (ts.isConditionalExpression(node))
            return both(
                this.unforeseen(node.whenTrue),
                this.unforeseen(node.whenFalse),
            );
        if (ts.isBinaryExpression(node))
            switch (node.operatorToken.kind) {
                case ts.SyntaxKind.AmpersandAmpersandToken:
                    return both(
                        this.unforeseen(node.left),
                        this.unforeseen(node.right),
                    );
                case ts.SyntaxKind.BarBarToken:
                case ts.SyntaxKind.QuestionQuestionToken:
                case ts.SyntaxKind.CommaToken:
                case ts.SyntaxKind.EqualsToken:
                    return this.unforeseen(node.right);
                default:
            }
        return NONE;
    }

    private read(node: ts.Identifier): Unforeseen {
        const symbol = valueSymbolOf(this.checker, node);
        const declaration = symbol?.valueDeclaration;
        if (
            !declaration ||
            !(
                ts.isVariableDeclaration(declaration) ||
                ts.isParameter(declaration) ||
                ts.isBindingElement(declaration)
            )
        )
            return NONE;
        const inferred = this.inferred(declaration);
        if (inferred) return inferred;
        if (this.unset(node)) return { null: false, undefined: true };
        const declared = this.checker.getTypeOfSymbol(symbol);
        if (untyped(declared)) return NONE;
        const may = nullability(declared);
        const type = this.checker.getTypeAtLocation(node);
        const told = absentIn(type);
        const left = {
            null: may.null && !told.null,
            undefined: may.undefined && !told.undefined,
        };
        const kinds = this.kindsLeft(declared, type);
        if (!left.null && !left.undefined && !kinds) return NONE;
        let stored =
            ts.isVariableDeclaration(declaration) && declaration.initializer
                ? this.unforeseen(skipParentheses(declaration.initializer))
                : NONE;
        const writes = this.writesOf(symbol);
        const reader = functionAround(node);
        // Another run of the reader itself writes the variable too, one declared around it.
        const again =
            !isDeclaredInside(declaration, reader) &&
            writes.some((write) => functionAround(write.node) === reader) &&
            this.reentry.before(
                node,
                reader,
                symbol,
                this.narrowings(symbol, reader, left, kinds ? type : undefined),
            );
        for (const write of writes)
            stored = both(
                stored,
                this.stores(write, declaration, node, type, again),
            );
        return {
            null: left.null && stored.null,
            undefined: left.undefined && stored.undefined,
            ...(kinds && stored.declared && { declared }),
        };
    }

    /** Whether `type` leaves out a member of `declared` of another kind than its own. */
    private kindsLeft(declared: ts.Type, type: ts.Type): boolean {
        if (untyped(type)) return false;
        const own = this.checker.getBaseTypeOfLiteralType(type);
        return unionMembers(declared).some(
            (member) =>
                !isNullable(member) &&
                !this.checker.isTypeAssignableTo(
                    this.checker.getBaseTypeOfLiteralType(member),
                    own,
                ),
        );
    }

    /** The writes of the variable `symbol` that may store an absent value. */
    private writesOf(symbol: ts.Symbol): readonly WriteSite[] {
        return memo(this.writes, symbol, () =>
            bindingReferences(this.program, this.checker, symbol).flatMap(
                (reference) => {
                    let at: ts.Node = reference;
                    while (at.parent && !ts.isStatement(at)) {
                        at = at.parent;
                        const site = writeSites(at).find(
                            ({ target }) => target === reference,
                        );
                        if (site)
                            return site.kind === "assign" ||
                                site.kind === "logical" ||
                                site.kind === "loop"
                                ? [site]
                                : [];
                    }
                    return [];
                },
            ),
        );
    }

    /** The absent values `write` stores that `read`'s type does not tell. */
    private stores(
        write: WriteSite,
        variable: ts.Declaration,
        read: ts.Identifier,
        type: ts.Type,
        again: boolean,
    ): Unforeseen {
        const { stored } = write;
        const hidden = stored ? this.unforeseen(stored) : NONE;
        const writer = functionAround(write.node);
        if (
            writer === functionAround(read)
                ? !again
                : !this.runsMeanwhile(writer, variable, read)
        )
            return hidden;
        const given = this.checker.getTypeAtLocation(stored ?? write.target);
        return both(hidden, {
            ...absentIn(given),
            ...(this.kindsLeft(given, type) && { declared: given }),
        });
    }

    /**
     * The references of the variable `symbol` in the function `reader` that
     * find it, or write it, with every value a read's type leaves out: the
     * null and undefined of `left`, and the other kinds than `type`'s.
     */
    private narrowings(
        symbol: ts.Symbol,
        reader: ts.Node,
        left: Unforeseen,
        type: ts.Type | undefined,
    ): readonly ts.Expression[] {
        return bindingReferences(this.program, this.checker, symbol).filter(
            (reference) => {
                if (functionAround(reference) !== reader) return false;
                const found = this.checker.getTypeAtLocation(reference);
                const absent = absentIn(found);
                return (
                    (absent.null || !left.null) &&
                    (absent.undefined || !left.undefined) &&
                    (!type || this.kindsLeft(found, type))
                );
            },
        );
    }

    /** Whether another function, `writer`, may run between two statements of the one that reads `read`. */
    private runsMeanwhile(
        writer: ts.Node,
        variable: ts.Declaration,
        read: ts.Identifier,
    ): boolean {
        const reader = functionAround(read);
        // The function a closure is in waits for it to return, unless the closure waits itself.
        return !(
            isDeclaredInside(reader, writer) &&
            functionAround(variable) === writer &&
            !waits(reader)
        );
    }
}

/** Whether the calls of `fn` let others run before they are over. */
const waits = (fn: ts.Node): boolean =>
    isAsyncFunction(fn) || isGeneratorFunction(fn);

const functionAround = (node: ts.Node): ts.Node =>
    ts.findAncestor(node.parent, ts.isFunctionLike) ?? node.getSourceFile();
