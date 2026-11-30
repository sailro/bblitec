import { basename, dirname, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { compilerRepositoryRoot } from "../repository-root.js";
import {
    accessKey,
    propertyKey,
    unwrapExpression,
    specifierSourceName,
    expressionHasEffects,
    equalityOperator,
    argumentForParameter,
    type ParameterInput,
    functionOfDeclaration,
    isFunctionWithBody,
    type FunctionWithBody,
    variableKind,
    writeSites,
    isMemberAccess,
    type MemberAccess,
    isConstDeclaration,
    isParsedSource,
    encloses,
} from "./syntax.js";
import {
    firstNodeFrom,
    forEachAnalysisNode,
    someAnalysisNode,
} from "./analysis-walk.js";
import {
    admitsUndefined,
    boundedTupleElements,
    callSignatures,
    nullability,
} from "./type-facts.js";
import { numberFormatOf } from "./number-intrinsics.js";

/** The two names a scene spells the pinned package with. */
export const babylonPackages = ["babylon-lite", "@babylonjs/lite"] as const;

/** The declaration files every compiler program reads a package's API from. */
interface CompilerPackageTypings {
    /**
     * The pinned package's rolled-up `index.d.ts`: the entry, in either
     * spelling (`babylonPackages`), resolves to it; a subpath resolves to
     * its module's typings ({@link pinnedModuleTypingsPath}).
     */
    readonly babylon: string;
    /** The pin's WebGPU peer typings, a root of every program. */
    readonly webGpu: string;
}

let packageTypings: CompilerPackageTypings | undefined;

/**
 * The typings files `program.ts` builds every program from, as absolute
 * paths under this checkout's `node_modules`. One answer for the program's
 * module resolution and for {@link declarationOrigin}: the file a
 * declaration lives in is then which package declared it, wherever the
 * scene's own sources are.
 */
export function compilerPackageTypings(): CompilerPackageTypings {
    if (!packageTypings) {
        const root = compilerRepositoryRoot();
        const modules = resolve(root, "node_modules");
        packageTypings = {
            babylon: resolve(modules, "@babylonjs", "lite", "index.d.ts"),
            webGpu: resolve(modules, "@webgpu", "types", "dist", "index.d.ts"),
        };
    }
    return packageTypings;
}

/**
 * Who declared a name: TypeScript's own library (`default-lib`), the part of
 * it that declares the browser document (`dom`), the pin's WebGPU peer
 * typings (`webgpu`), the pinned Babylon Lite typings (`babylon`), or the
 * program itself (`program`, including any other declaration file it
 * reads). A symbol named like an engine or browser type is that type only
 * when its declaration comes from there.
 */
export type DeclarationOrigin =
    "default-lib" | "dom" | "webgpu" | "babylon" | "program";

/**
 * TypeScript's library files that declare the browser document, including
 * the two that add its iteration protocols to the same interfaces.
 */
const DOM_LIBRARY_FILES: ReadonlySet<string> = new Set([
    "lib.dom.d.ts",
    "lib.dom.iterable.d.ts",
    "lib.dom.asynciterable.d.ts",
]);

const sourceFileOrigins = new WeakMap<ts.SourceFile, DeclarationOrigin>();

function sourceFileOrigin(file: ts.SourceFile): DeclarationOrigin {
    // Every `lib.*.d.ts` the compiler ships carries the `no-default-lib`
    // directive, which is the marker `Program.isSourceFileDefaultLibrary`
    // itself reads for a declaration file; asking the file directly lets a
    // reader that holds only a checker give the same answer as the compiler.
    if (file.isDeclarationFile && file.hasNoDefaultLib)
        return DOM_LIBRARY_FILES.has(basename(file.fileName))
            ? "dom"
            : "default-lib";
    if (!file.isDeclarationFile) return "program";
    const path = resolve(file.fileName);
    const typings = compilerPackageTypings();
    return path === typings.babylon || pinnedTypingsModule(path) !== undefined
        ? "babylon"
        : path === typings.webGpu
          ? "webgpu"
          : "program";
}

const pinnedInterfaces = new WeakMap<
    ts.TypeChecker,
    Map<string, ts.Type | undefined>
>();

/**
 * The interface `name` the pinned typings export (`PbrMaterialProps`), or
 * undefined where the program reads no typings declaring it.
 */
export function pinnedInterfaceType(
    program: ts.Program,
    checker: ts.TypeChecker,
    name: string,
): ts.Type | undefined {
    let types = pinnedInterfaces.get(checker);
    if (!types)
        pinnedInterfaces.set(
            checker,
            (types = new Map<string, ts.Type | undefined>()),
        );
    if (types.has(name)) return types.get(name);
    const file = program.getSourceFile(compilerPackageTypings().babylon);
    const module = file && checker.getSymbolAtLocation(file);
    const symbol =
        module &&
        checker
            .getExportsOfModule(module)
            .find(
                (exported) =>
                    exported.name === name &&
                    (exported.flags & ts.SymbolFlags.Interface) !== 0,
            );
    const type = symbol && checker.getDeclaredTypeOfSymbol(symbol);
    types.set(name, type);
    return type;
}

/** The global type `name` declares (`Window`), or undefined where no declaration names it. */
export function libraryInterfaceType(
    checker: ts.TypeChecker,
    name: string,
): ts.Type | undefined {
    const symbol = checker.resolveName(
        name,
        undefined,
        ts.SymbolFlags.Type,
        false,
    );
    return symbol && checker.getDeclaredTypeOfSymbol(symbol);
}

/** See {@link DeclarationOrigin}. */
export function declarationOrigin(declaration: ts.Node): DeclarationOrigin {
    const file = declaration.getSourceFile();
    let origin = sourceFileOrigins.get(file);
    if (origin === undefined) {
        origin = sourceFileOrigin(file);
        sourceFileOrigins.set(file, origin);
    }
    return origin;
}

/**
 * The API a declaration names: `Interface.member` for an interface or class
 * member, `Global.member` for a member of a declared global object's type
 * literal (`MediaRecorder.isTypeSupported`), and a global function by name.
 */
export function declarationApi(
    declaration: ts.Declaration,
): string | undefined {
    const name = ts.getNameOfDeclaration(declaration);
    if (!name || !ts.isIdentifier(name)) return undefined;
    const parent = declaration.parent;
    if (
        ts.isTypeLiteralNode(parent) &&
        ts.isVariableDeclaration(parent.parent) &&
        ts.isIdentifier(parent.parent.name)
    )
        return `${parent.parent.name.text}.${name.text}`;
    if (ts.isInterfaceDeclaration(parent) || ts.isClassLike(parent))
        return `${parent.name?.text}.${name.text}`;
    return name.text;
}

/** The DOM API a call resolves to ({@link declarationApi}); undefined for any other callee. */
export function resolvedDomApi(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): string | undefined {
    const declaration = calledDeclaration(checker, call);
    return declaration && declarationOrigin(declaration) === "dom"
        ? declarationApi(declaration)
        : undefined;
}

/**
 * A storage declaration a replay can retype: a variable or parameter named
 * by an identifier, a record property or a method signature, in one of the
 * program's own sources (a declaration file describes storage its producer
 * owns).
 */
type RetypableDeclaration =
    | ts.VariableDeclaration
    | ts.ParameterDeclaration
    | ts.PropertySignature
    | ts.PropertyDeclaration
    | ts.MethodSignature;

/** See {@link RetypableDeclaration}. */
export function isRetypableDeclaration(
    declaration: ts.Node | undefined,
): declaration is RetypableDeclaration {
    return (
        declaration !== undefined &&
        !declaration.getSourceFile().isDeclarationFile &&
        (((ts.isVariableDeclaration(declaration) ||
            ts.isParameter(declaration)) &&
            ts.isIdentifier(declaration.name)) ||
            ts.isPropertySignature(declaration) ||
            ts.isPropertyDeclaration(declaration) ||
            ts.isMethodSignature(declaration))
    );
}

/**
 * Whether any declaration of a symbol has one of `origins`. Any, because a
 * program may reopen a library interface (`interface Window { ... }`) and
 * the merged symbol is still the library's.
 */
export function declaredIn(
    symbol: ts.Symbol | undefined,
    ...origins: readonly DeclarationOrigin[]
): boolean {
    return (symbol?.declarations ?? []).some((declaration) =>
        origins.includes(declarationOrigin(declaration)),
    );
}

/**
 * `typeof` of a global only the `origins` library files declare (the
 * ECMAScript library by default, whose intrinsics every realm has): the
 * declared value's kind. A callable or constructible value is a function, a
 * number a number, a namespace or any other value an object.
 */
export function declaredGlobalTypeof(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    origins: readonly DeclarationOrigin[] = ["default-lib"],
): "function" | "number" | "object" | undefined {
    const node = unwrapExpression(expression);
    if (!ts.isIdentifier(node)) return undefined;
    const symbol = resolvedSymbol(checker, node);
    const declarations = symbol?.declarations ?? [];
    if (
        declarations.length === 0 ||
        declarations.some(
            (declaration) => !origins.includes(declarationOrigin(declaration)),
        ) ||
        (symbol!.flags &
            (ts.SymbolFlags.Value | ts.SymbolFlags.ValueModule)) ===
            0
    )
        return undefined;
    if ((symbol!.flags & ts.SymbolFlags.Variable) === 0) return "object";
    const type = checker.getTypeOfSymbolAtLocation(symbol!, node);
    if (
        callSignatures(checker, type, "exact").length ||
        type.getConstructSignatures().length
    )
        return "function";
    return type.flags & ts.TypeFlags.NumberLike ? "number" : "object";
}

/** Whether a symbol is declared by the browser document's library files. */
export function declaredInDomLibrary(symbol: ts.Symbol | undefined): boolean {
    return declaredIn(symbol, "dom");
}

/**
 * Whether an import specifier names the pinned package. A scene reaches a
 * pinned module either through the package entry point or through one of its
 * subpaths (`babylon-lite/material/tracking/pbr-tracking`), which the pin's
 * own scenes use for the modules its entry point does not re-export. Both
 * spellings name the same pinned code, so both dispatch by the imported name.
 *
 * The one answer to this question, with {@link babylonSubpathModule} for
 * which module a subpath names: module resolution (`program.ts`) and the
 * capture harness's specifier rewrite (`capture-suite-reference.ts`) read
 * them too, so a subpath cannot be pinned for one of them and unknown to
 * another.
 */
export function isBabylonModule(specifier: string): boolean {
    return babylonPackages.some(
        (packageName) =>
            specifier === packageName ||
            specifier.startsWith(`${packageName}/`),
    );
}

/**
 * The module of the pinned package a subpath specifier names, as the
 * package's sources spell it (`src/shader/wgsl.ts` for
 * `babylon-lite/shader/wgsl.js` or `babylon-lite/shader/wgsl`), or
 * undefined for the entry and for any other package. The browser loads
 * the module the package emits for it (`capture-suite-reference.ts`).
 */
export function babylonSubpathModule(specifier: string): string | undefined {
    const packageName = babylonPackages.find((name) =>
        specifier.startsWith(`${name}/`),
    );
    return packageName
        ? `src/${specifier.slice(packageName.length + 1).replace(/\.js$/, "")}.ts`
        : undefined;
}

/**
 * Where a pinned module's typings live in a compiler program: beside the
 * entry (`index.d.ts`), at the module's own path with `.d.ts`
 * (`src/shader/wgsl.d.ts`). No such file is installed; the program reads
 * the declarations `pinned-module-typings.ts` writes for it.
 */
export function pinnedModuleTypingsPath(module: string): string {
    return resolve(
        dirname(compilerPackageTypings().babylon),
        module.replace(/\.ts$/, ".d.ts"),
    );
}

/** The pinned module whose typings ({@link pinnedModuleTypingsPath}) sit at a path, or undefined. */
export function pinnedTypingsModule(path: string): string | undefined {
    const within = relative(
        dirname(compilerPackageTypings().babylon),
        resolve(path),
    ).replaceAll(sep, "/");
    return within.startsWith("src/") && within.endsWith(".d.ts")
        ? `${within.slice(0, -".d.ts".length)}.ts`
        : undefined;
}

/**
 * The first name a file imports or re-exports by name from the pinned
 * package, its entry or a subpath, that the module it names does not
 * export. TypeScript binds such a name to an error type, which no storage
 * decision may read as the program's; a subpath naming no pinned module
 * exports nothing.
 */
export function missingPinnedExport(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
):
    | {
          readonly node: ts.ImportSpecifier | ts.ExportSpecifier;
          readonly name: string;
          readonly specifier: string;
      }
    | undefined {
    for (const statement of file.statements) {
        if (
            !ts.isImportDeclaration(statement) &&
            !ts.isExportDeclaration(statement)
        )
            continue;
        const module = statement.moduleSpecifier;
        if (
            !module ||
            !ts.isStringLiteral(module) ||
            !isBabylonModule(module.text)
        )
            continue;
        const bindings = ts.isImportDeclaration(statement)
            ? statement.importClause?.namedBindings
            : statement.exportClause;
        if (
            !bindings ||
            ts.isNamespaceImport(bindings) ||
            ts.isNamespaceExport(bindings)
        )
            continue;
        const moduleSymbol = checker.getSymbolAtLocation(module);
        const exported = new Set(
            moduleSymbol
                ? checker
                      .getExportsOfModule(moduleSymbol)
                      .map(({ name }) => name)
                : [],
        );
        for (const node of bindings.elements) {
            const name = specifierSourceName(node);
            if (!exported.has(name))
                return { node, name, specifier: module.text };
        }
    }
    return undefined;
}

/**
 * The package a scene loads the physics solver's WASM module from.
 *
 * The pin takes that module as a parameter (`createHavokWorld(scene, hknp)`)
 * and calls only `HP_*` entry points on it, so what this package names is
 * the *browser's* back end. A native build reaches its own through the PAL
 * and links nothing from here — the package is a devDependency serving the
 * reference page alone, which is what lets a physics scene have a golden at
 * all (`docs/fidelity.md#physics-contract`).
 */
export const physicsEngineModulePackage = "@babylonjs/havok";

/** How a name is imported: its module's specifier, and its import's form. */
export interface ImportedName {
    readonly specifier: string;
    readonly named?: ts.ImportSpecifier;
    readonly nonNamed?: true;
    readonly typeOnly?: true;
}

/**
 * The module an identifier was imported from, or undefined when it is
 * not an import. Both spellings resolve here: a NAMED import, whose
 * specifier nests three levels under the declaration, and a DEFAULT
 * import, whose clause is the declaration's direct child.
 */
export function importedName(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
): ImportedName | undefined {
    const declarations = declaredSymbol(checker, identifier)?.declarations;
    const named = declarations?.find(ts.isImportSpecifier);
    const namespace = declarations?.find(ts.isNamespaceImport);
    const clause =
        declarations?.find(ts.isImportClause) ??
        named?.parent.parent ??
        namespace?.parent;
    const importDeclaration = named
        ? named.parent.parent.parent
        : clause?.parent;
    if (
        !importDeclaration ||
        !ts.isImportDeclaration(importDeclaration) ||
        !ts.isStringLiteral(importDeclaration.moduleSpecifier)
    ) {
        return undefined;
    }
    return {
        specifier: importDeclaration.moduleSpecifier.text,
        ...(named ? { named } : {}),
        ...(!named ? { nonNamed: true as const } : {}),
        ...(named?.isTypeOnly || clause?.isTypeOnly
            ? { typeOnly: true as const }
            : {}),
    };
}

/**
 * Whether a name is the physics engine module's import (`HavokPhysics`):
 * the browser's own solver module, fetched while the page loads, which a
 * native build does not load. Its call reaches nothing: the native solver
 * is the PAL's (the `physics-engine-module` value).
 */
export function isPhysicsEngineModuleImport(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
): boolean {
    return (
        importedName(checker, identifier)?.specifier ===
        physicsEngineModulePackage
    );
}

/**
 * Whether a symbol is declared in one of TypeScript's own library files,
 * the browser document's included.
 */
export function declaredInDefaultLibrary(
    symbol: ts.Symbol | undefined,
): boolean {
    return declaredIn(symbol, "default-lib", "dom");
}

/**
 * Whether a call is a library number formatter (`n.toFixed(2)`,
 * `toPrecision`, `toExponential`): it reads one number and runs nothing of
 * the program's. A scene method of the same name is a call like any other.
 */
export function isLibraryNumberFormatter(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): boolean {
    const callee = namedMember(checker, unwrapExpression(call.expression));
    const declaration = calledDeclaration(checker, call);
    return (
        callee !== undefined &&
        numberFormatOf(callee.name) !== undefined &&
        declaration !== undefined &&
        declarationInDefaultLibrary(declaration) &&
        ts.isInterfaceDeclaration(declaration.parent) &&
        declaration.parent.name.text === "Number"
    );
}

/**
 * The name of a library declaration (`Promise`, `File`, `GPUDevice`): a
 * type's or symbol's name when the default, DOM or WebGPU library declares
 * it; undefined for a scene declaration of the same name.
 */
export function libraryName(
    of: ts.Type | ts.Symbol | undefined,
): string | undefined {
    const symbol = of && "getSymbol" in of ? of.getSymbol() : of;
    return symbol && declaredIn(symbol, "default-lib", "dom", "webgpu")
        ? symbol.name
        : undefined;
}

/** Whether one declaration lives in a library file — see {@link declaredInDefaultLibrary}. */
export function declarationInDefaultLibrary(declaration: ts.Node): boolean {
    const origin = declarationOrigin(declaration);
    return origin === "default-lib" || origin === "dom";
}

/** An erased ambient declaration does not provide a native runtime binding.
 * Bare typeof may observe that absence; ordinary reads and imports still need
 * their actual implementation. Library globals retain their own lowering. */
export function isAbsentTypeofIdentifier(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
): boolean {
    const symbol = declaredSymbol(checker, identifier);
    if (!symbol) return true;
    if (
        (symbol.flags & ts.SymbolFlags.Alias) !== 0 ||
        declaredInDefaultLibrary(symbol)
    )
        return false;
    if (
        declaredInDefaultLibrary(
            checker.resolveName(
                identifier.text,
                undefined,
                ts.SymbolFlags.Value,
                false,
            ),
        )
    )
        return false;
    return (
        Boolean(symbol.declarations?.length) &&
        symbol.declarations!.every(
            (declaration) =>
                declaration.getSourceFile().isDeclarationFile ||
                (ts.getCombinedModifierFlags(declaration) &
                    ts.ModifierFlags.Ambient) !==
                    0,
        )
    );
}

/** One parsed node's last type answer, and whether a repeated call settled it. */
interface TypeAnswer {
    type: ts.Type;
    settled: boolean;
}

/** @unjournaled Checkers whose type answers are kept (`programChecker`). */
const settledCheckers = new WeakSet<ts.TypeChecker>();

/**
 * The checker of a program the compiler reads: its `getTypeAtLocation`
 * keeps a parsed node's answer once two calls returned the same type. The
 * checker then answers from its own caches (flow types, node and symbol
 * links, interned types), which only grow, so every later call returns that
 * type too. A node whose answer the checker builds anew on each call (an
 * object literal's type) keeps being asked, and keeps answering with a new
 * type. The checker is changed in place, once: every reader of the
 * program's checker reads the same answers.
 */
export function programChecker(program: ts.Program): ts.TypeChecker {
    const checker = program.getTypeChecker();
    if (settledCheckers.has(checker)) return checker;
    settledCheckers.add(checker);
    const ask = checker.getTypeAtLocation.bind(checker);
    /** @unjournaled Parsed source is immutable for a checker: settled answers hold for every replay. */
    const answers = new WeakMap<ts.Node, TypeAnswer>();
    checker.getTypeAtLocation = (node: ts.Node): ts.Type => {
        if (!isParsedSource(node)) return ask(node);
        const known = answers.get(node);
        if (known?.settled) return known.type;
        const type = ask(node);
        if (!known) answers.set(node, { type, settled: false });
        else if (known.type === type) known.settled = true;
        else known.type = type;
        return type;
    };
    return checker;
}

const declaredSymbols = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.Node, ts.Symbol | undefined>
>();

/**
 * The symbol a node names where it is written, an import alias NOT
 * followed: a declaration's own symbol (a variable, parameter, function or
 * class name), a module's symbol (its source file or a module specifier),
 * or for a use, the binding its scope resolves -- for a shorthand property
 * (`{ canvas }`), the value it names rather than the property it declares.
 * It is the identity names are compared by: a use agrees with its
 * declaration, an imported name with its import specifier, and two
 * distinct locals never do. A reader after the declaration a use stands
 * for, or a member's own declaration, reads {@link resolvedSymbol}.
 *
 * With {@link resolvedSymbol} and {@link aliasTarget}, the only symbol
 * readers in the repository: `test/compiler-architecture.test.ts` refuses
 * a raw checker symbol read anywhere else.
 */
export function declaredSymbol(
    checker: ts.TypeChecker,
    node: ts.Node,
): ts.Symbol | undefined {
    const parsed = isParsedSource(node);
    let symbols = parsed ? declaredSymbols.get(checker) : undefined;
    if (symbols?.has(node)) return symbols.get(node);
    const symbol =
        node.parent &&
        ts.isShorthandPropertyAssignment(node.parent) &&
        node.parent.name === node
            ? checker.getShorthandAssignmentValueSymbol(node.parent)
            : checker.getSymbolAtLocation(node);
    if (parsed) {
        if (!symbols) declaredSymbols.set(checker, (symbols = new WeakMap()));
        symbols.set(node, symbol);
    }
    return symbol;
}

/** The binding an import alias stands for; any other symbol is itself. */
export function aliasTarget(
    checker: ts.TypeChecker,
    symbol: ts.Symbol,
): ts.Symbol {
    return (symbol.flags & ts.SymbolFlags.Alias) !== 0
        ? checker.getAliasedSymbol(symbol)
        : symbol;
}

/**
 * A symbol and each alias it stands for in turn, through every import and
 * re-export to the binding: the declarations a use passes on its way.
 */
export function aliasChain(
    checker: ts.TypeChecker,
    symbol: ts.Symbol | undefined,
): ts.Symbol[] {
    const chain: ts.Symbol[] = [];
    for (
        let each = symbol;
        each && !chain.includes(each);
        each =
            (each.flags & ts.SymbolFlags.Alias) !== 0
                ? checker.getImmediateAliasedSymbol(each)
                : undefined
    )
        chain.push(each);
    return chain;
}

/**
 * The symbol a name resolves to: {@link declaredSymbol} with an import
 * alias followed to the binding it imports, and a property access read as
 * its member. The one resolver for a checker-only reader;
 * `CompilerSymbols.valueSymbol` builds on it.
 */
export function resolvedSymbol(
    checker: ts.TypeChecker,
    node: ts.Node,
): ts.Symbol | undefined {
    const symbol = declaredSymbol(
        checker,
        ts.isPropertyAccessExpression(node) ? node.name : node,
    );
    return symbol && aliasTarget(checker, symbol);
}

/**
 * The initializer of the `const` binding an expression reads, past the
 * wrappers around it ({@link isConstDeclaration}).
 */
export function constInitializerOf(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): ts.Expression | undefined {
    const root = unwrapExpression(expression);
    const declaration = ts.isIdentifier(root)
        ? resolvedSymbol(checker, root)?.valueDeclaration
        : undefined;
    return isConstDeclaration(declaration)
        ? declaration.initializer
        : undefined;
}

/**
 * The binding a value name stands for: {@link resolvedSymbol}, with a
 * constructor parameter-property canonicalized to its parameter. The
 * checker may expose the parameter's symbol at the declaration and a
 * property-flavoured one at a use in the constructor body; lexical lookup
 * must not depend on which view a given identifier got.
 */
export function valueSymbolOf(
    checker: ts.TypeChecker,
    identifier: ts.MemberName,
): ts.Symbol | undefined {
    const resolved = resolvedSymbol(checker, identifier);
    const parameter = resolved?.declarations?.find(ts.isParameter);
    return parameter &&
        ts.isIdentifier(parameter.name) &&
        ts.isParameterPropertyDeclaration(parameter, parameter.parent)
        ? (declaredSymbol(checker, parameter.name) ?? resolved)
        : resolved;
}

/**
 * How a walk reads names: the symbol it compares a name by, and each
 * parsed file's names by that same symbol.
 */
export interface SymbolNames {
    valueSymbol(identifier: ts.Identifier): ts.Symbol | undefined;
    valueSymbolNames(
        file: ts.SourceFile,
    ): ReadonlyMap<ts.Symbol, readonly ts.Identifier[]>;
}

type NameResolver = (
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
) => ts.Symbol | undefined;

/** @unjournaled Parsed source is immutable for a checker: each file's names by symbol, per resolver, kept. */
const fileSymbolNames = new WeakMap<
    NameResolver,
    WeakMap<
        ts.TypeChecker,
        WeakMap<ts.SourceFile, ReadonlyMap<ts.Symbol, readonly ts.Identifier[]>>
    >
>();

/**
 * Every identifier of `file`, types included, by the symbol `resolve` reads
 * it as, in source order (a preorder walk's).
 */
function namesBySymbol(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
    resolve: NameResolver,
): ReadonlyMap<ts.Symbol, readonly ts.Identifier[]> {
    let byChecker = fileSymbolNames.get(resolve);
    if (!byChecker) fileSymbolNames.set(resolve, (byChecker = new WeakMap()));
    let byFile = byChecker.get(checker);
    if (!byFile) byChecker.set(checker, (byFile = new WeakMap()));
    let names = byFile.get(file);
    if (names) return names;
    const found = new Map<ts.Symbol, ts.Identifier[]>();
    forEachAnalysisNode(file, (node) => {
        if (!ts.isIdentifier(node)) return;
        const symbol = resolve(checker, node);
        if (!symbol) return;
        const named = found.get(symbol);
        if (named) named.push(node);
        else found.set(symbol, [node]);
    });
    byFile.set(file, (names = found));
    return names;
}

/** Every identifier of `file` by its {@link valueSymbolOf}, in source order. */
export function valueSymbolNames(
    checker: ts.TypeChecker,
    file: ts.SourceFile,
): ReadonlyMap<ts.Symbol, readonly ts.Identifier[]> {
    return namesBySymbol(checker, file, valueSymbolOf);
}

/** Names compared by {@link declaredSymbol}: an import alias stays itself. */
export function declaredSymbolNames(checker: ts.TypeChecker): SymbolNames {
    return {
        valueSymbol: (identifier) => declaredSymbol(checker, identifier),
        valueSymbolNames: (file) =>
            namesBySymbol(checker, file, declaredSymbol),
    };
}

/**
 * Whether one of `names` (in source order, as {@link SymbolNames} keeps
 * them) sits in `node`'s subtree: one a walk of `node` visits.
 */
export function namesWithin(
    names: readonly ts.Identifier[] | undefined,
    node: ts.Node,
): boolean {
    if (!names) return false;
    for (
        let index = firstNodeFrom(names, node.pos);
        index < names.length && names[index]!.pos <= node.end;
        index++
    ) {
        const name = names[index]!;
        if (name === node || encloses(node, name)) return true;
    }
    return false;
}

/**
 * The declaration a call, construction or tag resolves to: a function,
 * method, constructor or signature; a JSDoc signature declares none.
 */
export function calledDeclaration(
    checker: ts.TypeChecker,
    call: ts.CallLikeExpression,
): ts.SignatureDeclaration | undefined {
    const declaration = checker.getResolvedSignature(call)?.declaration;
    return declaration && !ts.isJSDocSignature(declaration)
        ? declaration
        : undefined;
}

/** Where the declaration a call resolves to comes from ({@link declarationOrigin}). */
export function calledOrigin(
    checker: ts.TypeChecker,
    call: ts.CallLikeExpression,
): DeclarationOrigin | undefined {
    const declaration = calledDeclaration(checker, call);
    return declaration && declarationOrigin(declaration);
}

/**
 * The authored function a call runs: the declaration it resolves to when
 * that has a body, else the function literal its `const` callee was
 * initialized with, whatever type annotates the binding.
 */
export function calledFunction(
    checker: ts.TypeChecker,
    call: ts.CallLikeExpression,
): FunctionWithBody | undefined {
    const declaration = calledDeclaration(checker, call);
    if (isFunctionWithBody(declaration)) return declaration;
    const callee = ts.isCallExpression(call)
        ? unwrapExpression(call.expression)
        : undefined;
    const binding =
        callee && ts.isIdentifier(callee)
            ? resolvedSymbol(checker, callee)?.valueDeclaration
            : undefined;
    return binding &&
        ts.isVariableDeclaration(binding) &&
        variableKind(binding) === "const"
        ? functionOfDeclaration(binding)
        : undefined;
}

/** The signature a call, construction or tag resolves to, its type arguments instantiated. */
export function calledSignature(
    checker: ts.TypeChecker,
    call: ts.CallLikeExpression,
): ts.Signature | undefined {
    return checker.getResolvedSignature(call);
}

/**
 * The type a call gives the parameter at `index` of the signature it
 * resolves to, its type arguments instantiated; undefined past its
 * parameters.
 */
export function calledParameterType(
    checker: ts.TypeChecker,
    call: ts.CallLikeExpression,
    index: number,
): ts.Type | undefined {
    const parameter = calledSignature(checker, call)?.parameters[index];
    return parameter && checker.getTypeOfSymbol(parameter);
}

/** The member a dotted access or a literal-typed computed key names. */
export function accessedPropertySymbol(
    checker: ts.TypeChecker,
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
): ts.Symbol | undefined {
    if (ts.isElementAccessExpression(access)) {
        const key = checker.getTypeAtLocation(access.argumentExpression);
        if (key.isStringLiteral() || key.isNumberLiteral())
            return checker.getPropertyOfType(
                checker.getTypeAtLocation(access.expression),
                String(key.value),
            );
    }
    return resolvedSymbol(checker, access);
}

/**
 * Whether two expressions read the same reference: the same binding, or the
 * same keys off the same reference, or both `this`. A call anywhere is a new
 * value each time it runs, so two spellings of one call are not one value.
 */
export function sameReference(
    checker: ts.TypeChecker,
    left: ts.Expression,
    right: ts.Expression,
): boolean {
    const a = unwrapExpression(left);
    const b = unwrapExpression(right);
    if (
        a.kind === ts.SyntaxKind.ThisKeyword ||
        b.kind === ts.SyntaxKind.ThisKeyword
    )
        return a.kind === b.kind;
    if (ts.isIdentifier(a) && ts.isIdentifier(b)) {
        const symbol = resolvedSymbol(checker, a);
        return symbol !== undefined && symbol === resolvedSymbol(checker, b);
    }
    if (
        (ts.isPropertyAccessExpression(a) || ts.isElementAccessExpression(a)) &&
        (ts.isPropertyAccessExpression(b) || ts.isElementAccessExpression(b))
    ) {
        const key = staticAccessKey(checker, a);
        return (
            key !== undefined &&
            key === staticAccessKey(checker, b) &&
            sameReference(checker, a.expression, b.expression)
        );
    }
    return false;
}

/**
 * Whether two expressions compute one value from the same references: the
 * same operators over {@link sameReference} operands and equal literals. A
 * call computes a new value each time, so it is never the same.
 */
export function sameExpression(
    checker: ts.TypeChecker,
    left: ts.Expression,
    right: ts.Expression,
): boolean {
    const a = unwrapExpression(left);
    const b = unwrapExpression(right);
    if (sameReference(checker, a, b)) return true;
    if (a.kind !== b.kind) return false;
    if (ts.isLiteralExpression(a) && ts.isLiteralExpression(b))
        return a.text === b.text;
    if (
        a.kind === ts.SyntaxKind.TrueKeyword ||
        a.kind === ts.SyntaxKind.FalseKeyword ||
        a.kind === ts.SyntaxKind.NullKeyword
    )
        return true;
    if (ts.isBinaryExpression(a) && ts.isBinaryExpression(b))
        return (
            a.operatorToken.kind === b.operatorToken.kind &&
            sameExpression(checker, a.left, b.left) &&
            sameExpression(checker, a.right, b.right)
        );
    if (ts.isPrefixUnaryExpression(a) && ts.isPrefixUnaryExpression(b))
        return (
            a.operator === b.operator &&
            writeSites(a).length === 0 &&
            sameExpression(checker, a.operand, b.operand)
        );
    if (ts.isTypeOfExpression(a) && ts.isTypeOfExpression(b))
        return sameExpression(checker, a.expression, b.expression);
    return false;
}

/**
 * The user accessors a member access runs: getters for a read (`"get"`),
 * setters for a write (`"set"`), both for `"either"`. A dotted access reads
 * its symbol, whose declarations a union receiver's members all supply; a
 * computed one the property the checker's key names
 * ({@link staticAccessKey}) on the non-nullish receiver. Inherited and
 * static accessors count. Empty for a run-time key or a plain property.
 */
export function memberAccessors(
    checker: ts.TypeChecker,
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    half: "get" | "set" | "either",
): readonly ts.AccessorDeclaration[] {
    let property: ts.Symbol | undefined;
    if (ts.isPropertyAccessExpression(access))
        property = resolvedSymbol(checker, access);
    else {
        const key = staticAccessKey(checker, access);
        property =
            key === undefined
                ? undefined
                : checker.getPropertyOfType(
                      checker.getNonNullableType(
                          checker.getTypeAtLocation(access.expression),
                      ),
                      key,
                  );
    }
    const found: ts.AccessorDeclaration[] = [];
    for (const declaration of property?.declarations ?? []) {
        const accessor =
            ts.isGetAccessorDeclaration(declaration) ||
            ts.isSetAccessorDeclaration(declaration)
                ? declaration
                : undefined;
        if (
            accessor &&
            (half === "either" ||
                (half === "get") === ts.isGetAccessorDeclaration(accessor))
        )
            found.push(accessor);
    }
    return found;
}

/**
 * The first member of an enum the checker cannot fold to a constant: its
 * enum object would have to be built when the declaration runs.
 */
export function computedEnumMember(
    checker: ts.TypeChecker,
    declaration: ts.EnumDeclaration,
): ts.EnumMember | undefined {
    return declaration.members.find(
        (member) => checker.getConstantValue(member) === undefined,
    );
}

/**
 * The constant an enum member access (`Shape.Ball`, `Shape["Ball"]`)
 * names. The checker answers `getConstantValue` on the access itself only
 * for a `const enum`; the member's declaration answers for every enum.
 */
export function enumMemberConstant(
    checker: ts.TypeChecker,
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
): string | number | undefined {
    // An element access names a member only when its owner is the enum
    // itself: `values[Shape.Ball]` indexes `values` by a member.
    if (
        ts.isElementAccessExpression(access) &&
        ((resolvedSymbol(checker, unwrapExpression(access.expression))?.flags ??
            0) &
            ts.SymbolFlags.Enum) ===
            0
    )
        return undefined;
    const member = resolvedSymbol(
        checker,
        ts.isPropertyAccessExpression(access)
            ? access
            : access.argumentExpression,
    )?.valueDeclaration;
    return member && ts.isEnumMember(member)
        ? checker.getConstantValue(member)
        : checker.getConstantValue(access);
}

/**
 * The property key a `unique symbol` names (`[brand]`): the checker's name
 * of the property it keys, which no string key spells.
 */
export function symbolPropertyKey(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): string | undefined {
    const type = checker.getTypeAtLocation(expression);
    return (type.flags & ts.TypeFlags.UniqueESSymbol) !== 0
        ? ts.unescapeLeadingUnderscores(
              (type as ts.UniqueESSymbolType).escapedName,
          )
        : undefined;
}

/**
 * The key a key expression's type fixes: a unique symbol's, or a string,
 * number or bigint literal type's ToPropertyKey text.
 */
function typedKey(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): string | undefined {
    const symbolKey = symbolPropertyKey(checker, expression);
    if (symbolKey !== undefined) return symbolKey;
    const type = checker.getTypeAtLocation(expression);
    if (type.isStringLiteral() || type.isNumberLiteral())
        return String(type.value);
    if (type.flags & ts.TypeFlags.BigIntLiteral) {
        const { negative, base10Value } = (type as ts.BigIntLiteralType).value;
        return negative && base10Value !== "0"
            ? `-${base10Value}`
            : base10Value;
    }
    return undefined;
}

/**
 * The key a property name declares as the checker knows it: the syntax's
 * ({@link propertyKey}), or the key a computed name's type fixes
 * (`[KEY]` with `const KEY = "a"`, `[Tone.Bold]`, a unique symbol). Whether
 * the key expression must still run is the lowering's question.
 */
export function staticPropertyKey(
    checker: ts.TypeChecker,
    name: ts.PropertyName,
): string | undefined {
    return (
        propertyKey(name) ??
        (ts.isComputedPropertyName(name)
            ? typedKey(checker, name.expression)
            : undefined)
    );
}

/** The key an access reads as the checker knows it ({@link accessKey}, then the key's type). */
export function staticAccessKey(
    checker: ts.TypeChecker,
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
): string | undefined {
    return (
        accessKey(access) ??
        (ts.isElementAccessExpression(access)
            ? typedKey(checker, access.argumentExpression)
            : undefined)
    );
}

/**
 * A member an access names by a key the checker knows. `o.m`, `o["m"]` and
 * `o[K]` with `const K = "m"` are one member, `name` "m"; `o[0]` and
 * `o["0"]` are member "0". A key that only the run time knows, or whose
 * expression runs code (a call, a write, a user getter), names none: the
 * access keeps its run-time key.
 */
export interface NamedMember {
    /** The access itself, `o.m` or `o["m"]`. */
    readonly access: MemberAccess;
    /** The receiver, `o`. */
    readonly expression: ts.Expression;
    /** The member's key ({@link staticAccessKey}). */
    readonly name: string;
    /** The node that spells the key, for diagnostics. */
    readonly key: ts.Node;
}

/**
 * The one reader of the member a call or read names: every name-keyed
 * dispatcher asks it, so the dotted and the static-keyed spelling are one
 * member everywhere.
 */
export function namedMember(
    checker: ts.TypeChecker,
    node: ts.Node,
): NamedMember | undefined {
    if (ts.isPropertyAccessExpression(node))
        return {
            access: node,
            expression: node.expression,
            name: node.name.text,
            key: node.name,
        };
    if (!ts.isElementAccessExpression(node)) return undefined;
    // A keyed access analyzes its key; a parsed one's answer is kept.
    const parsed = isParsedSource(node);
    let known = parsed ? keyedMembers.get(checker) : undefined;
    if (parsed && !known) keyedMembers.set(checker, (known = new WeakMap()));
    const kept = known?.get(node);
    if (kept !== undefined) return kept ?? undefined;
    const name = keyMayRunCode(checker, node.argumentExpression)
        ? undefined
        : staticAccessKey(checker, node);
    const member: NamedMember | undefined =
        name === undefined
            ? undefined
            : {
                  access: node,
                  expression: node.expression,
                  name,
                  key: node.argumentExpression,
              };
    known?.set(node, member ?? null);
    return member;
}

/** @unjournaled Pure functions of the checked source: each keyed access's member. */
const keyedMembers = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.ElementAccessExpression, NamedMember | null>
>();

/** A static member of a library global: `Object.keys`, `Math["max"]`. */
export interface LibraryStaticMember extends NamedMember {
    /** The global ({@link libraryGlobal}): "Object", "Math". */
    readonly owner: string;
}

/** `Object.assign`, `Math.max`, a global's name, or a method's bare name. */
export function libraryCallName(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
): string | undefined {
    const unwrapped = unwrapExpression(call.expression);
    if (ts.isIdentifier(unwrapped)) return unwrapped.text;
    const callee = namedMember(checker, unwrapped);
    if (!callee) return undefined;
    const owner = libraryGlobal(checker, callee.expression);
    return owner ? `${owner}.${callee.name}` : callee.name;
}

/**
 * The library global's static member a callee names ({@link namedMember}
 * on a {@link libraryGlobal} receiver), or undefined.
 */
export function libraryStaticMember(
    checker: ts.TypeChecker,
    callee: ts.Node,
): LibraryStaticMember | undefined {
    const member = namedMember(checker, callee);
    if (!member) return undefined;
    const owner = libraryGlobal(checker, member.expression);
    return owner === undefined ? undefined : { ...member, owner };
}

/** A call that runs a function on a receiver it is handed. */
export interface ForwardedCallShape {
    /** The function the call runs. */
    readonly target: ts.Expression;
    /** `call`, `apply` or `bind` on the function; `Reflect.apply` is `apply`. */
    readonly method: "call" | "apply" | "bind";
    /** The argument the function takes as `this`. */
    readonly receiver: number;
    /** The arguments come as one array (`apply`) rather than listed. */
    readonly spread: boolean;
}

/**
 * `f.call(t, ...args)`, `f.apply(t, args)`, `f.bind(t, ...args)` and
 * `Reflect.apply(f, t, args)`: the one reading of a forwarded call.
 */
export function forwardedCallShape(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): ForwardedCallShape | undefined {
    const callee = unwrapExpression(call.expression);
    const reflected = libraryStaticMember(checker, callee);
    if (reflected)
        return reflected.owner === "Reflect" &&
            reflected.name === "apply" &&
            call.arguments[0] !== undefined
            ? {
                  target: call.arguments[0],
                  method: "apply",
                  receiver: 1,
                  spread: true,
              }
            : undefined;
    const member = namedMember(checker, callee);
    return member?.name === "call" ||
        member?.name === "apply" ||
        member?.name === "bind"
        ? {
              target: member.expression,
              method: member.name,
              receiver: 0,
              spread: member.name === "apply",
          }
        : undefined;
}

/**
 * A library prototype's method a forwarded call runs on another receiver
 * (`Array.prototype.push.call(xs, v)`), or undefined.
 */
export function borrowedPrototypeMethod(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
):
    | {
          readonly owner: string;
          readonly method: string;
          readonly invoke: string;
      }
    | undefined {
    const shape = forwardedCallShape(checker, call);
    if (!shape || shape.method === "bind") return undefined;
    const method = namedMember(checker, unwrapExpression(shape.target));
    const prototype =
        method && namedMember(checker, unwrapExpression(method.expression));
    if (!method || prototype?.name !== "prototype") return undefined;
    const owner = libraryGlobal(checker, prototype.expression);
    return owner === undefined
        ? undefined
        : { owner, method: method.name, invoke: shape.method };
}

/** Whether a callee names the library static `owner.name` ({@link libraryStaticMember}). */
export function isLibraryStatic(
    checker: ts.TypeChecker,
    callee: ts.Node,
    owner: string,
    name: string,
): boolean {
    const member = libraryStaticMember(checker, callee);
    return member?.owner === owner && member.name === name;
}

/**
 * The member an access names on an array-like receiver: an index key
 * (`xs[0]`, `xs["0"]`) reads an element and names none.
 */
export function arrayMemberName(
    checker: ts.TypeChecker,
    access: MemberAccess,
): string | undefined {
    const name = namedMember(checker, access)?.name;
    return name === undefined ||
        (ts.isElementAccessExpression(access) && String(Number(name)) === name)
        ? undefined
        : name;
}

/** A reader's view of {@link namedMember}, bound to its program. */
export type MemberReader = (node: ts.Node) => NamedMember | undefined;

/** Whether a key expression's evaluation runs code: an effect or a user getter. */
function keyMayRunCode(checker: ts.TypeChecker, key: ts.Expression): boolean {
    return (
        expressionHasEffects(key) ||
        someAnalysisNode(
            key,
            (node) =>
                isMemberAccess(node) &&
                memberAccessors(checker, node, "get").length > 0,
            { functions: "skip", types: "skip" },
        )
    );
}

/**
 * Whether a value can carry `key` as its type knows it: a declared property,
 * an index signature, or a type that names no members (`any`, `unknown`).
 */
export function typeMayHoldKey(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    key: string,
): boolean {
    const type = checker.getNonNullableType(
        checker.getTypeAtLocation(expression),
    );
    return (
        (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 ||
        checker.getPropertyOfType(type, key) !== undefined ||
        checker.getIndexInfosOfType(type).length > 0
    );
}

/** Whether a property key is a symbol's: no string-keyed enumeration lists it. */
export function isSymbolPropertyKey(key: string): boolean {
    return key.startsWith("__@");
}

/** A symbol-keyed struct field's C++ name. */
export function symbolFieldName(key: string): string {
    return `symbol_${key.slice(3)}`;
}

/** The names the library binds the global object itself to. */
export const GLOBAL_OBJECT_NAMES: ReadonlySet<string> = new Set([
    "globalThis",
    "window",
    "self",
]);

/**
 * Whether a library global names the Window itself, as it does in a
 * top-level browsing context, which the native window always is (no frames,
 * no opener): the global object's own names and its `parent`, `top` and
 * `frames` WindowProxy members.
 */
export function isTopLevelWindow(global: string | undefined): boolean {
    return (
        global !== undefined &&
        (GLOBAL_OBJECT_NAMES.has(global) ||
            global === "parent" ||
            global === "top" ||
            global === "frames")
    );
}

/**
 * Whether an identifier resolves to the checker's own global binding of its
 * name, the one a program reaches when nothing it declares shadows that
 * name. The checker models `globalThis` and `undefined` as intrinsics with
 * no declaration, so this, not a declaration's origin, is what tells the
 * library's binding of them from a program's own.
 */
function isCheckerGlobal(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
): boolean {
    return (
        declaredSymbol(checker, identifier) ===
        checker.resolveName(
            identifier.text,
            undefined,
            ts.SymbolFlags.Value,
            false,
        )
    );
}

/**
 * Whether an expression is the global `undefined`, grouping and type-only
 * wrappers seen through. The one answer to "is this the absent value": a
 * local, parameter or import a program names `undefined` is not.
 */
export function isGlobalUndefined(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    return absentLiteral(checker, unwrapExpression(expression)) === "undefined";
}

/**
 * The absence an absent literal spells as written: `"null"` for `null`,
 * `"undefined"` for the global `undefined`.
 */
export function absentLiteral(
    checker: ts.TypeChecker,
    node: ts.Expression,
): "null" | "undefined" | undefined {
    if (node.kind === ts.SyntaxKind.NullKeyword) return "null";
    return ts.isIdentifier(node) &&
        node.text === "undefined" &&
        isCheckerGlobal(checker, node)
        ? "undefined"
        : undefined;
}

/**
 * The nullish value an expression's syntax fixes: `"null"` for `null`,
 * `"undefined"` for the global `undefined` or any `void` (whatever it runs,
 * it yields undefined). A local binding named `undefined` is no global.
 */
export function nullishLiteral(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): "null" | "undefined" | undefined {
    const node = unwrapExpression(expression);
    return (
        absentLiteral(checker, node) ??
        (ts.isVoidExpression(node) ? "undefined" : undefined)
    );
}

/**
 * {@link argumentForParameter}, with an argument the checker knows is
 * `undefined` (`f(undefined)`, `f(void 0)`) taking the parameter's default
 * as JavaScript does, and a parameter a spread bounded tuple fills read as
 * that tuple's element.
 */
export function parameterInput(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    declaration: Pick<ts.SignatureDeclarationBase, "parameters">,
    parameterIndex: number,
): ParameterInput {
    const input = argumentForParameter(call, declaration, parameterIndex);
    const initializer = declaration.parameters[parameterIndex]?.initializer;
    if (input.kind === "unknown")
        return (
            spreadTupleInput(checker, call, declaration, parameterIndex) ??
            input
        );
    return input.kind === "argument" &&
        initializer &&
        nullishLiteral(checker, input.argument) === "undefined"
        ? { kind: "default", initializer }
        : input;
}

/**
 * The argument or spread tuple element a parameter receives where spreads
 * of bounded tuples precede it: each spreads its elements in order, so a
 * later position is known only past tuples whose elements are all required.
 * Undefined when a position stays the run time's, the parameter is a rest
 * one, or an optional element might leave a defaulted parameter unfilled.
 */
function spreadTupleInput(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    declaration: Pick<ts.SignatureDeclarationBase, "parameters">,
    parameterIndex: number,
): ParameterInput | undefined {
    const parameter = declaration.parameters[parameterIndex];
    if (!parameter || parameter.dotDotDotToken) return undefined;
    let position = 0;
    for (const argument of call.arguments ?? []) {
        if (!ts.isSpreadElement(argument)) {
            if (position === parameterIndex)
                return { kind: "argument", argument };
            position++;
            continue;
        }
        const elements = boundedTupleElements(
            checker,
            checker.getTypeAtLocation(argument.expression),
        );
        if (!elements) return undefined;
        const index = parameterIndex - position;
        if (index < elements.length)
            return (elements[index]!.flags & ts.ElementFlags.Required) === 0 &&
                parameter.initializer
                ? undefined
                : { kind: "element", spread: argument.expression, index };
        if (
            elements.some(
                ({ flags }) => (flags & ts.ElementFlags.Required) === 0,
            )
        )
            return undefined;
        position += elements.length;
    }
    return undefined;
}

/**
 * An equality testing one operand against a nullish literal: `x === null`,
 * `undefined != x`, `x == void 0`. A loose test matches both null and
 * undefined. Undefined when no operand is a {@link nullishLiteral}.
 */
export interface NullishComparison {
    readonly tested: ts.Expression;
    readonly literal: "null" | "undefined";
    readonly loose: boolean;
    readonly negated: boolean;
}

/** Whether an expression's type admits the nullish value `literal`. */
export function typeMayHoldNullish(
    checker: ts.TypeChecker,
    expression: ts.Expression,
    literal: "null" | "undefined",
): boolean {
    const type = checker.getTypeAtLocation(expression);
    return literal === "undefined"
        ? admitsUndefined(type)
        : nullability(type).null ||
              (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
}

export function nullishComparison(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): NullishComparison | undefined {
    const node = unwrapExpression(expression);
    if (!ts.isBinaryExpression(node)) return undefined;
    const operator = equalityOperator(node.operatorToken.kind);
    if (!operator) return undefined;
    const right = nullishLiteral(checker, node.right);
    const left = right ? undefined : nullishLiteral(checker, node.left);
    const literal = right ?? left;
    return literal
        ? {
              tested: right ? node.left : node.right,
              literal,
              ...operator,
          }
        : undefined;
}

/**
 * Whether an expression is a nullish literal a reader may fold away: a
 * {@link nullishLiteral} that runs nothing (`void 0`, not `void f()`).
 */
export function isNullishLiteral(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    return (
        nullishLiteral(checker, expression) !== undefined &&
        !expressionHasEffects(expression)
    );
}

/**
 * The default-library global an expression names, or undefined.
 *
 * An identifier names one when it resolves to a declaration of
 * TypeScript's own library (`Math`, `fetch`, `document`, the `Promise`
 * type), and `globalThis` names the global object itself — the checker
 * models it as an intrinsic with no declaration, so it is recognized as the
 * checker's own global binding of that name. A member of the global object
 * read through the library's `globalThis`, `window` or `self`
 * (`window.innerWidth`) names that member when the member is the
 * library's own. Grouping and type-only wrappers are seen through.
 *
 * The one answer to "is this the library's `X`": a program's own `Math`,
 * `function Number() {}` or local `class Map`, however it came to be
 * bound, is not.
 */
export function libraryGlobal(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): string | undefined {
    const node = unwrapExpression(expression);
    if (ts.isIdentifier(node)) {
        return declaredInDefaultLibrary(resolvedSymbol(checker, node)) ||
            (node.text === "globalThis" && isCheckerGlobal(checker, node))
            ? node.text
            : undefined;
    }
    const member = namedMember(checker, node);
    if (!member) return undefined;
    const owner = unwrapExpression(member.expression);
    return ts.isIdentifier(owner) &&
        GLOBAL_OBJECT_NAMES.has(owner.text) &&
        libraryGlobal(checker, owner) === owner.text &&
        declaredInDefaultLibrary(accessedPropertySymbol(checker, member.access))
        ? member.name
        : undefined;
}

/** A reader's view of {@link libraryGlobal}, bound to its program. */
export type LibraryGlobal = (expression: ts.Expression) => string | undefined;

/** Literal-valued readonly exports include the pin's `as const` enum bags. */
export function pinnedConstantProperty(
    checker: ts.TypeChecker,
    expression: ts.PropertyAccessExpression,
): number | string | undefined {
    const owner = expression.expression;
    const ownerDeclaration = ts.isIdentifier(owner)
        ? resolvedSymbol(checker, owner)?.declarations?.[0]
        : undefined;
    if (
        !ownerDeclaration ||
        declarationOrigin(ownerDeclaration) !== "babylon"
    ) {
        return undefined;
    }
    const declaration = resolvedSymbol(checker, expression)?.declarations?.find(
        ts.isPropertySignature,
    );
    if (
        !declaration?.modifiers?.some(
            (modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword,
        )
    )
        return undefined;
    const type = checker.getTypeAtLocation(expression);
    return type.isNumberLiteral() || type.isStringLiteral()
        ? type.value
        : undefined;
}

export class CompilerSymbols implements SymbolNames {
    public constructor(private readonly checker: ts.TypeChecker) {}

    /** See {@link libraryGlobal}. */
    public libraryGlobal(expression: ts.Expression): string | undefined {
        return libraryGlobal(this.checker, expression);
    }

    /** See {@link isGlobalUndefined}. */
    public isGlobalUndefined(expression: ts.Expression): boolean {
        return isGlobalUndefined(this.checker, expression);
    }

    public isNullishLiteral(expression: ts.Expression): boolean {
        return isNullishLiteral(this.checker, expression);
    }

    /** Resolve a generation-known enum value through its pinned declaration,
     * including a property whose flow type has narrowed away the alias name. */
    public pinnedEnumMemberForValue(
        expression: ts.Expression,
        enumName: string,
        value: number,
    ): string | undefined {
        const declaration = resolvedSymbol(
            this.checker,
            expression,
        )?.valueDeclaration;
        const type = declaration
            ? this.checker.getTypeAtLocation(declaration)
            : this.checker.getTypeAtLocation(expression);
        const owner = type.aliasSymbol;
        if (owner?.name !== enumName || !declaredIn(owner, "babylon"))
            return undefined;
        const bag = this.checker.getTypeOfSymbolAtLocation(owner, expression);
        return bag.getProperties().find((property) => {
            const member = this.checker.getTypeOfSymbolAtLocation(
                property,
                expression,
            );
            return member.isNumberLiteral() && member.value === value;
        })?.name;
    }

    /** See {@link pinnedConstantProperty}. */
    public pinnedConstantProperty(
        expression: ts.PropertyAccessExpression,
    ): number | string | undefined {
        return pinnedConstantProperty(this.checker, expression);
    }

    public valueSymbol(identifier: ts.MemberName): ts.Symbol | undefined {
        return valueSymbolOf(this.checker, identifier);
    }

    /** See {@link valueSymbolNames}. */
    public valueSymbolNames(
        file: ts.SourceFile,
    ): ReadonlyMap<ts.Symbol, readonly ts.Identifier[]> {
        return valueSymbolNames(this.checker, file);
    }

    /** A value's defining module and an export of that same resolved symbol. */
    public moduleExportReference(
        identifier: ts.Identifier,
    ): { modulePath: string; exportName: string } | undefined {
        const value = this.valueSymbol(identifier);
        const declaration = value?.declarations?.[0];
        if (!value || !declaration) return undefined;
        const source = declaration.getSourceFile();
        const sourceSymbol = declaredSymbol(this.checker, source);
        for (const exported of sourceSymbol?.exports?.values() ?? []) {
            if (aliasTarget(this.checker, exported) === value)
                return {
                    modulePath: source.fileName,
                    exportName: exported.name,
                };
        }
        return undefined;
    }

    private importModuleSpecifier(
        identifier: ts.Identifier,
    ): ImportedName | undefined {
        return importedName(this.checker, identifier);
    }

    /**
     * The pinned export a name binds, through every re-export on the way:
     * `import { createEngine } from "./engine"`, where engine.ts re-exports
     * it from the pinned package, binds `createEngine`. Undefined when no
     * import chain reaches the pinned package.
     */
    private pinnedExport(
        identifier: ts.Identifier,
    ): { name: string; typeOnly: boolean } | undefined {
        let symbol = declaredSymbol(this.checker, identifier);
        let typeOnly = false;
        const seen = new Set<ts.Symbol>();
        while (
            symbol &&
            (symbol.flags & ts.SymbolFlags.Alias) !== 0 &&
            !seen.has(symbol)
        ) {
            seen.add(symbol);
            for (const declaration of symbol.declarations ?? []) {
                if (
                    !ts.isImportSpecifier(declaration) &&
                    !ts.isExportSpecifier(declaration)
                )
                    continue;
                const site = ts.isImportSpecifier(declaration)
                    ? declaration.parent.parent.parent
                    : declaration.parent.parent;
                if (
                    !ts.isImportDeclaration(site) &&
                    !ts.isExportDeclaration(site)
                )
                    continue;
                typeOnly ||=
                    declaration.isTypeOnly ||
                    (ts.isImportDeclaration(site)
                        ? (site.importClause?.isTypeOnly ?? false)
                        : site.isTypeOnly);
                const module = site.moduleSpecifier;
                if (
                    module &&
                    ts.isStringLiteral(module) &&
                    isBabylonModule(module.text)
                )
                    // An export the program compiles from its pinned source
                    // is program code (`pinned-program-sources.ts`).
                    return aliasTarget(this.checker, symbol).declarations?.some(
                        (target) => !target.getSourceFile().isDeclarationFile,
                    )
                        ? undefined
                        : { name: specifierSourceName(declaration), typeOnly };
            }
            symbol = this.checker.getImmediateAliasedSymbol(symbol);
        }
        return undefined;
    }

    /** See {@link isPhysicsEngineModuleImport}. */
    public isPhysicsEngineModule(identifier: ts.Identifier): boolean {
        return isPhysicsEngineModuleImport(this.checker, identifier);
    }

    public importedName(
        expression: ts.Expression,
        active?: Set<ts.Symbol>,
    ): string | undefined {
        const identifier = unwrapExpression(expression);
        const member = namedMember(this.checker, identifier);
        if (member) {
            const owner = unwrapExpression(member.expression);
            if (!ts.isIdentifier(owner)) return undefined;
            const imported = this.importModuleSpecifier(owner);
            if (
                !imported?.nonNamed ||
                imported.typeOnly ||
                !isBabylonModule(imported.specifier)
            )
                return undefined;
            const name = member.name;
            return name &&
                this.checker.getPropertyOfType(
                    this.checker.getTypeAtLocation(owner),
                    name,
                )
                ? name
                : undefined;
        }
        if (!ts.isIdentifier(identifier)) return undefined;
        const pinned = this.pinnedExport(identifier);
        if (pinned) return pinned.name;
        const symbol = this.valueSymbol(identifier);
        if (!symbol || active?.has(symbol)) return undefined;
        active ??= new Set();
        active.add(symbol);
        const declaration = symbol.valueDeclaration;
        return declaration &&
            ts.isVariableDeclaration(declaration) &&
            declaration.initializer &&
            ts.isVariableDeclarationList(declaration.parent) &&
            variableKind(declaration.parent) === "const"
            ? this.importedName(declaration.initializer, active)
            : undefined;
    }

    /**
     * A pinned named import, or `*` when a default/namespace binding hides
     * which export is reached. Used by bounded executors that must reject the
     * latter rather than mistake it for a local value.
     */
    public babylonImportName(identifier: ts.Identifier): string | undefined {
        const imported = this.importModuleSpecifier(identifier);
        if (
            imported?.nonNamed &&
            !imported.typeOnly &&
            isBabylonModule(imported.specifier)
        )
            return "*";
        const pinned = this.pinnedExport(identifier);
        return pinned && !pinned.typeOnly ? pinned.name : undefined;
    }

    /**
     * The template a pinned `wgsl` tag wraps, or undefined for any other
     * expression. The helper is the identity over its template (asserted
     * once against its declaration when the source store first strips one
     * for a pinned module), so a scene's `wgsl\`...\`` is the plain literal
     * to every reader here -- and, since the reference harness transpiles
     * scene sources without the pin's bundler, the text the browser runs
     * too. Resolved by import symbol: a local tag that happens to be
     * spelled `wgsl` is not this.
     */
    public pinnedWgslTemplate(
        expression: ts.Expression,
    ): ts.TemplateLiteral | undefined {
        return ts.isTaggedTemplateExpression(expression) &&
            ts.isIdentifier(expression.tag) &&
            this.importedName(expression.tag) === "wgsl"
            ? expression.template
            : undefined;
    }
}
