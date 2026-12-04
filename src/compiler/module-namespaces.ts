import ts from "typescript";
import {
    aliasTarget,
    declaredIn,
    declaredSymbol,
} from "./symbols.js";

/**
 * Whether evaluating a declaration-only module needs no implementation:
 * the pin's own (its calls lower natively), or one that exports no value
 * (a module of types a re-export names, whose emitted module is empty).
 */
export function declarationEvaluatesNothing(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
): boolean {
    const symbol = declaredSymbol(checker, file);
    return (
        declaredIn(symbol, "babylon") ||
        (symbol !== undefined &&
            checker.getExportsOfModule(symbol).every((exported) => {
                const target = aliasTarget(checker, exported);
                return (target.flags & ts.SymbolFlags.Value) === 0;
            }))
    );
}




