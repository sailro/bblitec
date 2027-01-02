import ts from "typescript";
import { identifiersByName } from "./analysis-walk.js";
import { resolvedSymbol } from "./symbols.js";
import { referenceSite } from "./syntax.js";

/** Whether a declaration binds a name of its module's top level. */
function declaresModuleBinding(declaration: ts.Declaration): boolean {
    return (
        (ts.isVariableDeclaration(declaration) &&
            ts.isVariableStatement(declaration.parent.parent) &&
            ts.isSourceFile(declaration.parent.parent.parent)) ||
        (ts.isFunctionDeclaration(declaration) &&
            ts.isSourceFile(declaration.parent))
    );
}

/**
 * The names a file may read a binding by: its own, and the local names
 * imports or exports in the file give it.
 */
function localNames(
    byName: ReadonlyMap<string, readonly ts.Identifier[]>,
    name: string,
): Set<string> {
    const names = new Set([name]);
    for (const identifier of byName.get(name) ?? []) {
        const specifier = identifier.parent;
        if (
            (ts.isImportSpecifier(specifier) ||
                ts.isExportSpecifier(specifier)) &&
            specifier.propertyName === identifier
        )
            names.add(specifier.name.text);
    }
    return names;
}

/**
 * The expressions reading a binding: in its own file, and for a module
 * binding (a top-level variable or function) in every file of the program,
 * by its name or the local name an import gives it.
 */
export function bindingReferences(
    program: ts.Program,
    checker: ts.TypeChecker,
    symbol: ts.Symbol,
): ts.Expression[] {
    const declaration = symbol.valueDeclaration;
    if (!declaration) return [];
    const moduleBinding = declaresModuleBinding(declaration);
    const files = moduleBinding
        ? program.getSourceFiles().filter((file) => !file.isDeclarationFile)
        : [declaration.getSourceFile()];
    const declared = ts.getNameOfDeclaration(declaration);
    return files.flatMap((file) => {
        const byName = identifiersByName(file);
        return [...localNames(byName, symbol.name)].flatMap((name) =>
            (byName.get(name) ?? []).flatMap((identifier) => {
                const site = referenceSite(identifier);
                // A namespace import reads a module binding as `m.name`.
                return site &&
                    identifier !== declared &&
                    !ts.isExportSpecifier(identifier.parent) &&
                    (site === identifier || moduleBinding) &&
                    resolvedSymbol(checker, identifier) === symbol
                    ? [site]
                    : [];
            }),
        );
    });
}
