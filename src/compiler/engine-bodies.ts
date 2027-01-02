import ts from "typescript";
import {
    ClassHierarchy,
    classMemberTable,
    classMethod,
} from "./class-members.js";
import {
    aliasTarget,
    declarationOrigin,
    declaredSymbol,
    resolvedSymbol,
} from "./symbols.js";
import { sharedUpstreamStore } from "../upstream-source.js";

/**
 * The pinned bodies behind an engine declaration.
 *
 * A scene reads the engine through the package typings, which declare a
 * function or a class method without its body. The pin's own sources carry
 * the body: the public export a typing names resolves to the module that
 * declares it, whose own exports lead to the function, or to the class and
 * its method. A method a subclass may override is every implementation the
 * pinned hierarchy has.
 */
export interface EngineBodies {
    /** Type questions about one body need only its module and imports. */
    checkerFor(node: ts.Node): ts.TypeChecker;
    /** The checker and class hierarchy of the program over every pinned source, built on first read. */
    readonly checker: ts.TypeChecker;
    readonly hierarchy: ClassHierarchy;
    /**
     * The pinned implementations a typing's declaration runs, or undefined
     * when the declaration names no pinned body (an interface member, a
     * type-only export).
     */
    bodies(
        declaration: ts.Declaration,
    ): readonly ts.FunctionLikeDeclaration[] | undefined;
    /** What a public export names, in the program over every source, whose checker is `checker`. */
    exportedSymbol(name: string): ts.Symbol | undefined;
    /** Every call of a function of the pinned sources; undefined where they export it by a list or use it as a value. */
    callsOf(
        declaration: ts.FunctionDeclaration,
    ): readonly ts.CallExpression[] | undefined;
    /** Whether the pinned sources name a property so: no other is one of an engine's object before the program stores it. */
    namesProperty(name: string): boolean;
}

let shared: EngineBodies | undefined;

/** The one resolver a process uses: the pinned program is built once. */
export function engineBodies(): EngineBodies {
    shared ??= createEngineBodies();
    return shared;
}

/** Whether a declaration comes from the engine's package typings. */
export function isEngineDeclaration(declaration: ts.Node): boolean {
    return declarationOrigin(declaration) === "babylon";
}

function createEngineBodies(): EngineBodies {
    const store = sharedUpstreamStore();
    const pinned = store.program;
    let hierarchy: ClassHierarchy | undefined;
    // The program over every source, built on the first body analysed: an
    // analysis follows a body's calls anywhere in the pin, and a method
    // call to every override.
    const classes = (): ClassHierarchy =>
        (hierarchy ??= new ClassHierarchy(pinned.checker, pinned.program));
    const resolved = new Map<string, readonly ts.Declaration[]>();

    /** The pinned declarations a public export names, through re-exports. */
    const exported = (name: string): readonly ts.Declaration[] => {
        const known = resolved.get(name);
        if (known) return known;
        const origin = store.findPublicExport(name);
        const found =
            (origin &&
                pinned.exportedSymbol(origin.modulePath, origin.importedName)
                    ?.declarations) ??
            [];
        resolved.set(name, found);
        return found;
    };

    const exportedSymbol = (name: string): ts.Symbol | undefined => {
        const origin = store.findPublicExport(name);
        const file = origin && pinned.program.getSourceFile(origin.modulePath);
        const module = file && declaredSymbol(pinned.checker, file);
        const symbol =
            module &&
            pinned.checker.tryGetMemberInModuleExports(
                origin.importedName,
                module,
            );
        return symbol && aliasTarget(pinned.checker, symbol);
    };

    let properties: ReadonlySet<string> | undefined;
    /** Every name a pinned source declares, sets or reads a property by. */
    const propertyNames = (): ReadonlySet<string> => {
        const names = new Set<string>();
        const visit = (node: ts.Node): void => {
            const name = ts.isPropertyAccessExpression(node)
                ? node.name
                : ts.isElementAccessExpression(node)
                  ? node.argumentExpression
                  : ts.isClassElement(node) ||
                      ts.isTypeElement(node) ||
                      ts.isObjectLiteralElement(node)
                    ? node.name
                    : ts.isBindingElement(node)
                      ? (node.propertyName ?? node.name)
                      : undefined;
            if (name && (ts.isMemberName(name) || ts.isStringLiteralLike(name)))
                names.add(name.text);
            ts.forEachChild(node, visit);
        };
        for (const file of pinned.program.getSourceFiles())
            if (!file.isDeclarationFile) visit(file);
        return names;
    };

    const callsOf = (
        declaration: ts.FunctionDeclaration,
    ): readonly ts.CallExpression[] | undefined => {
        const { name } = declaration;
        const symbol = name && resolvedSymbol(pinned.checker, name);
        if (!symbol) return undefined;
        const calls: ts.CallExpression[] = [];
        /** Whether each use of the function below a node calls it. */
        const visit = (node: ts.Node): boolean => {
            if (
                ts.isIdentifier(node) &&
                node.text === name.text &&
                node !== name &&
                !ts.isImportSpecifier(node.parent) &&
                resolvedSymbol(pinned.checker, node) === symbol
            ) {
                const { parent } = node;
                if (!ts.isCallExpression(parent) || parent.expression !== node)
                    return false;
                calls.push(parent);
            }
            return ts.forEachChild(node, (child) => !visit(child)) !== true;
        };
        for (const file of pinned.program.getSourceFiles())
            if (
                !file.isDeclarationFile &&
                file.text.includes(name.text) &&
                !visit(file)
            )
                return undefined;
        return calls;
    };

    return {
        callsOf,
        exportedSymbol,
        namesProperty: (name) => (properties ??= propertyNames()).has(name),
        checkerFor: (node) => pinned.checkerFor(node),
        get checker() {
            return pinned.checker;
        },
        get hierarchy() {
            return classes();
        },
        bodies(declaration) {
            if (ts.isFunctionDeclaration(declaration) && declaration.name) {
                // An overloaded function's implementation is the one
                // declaration with a body.
                for (const candidate of exported(declaration.name.text)) {
                    if (ts.isFunctionDeclaration(candidate) && candidate.body)
                        return [candidate];
                    if (
                        ts.isVariableDeclaration(candidate) &&
                        candidate.initializer &&
                        (ts.isArrowFunction(candidate.initializer) ||
                            ts.isFunctionExpression(candidate.initializer))
                    )
                        return [candidate.initializer];
                }
                return undefined;
            }
            if (
                ts.isMethodDeclaration(declaration) &&
                ts.isClassDeclaration(declaration.parent) &&
                declaration.parent.name &&
                ts.isMemberName(declaration.name)
            ) {
                const owner = exported(declaration.parent.name.text).find(
                    ts.isClassDeclaration,
                );
                if (!owner) return undefined;
                const method = classMethod(
                    classMemberTable(pinned.checker, owner),
                    declaration.name.text,
                );
                if (!method?.body) return undefined;
                return classes().dispatchBodies(method);
            }
            return undefined;
        },
    };
}
