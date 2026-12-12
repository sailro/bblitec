import ts from "typescript";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { declaredSymbol, valueSymbolOf } from "./symbols.js";
import { directCallOf, writeSites, type WriteSite } from "./syntax.js";
import { hoistedVarWrites } from "./var-bindings.js";

// Source facts outlive emission attempts: one index per checker and file.
const indexes = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.SourceFile, ReadonlyMap<ts.Symbol, readonly WriteSite[]>>
>();

/**
 * The writes that give a name a new value in one file -- `x = v`, `x += v`,
 * `x ??= v`, a pattern leaf, `x++`, a for-in/of target, a hoisted `var`'s
 * declaration -- by the binding they rebind.
 */
export function fileRebinds(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
): ReadonlyMap<ts.Symbol, readonly WriteSite[]> {
    let files = indexes.get(checker);
    if (!files) indexes.set(checker, (files = new WeakMap()));
    const cached = files.get(file);
    if (cached) return cached;
    const rebinds = new Map<ts.Symbol, WriteSite[]>();
    forEachAnalysisNode(
        file,
        (node) => {
            for (const site of [
                ...writeSites(node),
                ...hoistedVarWrites(checker, node),
            ]) {
                if (!ts.isIdentifier(site.target)) continue;
                const symbol = valueSymbolOf(checker, site.target);
                if (!symbol) continue;
                const sites = rebinds.get(symbol) ?? [];
                sites.push(site);
                rebinds.set(symbol, sites);
            }
        },
        { types: "skip" },
    );
    files.set(file, rebinds);
    return rebinds;
}

/**
 * Every write in the program that rebinds a binding. A module's bindings
 * are rebound only by that module; a global (a script's or the library's)
 * by any source.
 */
export function bindingRebinds(
    checker: ts.TypeChecker,
    sourceFiles: readonly ts.SourceFile[],
    symbol: ts.Symbol,
): readonly WriteSite[] {
    const declaring = new Set(
        (symbol.declarations ?? []).map((declaration) =>
            declaration.getSourceFile(),
        ),
    );
    const files =
        declaring.size > 0 &&
        [...declaring].every((file) => ts.isExternalModule(file))
            ? [...declaring]
            : sourceFiles;
    // A declaration file declares; it never writes.
    return files.flatMap((file) =>
        file.isDeclarationFile
            ? []
            : (fileRebinds(checker, file).get(symbol) ?? []),
    );
}

/** Whether anything rebinds a binding, `++` and `--` included. */
export function isRebound(
    checker: ts.TypeChecker,
    sourceFiles: readonly ts.SourceFile[],
    symbol: ts.Symbol,
): boolean {
    return bindingRebinds(checker, sourceFiles, symbol).length > 0;
}

const fileIdentifiersCache = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.SourceFile, ReadonlyMap<ts.Symbol, readonly ts.Identifier[]>>
>();

/** Non-type identifiers in `file`, grouped by their declared symbol. */
function fileIdentifiersBySymbol(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
): ReadonlyMap<ts.Symbol, readonly ts.Identifier[]> {
    let files = fileIdentifiersCache.get(checker);
    if (!files) fileIdentifiersCache.set(checker, (files = new WeakMap()));
    const cached = files.get(file);
    if (cached) return cached;
    const bySymbol = new Map<ts.Symbol, ts.Identifier[]>();
    forEachAnalysisNode(
        file,
        (node) => {
            if (!ts.isIdentifier(node)) return;
            const symbol = declaredSymbol(checker, node);
            if (!symbol) return;
            const list = bySymbol.get(symbol);
            if (list) list.push(node);
            else bySymbol.set(symbol, [node]);
        },
        { types: "skip" },
    );
    files.set(file, bySymbol);
    return bySymbol;
}

const directCallBindingCache = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.Node, WeakMap<ts.Node, WeakMap<ts.Identifier, boolean>>>
>();

/**
 * Whether every reference to the function binding `name` in `scope` is the
 * callee of a direct call, so nothing keeps the function past those calls;
 * with `caller`, each call is also made by code of `caller` itself rather
 * than a function nested in it.
 */
export function bindingIsOnlyCalledDirectly(
    checker: ts.TypeChecker,
    name: ts.Identifier,
    scope: ts.Node,
    caller?: ts.Node,
): boolean {
    const callerKey = caller ?? scope;
    let scopes = directCallBindingCache.get(checker);
    if (!scopes) directCallBindingCache.set(checker, (scopes = new WeakMap()));
    let byCaller = scopes.get(scope);
    if (!byCaller) scopes.set(scope, (byCaller = new WeakMap()));
    let bindings = byCaller.get(callerKey);
    if (!bindings) byCaller.set(callerKey, (bindings = new WeakMap()));
    const cached = bindings.get(name);
    if (cached !== undefined) return cached;
    const symbol = declaredSymbol(checker, name);
    let onlyCalled = false;
    if (symbol) {
        const occurrences =
            fileIdentifiersBySymbol(checker, scope.getSourceFile()).get(
                symbol,
            ) ?? [];
        onlyCalled = true;
        for (const node of occurrences) {
            if (node === name || node.pos < scope.pos || node.end > scope.end)
                continue;
            const call = directCallOf(node);
            if (
                !call ||
                (caller !== undefined &&
                    ts.findAncestor(call, ts.isFunctionLike) !== caller)
            ) {
                onlyCalled = false;
                break;
            }
        }
    }
    bindings.set(name, onlyCalled);
    return onlyCalled;
}
