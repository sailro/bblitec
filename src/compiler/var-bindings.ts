// `var`: one binding per function, class static block or module for each
// name, undefined until assigned. A `var` that a block-scoped binding at its
// declaration would serve exactly lowers as one, in place. Any other is
// hoisted: its storage is declared where its scope's body starts, and each
// declaration assigns it where it sits (`var x = e` is `x = e`, `var x;`
// nothing; a pattern or a for-in/of head assigns each name it binds).
import ts from "typescript";
import { sourceFileNodes } from "./analysis-walk.js";
import { valueSymbolOf } from "./symbols.js";
import {
    bindingNameIdentifiers,
    declarationNamed,
    evaluationContainer,
    isDeclaredInside,
    isEvaluationContainer,
    isValueReference,
    variableKind,
    type EvaluationContainer,
    type WriteSite,
} from "./syntax.js";

/** What owns a `var`'s one binding: the frame it lives in. */
type VarScope = EvaluationContainer;

/** A `var` declaration: a declaration list's member or a pattern leaf of one. */
type VarDeclaration = ts.VariableDeclaration | ts.BindingElement;

/**
 * How a `var` lowers: in place, hoisted, or refused because it shares its
 * binding with another kind of declaration (a parameter, a function).
 */
type VarPlacement = "in-place" | "hoisted" | "shared";

const isVarScope = isEvaluationContainer;

/** The scope whose binding a `var` declared at `node` would be. */
const varScopeOf = evaluationContainer;

function isAmbient(node: ts.Declaration): boolean {
    return (
        node.getSourceFile().isDeclarationFile ||
        (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Ambient) !== 0
    );
}

/** The `var` declaration whose own name `identifier` is. */
function varDeclarationNamed(
    identifier: ts.Identifier,
): VarDeclaration | undefined {
    const declaration = declarationNamed(identifier);
    return declaration &&
        (ts.isVariableDeclaration(declaration) ||
            ts.isBindingElement(declaration)) &&
        variableKind(declaration) === "var" &&
        !isAmbient(declaration)
        ? declaration
        : undefined;
}

/** A scope's `var` names by symbol, with how each lowers, and its hoisted ones. */
interface ScopeVars {
    readonly placements: ReadonlyMap<ts.Symbol, VarPlacement>;
    readonly hoisted: readonly ts.Symbol[];
}

const noVars: ScopeVars = { placements: new Map(), hoisted: [] };

/** Each file's `var` scopes, decided once per checker. */
const fileVars = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.SourceFile, ReadonlyMap<VarScope, ScopeVars>>
>();

function scopeVars(checker: ts.TypeChecker, scope: VarScope): ScopeVars {
    const file = scope.getSourceFile();
    let files = fileVars.get(checker);
    if (!files) fileVars.set(checker, (files = new WeakMap()));
    let scopes = files.get(file);
    if (!scopes) files.set(file, (scopes = varScopes(checker, file)));
    return scopes.get(scope) ?? noVars;
}

function scopePlacements(
    checker: ts.TypeChecker,
    scope: VarScope,
): ReadonlyMap<ts.Symbol, VarPlacement> {
    return scopeVars(checker, scope).placements;
}

/**
 * One walk of a file: each `var` declaration under its scope, and the
 * references to a name some `var` declares, resolved only then.
 */
function varScopes(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
): ReadonlyMap<VarScope, ScopeVars> {
    const declared = new Map<ts.Symbol, VarDeclaration[]>();
    const scopeOf = new Map<ts.Symbol, VarScope>();
    const names = new Set<string>();
    const candidates: ts.Identifier[] = [];
    for (const node of sourceFileNodes(file)) {
        if (!ts.isIdentifier(node)) continue;
        const declaration = varDeclarationNamed(node);
        if (!declaration) {
            candidates.push(node);
            continue;
        }
        const symbol = valueSymbolOf(checker, node);
        if (!symbol) continue;
        const list = declared.get(symbol);
        if (list) list.push(declaration);
        else {
            declared.set(symbol, [declaration]);
            scopeOf.set(symbol, varScopeOf(declaration));
            names.add(node.text);
        }
    }
    const references = new Map<ts.Symbol, ts.Identifier[]>();
    for (const candidate of candidates) {
        if (!names.has(candidate.text) || !isValueReference(candidate))
            continue;
        const symbol = valueSymbolOf(checker, candidate);
        if (!symbol || !declared.has(symbol)) continue;
        const list = references.get(symbol);
        if (list) list.push(candidate);
        else references.set(symbol, [candidate]);
    }
    const scopes = new Map<
        VarScope,
        { placements: Map<ts.Symbol, VarPlacement>; hoisted: ts.Symbol[] }
    >();
    for (const [symbol, declarations] of declared) {
        const scope = scopeOf.get(symbol)!;
        let vars = scopes.get(scope);
        if (!vars)
            scopes.set(scope, (vars = { placements: new Map(), hoisted: [] }));
        const others = (symbol.declarations ?? []).filter(
            (declaration) => !isAmbient(declaration),
        );
        const placement: VarPlacement =
            others.length !== declarations.length
                ? "shared"
                : declarations.length === 1 &&
                    servedInPlace(
                        scope,
                        declarations[0]!,
                        references.get(symbol) ?? [],
                    )
                  ? "in-place"
                  : "hoisted";
        vars.placements.set(symbol, placement);
        if (placement === "hoisted") vars.hoisted.push(symbol);
    }
    return scopes;
}

/**
 * Whether a `var`'s only declaration binds it as a block-scoped binding
 * there would: every reference lies in the block (or loop) it is declared
 * in, after the declaration -- a function's references where the function
 * is created, a function declaration's where it is called; one a loop runs
 * again assigns it each time, and no function captures it.
 */
function servedInPlace(
    scope: VarScope,
    declaration: VarDeclaration,
    references: readonly ts.Identifier[],
): boolean {
    const root = ts.findAncestor(declaration, ts.isVariableDeclaration);
    if (!root) return false;
    const statement = root.parent.parent;
    const eachIteration =
        ts.isForInStatement(statement) || ts.isForOfStatement(statement);
    // A statement's block holds what follows it; a lone statement (a case
    // clause's, an unbraced branch's) holds nothing after it.
    const container =
        ts.isVariableStatement(statement) &&
        (ts.isBlock(statement.parent) ||
            ts.isSourceFile(statement.parent) ||
            ts.isModuleBlock(statement.parent))
            ? statement.parent
            : statement;
    const repeated =
        eachIteration ||
        ts.findAncestor(statement.parent, (node) =>
            node === scope ? "quit" : ts.isIterationStatement(node, false),
        ) !== undefined;
    if (repeated && !eachIteration && !root.initializer) return false;
    return references.every((reference) => {
        if (!isDeclaredInside(reference, container)) return false;
        const nested = functionIn(scope, reference);
        if (nested && repeated) return false;
        if (nested && ts.isFunctionDeclaration(nested)) return true;
        const site = nested ?? reference;
        return eachIteration
            ? isDeclaredInside(site, statement.statement)
            : site.getStart() >= root.end;
    });
}


/** The function directly in `scope` that `node` lies in, if any. */
function functionIn(scope: VarScope, node: ts.Node): ts.Node | undefined {
    return ts.findAncestor(node, (candidate) =>
        candidate === scope
            ? "quit"
            : isVarScope(candidate) && varScopeOf(candidate) === scope,
    );
}

function placementOf(
    checker: ts.TypeChecker,
    name: ts.Identifier,
): VarPlacement | undefined {
    const declaration = varDeclarationNamed(name);
    const scope = declaration && varScopeOf(declaration);
    const symbol = scope && valueSymbolOf(checker, name);
    return scope && symbol
        ? scopePlacements(checker, scope).get(symbol)
        : undefined;
}

/**
 * The writes hoisted `var` declarations make, as `x = e` and a for-in/of
 * target would: each declaration with an initializer, each loop head.
 */
export function hoistedVarWrites(
    checker: ts.TypeChecker,
    node: ts.Node,
): readonly WriteSite[] {
    if (!ts.isVariableDeclaration(node)) return [];
    const loop = node.parent.parent;
    const eachIteration =
        ts.isForInStatement(loop) || ts.isForOfStatement(loop);
    const from = eachIteration ? loop.expression : node.initializer;
    if (!from) return [];
    return bindingNameIdentifiers(node.name)
        .filter((name) => placementOf(checker, name) === "hoisted")
        .map((target): WriteSite =>
            eachIteration
                ? { target, kind: "loop", node: loop, from }
                : {
                      target,
                      kind: "assign",
                      node,
                      from,
                      ...(target === node.name ? { stored: from } : {}),
                  },
        );
}


