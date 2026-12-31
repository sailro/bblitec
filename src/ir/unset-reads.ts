import ts from "typescript";
import { bindingReferences } from "../compiler/binding-references.js";
import { declaredSymbol, valueSymbolOf } from "../compiler/symbols.js";
import {
    bindingNameIdentifiers,
    isDeclaredInside,
    unwrapExpression,
    writeSites,
} from "../compiler/syntax.js";
import { memo } from "./memo.js";

/** Whether a `break` or a `continue` in `node` may leave it. */
function jumpsOut(node: ts.Node): boolean {
    const visit = (at: ts.Node, loop: boolean, breakable: boolean): boolean => {
        if (ts.isFunctionLike(at) || ts.isClassLike(at)) return false;
        if (ts.isBreakStatement(at)) return !!at.label || !breakable;
        if (ts.isContinueStatement(at)) return !!at.label || !loop;
        const loops = loop || ts.isIterationStatement(at, false);
        return !!ts.forEachChild(at, (child) =>
            visit(child, loops, loops || ts.isSwitchStatement(at) || breakable),
        );
    };
    return visit(node, false, false);
}

/**
 * The reads of a variable declared without a value that may run before one
 * is assigned: they give `undefined`, whatever the declared type says. A
 * read is taken to run after an assignment only where the statements around
 * it show it.
 */
export class UnsetReads {
    private readonly known = new Map<
        ts.Declaration,
        ReadonlySet<ts.Expression>
    >();
    /** The index of the first part of each list that sets a binding (`sets`), -1 for none. */
    private readonly firstSets = new Map<
        ts.Declaration,
        Map<readonly ts.Node[], number>
    >();

    constructor(
        private readonly program: ts.Program,
        private readonly checker: ts.TypeChecker,
        /** The program's modules, in the order they run. */
        private readonly modules: readonly ts.SourceFile[],
    ) {}

    /** The reads of the variable `declaration` declares which may find it unset. */
    of(declaration: ts.Declaration): ReadonlySet<ts.Expression> {
        let unset = this.known.get(declaration);
        if (!unset) {
            unset = new Set(
                this.references(declaration).filter(
                    (reference) =>
                        !this.isPlainTarget(reference) &&
                        !this.runsSet(reference, declaration, new Set()),
                ),
            );
            this.known.set(declaration, unset);
        }
        return unset;
    }

    private references(declaration: ts.Declaration): ts.Expression[] {
        const name = ts.getNameOfDeclaration(declaration);
        const symbol = name && declaredSymbol(this.checker, name);
        return symbol
            ? bindingReferences(this.program, this.checker, symbol)
            : [];
    }

    /** Whether `reference` is only written: the target of `=`, or of a loop. */
    private isPlainTarget(reference: ts.Expression): boolean {
        let at: ts.Node = reference;
        while (at.parent && !ts.isStatement(at)) {
            at = at.parent;
            const site = writeSites(at).find(
                ({ target }) => target === reference,
            );
            if (site) return site.kind === "assign" || site.kind === "loop";
        }
        return false;
    }

    /** Whether `node` runs only after an assignment of `binding` did. */
    private runsSet(
        node: ts.Node,
        binding: ts.Declaration,
        seen: Set<ts.Declaration>,
    ): boolean {
        for (let at = node; ; at = at.parent) {
            const { parent } = at as { parent?: ts.Node };
            if (!parent) break;
            // The variable's own function: each call has another.
            if (ts.isFunctionLike(at) && isDeclaredInside(binding, at))
                return false;
            if (ts.isFunctionDeclaration(at)) {
                // Bound from its scope's start: its calls tell.
                if (seen.has(at)) return true;
                if (!at.name) return false;
                seen.add(at);
                return this.references(at).every((reference) =>
                    this.runsSet(reference, binding, seen),
                );
            }
            if (
                this.setsBefore(at, parent, binding) ||
                this.loopSets(parent, at, binding)
            )
                return true;
        }
        // A module's top level ran when a later one's does.
        const home = this.modules.indexOf(binding.getSourceFile());
        const there = this.modules.indexOf(node.getSourceFile());
        return (
            home >= 0 &&
            home < there &&
            this.firstSet(this.modules[home]!.statements, binding) >= 0
        );
    }

    private firstSet(
        parts: readonly ts.Node[],
        binding: ts.Declaration,
    ): number {
        return memo(
            memo(
                this.firstSets,
                binding,
                () => new Map<readonly ts.Node[], number>(),
            ),
            parts,
            () => parts.findIndex((part) => this.sets(part, binding)),
        );
    }

    /** Whether a part of `parent` that always ran before `node` does sets `binding`. */
    private setsBefore(
        node: ts.Node,
        parent: ts.Node,
        binding: ts.Declaration,
    ): boolean {
        const list: readonly ts.Node[] | undefined =
            ts.isBlock(parent) ||
            ts.isSourceFile(parent) ||
            ts.isModuleBlock(parent) ||
            ts.isCaseOrDefaultClause(parent)
                ? parent.statements
                : ts.isVariableDeclarationList(parent)
                  ? parent.declarations
                  : undefined;
        if (!list)
            return this.runsBefore(node, parent).some((part) =>
                this.sets(part, binding),
            );
        const first = this.firstSet(list, binding);
        return first >= 0 && first < list.indexOf(node);
    }

    /** What always ran before `node` does, among the parts of `parent`, no list. */
    private runsBefore(node: ts.Node, parent: ts.Node): readonly ts.Node[] {
        if (ts.isCaseBlock(parent)) return [parent.parent.expression];
        if (ts.isIfStatement(parent) || ts.isWhileStatement(parent))
            return node === parent.expression ? [] : [parent.expression];
        if (ts.isForStatement(parent))
            return node === parent.initializer
                ? []
                : [
                      ...(parent.initializer ? [parent.initializer] : []),
                      ...(parent.condition && node !== parent.condition
                          ? [parent.condition]
                          : []),
                  ];
        if (ts.isForInStatement(parent) || ts.isForOfStatement(parent))
            return node === parent.statement ? [parent.expression] : [];
        if (ts.isConditionalExpression(parent))
            return node === parent.condition ? [] : [parent.condition];
        if (ts.isBinaryExpression(parent))
            return node === parent.right ? [parent.left] : [];
        return [];
    }

    /** Whether `loop`, over elements or keys, sets `binding` before each run of its `body`. */
    private loopSets(
        loop: ts.Node,
        body: ts.Node,
        binding: ts.Declaration,
    ): boolean {
        if (
            !(ts.isForInStatement(loop) || ts.isForOfStatement(loop)) ||
            body !== loop.statement
        )
            return false;
        const { initializer } = loop;
        const targets = ts.isVariableDeclarationList(initializer)
            ? initializer.declarations.flatMap(({ name }) =>
                  bindingNameIdentifiers(name),
              )
            : writeSites(loop).map(({ target }) => target);
        return targets.some((target) => this.names(target, binding));
    }

    /** Whether `binding` is set, or nothing after `node` runs, once `node` ran. */
    private sets(node: ts.Node, binding: ts.Declaration): boolean {
        const sets = (part: ts.Node | undefined): boolean =>
            part !== undefined && this.sets(part, binding);
        if (ts.isFunctionLike(node) || ts.isClassLike(node)) return false;
        if (
            ts.isReturnStatement(node) ||
            ts.isThrowStatement(node) ||
            ts.isBreakStatement(node) ||
            ts.isContinueStatement(node)
        )
            return true;
        if (ts.isVariableDeclaration(node))
            return (
                (node.initializer !== undefined &&
                    bindingNameIdentifiers(node.name).some((name) =>
                        this.names(name, binding),
                    )) ||
                sets(node.initializer)
            );
        if (ts.isIfStatement(node))
            return (
                sets(node.expression) ||
                (sets(node.thenStatement) && sets(node.elseStatement))
            );
        if (ts.isConditionalExpression(node))
            return (
                sets(node.condition) ||
                (sets(node.whenTrue) && sets(node.whenFalse))
            );
        if (ts.isWhileStatement(node)) return sets(node.expression);
        if (ts.isForStatement(node))
            return sets(node.initializer) || sets(node.condition);
        if (ts.isForInStatement(node) || ts.isForOfStatement(node))
            return sets(node.expression);
        if (ts.isDoStatement(node) || ts.isLabeledStatement(node))
            return !jumpsOut(node.statement) && sets(node.statement);
        if (ts.isTryStatement(node))
            return (
                sets(node.finallyBlock) ||
                (sets(node.tryBlock) &&
                    (!node.catchClause || sets(node.catchClause.block)))
            );
        if (ts.isSwitchStatement(node))
            return sets(node.expression) || this.switchSets(node, binding);
        if (ts.isOptionalChain(node)) return false;
        if (ts.isBinaryExpression(node)) {
            if (
                writeSites(node).some(({ target }) =>
                    this.names(target, binding),
                )
            )
                return true;
            const { kind } = node.operatorToken;
            const shortCircuits =
                kind === ts.SyntaxKind.AmpersandAmpersandToken ||
                kind === ts.SyntaxKind.BarBarToken ||
                kind === ts.SyntaxKind.QuestionQuestionToken ||
                writeSites(node).some((site) => site.kind === "logical");
            return sets(node.left) || (!shortCircuits && sets(node.right));
        }
        return !!ts.forEachChild(node, sets);
    }

    /** A `switch` with a `default` whose every way through sets `binding`. */
    private switchSets(
        node: ts.SwitchStatement,
        binding: ts.Declaration,
    ): boolean {
        const { clauses } = node.caseBlock;
        if (!clauses.some(ts.isDefaultClause)) return false;
        // Entered at the last clause that has statements, or falling into it.
        let sets = false;
        for (const { statements } of [...clauses].reverse()) {
            const first = this.firstSet(statements, binding);
            const run = first < 0 ? statements : statements.slice(0, first + 1);
            const leaves = run.some(jumpsOut);
            sets = !leaves && (first >= 0 || sets);
            if (!sets) return false;
        }
        return sets;
    }

    private names(target: ts.Expression, binding: ts.Declaration): boolean {
        const name = unwrapExpression(target);
        return (
            ts.isIdentifier(name) &&
            valueSymbolOf(this.checker, name)?.valueDeclaration === binding
        );
    }
}
