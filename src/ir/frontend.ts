import ts from "typescript";
import { openEvaluationSite } from "./module-evaluation.js";
import { declarationEvaluatesNothing } from "../compiler/module-namespaces.js";
import {
    dynamicImportSpecifier,
    isImportMetaUrlSyntax,
} from "../typescript-module-specifiers.js";
import type { NativeHostUi, PageLoaderProgram } from "../compiler/types.js";
import {
    PAGE_ENTRY_IMPORT_MISPLACED,
    PAGE_ENTRY_IMPORT_UNREACHED,
    pageEntryImportMisplaced,
    pageLoaderEntryImport,
} from "../compiler/page-loader.js";
import {
    someAnalysisNode,
    sourceFileNodes,
} from "../compiler/analysis-walk.js";
import { isStaticMember } from "../compiler/class-members.js";
import { bindingReferences } from "../compiler/binding-references.js";
import { nativeModuleUrl } from "../compiler/deployment.js";
import {
    IrRefusal,
    refusalUnit,
    skippedUnitOf,
    type RecordedRefusal,
} from "./refusal.js";
import { UnforeseenValues, type Unforeseen } from "./unforeseen-values.js";
import { UnsetReads } from "./unset-reads.js";
import { mathConstantAccess } from "../compiler/math-intrinsics.js";
import { numberConstant } from "../compiler/number-intrinsics.js";
import { isProgramSourceFile } from "../compiler/program.js";
import {
    pinnedProgramExportNames,
    pinnedProgramSources,
} from "../pinned-program-sources.js";

/**
 * A chain of two or more plain stores (`a.x = b.y = v`), each to a local
 * or a member reached through locals, `this` and named members: its
 * places, outermost first, and its value.
 */
function assignmentChain(
    expression: ts.Expression,
): { targets: ts.Expression[]; value: ts.Expression } | undefined {
    const reference = (node: ts.Expression): boolean => {
        const read = skipParentheses(node);
        return (
            ts.isIdentifier(read) ||
            read.kind === ts.SyntaxKind.ThisKeyword ||
            (ts.isPropertyAccessExpression(read) &&
                !read.questionDotToken &&
                ts.isIdentifier(read.name) &&
                reference(read.expression))
        );
    };
    const targets: ts.Expression[] = [];
    let value = expression;
    for (
        let store = skipParentheses(value);
        ts.isBinaryExpression(store) &&
        store.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        store = skipParentheses(value)
    ) {
        if (!reference(store.left)) return undefined;
        targets.push(store.left);
        value = store.right;
    }
    return targets.length > 1 ? { targets, value } : undefined;
}

/** What may give a place an object of a type: a literal, a class, an assertion. */
type MadeObject =
    | ts.ObjectLiteralExpression
    | ts.ClassLikeDeclaration
    | ts.AsExpression
    | ts.TypeAssertion;

/** What a file's code writes: the bindings, by declaration, and the members, by name. */
interface FileWrites {
    readonly bindings: ReadonlySet<ts.Declaration>;
    readonly members: ReadonlySet<string>;
}

/**
 * A file the frontend lowers: a program source, or a pinned or vendored
 * module compiling as program code (`pinned-program-sources.ts`).
 */
function loweredSourceFile(file: ts.SourceFile): boolean {
    return (
        !file.isDeclarationFile &&
        (isProgramSourceFile(file) ||
            pinnedProgramSources().module(file.fileName) !== undefined)
    );
}
import { addLiteralLayout, typeFields } from "./literals.js";
import {
    isWindowOnly,
    windowInterfaceTypeof,
} from "../compiler/dom-targets.js";
import { ARGUMENTS_OBJECT } from "./synthetic-intrinsics.js";
import { memo } from "./memo.js";
import { sharedUpstreamStore } from "../upstream-source.js";
import {
    arrayElementType,
    stringLiteralValues,
    absentOf,
    admitsUndefined,
    nullability,
    untyped,
} from "../compiler/type-facts.js";
import {
    absentLiteral,
    computedEnumMember,
    declarationOrigin,
    pinnedTypingsModule,
    isAbsentTypeofIdentifier,
    enumMemberConstant,
    staticPropertyKey,
    symbolPropertyKey,
    accessedPropertySymbol,
    aliasChain,
    isPhysicsEngineModuleImport,
    physicsEngineModulePackage,
    declarationInDefaultLibrary,
    declaredIn,
    declaredInDefaultLibrary,
    GLOBAL_OBJECT_NAMES,
    isTopLevelWindow,
    declaredSymbol,
    libraryGlobal,
    libraryName,
    libraryStaticMember,
    type LibraryStaticMember,
    forwardedCallShape,
    isLibraryStatic,
    namedMember,
    type NamedMember,
    resolvedSymbol,
    valueSymbolOf,
    isBabylonModule,
    aliasTarget,
} from "../compiler/symbols.js";
import { syntaxKindName } from "../source-location.js";
import type { Mutable } from "../compiler/writable.js";
import {
    bindingNameIdentifiers,
    classBaseExpression,
    conditionalExpression,
    directCallOf,
    expressionHasEffects,
    hasDeclareModifier,
    hasExportModifier,
    isAssignmentOperator,
    isAsyncFunction,
    isBlockScopedVariable,
    isFunctionWithBody,
    isGeneratorFunction,
    isGroupingParentheses,
    skipParentheses,
    isMemberAccess,
    type MemberAccess,
    isSuspensionPoint,
    isTypeAssertion,
    isTypeOnlyWrapper,
    isUpdateExpression,
    isValueReference,
    jumpBinding,
    keyIndex,
    labeledBody,
    objectLiteralMembers,
    ownParameters,
    patternSlots,
    propertyKey,
    refuseProtoSetter,
    regularExpressionParts,
    selectionArms,
    sourceFunctionName,
    thisMember,
    unwrapExpression,
    unwrapNonNull,
    writeSites,
    yieldDelegates,
    updateStep,
    variableKind,
    outermostWrapper,
    type ObjectMember,
    type PatternSlot,
} from "../compiler/syntax.js";
import { isRuntimeImport } from "../module-imports.js";
import { BrowserHelperErasure } from "./browser-helpers.js";
import { walkFunction } from "./walk.js";
import { overwrittenDefinitions } from "./effects.js";
import { fieldNameOf, isProgramSymbolKey, ITERATOR_FIELD } from "./model.js";
import type {
    IrAccessor,
    IrArgument,
    IrBinaryOperator,
    IrBlock,
    IrCallee,
    IrClass,
    IrExpression,
    IrField,
    IrFunction,
    IrLayout,
    IrLocal,
    IrLogicalOperator,
    IrObjectMember,
    IrParameter,
    IrPlace,
    IrKeyedMethod,
    IrPrivateName,
    IrProgram,
    IrStatement,
    IrUnaryOperator,
} from "./model.js";

/**
 * The IR compiler frontend: lowers a checked TypeScript program to the
 * typed IR of `model.ts`. It records what the source does and decides no
 * storage. Every construct it does not lower refuses with an
 * {@link IrRefusal} at its site.
 *
 * Modules: the entry module's top level is `IrProgram.entry`; every program
 * module it imports at run time, transitively, runs first, in dependency
 * order, its top level lowered into the entry function ahead of the
 * entry's own statements. Their top-level bindings are the entry
 * function's locals. A host page's markup (`hostUi`) is what its
 * browser-only helpers may write the canvas of. Its inline module script
 * (`loader`) runs first, up to its entry import (`IrProgram.loader`).
 */
export function lowerProgram(
    program: ts.Program,
    checker: ts.TypeChecker,
    entry: ts.SourceFile,
    hostUi?: NativeHostUi,
    startup: readonly ts.SourceFile[] = [],
    loader?: PageLoaderProgram,
    worker = false,
): IrProgram {
    return new Frontend(program, checker, hostUi, worker).lower(
        entry,
        startup,
        loader,
    );
}

type FunctionLike =
    | ts.FunctionDeclaration
    | ts.FunctionExpression
    | ts.ArrowFunction
    | ts.MethodDeclaration
    | ts.GetAccessorDeclaration
    | ts.SetAccessorDeclaration
    | ts.ConstructorDeclaration;

/** One function whose body is being, or has been, lowered. */
interface FunctionState {
    readonly ir: Mutable<IrFunction>;
    readonly parent: FunctionState | undefined;
    /** Nested function bodies, lowered once this body is: every local they capture is declared by then. */
    readonly pending: (() => void)[];
    /** The local holding `this` for closures nested in a class member, declared on first capture. */
    thisLocal: IrLocal | undefined;
    /** Where that local's declaration goes: after a derived constructor's `super(...)`. */
    thisAt: number;
    /** The local holding the function's `arguments`, declared first on its first read. */
    argumentsLocal: IrLocal | undefined;
}

const BINARY_OPERATORS: readonly IrBinaryOperator[] = [
    "+",
    "-",
    "*",
    "/",
    "%",
    "**",
    "<<",
    ">>",
    ">>>",
    "&",
    "|",
    "^",
    "==",
    "!=",
    "===",
    "!==",
    "<",
    "<=",
    ">",
    ">=",
    "in",
    "instanceof",
];

const LOGICAL_OPERATORS: readonly IrLogicalOperator[] = ["&&", "||", "??"];

/** The operators a compound assignment (`+=`, `??=`) applies before it stores. */
const COMPOUND_OPERATORS: ReadonlyMap<
    string,
    IrBinaryOperator | IrLogicalOperator
> = new Map(
    (
        [
            "+",
            "-",
            "*",
            "/",
            "%",
            "**",
            "<<",
            ">>",
            ">>>",
            "&",
            "|",
            "^",
            ...LOGICAL_OPERATORS,
        ] satisfies readonly (IrBinaryOperator | IrLogicalOperator)[]
    ).map((operator) => [`${operator}=`, operator]),
);

const UNARY_OPERATORS: readonly IrUnaryOperator[] = ["-", "+", "!", "~"];

/** The library functions that read no receiver: one bound to the Window is itself. */
const RECEIVERLESS_LIBRARY_FUNCTIONS: ReadonlySet<string> = new Set(["fetch"]);

/** The pinned package, as engine intrinsics name it (`babylon-lite#createEngine`). */
export const PINNED_PACKAGE = "babylon-lite";

/** The callee of the pinned engine operation `name` (`engineCallName` reads it back). */
export function pinnedOperationCallee(name: string): IrCallee {
    return {
        kind: "intrinsic",
        name: `${PINNED_PACKAGE}#${name}`,
        optional: false,
    };
}

/** A call of the pinned engine operation `name` at `node`, of `args` none spread. */
export function pinnedOperationCall(
    node: ts.Node,
    type: ts.Type,
    name: string,
    args: readonly IrExpression[],
): IrExpression & { kind: "call" } {
    return {
        kind: "call",
        node,
        type,
        callee: pinnedOperationCallee(name),
        arguments: args.map((value) => ({ value, spread: false })),
        optional: false,
    };
}

// The non-isolated host does not expose this library binding. A bare
// reference throws, whereas reading the property of the global object
// yields undefined. Neither is an intrinsic constructor.
const ABSENT_LIBRARY_GLOBALS: ReadonlySet<string> = new Set([
    "SharedArrayBuffer",
]);

/** The library's global numbers (`NaN`, `Infinity`), read as constants. */
const GLOBAL_NUMBERS: ReadonlyMap<string, number> = new Map([
    ["NaN", NaN],
    ["Infinity", Infinity],
]);

/**
 * The library interface whose prototype a view's method is: a read-only
 * view's (`ReadonlyArray.map` is `Array.prototype.map`), and a static
 * NodeList's, which the IR holds as the array of its elements
 * (`querySelectorAll`'s, the one NodeList it spells).
 */
const PROTOTYPE_VIEWS: ReadonlyMap<string, string> = new Map([
    ["ReadonlyArray", "Array"],
    ["ReadonlyMap", "Map"],
    ["ReadonlySet", "Set"],
    ["NodeList", "Array"],
    ["NodeListOf", "Array"],
]);

/**
 * The methods EventTarget declares, which the DOM's interfaces declare
 * again only to type their event maps: a call runs
 * `EventTarget.prototype.addEventListener` whichever declares its overload.
 */
const EVENT_TARGET_METHODS: ReadonlySet<string> = new Set([
    "addEventListener",
    "removeEventListener",
    "dispatchEvent",
]);

class Frontend {
    private readonly functions: IrFunction[] = [];
    private readonly classes: IrClass[] = [];
    private readonly layouts: IrLayout[] = [];
    /** Each local by its binding's declaration (`Symbol.valueDeclaration`). */
    private readonly locals = new Map<ts.Node, IrLocal>();
    private readonly functionsByDeclaration = new Map<ts.Node, IrFunction>();
    private readonly classesByDeclaration = new Map<ts.Node, IrClass>();
    private readonly privatesByDeclaration = new Map<ts.Node, IrPrivateName>();
    /** The constructors whose parameters are lowered: a derived default constructor forwards them. */
    private readonly loweredConstructors = new Set<IrFunction>();
    private readonly staticMethods = new Map<
        IrClass,
        Map<string, IrFunction>
    >();
    /** The function state whose `this` a class member's `this` is: methods, constructors and instance fields. */
    private readonly thisStates = new Map<ts.Node, FunctionState>();
    /** The function declarations a program reads as values, not only calls. */
    private readonly functionValues = new Set<ts.Node>();
    /** The methods and function properties that read their own `this`, by name; undefined, those no name tells. */
    private readonly thisReaders = new Map<string | undefined, ts.Node[]>();
    /** The classes that extend each class of the program, directly. */
    private readonly extensions = new Map<ts.Node, ts.ClassLikeDeclaration[]>();
    /** The members a program reads as values, not only calls, by name. */
    private readonly readMembers = new Map<string, MemberRead[]>();
    /** `let` bindings of `for` heads: one binding per iteration, which a capturing closure would observe. */
    private readonly loopHeadLocals: { local: IrLocal; node: ts.Node }[] = [];
    /** The labels a `for` lowered per iteration jumps to: its loop's (break) and its body's (continue). */
    private readonly jumpRewrites = new Map<
        ts.Node,
        { loop: string; body: string }
    >();
    private nextLabel = 0;
    private nextLocal = 0;
    private current!: FunctionState;
    /** The reads of variables that may find them unset. */
    private unsetReads!: UnsetReads;
    private readonly unforeseen: UnforeseenValues;
    /** The browser-only helper calls lowered to nothing. */
    private browserHelpers!: BrowserHelperErasure;

    public constructor(
        private readonly program: ts.Program,
        private readonly checker: ts.TypeChecker,
        private readonly hostUi: NativeHostUi | undefined,
        /** The program is a dedicated worker's module. */
        private readonly worker: boolean,
    ) {
        this.unforeseen = new UnforeseenValues(program, checker, (read) =>
            this.observesUnset(read),
        );
    }

    public lower(
        entry: ts.SourceFile,
        startupFiles: readonly ts.SourceFile[],
        loader?: PageLoaderProgram,
    ): IrProgram {
        const modules = this.moduleOrder(entry);
        this.unsetReads = new UnsetReads(this.program, this.checker, modules);
        this.browserHelpers = new BrowserHelperErasure(
            this.checker,
            this.program,
            modules,
            this.hostUi,
        );
        for (const file of modules) this.findFunctionValues(file);
        const state = this.state(
            this.shell("entry", entry, {
                returnType: this.checker.getVoidType(),
                async: false,
                generator: false,
            }),
            undefined,
        );
        let loaded: IrProgram["loader"];
        this.within(state, entry, () => {
            const out = state.ir.body.statements;
            if (loader) {
                loaded = this.loaderScript(loader);
                out.push({ kind: "block", body: loaded.body });
            }
            for (const file of modules) this.hoistVars(file.statements, out);
            for (const file of modules)
                this.hoistFunctions(file.statements, out);
            for (const file of modules)
                for (const statement of file.statements)
                    this.statement(statement, out);
        });
        this.finish(state);
        const startup = startupFiles.map((file) => this.startupScript(file));
        carryCalleeCaptures(this.functions, this.enclosing);
        for (const { local, node } of this.loopHeadLocals)
            if (local.captured && local.reassigned)
                refusalUnit(
                    undefined,
                    () =>
                        this.fail(
                            node,
                            "a closure capturing a per-iteration `for` binding",
                            local.name,
                        ),
                    () => undefined,
                );
        return {
            entry: state.ir,
            modules,
            startup,
            functions: this.functions,
            classes: this.classes,
            layouts: this.layouts,
            erasedBrowser: this.browserHelpers.erased,
            ...(loaded ? { loader: loaded } : {}),
        };
    }

    /** The entry import of the page's inline module script, which lowers to its marker (`IrProgram.loader`). */
    private loaderImport: ts.ExpressionStatement | undefined;

    /**
     * The page's inline module script (`PageLoader`): its top level, the
     * entry import last.
     */
    private loaderScript(
        loader: PageLoaderProgram,
    ): NonNullable<IrProgram["loader"]> {
        const entryImport = pageLoaderEntryImport(loader);
        if (!entryImport)
            throw new IrRefusal(
                loader.sourceFile,
                "a page's inline module script without its entry import",
                PAGE_ENTRY_IMPORT_UNREACHED,
            );
        const misplaced = pageEntryImportMisplaced(entryImport);
        if (misplaced)
            throw new IrRefusal(
                misplaced,
                "a statement after a page's entry import",
                PAGE_ENTRY_IMPORT_MISPLACED,
            );
        this.loaderImport = entryImport;
        const body: IrBlock = { statements: [] };
        const statements = loader.sourceFile.statements;
        this.hoistVars(statements, body.statements);
        this.hoistFunctions(statements, body.statements);
        for (const statement of statements)
            this.statement(statement, body.statements);
        return { body, entryImport };
    }

    /**
     * A page's classic startup script: its top level as a function with no
     * parameters. Only expression statements: a declaration there would
     * bind a global of the window, which the entry may read too.
     */
    private startupScript(file: ts.SourceFile): IrFunction {
        this.findFunctionValues(file);
        const state = this.state(
            this.shell("startup", file, {
                returnType: this.checker.getVoidType(),
                async: false,
                generator: false,
            }),
            undefined,
        );
        this.within(state, file, () => {
            const out = state.ir.body.statements;
            for (const statement of file.statements)
                refusalUnit(
                    statement,
                    () => {
                        if (!ts.isExpressionStatement(statement))
                            this.fail(
                                statement,
                                "a page startup script's top-level statement other than an expression statement",
                                syntaxName(statement),
                            );
                        this.statement(statement, out);
                    },
                    () => undefined,
                );
        });
        this.finish(state);
        return state.ir;
    }

    // ---- refusals --------------------------------------------------------

    private fail(node: ts.Node, construct: string, detail?: string): never {
        // In collect mode, a name declared in a skipped unit refuses as that unit's cascade.
        const skipped = ts.isIdentifier(node)
            ? this.skippedDeclaration(node)
            : undefined;
        if (skipped)
            throw new IrRefusal(
                node,
                "a read of a binding a skipped unit declares",
                `${node.getText()} is declared in a unit skipped for an earlier refusal.`,
                skipped,
            );
        throw new IrRefusal(
            node,
            construct,
            `${construct}${detail === undefined ? "" : ` (${detail})`} is outside the IR frontend's supported subset.`,
        );
    }

    // ---- modules ----------------------------------------------------------

    /** The program modules the entry runs, imports first, the entry last. */
    private moduleOrder(entry: ts.SourceFile): ts.SourceFile[] {
        const order: ts.SourceFile[] = [];
        const seen = new Set<ts.SourceFile>();
        const dynamicQueue: {
            readonly node: ts.Node;
            readonly module: ts.SourceFile;
        }[] = [];
        const visitStatic = (file: ts.SourceFile): void => {
            if (seen.has(file)) return;
            seen.add(file);
            for (const statement of file.statements)
                if (
                    (ts.isImportDeclaration(statement) ||
                        ts.isExportDeclaration(statement)) &&
                    statement.moduleSpecifier !== undefined &&
                    isRuntimeImport(this.checker, statement)
                ) {
                    const specifier = statement.moduleSpecifier;
                    const module = refusalUnit(
                        statement,
                        () => this.importedModule(specifier),
                        () => undefined,
                    );
                    if (module) visitStatic(module);
                    else
                        for (const pinned of this.pinnedProgramModules(
                            statement,
                        ))
                            visitStatic(pinned);
                }
            for (const node of sourceFileNodes(file)) {
                const specifier = dynamicImportSpecifier(node);
                const moduleSymbol =
                    specifier && declaredSymbol(this.checker, specifier);
                const module = moduleSymbol?.valueDeclaration;
                if (
                    !moduleSymbol ||
                    !module ||
                    !ts.isSourceFile(module) ||
                    !loweredSourceFile(module) ||
                    !this.program.getSourceFile(module.fileName)
                )
                    continue;
                for (const exported of this.checker.getExportsOfModule(
                    moduleSymbol,
                )) {
                    const declaration = aliasTarget(
                        this.checker,
                        exported,
                    ).valueDeclaration;
                    if (declaration && ts.isFunctionDeclaration(declaration))
                        this.functionValues.add(declaration);
                }
                dynamicQueue.push({ node, module });
            }
            order.push(file);
        };
        visitStatic(entry);
        // Visit dynamic imports after the static import graph so modules that
        // are already statically imported are not attributed to dynamic
        // imports, while keeping `entry` last.
        const entryFile = order.pop()!;
        for (let index = 0; index < dynamicQueue.length; index++) {
            const { node, module } = dynamicQueue[index]!;
            if (seen.has(module)) continue;
            const before = order.length;
            visitStatic(module);
            const site = openEvaluationSite(this.checker, order.slice(before));
            if (site)
                refusalUnit(
                    node,
                    () =>
                        this.fail(
                            site,
                            "a dynamically imported module whose evaluation reaches the document, the engine or code the program does not declare",
                        ),
                    () => undefined,
                );
        }
        order.push(entryFile);
        return order;
    }

    /**
     * The program module an import runs, or undefined for the pinned
     * package: the engine runs natively, nothing of it initializes in the
     * program, and its exports are engine intrinsics.
     */
    private importedModule(
        specifier: ts.Expression,
    ): ts.SourceFile | undefined {
        // The physics engine module is the browser's solver, which a native
        // build does not load: nothing of it runs (`isPhysicsEngineModuleImport`).
        if (
            ts.isStringLiteral(specifier) &&
            specifier.text === physicsEngineModulePackage
        )
            return undefined;
        const module = declaredSymbol(
            this.checker,
            specifier,
        )?.valueDeclaration;
        if (!module || !ts.isSourceFile(module))
            this.fail(specifier, "an import of an unresolved module");
        if (declarationOrigin(module) === "babylon") return undefined;
        // A declaration-only module exporting no value evaluates nothing.
        if (
            module.isDeclarationFile &&
            declarationEvaluatesNothing(this.checker, module)
        )
            return undefined;
        if (
            !loweredSourceFile(module) ||
            !this.program.getSourceFile(module.fileName)
        )
            this.fail(specifier, "an import of a package module");
        return module;
    }

    /**
     * The pinned modules an import of the package runs where it names an
     * export compiling as program code (`pinned-program-sources.ts`): the
     * modules declaring those exports, which the program lowers as its own.
     */
    private pinnedProgramModules(
        statement: ts.ImportDeclaration | ts.ExportDeclaration,
    ): ts.SourceFile[] {
        const specifier = statement.moduleSpecifier;
        const bindings = ts.isImportDeclaration(statement)
            ? statement.importClause?.namedBindings
            : statement.exportClause;
        if (
            !specifier ||
            !ts.isStringLiteral(specifier) ||
            !isBabylonModule(specifier.text) ||
            !bindings ||
            ts.isNamespaceImport(bindings) ||
            ts.isNamespaceExport(bindings)
        )
            return [];
        const names = pinnedProgramExportNames();
        return bindings.elements.flatMap((element) => {
            if (!names.has((element.propertyName ?? element.name).text))
                return [];
            const symbol = this.checker.getSymbolAtLocation(element.name);
            const target = symbol && aliasTarget(this.checker, symbol);
            const file = target?.declarations?.[0]?.getSourceFile();
            return file && loweredSourceFile(file) ? [file] : [];
        });
    }

    /**
     * Whether `expression` is a closed dynamic import's `await import("./mod.js")`
     * whose target module evaluates with the program (`moduleOrder`).
     */
    private closedDynamicImport(expression: ts.Expression): boolean {
        const awaited = unwrapExpression(expression);
        if (!ts.isAwaitExpression(awaited)) return false;
        const call = unwrapExpression(awaited.expression);
        if (
            !ts.isCallExpression(call) ||
            call.expression.kind !== ts.SyntaxKind.ImportKeyword
        )
            return false;
        const specifier = dynamicImportSpecifier(call);
        const symbol = specifier && declaredSymbol(this.checker, specifier);
        const module = symbol?.valueDeclaration;
        return (
            module !== undefined &&
            ts.isSourceFile(module) &&
            loweredSourceFile(module) &&
            this.program.getSourceFile(module.fileName) !== undefined
        );
    }

    /**
     * Whether `declaration` is `const ns = await import("./mod.js")` whose
     * references are all property accesses (`ns.member`), so every member
     * lowers directly to its target binding without building a namespace object.
     */
    private isDirectDynamicNamespaceBinding(
        declaration: ts.VariableDeclaration,
    ): boolean {
        if (
            !ts.isIdentifier(declaration.name) ||
            !declaration.initializer ||
            (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0 ||
            !this.closedDynamicImport(declaration.initializer)
        )
            return false;
        const symbol = declaredSymbol(this.checker, declaration.name);
        if (!symbol) return false;
        const refs = bindingReferences(this.program, this.checker, symbol);
        return (
            refs.length > 0 &&
            refs.every(
                (ref) =>
                    ts.isPropertyAccessExpression(ref.parent) &&
                    ref.parent.expression === ref,
            )
        );
    }

    /**
     * Whether an expression names a program module's namespace: a namespace
     * import (`import * as vec3`), a binding a re-export of one names
     * (`import { vec3 } from "mathcat"`), an awaited closed dynamic import
     * (`(await import("./mod.js"))`), a `const` local holding one whose
     * reads are all property accesses, or a place typed as one
     * (`options.commands` of type `typeof import("./commands")`), which holds
     * no other object.
     */
    private namespaceImport(expression: ts.Expression): boolean {
        if (
            this.closedDynamicImport(expression) ||
            this.holdsNamespace(expression)
        )
            return true;
        if (!ts.isIdentifier(expression)) return false;
        const symbol = this.checker.getSymbolAtLocation(expression);
        if (
            symbol?.valueDeclaration &&
            ts.isVariableDeclaration(symbol.valueDeclaration) &&
            this.isDirectDynamicNamespaceBinding(symbol.valueDeclaration)
        )
            return true;
        // A module namespace is an import alias of a source file.
        const module =
            symbol && aliasTarget(this.checker, symbol).valueDeclaration;
        return (
            module !== undefined &&
            ts.isSourceFile(module) &&
            loweredSourceFile(module)
        );
    }

    /** Whether reading `expression` does nothing but give a program module's namespace, its type says. */
    private holdsNamespace(expression: ts.Expression): boolean {
        const place = unwrapExpression(expression);
        const reads = (at: ts.Expression): boolean => {
            const read = unwrapExpression(at);
            return (
                ts.isIdentifier(read) ||
                (ts.isPropertyAccessExpression(read) &&
                    !ts.isOptionalChain(read) &&
                    ((accessedPropertySymbol(this.checker, read)?.flags ?? 0) &
                        ts.SymbolFlags.Accessor) ===
                        0 &&
                    reads(read.expression))
            );
        };
        if (!reads(place)) return false;
        const module = this.checker.getTypeAtLocation(expression).symbol;
        return (
            module !== undefined &&
            (module.flags & ts.SymbolFlags.ValueModule) !== 0 &&
            module.valueDeclaration !== undefined &&
            ts.isSourceFile(module.valueDeclaration) &&
            loweredSourceFile(module.valueDeclaration) &&
            this.program.getSourceFile(module.valueDeclaration.fileName) !==
                undefined &&
            !this.standsForModule(module)
        );
    }

    /**
     * Whether an object the program makes may be held where `module`'s
     * namespace is typed: a literal or a class with every value the module
     * exports, or a value asserted to be of its type.
     */
    private standsForModule(module: ts.Symbol): boolean {
        return memo(this.stoodModules, module, () => {
            const exported = this.checker
                .getExportsOfModule(module)
                .filter(
                    (each) =>
                        (aliasTarget(this.checker, each).flags &
                            ts.SymbolFlags.Value) !==
                        0,
                )
                .map((each) => each.getName());
            return this.madeObjects().some((made) => {
                if (isTypeAssertion(made))
                    return (
                        this.checker.getTypeAtLocation(made).symbol === module
                    );
                const members = ts.isObjectLiteralExpression(made)
                    ? made.properties
                    : made.members;
                if (
                    members.length < exported.length &&
                    !members.some(ts.isSpreadAssignment) &&
                    !(ts.isClassLike(made) && made.heritageClauses)
                )
                    return false;
                const type = this.checker.getTypeAtLocation(made);
                return exported.every(
                    (name) => type.getProperty(name) !== undefined,
                );
            });
        });
    }
    private readonly stoodModules = new Map<ts.Symbol, boolean>();

    /** The object literals, classes and type assertions of the lowered files. */
    private madeObjects(): readonly MadeObject[] {
        return (this.madeObjectNodes ??= this.program
            .getSourceFiles()
            .filter(loweredSourceFile)
            .flatMap((file) =>
                [...sourceFileNodes(file)].filter(
                    (node): node is MadeObject =>
                        ts.isObjectLiteralExpression(node) ||
                        ts.isClassLike(node) ||
                        isTypeAssertion(node),
                ),
            ));
    }
    private madeObjectNodes: readonly MadeObject[] | undefined;

    /**
     * The namespace object of a lowered program module: each value export
     * read as a field of an object literal. Used for both dynamic `import()`
     * and reified `import * as ns` bindings.
     */
    private moduleNamespaceObject(
        node: ts.Node,
        symbol: ts.Symbol,
    ): IrExpression | undefined {
        const module = symbol.valueDeclaration;
        if (
            !module ||
            !ts.isSourceFile(module) ||
            !loweredSourceFile(module) ||
            !this.program.getSourceFile(module.fileName)
        )
            return undefined;
        const fields: IrField[] = [];
        const values: IrExpression[] = [];
        for (const exported of this.checker.getExportsOfModule(symbol)) {
            const target = aliasTarget(this.checker, exported);
            if (!(target.flags & ts.SymbolFlags.Value)) continue;
            const local = this.defaultExport(node, exported);
            if (local) {
                fields.push({
                    name: exported.name,
                    type: this.checker.getTypeOfSymbol(target),
                });
                values.push(this.read(local, node));
                continue;
            }
            const declaration = target.valueDeclaration;
            const name = declaration && ts.getNameOfDeclaration(declaration);
            if (!name || !ts.isIdentifier(name))
                this.fail(
                    node,
                    "a module export that is no named binding",
                    exported.name,
                );
            fields.push({
                name: exported.name,
                type: this.checker.getTypeOfSymbol(target),
            });
            values.push(this.identifier(name));
        }
        return this.at(
            node,
            {
                kind: "object",
                layout: addLiteralLayout(this.layouts, node, fields),
                fields: values,
            },
            this.checker.getTypeOfSymbol(symbol),
        );
    }

    /**
     * The namespace object of the module a dynamic import loads, which the
     * program evaluates with its own (`moduleOrder`): each value it
     * exports, read where the import runs; undefined for another import.
     */
    private namespace(node: ts.CallExpression): IrExpression | undefined {
        const specifier = dynamicImportSpecifier(node);
        const symbol = specifier && declaredSymbol(this.checker, specifier);
        return symbol ? this.moduleNamespaceObject(node, symbol) : undefined;
    }

    /** The member `node` reads as a value, with its name (`c.m` in `{ m: c.m }`, `const { m } = c`), neither calling it, storing it nor reading a member of it. */
    private memberRead(
        node: ts.Node,
    ): (MemberRead & { name: string }) | undefined {
        if (ts.isBindingElement(node)) {
            const name = node.propertyName ?? node.name;
            return ts.isObjectBindingPattern(node.parent) &&
                (ts.isIdentifier(name) || ts.isStringLiteralLike(name))
                ? { name: name.text, owner: node.parent, value: node.name }
                : undefined;
        }
        if (!isMemberAccess(node) || directCallOf(node)) return undefined;
        const outer = outermostWrapper(node);
        const { parent } = outer;
        if (
            (isMemberAccess(parent) && parent.expression === outer) ||
            (ts.isBinaryExpression(parent) &&
                parent.left === outer &&
                parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)
        )
            return undefined;
        const name = this.namedMember(node)?.name;
        return name === undefined
            ? undefined
            : { name, owner: node.expression, value: outer };
    }

    /**
     * The reads as values of a method that reads its `this`: each names one,
     * or a member of a type that an object declaring one has.
     */
    private movedThisReaders(): readonly MemberRead[] {
        return (this.thisReadersMoved ??= [...this.readMembers].flatMap(
            ([name, reads]) => {
                const readers = this.thisReaders.get(name);
                return readers
                    ? reads.filter((read) =>
                          readers.some((reader) => this.mayRead(read, reader)),
                      )
                    : [];
            },
        ));
    }
    private thisReadersMoved: readonly MemberRead[] | undefined;

    /** Whether `read` may give the function `reader`, by the types of the objects both are members of. */
    private mayRead(read: MemberRead, reader: ts.Node): boolean {
        if (!mayBeCalled(this.checker.getTypeAtLocation(read.value)))
            return false;
        const { parent } = reader;
        if (ts.isClassLike(parent)) {
            const symbol = this.checker.getSymbolAtLocation(
                parent.name ?? parent,
            );
            return (
                !symbol ||
                this.fits(
                    parent,
                    read.owner,
                    ts.isMethodDeclaration(reader) &&
                        ts.getCombinedModifierFlags(reader) &
                            ts.ModifierFlags.Static
                        ? this.checker.getTypeOfSymbol(symbol)
                        : this.checker.getDeclaredTypeOfSymbol(symbol),
                )
            );
        }
        return this.fits(
            ts.isPropertyAssignment(parent)
                ? parent.parent
                : ts.isBinaryExpression(parent) &&
                    ts.isPropertyAccessExpression(parent.left)
                  ? parent.left.expression
                  : parent,
            read.owner,
        );
    }

    /**
     * Whether an array's or a keyed member's call may be of a method that
     * reads its `this`, moved there under another name: one read as a value
     * has a type the callee's takes.
     */
    private callsMovedThisReader(callee: ts.Expression): boolean {
        return this.movedThisReaders().some(({ value }) =>
            this.fits(value, callee),
        );
    }

    /** Whether the type of `place` takes a value of the type of `value`; a type parameter stands for any type. */
    private fits(
        value: ts.Node,
        place: ts.Node,
        type = this.checker.getTypeAtLocation(value),
    ): boolean {
        return (
            inGenericDeclaration(value) ||
            inGenericDeclaration(place) ||
            this.checker.isTypeAssignableTo(
                this.checker.getNonNullableType(type),
                this.checker.getNonNullableType(
                    this.checker.getTypeAtLocation(place),
                ),
            )
        );
    }

    /** Every function a program file reads as a value by its declared name (`xs.map(f)`), not only calls. */
    private findFunctionValues(file: ts.SourceFile): void {
        for (const node of sourceFileNodes(file)) {
            if (
                (ts.isMethodDeclaration(node) ||
                    ts.isFunctionExpression(node) ||
                    ts.isFunctionDeclaration(node)) &&
                readsOwnThis(node)
            ) {
                const { parent } = node;
                const name = ts.isMethodDeclaration(node)
                    ? node.name
                    : ts.isPropertyAssignment(parent)
                      ? parent.name
                      : ts.isBinaryExpression(parent) &&
                          ts.isPropertyAccessExpression(parent.left)
                        ? parent.left.name
                        : undefined;
                memo(
                    this.thisReaders,
                    name && !ts.isComputedPropertyName(name)
                        ? name.text
                        : undefined,
                    () => [],
                ).push(node);
            }
            const heritage = ts.isClassLike(node)
                ? classBaseExpression(node)
                : undefined;
            const base =
                heritage &&
                resolvedSymbol(this.checker, heritage.expression)
                    ?.valueDeclaration;
            if (base && ts.isClassLike(node)) {
                const extending = this.extensions.get(base);
                if (extending) extending.push(node);
                else this.extensions.set(base, [node]);
            }
            const read = this.memberRead(node);
            if (read) memo(this.readMembers, read.name, () => []).push(read);
            // A namespace's member read as a value (`export const clone =
            // vec4.clone`) reads the function it names.
            if (
                ts.isPropertyAccessExpression(node) &&
                this.namespaceImport(node.expression) &&
                !directCallOf(node.name)
            ) {
                const declaration = resolvedSymbol(
                    this.checker,
                    node.name,
                )?.valueDeclaration;
                if (declaration && ts.isFunctionDeclaration(declaration))
                    this.functionValues.add(declaration);
            }
            if (
                !ts.isIdentifier(node) ||
                !isValueReference(node) ||
                ts.isExportSpecifier(node.parent) ||
                directCallOf(node)
            )
                continue;
            const target = resolvedSymbol(this.checker, node);
            const declaration = target?.valueDeclaration;
            if (
                target &&
                declaration &&
                ts.isSourceFile(declaration) &&
                loweredSourceFile(declaration) &&
                !(
                    ts.isPropertyAccessExpression(node.parent) &&
                    node.parent.expression === node
                )
            )
                for (const exported of this.checker.getExportsOfModule(
                    target,
                )) {
                    const exportedDecl = aliasTarget(
                        this.checker,
                        exported,
                    ).valueDeclaration;
                    if (exportedDecl && ts.isFunctionDeclaration(exportedDecl))
                        this.functionValues.add(exportedDecl);
                }
            if (
                declaration &&
                (ts.isFunctionDeclaration(declaration) ||
                    ts.isFunctionExpression(declaration)) &&
                loweredSourceFile(declaration.getSourceFile())
            )
                this.functionValues.add(declaration);
        }
    }

    // ---- functions --------------------------------------------------------

    private shell(
        name: string,
        declaration: ts.Node,
        options: {
            readonly returnType: ts.Type;
            readonly async: boolean;
            readonly generator: boolean;
            readonly owner?: IrClass;
        },
    ): Mutable<IrFunction> {
        const ir: Mutable<IrFunction> = {
            id: this.functions.length,
            name,
            declaration,
            parameters: [],
            locals: [],
            captures: [],
            body: { statements: [] },
            returnType: options.returnType,
            async: options.async,
            generator: options.generator,
            ...(options.owner ? { owner: options.owner } : {}),
        };
        this.functions.push(ir);
        this.functionsByDeclaration.set(declaration, ir);
        return ir;
    }

    /** Each function's enclosing one, where it has one. */
    private readonly enclosing = new Map<IrFunction, IrFunction>();

    private state(
        ir: Mutable<IrFunction>,
        parent: FunctionState | undefined,
    ): FunctionState {
        if (parent) this.enclosing.set(ir, parent.ir);
        return {
            ir,
            parent,
            pending: [],
            thisLocal: undefined,
            thisAt: 0,
            argumentsLocal: undefined,
        };
    }

    /**
     * Lowers in `state`'s function. A refusal in `unit` (its body) skips
     * the body in collect mode (`refusalUnit`).
     */
    private within(
        state: FunctionState,
        unit: ts.Node | undefined,
        lower: () => void,
    ): void {
        const outer = this.current;
        this.current = state;
        try {
            refusalUnit(unit, lower, () => {
                state.ir.body.statements.length = 0;
            });
        } finally {
            this.current = outer;
        }
    }

    /** Lower the bodies nested in a lowered one, each after its enclosing body. */
    private finish(state: FunctionState): void {
        for (let index = 0; index < state.pending.length; index++)
            state.pending[index]!();
    }

    /**
     * The IR function of a function literal or declaration, its body
     * queued to lower once the enclosing body has.
     */
    private functionOf(declaration: FunctionLike, owner?: IrClass): IrFunction {
        const known = this.functionsByDeclaration.get(declaration);
        if (known) return known;
        const signature = this.checker.getSignatureFromDeclaration(declaration);
        const ir = this.shell(
            sourceFunctionName(declaration) ?? "anonymous",
            declaration,
            {
                returnType: signature
                    ? this.checker.getReturnTypeOfSignature(signature)
                    : this.checker.getVoidType(),
                async: isAsyncFunction(declaration),
                generator: isGeneratorFunction(declaration),
                ...(owner ? { owner } : {}),
            },
        );
        const parent = this.current;
        parent.pending.push(() => {
            const state = this.state(ir, parent);
            // A function other than an arrow reads its own `this`: a static
            // method's is the class it is called on.
            if (!ts.isArrowFunction(declaration))
                this.thisStates.set(declaration, state);
            this.within(state, declaration, () =>
                this.functionBody(declaration, ir),
            );
            this.finish(state);
        });
        return ir;
    }

    /**
     * A function expression that reads its own name as a value, as the
     * call of a function whose `const` of that name holds it: each
     * evaluation binds the one function it makes.
     */
    private selfNamedFunction(
        node: ts.FunctionExpression,
        name: ts.Identifier,
    ): IrExpression {
        let binder = this.functionsByDeclaration.get(name);
        if (!binder) {
            const made = this.shell(name.text, name, {
                returnType: this.checker.getTypeAtLocation(node),
                async: false,
                generator: false,
            });
            const state = this.state(made, this.current);
            this.within(state, undefined, () => {
                const local = this.declareLocal(name, name);
                made.body.statements.push(
                    {
                        kind: "declare",
                        local,
                        initializer: this.at(node, {
                            kind: "closure",
                            function: this.functionOf(node),
                        }),
                    },
                    { kind: "return", value: this.read(local, node) },
                );
            });
            this.current.pending.push(() => this.finish(state));
            binder = made;
        }
        return this.at(node, {
            kind: "call",
            callee: { kind: "function", function: binder },
            arguments: [],
            optional: false,
        });
    }

    private functionBody(
        declaration: FunctionLike,
        ir: Mutable<IrFunction>,
    ): void {
        const out = ir.body.statements;
        this.parameters(declaration, ir, out);
        const body = declaration.body;
        if (!body) this.fail(declaration, "a function without a body");
        if (ts.isBlock(body)) this.statementList(body.statements, out, true);
        else out.push({ kind: "return", value: this.expression(body) });
    }

    private parameters(
        declaration: ts.SignatureDeclaration,
        ir: Mutable<IrFunction>,
        prologue: IrStatement[],
    ): void {
        ownParameters(declaration).forEach((parameter, index) => {
            const local = ts.isIdentifier(parameter.name)
                ? this.declareLocal(parameter.name, parameter, true)
                : this.newLocal(
                      `param${index}`,
                      parameter,
                      this.checker.getTypeAtLocation(parameter),
                      true,
                  );
            if (!ts.isIdentifier(parameter.name))
                this.bindPattern(
                    parameter.name,
                    this.read(local, parameter),
                    prologue,
                    true,
                );
            ir.parameters.push({
                local,
                rest: parameter.dotDotDotToken !== undefined,
                ...(parameter.initializer
                    ? { initializer: this.expression(parameter.initializer) }
                    : {}),
            } satisfies IrParameter);
        });
    }

    // ---- locals -----------------------------------------------------------

    private newLocal(
        name: string,
        declaration: ts.Node,
        type: ts.Type,
        parameter = false,
        key?: ts.Node,
        state = this.current,
    ): IrLocal {
        const local: IrLocal = {
            id: this.nextLocal++,
            name,
            type,
            declaration,
            function: state.ir,
            captured: false,
            reassigned: false,
        };
        if (!parameter) state.ir.locals.push(local);
        if (key) this.locals.set(key, local);
        return local;
    }

    /** The local a declared name binds, keyed by its binding's declaration. */
    private declareLocal(
        name: ts.Identifier,
        declaration: ts.Node,
        parameter = false,
    ): IrLocal {
        const key = declaredSymbol(this.checker, name)?.valueDeclaration;
        if (!key)
            this.fail(name, "a declaration the checker binds no symbol to");
        const known = this.locals.get(key);
        if (known) return known;
        const own = this.checker.getTypeAtLocation(name);
        const inferred = this.unforeseen.inferred(key);
        const type = inferred ? this.withUnforeseen(own, inferred) : own;
        return this.newLocal(
            name.text,
            declaration,
            this.startsUnset(key) && this.unsetReads.of(key).size > 0
                ? this.unsetType(type)
                : type,
            parameter,
            key,
        );
    }

    /** The type of a variable of `type` that a read may find unset. */
    private unsetType(type: ts.Type): ts.Type {
        return this.checker.getNullableType(type, ts.TypeFlags.Undefined);
    }

    /**
     * Whether a variable holds `undefined` from its declaration on, until
     * the program assigns it: a hoisted `var`, or a `let` without a value.
     */
    private startsUnset(declaration: ts.Declaration): boolean {
        const kind = variableKind(declaration);
        const variable = ts.findAncestor(declaration, ts.isVariableDeclaration);
        // Something else gives an ambient one its value.
        if (
            !kind ||
            !variable ||
            !loweredSourceFile(declaration.getSourceFile()) ||
            ts.findAncestor(variable, hasDeclareModifier)
        )
            return false;
        if (kind === "var") return !this.declaredAtSite.has(variable);
        const statement = variable.parent.parent;
        return (
            kind === "let" &&
            !variable.initializer &&
            !ts.isForInStatement(statement) &&
            !ts.isForOfStatement(statement)
        );
    }

    /** The temporaries holding the values an array pattern took off an iteration (`iterated`). */
    private readonly iteratedSources = new Set<IrLocal>();

    /** A temporary holding a value read more than once (a destructured value). */
    private temporary(value: IrExpression, out: IrStatement[]): IrLocal {
        const local = this.newLocal("tmp", value.node, value.type);
        out.push({ kind: "declare", local, initializer: value });
        return local;
    }

    /** A read of a local, recording the closures it crosses. */
    private read(local: IrLocal, node: ts.Node): IrExpression {
        this.capture(local);
        return { node, type: local.type, kind: "local", local };
    }

    private capture(local: IrLocal): void {
        if (local.function === this.current.ir) return;
        local.captured = true;
        for (
            let state: FunctionState | undefined = this.current;
            state && state.ir !== local.function;
            state = state.parent
        )
            if (!state.ir.captures.includes(local))
                state.ir.captures.push(local);
    }

    /** `var` bindings are the function's from its start: each declared once, undefined. */
    private hoistVars(
        statements: readonly ts.Statement[],
        out: IrStatement[],
    ): void {
        const visit = (node: ts.Node): void => {
            if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
            if (
                ts.isVariableDeclarationList(node) &&
                !isBlockScopedVariable(node)
            ) {
                if (hasDeclareModifier(node.parent)) return;
                for (const declaration of node.declarations)
                    for (const name of bindingNameIdentifiers(
                        declaration.name,
                    )) {
                        const key = declaredSymbol(
                            this.checker,
                            name,
                        )?.valueDeclaration;
                        if (key && this.locals.has(key)) continue;
                        if (
                            ts.isVariableDeclaration(declaration) &&
                            this.bindsAtDeclaration(declaration)
                        ) {
                            this.declaredAtSite.add(declaration);
                            continue;
                        }
                        const local = this.declareLocal(name, name.parent);
                        out.push({ kind: "declare", local });
                    }
            }
            ts.forEachChild(node, visit);
        };
        for (const statement of statements) visit(statement);
    }

    /** The `var` declarations that bind at their site (`bindsAtDeclaration`). */
    private readonly declaredAtSite = new Set<ts.VariableDeclaration>();

    /**
     * Whether a `var` binds at its declaration, as a `let` would: declared
     * once, with a value, as a statement of its own function's (or file's)
     * body, written nowhere else, and read only by code that runs after it
     * (`runsAfter`). Its hoisted `undefined` is then never observed.
     */
    private bindsAtDeclaration(declaration: ts.VariableDeclaration): boolean {
        const statement = declaration.parent.parent;
        if (
            !ts.isIdentifier(declaration.name) ||
            !declaration.initializer ||
            !ts.isVariableStatement(statement) ||
            hasExportModifier(statement)
        )
            return false;
        const container = statement.parent;
        if (
            !ts.isSourceFile(container) &&
            !(ts.isBlock(container) && ts.isFunctionLike(container.parent))
        )
            return false;
        const symbol = declaredSymbol(this.checker, declaration.name);
        return (
            symbol?.declarations?.length === 1 &&
            this.runsAfter(declaration, declaration, container, new Set())
        );
    }

    /**
     * Whether every use of `binding` within `container` reads it after
     * `at` ran: it is not written, each reference stands after `at`, and
     * a function declaration around one (hoisted, so callable earlier) is
     * itself referenced only after `at`.
     */
    private runsAfter(
        binding: ts.Declaration,
        at: ts.VariableDeclaration,
        container: ts.Node,
        seen: Set<ts.Declaration>,
    ): boolean {
        if (seen.has(binding)) return true;
        seen.add(binding);
        if (this.writesBinding(binding)) return false;
        const names = (node: ts.Node): boolean =>
            ts.isIdentifier(node) &&
            valueSymbolOf(this.checker, node)?.valueDeclaration === binding;
        for (const node of sourceFileNodes(container.getSourceFile())) {
            if (node.pos < container.pos || node.end > container.end) continue;
            if (!ts.isIdentifier(node) || !isValueReference(node)) continue;
            if (!names(node)) continue;
            if (node.getStart() < at.end) return false;
            for (let up = node.parent; up !== container; up = up.parent)
                if (
                    ts.isFunctionDeclaration(up) &&
                    (!up.name ||
                        hasExportModifier(up) ||
                        !this.runsAfter(up, at, container, seen))
                )
                    return false;
        }
        return true;
    }

    /** Function declarations are bound from the start of their scope. */
    private hoistFunctions(
        statements: readonly ts.Statement[],
        out: IrStatement[],
    ): void {
        for (const statement of statements) {
            if (
                !ts.isFunctionDeclaration(statement) ||
                !statement.body ||
                hasDeclareModifier(statement) ||
                this.browserHelpers.erasesFunction(statement)
            )
                continue;
            const fn = this.functionOf(statement);
            const key =
                statement.name &&
                declaredSymbol(this.checker, statement.name)?.valueDeclaration;
            if (!statement.name || !key || !this.functionValues.has(key))
                continue;
            const local = this.declareLocal(statement.name, statement);
            out.push({
                kind: "declare",
                local,
                initializer: this.at(statement, {
                    kind: "closure",
                    function: fn,
                }),
            });
        }
    }

    // ---- statements -------------------------------------------------------

    private statementList(
        statements: readonly ts.Statement[],
        out: IrStatement[],
        functionBody = false,
    ): void {
        if (functionBody) this.hoistVars(statements, out);
        this.hoistFunctions(statements, out);
        for (const statement of statements) this.statement(statement, out);
    }

    private block(statements: readonly ts.Statement[]): IrBlock {
        const out: IrStatement[] = [];
        this.statementList(statements, out);
        return { statements: out };
    }

    private blockOf(statement: ts.Statement): IrBlock {
        return ts.isBlock(statement)
            ? this.block(statement.statements)
            : this.block([statement]);
    }

    private statement(
        statement: ts.Statement,
        out: IrStatement[],
        label?: string,
    ): void {
        if (statement === this.loaderImport) {
            out.push({
                kind: "expression",
                value: this.constant(statement, undefined),
            });
            return;
        }
        const kept = out.length;
        refusalUnit(
            statement,
            () => this.lowerStatement(statement, out, label),
            () => {
                // Skipped, its bindings stay declared, unset, for the
                // statements after it to read.
                out.length = kept;
                if (
                    ts.isVariableStatement(statement) &&
                    isBlockScopedVariable(statement.declarationList)
                )
                    for (const declaration of statement.declarationList
                        .declarations)
                        for (const name of bindingNameIdentifiers(
                            declaration.name,
                        ))
                            out.push({
                                kind: "declare",
                                local: this.declareLocal(name, declaration),
                            });
            },
        );
    }

    private lowerStatement(
        statement: ts.Statement,
        out: IrStatement[],
        label?: string,
    ): void {
        if (ts.isBlock(statement)) {
            out.push({ kind: "block", body: this.block(statement.statements) });
        } else if (ts.isVariableStatement(statement)) {
            if (!hasDeclareModifier(statement))
                this.variables(statement.declarationList, out);
        } else if (ts.isExpressionStatement(statement)) {
            this.expressionStatement(statement.expression, out);
        } else if (ts.isIfStatement(statement)) {
            out.push({
                kind: "if",
                test: this.expression(statement.expression),
                then: this.blockOf(statement.thenStatement),
                ...(statement.elseStatement
                    ? { otherwise: this.blockOf(statement.elseStatement) }
                    : {}),
            });
        } else if (
            ts.isWhileStatement(statement) ||
            ts.isDoStatement(statement)
        ) {
            out.push({
                kind: "loop",
                test: this.expression(statement.expression),
                testAfter: ts.isDoStatement(statement),
                body: this.blockOf(statement.statement),
                ...labelled(label),
            });
        } else if (ts.isForStatement(statement)) {
            this.forStatement(statement, out, label);
        } else if (
            ts.isForOfStatement(statement) ||
            ts.isForInStatement(statement)
        ) {
            this.forEachStatement(statement, out, label);
        } else if (ts.isSwitchStatement(statement)) {
            out.push({
                kind: "switch",
                discriminant: this.expression(statement.expression),
                cases: statement.caseBlock.clauses.map((clause) => ({
                    ...(ts.isCaseClause(clause)
                        ? { test: this.expression(clause.expression) }
                        : {}),
                    body: this.block(clause.statements),
                })),
                ...labelled(label),
            });
        } else if (ts.isLabeledStatement(statement)) {
            this.labeled(statement, out);
        } else if (
            ts.isBreakStatement(statement) ||
            ts.isContinueStatement(statement)
        ) {
            out.push(this.jump(statement));
        } else if (ts.isReturnStatement(statement)) {
            out.push({
                kind: "return",
                ...(statement.expression
                    ? { value: this.expression(statement.expression) }
                    : {}),
            });
        } else if (ts.isThrowStatement(statement)) {
            out.push({
                kind: "throw",
                value: this.expression(statement.expression),
            });
        } else if (ts.isTryStatement(statement)) {
            this.tryStatement(statement, out);
        } else if (ts.isClassDeclaration(statement)) {
            if (!hasDeclareModifier(statement))
                this.classDeclaration(statement, out);
        } else if (ts.isEnumDeclaration(statement)) {
            if (!hasDeclareModifier(statement))
                this.enumDeclaration(statement, out);
        } else if (ts.isModuleDeclaration(statement)) {
            if (!hasDeclareModifier(statement))
                this.fail(statement, "a namespace");
        } else if (ts.isExportAssignment(statement)) {
            if (statement.isExportEquals)
                this.fail(statement, "a CommonJS export assignment");
            const binding = this.exportedBinding(statement);
            const existing = binding && this.locals.get(binding);
            if (existing) {
                this.locals.set(statement, existing);
            } else {
                const local = this.newLocal(
                    "default",
                    statement,
                    this.checker.getTypeAtLocation(statement.expression),
                    false,
                );
                this.locals.set(statement, local);
                out.push({
                    kind: "declare",
                    local,
                    initializer: this.expression(statement.expression),
                });
            }
        } else if (!(
            ts.isFunctionDeclaration(statement) ||
            ts.isInterfaceDeclaration(statement) ||
            ts.isTypeAliasDeclaration(statement) ||
            ts.isImportDeclaration(statement) ||
            ts.isExportDeclaration(statement) ||
            ts.isEmptyStatement(statement)
        )) {
            this.fail(statement, syntaxName(statement));
        }
    }

    private expressionStatement(
        expression: ts.Expression,
        out: IrStatement[],
    ): void {
        if (this.browserHelpers.erasesStatement(expression)) return;
        const assignment = unwrapExpression(expression);
        if (
            ts.isBinaryExpression(assignment) &&
            ts.tokenToString(assignment.operatorToken.kind) === "=" &&
            isPattern(unwrapExpression(assignment.left))
        ) {
            this.assignPattern(
                assignment.left,
                this.expression(assignment.right),
                out,
            );
            return;
        }
        // A chain of plain stores (`a.x = b.y = v`) to places it leaves
        // where they are: the value held once, then stored innermost first,
        // as the chain stores it.
        const chain = assignmentChain(expression);
        if (chain && this.chainKeepsPlaces(chain)) {
            const held = this.temporary(this.expression(chain.value), out);
            for (const target of chain.targets.reverse())
                this.assignPattern(target, this.read(held, chain.value), out);
            return;
        }
        out.push({ kind: "expression", value: this.expression(expression) });
    }

    /**
     * Whether each target of a chain of stores names the same place after
     * the value and the stores inside it ran as before them, when
     * JavaScript evaluates it: nothing its object is read through is an
     * accessor, a place one of those stores writes, or one code they run
     * may write.
     */
    private chainKeepsPlaces(
        chain: NonNullable<ReturnType<typeof assignmentChain>>,
    ): boolean {
        const accessor = (node: ts.Node): boolean =>
            ts.isPropertyAccessExpression(node) &&
            ((accessedPropertySymbol(this.checker, node)?.flags ?? 0) &
                ts.SymbolFlags.Accessor) !==
                0;
        const runsCode =
            expressionHasEffects(chain.value) ||
            someAnalysisNode(chain.value, accessor, {
                functions: "skip",
                types: "skip",
            });
        return chain.targets.every((target, index) => {
            const inner = chain.targets.slice(index + 1).map(skipParentheses);
            const written = runsCode || inner.some(accessor);
            const stays = (node: ts.Expression): boolean => {
                const read = skipParentheses(node);
                if (ts.isIdentifier(read)) {
                    const binding = valueSymbolOf(this.checker, read);
                    return (
                        !binding?.valueDeclaration ||
                        !this.writesBinding(binding.valueDeclaration) ||
                        (!written &&
                            !inner.some(
                                (store) =>
                                    ts.isIdentifier(store) &&
                                    store.text === read.text,
                            ))
                    );
                }
                if (!ts.isPropertyAccessExpression(read)) return true;
                const name = read.name.text;
                return (
                    !accessor(read) &&
                    !inner.some(
                        (store) =>
                            ts.isPropertyAccessExpression(store) &&
                            store.name.text === name,
                    ) &&
                    // The program writes a library object's member by its name.
                    (!written ||
                        (declaredIn(
                            accessedPropertySymbol(this.checker, read),
                            "babylon",
                            "dom",
                        ) &&
                            !this.writesMember(name))) &&
                    stays(read.expression)
                );
            };
            const place = skipParentheses(target);
            return (
                !ts.isPropertyAccessExpression(place) || stays(place.expression)
            );
        });
    }

    private writesOf(file: ts.SourceFile): FileWrites {
        let writes = this.fileWrites.get(file);
        if (!writes) {
            const bindings = new Set<ts.Declaration>();
            const members = new Set<string>();
            for (const node of sourceFileNodes(file))
                for (const { target } of writeSites(node)) {
                    if (ts.isPropertyAccessExpression(target))
                        members.add(target.name.text);
                    if (!ts.isIdentifier(target)) continue;
                    const binding = valueSymbolOf(this.checker, target);
                    if (binding?.valueDeclaration)
                        bindings.add(binding.valueDeclaration);
                }
            this.fileWrites.set(file, (writes = { bindings, members }));
        }
        return writes;
    }
    private readonly fileWrites = new Map<ts.SourceFile, FileWrites>();

    /** Whether the program stores to a member by the name `name`. */
    private writesMember(name: string): boolean {
        return this.program
            .getSourceFiles()
            .some(
                (file) =>
                    loweredSourceFile(file) &&
                    this.writesOf(file).members.has(name),
            );
    }

    /** Whether code of its file writes `binding` after its declaration. */
    private writesBinding(binding: ts.Declaration): boolean {
        return this.writesOf(binding.getSourceFile()).bindings.has(binding);
    }

    private variables(
        list: ts.VariableDeclarationList,
        out: IrStatement[],
    ): void {
        const scoped = isBlockScopedVariable(list);
        for (const declaration of list.declarations) {
            if (
                this.browserHelpers.erasesResult(
                    declaration,
                    (node, construct) => this.fail(node, construct),
                )
            )
                continue;
            const value = declaration.initializer
                ? (this.boundClass(declaration, out) ??
                  this.expression(declaration.initializer))
                : undefined;
            if (scoped || this.declaredAtSite.has(declaration))
                this.bindName(declaration.name, value, out, true, declaration);
            else if (value)
                this.bindName(declaration.name, value, out, false, declaration);
        }
    }

    /**
     * Bind a declared name or pattern to a value: a `declare` of a new
     * local, or an assignment of a hoisted `var`. A pattern reads each of
     * its parts off one temporary.
     */
    private bindName(
        name: ts.BindingName,
        value: IrExpression | undefined,
        out: IrStatement[],
        scoped: boolean,
        declaration: ts.Node,
    ): void {
        if (ts.isIdentifier(name)) {
            if (scoped) {
                const local = this.declareLocal(name, declaration);
                out.push({
                    kind: "declare",
                    local,
                    ...(value ? { initializer: value } : {}),
                });
            } else if (value) {
                const local = this.declareLocal(name, declaration);
                out.push({
                    kind: "expression",
                    value: this.assignLocal(local, name, value),
                });
            }
            return;
        }
        if (!value)
            this.fail(name, "a destructuring declaration without a value");
        this.bindPattern(name, value, out, scoped);
    }

    private bindPattern(
        pattern: ts.BindingPattern,
        value: IrExpression,
        out: IrStatement[],
        scoped: boolean,
    ): void {
        const source = this.patternSource(pattern, value, out);
        for (const slot of patternSlots(pattern)) {
            const part = this.slotValue(pattern, source, slot, out);
            this.bindName(slot.target, part, out, scoped, slot.element);
        }
    }

    /**
     * The local a pattern reads its elements off: `value`, or, for an
     * array pattern over a value that is not statically an array or a
     * tuple, the values its iteration yields (`iterated`). Those are
     * taken before any element binds, so a default or a nested or
     * non-local target, which would run between the iterator's steps,
     * refuses there.
     */
    private patternSource(
        pattern:
            | ts.BindingPattern
            | ts.ObjectLiteralExpression
            | ts.ArrayLiteralExpression,
        value: IrExpression,
        out: IrStatement[],
    ): IrLocal {
        if (
            !(
                ts.isArrayBindingPattern(pattern) ||
                ts.isArrayLiteralExpression(pattern)
            ) ||
            this.staticallyArray(value.type, value.node)
        )
            return this.temporary(value, out);
        for (const slot of patternSlots(pattern))
            if (slot.fallback || !ts.isIdentifier(skipParentheses(slot.target)))
                this.fail(
                    slot.element,
                    "an array pattern with a default or a nested or non-local target over a value that is not statically an array",
                );
        const elements: readonly ts.Node[] = pattern.elements;
        const rest = elements.some(
            (element) =>
                ts.isSpreadElement(element) ||
                (ts.isBindingElement(element) &&
                    element.dotDotDotToken !== undefined),
        );
        const type = this.checker.isArrayLikeType(value.type)
            ? value.type
            : this.checker.getTypeAtLocation(pattern);
        const source = this.temporary(
            this.at(
                pattern,
                {
                    kind: "iterated",
                    value,
                    count: elements.length - (rest ? 1 : 0),
                    rest,
                },
                type,
            ),
            out,
        );
        this.iteratedSources.add(source);
        return source;
    }

    /**
     * Whether a value of `type` from `node` is statically an array or a
     * tuple: its type is one, and no type assertion at `node` made it one
     * out of another type (a parsed document cast to `string[]` may be a
     * string).
     */
    private staticallyArray(type: ts.Type, node: ts.Node): boolean {
        if (
            type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) ||
            !this.checker.isArrayLikeType(type)
        )
            return false;
        const unwrapped = skipParentheses(node);
        return isTypeAssertion(unwrapped)
            ? this.staticallyArray(
                  this.checker.getTypeAtLocation(unwrapped.expression),
                  unwrapped.expression,
              )
            : true;
    }

    /** Assign a destructuring assignment's target (`[a, b] = [b, a]`). */
    private assignPattern(
        target: ts.Expression,
        value: IrExpression,
        out: IrStatement[],
    ): void {
        const pattern = unwrapExpression(target);
        if (!isPattern(pattern)) {
            out.push({
                kind: "expression",
                value: this.at(target, {
                    kind: "assign",
                    target: this.place(target),
                    value,
                }),
            });
            return;
        }
        const source = this.patternSource(pattern, value, out);
        for (const slot of patternSlots(pattern))
            this.assignPattern(
                slot.target,
                this.slotValue(pattern, source, slot, out),
                out,
            );
    }

    /** What one pattern element reads off its source, its default applied. */
    private slotValue(
        pattern: ts.Node,
        source: IrLocal,
        slot: PatternSlot,
        out: IrStatement[],
    ): IrExpression {
        const object = this.read(source, slot.element);
        const read = slot.read;
        const array =
            ts.isArrayBindingPattern(pattern) ||
            ts.isArrayLiteralExpression(pattern);
        const iterated = this.iteratedSources.has(source);
        if (array && !iterated && !this.checker.isArrayLikeType(source.type))
            this.fail(
                pattern,
                "array destructuring of a value that is no array",
            );
        let part: IrExpression;
        if (read.kind === "rest") {
            if (!read.excluded)
                this.fail(
                    slot.element,
                    "an object rest after a key only the run time knows",
                );
            const type = this.checker.getTypeAtLocation(slot.element);
            part = this.at(
                slot.element,
                {
                    kind: "object-members",
                    layout: addLiteralLayout(
                        this.layouts,
                        slot.element,
                        typeFields(this.checker, type),
                    ),
                    members: [
                        {
                            kind: "rest",
                            value: object,
                            excluded: read.excluded,
                        },
                    ],
                },
                type,
            );
        } else if (read.kind === "rest-from")
            part = this.at(slot.element, {
                kind: "call",
                callee: {
                    kind: "intrinsic",
                    name: "Array.prototype.slice",
                    receiver: object,
                    optional: false,
                },
                arguments: [
                    {
                        value: this.constant(slot.element, read.index),
                        spread: false,
                    },
                ],
                optional: false,
            });
        else if (read.key === undefined)
            this.fail(
                slot.element,
                "a destructuring element with a computed key",
            );
        else {
            // The member as read, before a default replaces an undefined one.
            const member = this.checker.getPropertyOfType(
                source.type,
                read.key,
            );
            const indexType =
                !member && !iterated && !array
                    ? this.checker.getIndexTypeOfType(
                          this.checker.getNonNullableType(source.type),
                          ts.IndexKind.String,
                      )
                    : undefined;
            const type = member
                ? this.checker.getTypeOfSymbol(member)
                : iterated
                  ? this.checker.getTypeAtLocation(slot.element)
                  : array
                    ? arrayElementType(this.checker, source.type)
                    : indexType;
            if (!type)
                this.fail(
                    slot.element,
                    "a destructured member its value's type does not name",
                    read.key,
                );
            if (!array)
                this.refuseHeldStatic(slot.element, source.type, read.key);
            part = array
                ? this.at(
                      slot.element,
                      {
                          kind: "element",
                          object,
                          index: this.constant(slot.element, Number(read.key)),
                          optional: false,
                      },
                      type,
                  )
                : this.at(
                      slot.element,
                      {
                          kind: "property",
                          object,
                          name: read.key,
                          optional: false,
                      },
                      type,
                  );
        }
        if (!slot.fallback) return part;
        const held = this.temporary(part, out);
        const given = this.read(held, slot.element);
        return this.at(slot.element, {
            kind: "conditional",
            test: this.at(
                slot.element,
                {
                    kind: "binary",
                    operator: "===",
                    left: this.read(held, slot.element),
                    right: this.constant(slot.element, undefined),
                },
                this.checker.getBooleanType(),
            ),
            then: this.expression(slot.fallback),
            // Tested: no longer the undefined its type still names.
            otherwise:
                absentOf(given.type) === "undefined"
                    ? {
                          ...given,
                          type: this.checker.getNonNullableType(given.type),
                      }
                    : given,
        });
    }

    /**
     * A break or continue, as written; one to a `for` lowered per iteration
     * (`perIterationFor`) jumps to its loop's or its body's label.
     */
    private jump(
        statement: ts.BreakStatement | ts.ContinueStatement,
    ): IrStatement {
        const binding = jumpBinding(statement);
        const target =
            binding && ts.isLabeledStatement(binding)
                ? labeledBody(binding)
                : binding;
        const rewrite = target && this.jumpRewrites.get(target);
        if (rewrite)
            return {
                kind: "break",
                label: ts.isBreakStatement(statement)
                    ? rewrite.loop
                    : rewrite.body,
            };
        return {
            kind: ts.isBreakStatement(statement) ? "break" : "continue",
            ...labelled(statement.label?.text),
        };
    }

    private forStatement(
        statement: ts.ForStatement,
        out: IrStatement[],
        label?: string,
    ): void {
        if (this.perIterationFor(statement, out, label)) return;
        const head: IrStatement[] = [];
        const initializer = statement.initializer;
        if (initializer && ts.isVariableDeclarationList(initializer)) {
            const before = this.current.ir.locals.length;
            this.variables(initializer, head);
            if (isBlockScopedVariable(initializer))
                for (const local of this.current.ir.locals.slice(before))
                    this.loopHeadLocals.push({ local, node: initializer });
        } else if (initializer) {
            this.expressionStatement(initializer, head);
        }
        const loop: IrStatement = {
            kind: "loop",
            ...(statement.condition
                ? { test: this.expression(statement.condition) }
                : {}),
            testAfter: false,
            ...(statement.incrementor
                ? { update: this.expression(statement.incrementor) }
                : {}),
            body: this.blockOf(statement.statement),
            ...labelled(label),
        };
        if (head.length === 0) out.push(loop);
        else out.push({ kind: "block", body: { statements: [...head, loop] } });
    }

    /**
     * `for (let i = …; test; update) body` whose `let` bindings a closure in
     * its test, update or body captures: each iteration has bindings of its
     * own, copied from the previous one's before the update runs. Lowered
     * as a loop declaring fresh locals from carried ones:
     *
     *     declare i_carried = init; declare first = true
     *     loop L { declare i = i_carried
     *              if first { first = false } else { update }
     *              if !test { break L }
     *              labeled L_body: { body }   (continue → break L_body)
     *              i_carried = i }
     *
     * False, lowering nothing, for any other `for`.
     */
    private perIterationFor(
        statement: ts.ForStatement,
        out: IrStatement[],
        label: string | undefined,
    ): boolean {
        const list = statement.initializer;
        if (
            !list ||
            !ts.isVariableDeclarationList(list) ||
            variableKind(list) !== "let" ||
            !list.declarations.every((declaration) =>
                ts.isIdentifier(declaration.name),
            )
        )
            return false;
        const keys = new Set(
            list.declarations.map(
                (declaration) =>
                    declaredSymbol(this.checker, declaration.name)
                        ?.valueDeclaration,
            ),
        );
        const captured = [
            statement.condition,
            statement.incrementor,
            statement.statement,
        ].some(
            (part) =>
                part !== undefined &&
                someAnalysisNode(
                    part,
                    (node) =>
                        ts.isFunctionLike(node) &&
                        someAnalysisNode(
                            node,
                            (inner) =>
                                ts.isIdentifier(inner) &&
                                keys.has(
                                    valueSymbolOf(this.checker, inner)
                                        ?.valueDeclaration,
                                ),
                        ),
                ),
        );
        if (!captured) return false;
        const node = list;
        const head: IrStatement[] = [];
        const carriedLocals: { key: ts.Node; carried: IrLocal }[] = [];
        for (const declaration of list.declarations) {
            const name = declaration.name;
            const key =
                ts.isIdentifier(name) &&
                declaredSymbol(this.checker, name)?.valueDeclaration;
            if (!ts.isIdentifier(name) || !key)
                this.fail(name, "a declaration the checker binds no symbol to");
            const type = this.checker.getTypeAtLocation(name);
            // The head's initializers read the carried bindings.
            const carried = this.newLocal(
                name.text,
                declaration,
                type,
                false,
                key,
            );
            head.push({
                kind: "declare",
                local: carried,
                ...(declaration.initializer
                    ? { initializer: this.expression(declaration.initializer) }
                    : {}),
            });
            carriedLocals.push({ key, carried });
        }
        // From here on, closures included, the source's bindings are the fresh ones.
        const pairs = carriedLocals.map(({ key, carried }) => ({
            carried,
            fresh: this.newLocal(
                carried.name,
                carried.declaration,
                carried.type,
                false,
                key,
            ),
        }));
        const first = this.newLocal(
            "first",
            node,
            this.checker.getBooleanType(),
        );
        head.push({
            kind: "declare",
            local: first,
            initializer: this.constant(node, true),
        });
        const loopLabel = label ?? `for_${this.nextLabel++}`;
        const bodyLabel = `for_body_${this.nextLabel++}`;
        this.jumpRewrites.set(statement, { loop: loopLabel, body: bodyLabel });
        const body: IrStatement[] = pairs.map(({ carried, fresh }) => ({
            kind: "declare",
            local: fresh,
            initializer: this.read(carried, node),
        }));
        if (statement.incrementor)
            body.push({
                kind: "if",
                test: this.read(first, node),
                then: {
                    statements: [
                        {
                            kind: "expression",
                            value: this.assignLocal(
                                first,
                                node,
                                this.constant(node, false),
                            ),
                        },
                    ],
                },
                otherwise: {
                    statements: [
                        {
                            kind: "expression",
                            value: this.expression(statement.incrementor),
                        },
                    ],
                },
            });
        if (statement.condition)
            body.push({
                kind: "if",
                test: this.at(statement.condition, {
                    kind: "unary",
                    operator: "!",
                    operand: this.expression(statement.condition),
                }),
                then: { statements: [{ kind: "break", label: loopLabel }] },
            });
        body.push({
            kind: "labeled",
            label: bodyLabel,
            body: this.blockOf(statement.statement),
        });
        for (const { carried, fresh } of pairs)
            body.push({
                kind: "expression",
                value: this.assignLocal(carried, node, this.read(fresh, node)),
            });
        out.push({
            kind: "block",
            body: {
                statements: [
                    ...head,
                    {
                        kind: "loop",
                        testAfter: false,
                        body: { statements: body },
                        label: loopLabel,
                    },
                ],
            },
        });
        return true;
    }

    private forEachStatement(
        statement: ts.ForOfStatement | ts.ForInStatement,
        out: IrStatement[],
        label?: string,
    ): void {
        const collection = this.expression(statement.expression);
        const head = statement.initializer;
        const prologue: IrStatement[] = [];
        let local: IrLocal;
        const single = ts.isVariableDeclarationList(head)
            ? head.declarations[0]
            : undefined;
        if (
            single &&
            ts.isVariableDeclarationList(head) &&
            isBlockScopedVariable(head) &&
            ts.isIdentifier(single.name)
        ) {
            local = this.declareLocal(single.name, single);
        } else {
            local = this.newLocal(
                "element",
                head,
                this.checker.getTypeAtLocation(single ? single.name : head),
            );
            const element = this.read(local, head);
            if (single && ts.isVariableDeclarationList(head))
                this.bindName(
                    single.name,
                    element,
                    prologue,
                    isBlockScopedVariable(head),
                    single,
                );
            else if (!ts.isVariableDeclarationList(head))
                this.assignPattern(head, element, prologue);
            else this.fail(head, "a loop head without a binding");
        }
        const body = this.blockOf(statement.statement);
        const loop: IrStatement = ts.isForOfStatement(statement)
            ? {
                  kind: "for-of",
                  local,
                  iterable: collection,
                  await: isSuspensionPoint(statement),
                  body: { statements: [...prologue, ...body.statements] },
                  ...labelled(label),
              }
            : {
                  kind: "for-in",
                  local,
                  object: collection,
                  body: { statements: [...prologue, ...body.statements] },
                  ...labelled(label),
              };
        out.push(loop);
    }

    private labeled(statement: ts.LabeledStatement, out: IrStatement[]): void {
        const label = statement.label.text;
        const body = statement.statement;
        if (ts.isLabeledStatement(body))
            this.fail(body, "a statement with two labels");
        if (ts.isIterationStatement(body, false) || ts.isSwitchStatement(body))
            this.statement(body, out, label);
        else out.push({ kind: "labeled", label, body: this.blockOf(body) });
    }

    private tryStatement(statement: ts.TryStatement, out: IrStatement[]): void {
        const clause = statement.catchClause;
        const binding = clause?.variableDeclaration;
        if (binding && !ts.isIdentifier(binding.name))
            this.fail(binding, "a destructured catch binding");
        out.push({
            kind: "try",
            body: this.block(statement.tryBlock.statements),
            ...(binding && ts.isIdentifier(binding.name)
                ? { catchLocal: this.declareLocal(binding.name, binding) }
                : {}),
            ...(clause ? { handler: this.block(clause.block.statements) } : {}),
            ...(statement.finallyBlock
                ? { finalizer: this.block(statement.finallyBlock.statements) }
                : {}),
        });
    }

    // ---- classes ----------------------------------------------------------

    /**
     * `const C = class { … }`: the class declared where the binding is,
     * the binding holding it (its name the class's when it has none).
     */
    private boundClass(
        declaration: ts.VariableDeclaration,
        out: IrStatement[],
    ): IrExpression | undefined {
        const initializer = declaration.initializer;
        const literal = initializer && unwrapExpression(initializer);
        if (
            !initializer ||
            !literal ||
            !ts.isClassExpression(literal) ||
            !ts.isIdentifier(declaration.name) ||
            variableKind(declaration) !== "const"
        )
            return undefined;
        const irClass = this.classDeclaration(
            literal,
            out,
            literal.name?.text ?? declaration.name.text,
        );
        return this.at(initializer, { kind: "class", class: irClass });
    }

    private classDeclaration(
        declaration: ts.ClassLikeDeclaration,
        out: IrStatement[],
        name = declaration.name?.text ?? "default",
    ): IrClass {
        const heritage = classBaseExpression(declaration);
        const libraryBase =
            heritage && libraryGlobal(this.checker, heritage.expression);
        const base =
            heritage && libraryBase === undefined
                ? this.baseClass(heritage)
                : undefined;
        const fields: IrField[] = base ? [...base.layout.fields] : [];
        const addField = (
            key: ts.PropertyName | ts.BindingName,
            node: ts.Node,
        ): void => {
            const fieldName = this.memberName(key, node);
            if (!fields.some((field) => field.name === fieldName))
                fields.push({
                    name: fieldName,
                    type: this.checker.getTypeAtLocation(node),
                });
        };
        const constructor = declaration.members.find(
            (member): member is ts.ConstructorDeclaration =>
                ts.isConstructorDeclaration(member) &&
                member.body !== undefined,
        );
        const instanceFields = declaration.members.filter(
            (member): member is ts.PropertyDeclaration =>
                ts.isPropertyDeclaration(member) &&
                !isStaticMember(member) &&
                !hasDeclareModifier(member),
        );
        const parameterFields = (constructor?.parameters ?? []).filter(
            (parameter) =>
                ts.isParameterPropertyDeclaration(parameter, parameter.parent),
        );
        // A parameter's field is defined before the declared ones. A private
        // field is no property: the layout holds the public ones.
        for (const parameter of parameterFields)
            addField(parameter.name, parameter);
        for (const field of instanceFields)
            if (!ts.isPrivateIdentifier(field.name))
                addField(field.name, field);
        const layout: Mutable<IrLayout> = {
            id: this.layouts.length,
            site: declaration,
            kind: "class",
            fields,
        };
        this.layouts.push(layout);
        const methods = new Map<string, IrFunction>();
        const keyedMethods: IrKeyedMethod[] = [];
        const accessors = new Map<string, Mutable<IrAccessor>>();
        const statics = new Map<string, IrLocal>();
        const irClass: Mutable<IrClass> = {
            id: this.classes.length,
            name,
            declaration,
            ...(base ? { base } : {}),
            ...(libraryBase ? { libraryBase } : {}),
            layout,
            methods,
            accessors,
            statics,
            privates: [],
            keyedMethods,
        };
        layout.class = irClass;
        this.classes.push(irClass);
        this.classesByDeclaration.set(declaration, irClass);
        irClass.privates = this.privateNames(declaration, irClass);
        const staticMethods = new Map<string, IrFunction>();
        this.staticMethods.set(irClass, staticMethods);
        irClass.construct = this.constructorOf(
            declaration,
            irClass,
            constructor,
            instanceFields,
            parameterFields,
        );
        for (const member of declaration.members) {
            if (
                ts.isClassElement(member) &&
                member.name &&
                ts.isPrivateIdentifier(member.name)
            )
                continue;
            if (ts.isMethodDeclaration(member)) {
                if (!member.body) continue;
                // A key only the run time knows is computed where the class is declared.
                if (
                    ts.isComputedPropertyName(member.name) &&
                    this.literalKey(member.name) === undefined
                ) {
                    const value = this.expression(member.name.expression);
                    const local = this.newLocal("key", member.name, value.type);
                    out.push({ kind: "declare", local, initializer: value });
                    const isStatic = isStaticMember(member);
                    keyedMethods.push({
                        key: local,
                        function: this.functionOf(
                            member,
                            isStatic ? undefined : irClass,
                        ),
                        static: isStatic,
                    });
                    continue;
                }
                const key = this.memberName(member.name, member);
                if (!isStaticMember(member)) {
                    methods.set(key, this.functionOf(member, irClass));
                    continue;
                }
                // A static method is a static binding holding its function, set when the class is.
                const fn = this.functionOf(member);
                staticMethods.set(key, fn);
                const local = this.newLocal(
                    `${name}.${key}`,
                    member,
                    this.checker.getTypeAtLocation(member),
                );
                statics.set(key, local);
                out.push({
                    kind: "declare",
                    local,
                    initializer: this.at(member, {
                        kind: "closure",
                        function: fn,
                    }),
                });
            } else if (
                ts.isGetAccessorDeclaration(member) ||
                ts.isSetAccessorDeclaration(member)
            ) {
                if (isStaticMember(member))
                    this.fail(member, "a static class accessor");
                if (!member.body) continue;
                const key = this.memberName(member.name, member);
                const accessor = accessors.get(key) ?? {};
                accessor[ts.isGetAccessorDeclaration(member) ? "get" : "set"] =
                    this.functionOf(member, irClass);
                accessors.set(key, accessor);
            }
        }
        // Static fields and blocks run in declaration order, `this` the class.
        for (const member of declaration.members) {
            if (ts.isClassStaticBlockDeclaration(member)) {
                const statements: IrStatement[] = [];
                this.statementList(member.body.statements, statements, true);
                out.push({ kind: "block", body: { statements } });
                continue;
            }
            if (
                !ts.isPropertyDeclaration(member) ||
                !isStaticMember(member) ||
                hasDeclareModifier(member)
            )
                continue;
            if (ts.isPrivateIdentifier(member.name)) {
                out.push({
                    kind: "expression",
                    value: this.storePrivate(
                        member,
                        this.at(
                            member,
                            { kind: "class", class: irClass },
                            this.checker.getTypeAtLocation(irClass.declaration),
                        ),
                        member.name,
                    ),
                });
                continue;
            }
            const key = this.memberName(member.name, member);
            const local = this.newLocal(
                `${name}.${key}`,
                member,
                this.checker.getTypeAtLocation(member),
            );
            statics.set(key, local);
            const initializer = member.initializer;
            out.push({
                kind: "declare",
                local,
                ...(initializer
                    ? refusalUnit(
                          member,
                          () => ({ initializer: this.expression(initializer) }),
                          () => ({}),
                      )
                    : {}),
            });
        }
        return irClass;
    }

    /**
     * A class's private names, in declaration order: a getter and a setter
     * of one name are one accessor, a static and an instance name two.
     */
    private privateNames(
        declaration: ts.ClassLikeDeclaration,
        irClass: IrClass,
    ): IrPrivateName[] {
        const names: Mutable<IrPrivateName>[] = [];
        for (const member of declaration.members) {
            if (
                !(
                    ts.isPropertyDeclaration(member) ||
                    ts.isMethodDeclaration(member) ||
                    ts.isGetAccessorDeclaration(member) ||
                    ts.isSetAccessorDeclaration(member)
                ) ||
                !ts.isPrivateIdentifier(member.name) ||
                hasDeclareModifier(member)
            )
                continue;
            const isStatic = isStaticMember(member);
            const owner = isStatic ? undefined : irClass;
            const text = member.name.text;
            let name = names.find(
                (known) => known.name === text && known.static === isStatic,
            );
            if (!name) {
                name = {
                    class: irClass,
                    name: text,
                    static: isStatic,
                    member: { kind: "field" },
                };
                names.push(name);
            }
            this.privatesByDeclaration.set(member, name);
            if (ts.isMethodDeclaration(member)) {
                if (!member.body) continue;
                name.member = {
                    kind: "method",
                    function: this.functionOf(member, owner),
                };
            } else if (!ts.isPropertyDeclaration(member)) {
                if (!member.body) continue;
                const accessor: Mutable<IrAccessor> =
                    name.member.kind === "accessor" ? { ...name.member } : {};
                accessor[ts.isGetAccessorDeclaration(member) ? "get" : "set"] =
                    this.functionOf(member, owner);
                name.member = { kind: "accessor", ...accessor };
            }
        }
        return names;
    }

    /** The private name an identifier (`#x`) names: its declaring class's. */
    private privateName(identifier: ts.PrivateIdentifier): IrPrivateName {
        const declarations =
            declaredSymbol(this.checker, identifier)?.declarations ?? [];
        for (const declaration of declarations) {
            const name = this.privatesByDeclaration.get(declaration);
            if (name) return name;
        }
        return this.fail(
            identifier,
            "a private name of a class the frontend has not declared",
            identifier.text,
        );
    }

    /** `object.#x = value` (a field's initializer, where its class defines it). */
    private storePrivate(
        node: ts.PropertyDeclaration,
        object: IrExpression,
        identifier: ts.PrivateIdentifier,
    ): IrExpression {
        return this.at(node, {
            kind: "assign",
            target: {
                kind: "private",
                object,
                name: this.privateName(identifier),
            },
            value: node.initializer
                ? this.expression(node.initializer)
                : this.constant(node, undefined),
        });
    }

    private memberName(
        name: ts.PropertyName | ts.BindingName,
        member: ts.Node,
    ): string {
        const key =
            ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)
                ? undefined
                : this.literalKey(name);
        if (key === undefined)
            this.fail(member, "a class member with a computed name");
        return key;
    }

    /**
     * The key a member name declares where the checker fixes it: as
     * written, or a computed key's string or number literal type
     * (`[KEY]` with `const KEY = "a"`) whose expression runs nothing. A
     * symbol key or one only the run time knows is none.
     */
    private literalKey(name: ts.PropertyName): string | undefined {
        if (!ts.isComputedPropertyName(name)) return propertyKey(name);
        return symbolPropertyKey(this.checker, name.expression) === undefined &&
            !expressionHasEffects(name.expression)
            ? staticPropertyKey(this.checker, name)
            : undefined;
    }

    /** The field a member of an object literal sets where the checker fixes it: a key's, or `Symbol.iterator`'s. */
    private memberField(name: ts.PropertyName): string | undefined {
        const symbol =
            ts.isComputedPropertyName(name) &&
            symbolPropertyKey(this.checker, name.expression);
        return symbol && fieldNameOf(symbol) === ITERATOR_FIELD
            ? ITERATOR_FIELD
            : this.literalKey(name);
    }

    /**
     * A (non-`const`) enum: a local holding its object, each member's
     * name keying its value and each numeric value keying its name back.
     * A `const` enum has no object; every member read folds to its value.
     */
    private enumDeclaration(
        declaration: ts.EnumDeclaration,
        out: IrStatement[],
    ): void {
        const computed = computedEnumMember(this.checker, declaration);
        if (computed)
            this.fail(computed, "an enum member whose value is no constant");
        if (
            (declaration.modifiers ?? []).some(
                (modifier) => modifier.kind === ts.SyntaxKind.ConstKeyword,
            )
        )
            return;
        const symbol = declaredSymbol(this.checker, declaration.name);
        if (
            (symbol?.declarations ?? []).filter(ts.isEnumDeclaration).length > 1
        )
            this.fail(declaration, "an enum declared in several parts");
        const fields: IrField[] = [];
        const values: IrExpression[] = [];
        const set = (
            name: string,
            type: ts.Type,
            value: IrExpression,
        ): void => {
            const index = fields.findIndex((field) => field.name === name);
            if (index >= 0) values[index] = value;
            else {
                fields.push({ name, type });
                values.push(value);
            }
        };
        for (const member of declaration.members) {
            const name = propertyKey(member.name);
            const type = this.checker.getTypeAtLocation(member);
            if (
                name === undefined ||
                !(type.isNumberLiteral() || type.isStringLiteral())
            )
                this.fail(member, "an enum member whose value is no constant");
            set(name, type, this.constant(member, type.value));
            if (type.isNumberLiteral())
                set(
                    String(type.value),
                    this.checker.getStringType(),
                    this.constant(member, name),
                );
        }
        // The enum object's type (`typeof E`), not its members' (`E`).
        const type = symbol && this.checker.getTypeOfSymbol(symbol);
        if (!symbol?.valueDeclaration || !type)
            this.fail(declaration, "an enum the checker binds no symbol to");
        const local = this.newLocal(
            declaration.name.text,
            declaration,
            type,
            false,
            symbol.valueDeclaration,
        );
        out.push({
            kind: "declare",
            local,
            initializer: this.at(
                declaration,
                {
                    kind: "object",
                    layout: addLiteralLayout(this.layouts, declaration, fields),
                    fields: values,
                },
                type,
            ),
        });
    }

    private baseClass(heritage: ts.ExpressionWithTypeArguments): IrClass {
        const declaration = ts.isIdentifier(heritage.expression)
            ? resolvedSymbol(this.checker, heritage.expression)
                  ?.valueDeclaration
            : undefined;
        const base = declaration && this.classesByDeclaration.get(declaration);
        if (!base)
            this.fail(
                heritage,
                "a class extending what is neither a program class declared before it nor a library class",
                heritage.expression.getText(),
            );
        return base;
    }

    /**
     * A class's construction: its parameters, then (after `super(...)` in a
     * derived class) its instance fields' initializers and parameter
     * properties in declaration order, then the rest of its body.
     */
    private constructorOf(
        declaration: ts.ClassLikeDeclaration,
        irClass: IrClass,
        constructor: ts.ConstructorDeclaration | undefined,
        instanceFields: readonly ts.PropertyDeclaration[],
        parameterFields: readonly ts.ParameterDeclaration[],
    ): IrFunction {
        const site = constructor ?? declaration;
        const signature = constructor
            ? this.checker.getSignatureFromDeclaration(constructor)
            : undefined;
        const ir = this.shell(`${irClass.name}.constructor`, site, {
            returnType: signature
                ? this.checker.getReturnTypeOfSignature(signature)
                : // A class expression's type is its constructor's; a declaration's its instance's.
                  (this.checker
                      .getTypeAtLocation(declaration)
                      .getConstructSignatures()[0]
                      ?.getReturnType() ??
                  this.checker.getTypeAtLocation(declaration)),
            async: false,
            generator: false,
            owner: irClass,
        });
        const parent = this.current;
        parent.pending.push(() => {
            const state = this.state(ir, parent);
            this.thisStates.set(site, state);
            this.loweredConstructors.add(ir);
            for (const field of instanceFields)
                this.thisStates.set(field, state);
            this.within(state, site, () => {
                const out = ir.body.statements;
                const initialize = (): void => {
                    for (const field of instanceFields)
                        refusalUnit(
                            field,
                            () => {
                                out.push({
                                    kind: "expression",
                                    value: ts.isPrivateIdentifier(field.name)
                                        ? this.storePrivate(
                                              field,
                                              this.initializerThis(field),
                                              field.name,
                                          )
                                        : this.storeThis(
                                              field,
                                              this.memberName(
                                                  field.name,
                                                  field,
                                              ),
                                              field.initializer
                                                  ? this.expression(
                                                        field.initializer,
                                                    )
                                                  : this.constant(
                                                        field,
                                                        undefined,
                                                    ),
                                          ),
                                });
                            },
                            () => undefined,
                        );
                    for (const parameter of parameterFields)
                        if (ts.isIdentifier(parameter.name))
                            out.push({
                                kind: "expression",
                                value: this.storeThis(
                                    parameter,
                                    parameter.name.text,
                                    this.read(
                                        this.declareLocal(
                                            parameter.name,
                                            parameter,
                                            true,
                                        ),
                                        parameter,
                                    ),
                                ),
                            });
                };
                if (!constructor) {
                    const superCallee = this.superConstructor(irClass);
                    if (superCallee) {
                        // `constructor(...args) { super(...args); }`, with the
                        // base constructor's own parameters: it observes no
                        // argument past them.
                        for (const forwarded of this.baseParameters(
                            irClass,
                            declaration,
                        ))
                            ir.parameters.push({
                                local: this.newLocal(
                                    forwarded.name,
                                    declaration,
                                    forwarded.type,
                                    true,
                                ),
                                rest: forwarded.rest,
                            });
                        out.push({
                            kind: "expression",
                            value: this.at(declaration, {
                                kind: "call",
                                callee: superCallee,
                                arguments: ir.parameters.map((parameter) => ({
                                    value: this.read(
                                        parameter.local,
                                        declaration,
                                    ),
                                    spread: parameter.rest,
                                })),
                                optional: false,
                            }),
                        });
                    }
                    state.thisAt = out.length;
                    initialize();
                    return;
                }
                this.parameters(constructor, ir, out);
                const body = constructor.body!.statements;
                this.hoistVars(body, out);
                this.hoistFunctions(body, out);
                if (!this.superConstructor(irClass)) {
                    state.thisAt = out.length;
                    initialize();
                    for (const statement of body)
                        this.statement(statement, out);
                    return;
                }
                const superIndex = body.findIndex(
                    (statement) =>
                        ts.isExpressionStatement(statement) &&
                        ts.isCallExpression(statement.expression) &&
                        statement.expression.expression.kind ===
                            ts.SyntaxKind.SuperKeyword,
                );
                if (superIndex < 0)
                    this.fail(
                        constructor,
                        "a derived constructor whose `super(...)` call is no statement of its body",
                    );
                body.forEach((statement, index) => {
                    this.statement(statement, out);
                    if (index === superIndex) {
                        state.thisAt = out.length;
                        initialize();
                    }
                });
            });
            // The fields' first values the constructor stores over.
            for (const store of overwrittenDefinitions(
                ir.body.statements.slice(state.thisAt),
                irClass,
            ))
                (store as Mutable<typeof store>).overwritten = true;
            this.finish(state);
        });
        return ir;
    }

    private storeThis(
        node: ts.Node,
        name: string,
        value: IrExpression,
    ): IrExpression {
        const target: IrPlace = {
            kind: "property",
            object: this.initializerThis(node),
            name,
        };
        // A store's value is what it stores: a field defined without an
        // initializer stores undefined, whatever type the field declares.
        return this.at(node, { kind: "assign", target, value }, value.type);
    }

    /**
     * The receiver a field's definition stores to: the class's instance,
     * whatever value `node` (a field, its initializer, a parameter
     * property) has.
     */
    private initializerThis(node: ts.Node): IrExpression {
        return this.at(
            node,
            { kind: "this" },
            this.checker.getTypeAtLocation(
                ts.findAncestor(node, ts.isClassLike) ?? node,
            ),
        );
    }

    /** The class a static initializer's or static block's `this` (or `super`) is, if it is in one. */
    private staticThisClass(node: ts.Node): IrClass | undefined {
        const member = thisMember(node);
        if (
            !member ||
            !ts.isClassLike(member.parent) ||
            !(
                ts.isClassStaticBlockDeclaration(member) ||
                (ts.isPropertyDeclaration(member) && isStaticMember(member))
            )
        )
            return undefined;
        const irClass = this.classesByDeclaration.get(member.parent);
        if (!irClass) this.fail(node, "a class used before its declaration");
        return irClass;
    }

    /** The program class an expression names (`Point` in `Point.origin`), if it names one. */
    private namedClass(expression: ts.Expression): IrClass | undefined {
        const node = unwrapExpression(expression);
        if (node.kind === ts.SyntaxKind.ThisKeyword)
            return this.staticThisClass(node);
        if (!ts.isIdentifier(node)) return undefined;
        const declaration = resolvedSymbol(
            this.checker,
            node,
        )?.valueDeclaration;
        // `const C = class { … }` names its class too.
        const initializer =
            declaration &&
            ts.isVariableDeclaration(declaration) &&
            variableKind(declaration) === "const" &&
            declaration.initializer
                ? unwrapExpression(declaration.initializer)
                : undefined;
        const site =
            initializer && ts.isClassExpression(initializer)
                ? initializer
                : declaration;
        if (!site || !ts.isClassLike(site)) return undefined;
        const irClass = this.classesByDeclaration.get(site);
        if (!irClass)
            this.fail(node, "a class used before its declaration", node.text);
        return irClass;
    }

    private staticMember(
        irClass: IrClass,
        name: string,
    ): { local: IrLocal; method?: IrFunction; owner: IrClass } | undefined {
        for (
            let owner: IrClass | undefined = irClass;
            owner;
            owner = owner.base
        ) {
            const local = owner.statics.get(name);
            const method = this.staticMethods.get(owner)?.get(name);
            if (local) return { local, ...(method ? { method } : {}), owner };
        }
        return undefined;
    }

    /**
     * The class of the static method whose own `this` an expression is:
     * the class the method is called on, or one extending it. A method
     * that types its `this` says it is called on another object.
     */
    private staticMethodClass(expression: ts.Expression): IrClass | undefined {
        const node = unwrapExpression(expression);
        const member =
            node.kind === ts.SyntaxKind.ThisKeyword
                ? thisMember(node)
                : undefined;
        return member &&
            ts.isMethodDeclaration(member) &&
            isStaticMember(member) &&
            !typesOwnThis(member)
            ? this.classesByDeclaration.get(member.parent)
            : undefined;
    }

    /** Whether a class extending `declaration` satisfies `test`. */
    private someExtension(
        declaration: ts.Node,
        test: (extension: ts.ClassLikeDeclaration) => boolean,
    ): boolean {
        return (this.extensions.get(declaration) ?? []).some(
            (extension) =>
                test(extension) || this.someExtension(extension, test),
        );
    }

    /**
     * The static `node` reads or stores by a class's name, or by the `this`
     * of a class's static method: a binding of the class that declares it.
     * An own static a class extending it has, or a store would give it, has
     * no binding: refused.
     */
    private staticAccess(
        node: MemberAccess,
        name: string,
        stores: boolean,
    ): ReturnType<Frontend["staticMember"]> {
        const named = this.namedClass(node.expression);
        const running = named
            ? undefined
            : this.staticMethodClass(node.expression);
        const irClass = named ?? running;
        const found = irClass && this.staticMember(irClass, name);
        if (!irClass || !found) {
            if (!irClass)
                this.refuseHeldStatic(
                    node,
                    this.checker.getTypeAtLocation(node.expression),
                    name,
                );
            return undefined;
        }
        if (stores && found.method)
            this.fail(node, "an assignment to a static method");
        if (
            stores &&
            (found.owner !== irClass ||
                (running &&
                    this.someExtension(irClass.declaration, () => true)))
        )
            this.fail(
                node,
                "a write of an inherited static through a subclass",
                name,
            );
        if (
            running &&
            this.someExtension(irClass.declaration, (extension) =>
                extension.members.some(
                    (member) =>
                        isStaticMember(member) &&
                        member.name !== undefined &&
                        !ts.isPrivateIdentifier(member.name) &&
                        this.memberName(member.name, member) === name,
                ),
            )
        )
            this.fail(
                node,
                "a static read through `this` that a subclass redefines",
                name,
            );
        return found;
    }

    /** Refuses the static field `name` of a program class held in a value of `type`: its binding is the class's name's alone. */
    private refuseHeldStatic(node: ts.Node, type: ts.Type, name: string): void {
        const declaration = this.checker.getPropertyOfType(
            this.checker.getNonNullableType(type),
            name,
        )?.valueDeclaration;
        if (
            declaration &&
            ts.isPropertyDeclaration(declaration) &&
            isStaticMember(declaration) &&
            loweredSourceFile(declaration.getSourceFile())
        )
            this.fail(node, "a static field of a class held as a value", name);
    }

    /** Whether `node`, a class's static method read as a value, is called or bound on the class itself (`C.m.bind(C)`). */
    private forwardedOnClass(node: MemberAccess, irClass: IrClass): boolean {
        const outer = outermostWrapper(node);
        const call = isMemberAccess(outer.parent) && directCallOf(outer.parent);
        const receiver =
            call && forwardedCallShape(this.checker, call) && call.arguments[0];
        return (
            receiver !== undefined &&
            receiver !== false &&
            this.namedClass(receiver) === irClass
        );
    }

    // ---- expressions ------------------------------------------------------

    private at(
        node: ts.Node,
        body: DistributiveOmit<IrExpression, "node" | "type">,
        type: ts.Type = this.typeOf(node),
    ): IrExpression {
        return { node, type, ...body };
    }

    /**
     * The type of the value `node` gives: the checker's, with what that does
     * not foresee where what takes the value asks for no type without it.
     */
    private typeOf(node: ts.Node): ts.Type {
        const type = this.checker.getTypeAtLocation(node);
        if (!ts.isExpression(node)) return type;
        const unforeseen = this.unforeseen.of(node);
        return unforeseen && this.takes(node, unforeseen)
            ? this.withUnforeseen(type, unforeseen)
            : type;
    }

    private withUnforeseen(type: ts.Type, unforeseen: Unforeseen): ts.Type {
        return (
            unforeseen.declared ??
            this.checker.getNullableType(
                type,
                (unforeseen.null ? ts.TypeFlags.Null : 0) |
                    (unforeseen.undefined ? ts.TypeFlags.Undefined : 0),
            )
        );
    }

    /**
     * Whether what takes the value of `node` reads `unforeseen` as it is. One
     * that reads a member of the value, or only passes it on to a place of a
     * type without it, has the checker's type: such a value stops the program
     * there.
     */
    private takes(node: ts.Expression, unforeseen: Unforeseen): boolean {
        const { parent } = node;
        if (
            ts.isParenthesizedExpression(parent) ||
            ts.isNonNullExpression(parent) ||
            ts.isSatisfiesExpression(parent) ||
            (ts.isConditionalExpression(parent) && node !== parent.condition)
        )
            return this.takes(parent, unforeseen);
        if (ts.isBinaryExpression(parent)) {
            const { kind } = parent.operatorToken;
            if (
                kind === ts.SyntaxKind.AmpersandAmpersandToken ||
                (node === parent.right &&
                    (kind === ts.SyntaxKind.CommaToken ||
                        kind === ts.SyntaxKind.BarBarToken ||
                        kind === ts.SyntaxKind.QuestionQuestionToken))
            )
                return this.takes(parent, unforeseen);
        }
        // A member every kind of the value has is read of the one it is.
        if (
            unforeseen.declared &&
            ts.isPropertyAccessExpression(parent) &&
            parent.expression === node
        )
            return (
                this.checker.getPropertyOfType(
                    this.checker.getNonNullableType(unforeseen.declared),
                    parent.name.text,
                ) !== undefined
            );
        const given = this.checker.getContextualType(node);
        if (given) {
            if (unforeseen.declared)
                return this.checker.isTypeAssignableTo(
                    unforeseen.declared,
                    given,
                );
            const absent = nullability(given);
            return (
                untyped(given) ||
                ((absent.null || !unforeseen.null) &&
                    (absent.undefined || !unforeseen.undefined))
            );
        }
        return !(
            ((isMemberAccess(parent) || ts.isCallExpression(parent)) &&
                parent.expression === node &&
                !parent.questionDotToken) ||
            ts.isReturnStatement(parent) ||
            ts.isYieldExpression(parent) ||
            ts.isArrowFunction(parent) ||
            ts.isPropertyDeclaration(parent)
        );
    }

    /**
     * A constant at `node`, typed as its value is: `node` may be what it
     * stands in for (a destructuring's element, an enum member's reverse
     * mapping), whose type is not the constant's.
     */
    private constant(
        node: ts.Node,
        value: number | string | boolean | bigint | null | undefined,
    ): IrExpression {
        const checker = this.checker;
        const type =
            value === undefined
                ? checker.getUndefinedType()
                : value === null
                  ? checker.getNullType()
                  : typeof value === "number"
                    ? checker.getNumberType()
                    : typeof value === "string"
                      ? checker.getStringType()
                      : typeof value === "boolean"
                        ? checker.getBooleanType()
                        : checker.getBigIntType();
        return this.at(node, { kind: "constant", value }, type);
    }

    private expression(node: ts.Expression): IrExpression {
        // The outermost link of an optional chain ends it: `(a?.b).c` ends at `a?.b`.
        if (
            ts.isOptionalChain(node) &&
            !(
                ts.isOptionalChain(node.parent) &&
                node.parent.expression === node
            )
        )
            return this.at(node, {
                kind: "optional-chain",
                value: this.link(node),
            });
        return this.link(node);
    }

    /** An expression, an optional chain's link included. */
    private link(node: ts.Expression): IrExpression {
        if (isGroupingParentheses(node))
            return this.expression(node.expression);
        if (isTypeOnlyWrapper(node)) {
            const value = this.expression(node.expression);
            // `v!` hides nothing of what the value may be all the same.
            return ts.isNonNullExpression(node) && this.unforeseen.of(node)
                ? value
                : this.at(node, { kind: "view", value });
        }
        if (ts.isNumericLiteral(node))
            return this.constant(node, Number(node.text));
        if (ts.isBigIntLiteral(node))
            return this.constant(node, BigInt(node.text.slice(0, -1)));
        if (ts.isStringLiteralLike(node)) return this.constant(node, node.text);
        switch (node.kind) {
            case ts.SyntaxKind.TrueKeyword:
                return this.constant(node, true);
            case ts.SyntaxKind.FalseKeyword:
                return this.constant(node, false);
            case ts.SyntaxKind.NullKeyword:
                return this.constant(node, null);
            case ts.SyntaxKind.ThisKeyword:
                return this.thisExpression(node);
            default:
                break;
        }
        if (ts.isIdentifier(node)) return this.identifier(node);
        if (ts.isTemplateExpression(node))
            return this.at(node, {
                kind: "template",
                strings: [
                    node.head.text,
                    ...node.templateSpans.map((span) => span.literal.text),
                ],
                values: node.templateSpans.map((span) =>
                    this.expression(span.expression),
                ),
            });
        if (ts.isArrayLiteralExpression(node))
            return this.at(node, {
                kind: "array",
                elements: this.arguments(node.elements),
            });
        if (ts.isObjectLiteralExpression(node)) return this.objectLiteral(node);
        if (isMemberAccess(node)) return this.access(node);
        if (ts.isCallExpression(node)) return this.call(node);
        if (ts.isNewExpression(node)) return this.construction(node);
        if (
            ts.isFunctionExpression(node) &&
            node.name &&
            this.functionValues.has(node)
        )
            return this.selfNamedFunction(node, node.name);
        if (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
            return this.at(node, {
                kind: "closure",
                function: this.functionOf(node),
            });
        if (isUpdateExpression(node))
            return this.at(node, {
                kind: "update",
                target: this.place(node.operand),
                operator: updateStep(node) === 1 ? "++" : "--",
                prefix: ts.isPrefixUnaryExpression(node),
            });
        if (ts.isPrefixUnaryExpression(node)) {
            const text = ts.tokenToString(node.operator);
            const operator = UNARY_OPERATORS.find(
                (candidate) => candidate === text,
            );
            if (!operator) this.fail(node, "a unary operator", text);
            return this.at(node, {
                kind: "unary",
                operator,
                operand: this.expression(node.operand),
            });
        }
        // `typeof X` of a global nothing provides is "undefined", not a throw.
        if (ts.isTypeOfExpression(node)) {
            const operand = unwrapExpression(node.expression);
            if (
                ts.isIdentifier(operand) &&
                (this.absentGlobal(operand) ||
                    this.absentLibrary(
                        libraryGlobal(this.checker, operand) ?? "",
                    ))
            )
                return this.constant(node, "undefined");
        }
        if (ts.isTypeOfExpression(node) || ts.isVoidExpression(node))
            return this.at(node, {
                kind: "unary",
                operator: ts.isTypeOfExpression(node) ? "typeof" : "void",
                operand: this.expression(node.expression),
            });
        if (ts.isBinaryExpression(node)) return this.binary(node);
        const selection = conditionalExpression(node);
        if (selection) {
            const [then, otherwise] = selectionArms(selection);
            return this.at(node, {
                kind: "conditional",
                test: this.expression(selection.condition),
                then: this.expression(then),
                otherwise: this.expression(otherwise),
            });
        }
        if (ts.isAwaitExpression(node)) {
            // The physics engine module's load reaches nothing, its await
            // included: no event loop is needed for it.
            if (this.physicsEngineModuleCall(node.expression))
                return this.expression(node.expression);
            if (this.current.ir.declaration.kind === ts.SyntaxKind.SourceFile)
                this.current.ir.async = true;
            return this.at(node, {
                kind: "await",
                value: this.expression(node.expression),
            });
        }
        if (ts.isClassExpression(node)) this.fail(node, "a class expression");
        if (ts.isRegularExpressionLiteral(node)) {
            const parts = regularExpressionParts(node);
            if (!parts) this.fail(node, "a regular expression it cannot read");
            return this.at(node, { kind: "regexp", ...parts });
        }
        if (ts.isTaggedTemplateExpression(node))
            return this.taggedTemplate(node);
        if (ts.isYieldExpression(node))
            return this.at(node, {
                kind: "yield",
                ...(node.expression
                    ? { value: this.expression(node.expression) }
                    : {}),
                delegate: yieldDelegates(node),
            });
        const removed = writeSites(node).find((site) => site.kind === "delete");
        if (removed) {
            const target = this.place(removed.target);
            if (target.kind !== "property" && target.kind !== "element")
                this.fail(node, "a delete of what is no object property");
            return this.at(node, { kind: "delete", target });
        }
        return this.fail(node, syntaxName(node));
    }

    /**
     * A Window value can expose program-owned properties or serve as a
     * listener target, including an argument or field typed as EventTarget.
     */
    private globalRead(
        node: ts.Identifier,
        name: string,
    ): DistributiveOmit<IrExpression & { kind: "global" }, "node" | "type"> {
        if (!isTopLevelWindow(name)) return { kind: "global", name };
        const ownMember = (read: ts.Node): boolean => {
            const outer = outermostWrapper(read);
            if (
                !ts.isPropertyAccessExpression(outer.parent) ||
                outer.parent.expression !== outer
            )
                return false;
            const access = outer.parent;
            if (
                !declaredInDefaultLibrary(
                    accessedPropertySymbol(this.checker, access),
                )
            )
                return true;
            // `window.addEventListener` / `window.removeEventListener` called
            // through a `const` alias (e.g. `options.target ?? window`).
            return (
                (access.name.text === "addEventListener" ||
                    access.name.text === "removeEventListener") &&
                ts.isCallExpression(access.parent) &&
                access.parent.expression === access
            );
        };
        let outer: ts.Node = outermostWrapper(node);
        while (
            (ts.isBinaryExpression(outer.parent) &&
                outer.parent.right === outer &&
                (outer.parent.operatorToken.kind ===
                    ts.SyntaxKind.QuestionQuestionToken ||
                    outer.parent.operatorToken.kind ===
                        ts.SyntaxKind.BarBarToken)) ||
            (ts.isConditionalExpression(outer.parent) &&
                (outer.parent.whenTrue === outer ||
                    outer.parent.whenFalse === outer))
        ) {
            outer = outermostWrapper(outer.parent);
        }
        const targetContext = (expression: ts.Node): boolean => {
            if (!ts.isExpression(expression)) return false;
            const target = this.checker
                .getContextualType(expression)
                ?.getNonNullableType();
            if (!target) return false;
            const name = libraryName(target);
            if (
                name === "EventTarget" ||
                name === "Window" ||
                (target.isIntersection() &&
                    target.types.some((t) => libraryName(t) === "Window"))
            )
                return true;
            const props = target.getProperties();
            return (
                props.length > 0 &&
                props.every(
                    (p) =>
                        p.name === "addEventListener" ||
                        p.name === "removeEventListener",
                )
            );
        };
        if (targetContext(node) || (outer !== node && targetContext(outer)))
            return { kind: "global", name, windowUse: "event-target" };
        const ownAsType = (n: ts.Node): boolean => {
            const view = outermostWrapper(n);
            if (view === n || !ts.isExpression(view)) return false;
            const target = this.checker.getTypeAtLocation(view);
            const props = target.getProperties();
            if (props.length)
                return props.every((prop) => !declaredInDefaultLibrary(prop));
            return target.getStringIndexType()?.flags === ts.TypeFlags.Unknown;
        };
        const alias = outer.parent;
        const own =
            ownMember(node) ||
            ownAsType(node) ||
            (ts.isVariableDeclaration(alias) &&
                alias.initializer === outer &&
                ts.isIdentifier(alias.name) &&
                (ts.getCombinedNodeFlags(alias) & ts.NodeFlags.Const) !== 0 &&
                bindingReferences(
                    this.program,
                    this.checker,
                    declaredSymbol(this.checker, alias.name)!,
                ).every((ref) => ownMember(ref) || targetContext(ref)));
        return own
            ? { kind: "global", name, windowUse: "properties" }
            : { kind: "global", name };
    }

    /** A WebGPU interface native represents, which the program's `@webgpu/types` declare. */
    private webGpuInterface(node: ts.Identifier): boolean {
        return (
            windowInterfaceTypeof(node.text, false) === "function" &&
            declaredIn(valueSymbolOf(this.checker, node), "webgpu")
        );
    }

    /** A library global the program's realm does not have. */
    private absentLibrary(name: string): boolean {
        return (
            ABSENT_LIBRARY_GLOBALS.has(name) ||
            (this.worker && isWindowOnly(name))
        );
    }

    /** Whether the default library declares a global `name`. */
    private namesLibraryGlobal(name: string): boolean {
        return declaredInDefaultLibrary(
            this.checker.resolveName(
                name,
                undefined,
                ts.SymbolFlags.Value,
                false,
            ),
        );
    }

    /** Whether `member` is the global object's, naming a global its realm does not have. */
    private absentMember(member: LibraryStaticMember): boolean {
        return (
            GLOBAL_OBJECT_NAMES.has(member.owner) &&
            this.absentLibrary(member.name)
        );
    }

    /** A global only ambient declarations name, which native does not provide. */
    private absentGlobal(node: ts.Identifier): boolean {
        return (
            isAbsentTypeofIdentifier(this.checker, node) &&
            !this.webGpuInterface(node)
        );
    }

    private identifier(node: ts.Identifier): IrExpression {
        if (this.browserHelpers.readsErasedResult(node))
            this.fail(node, "a read of an erased browser helper's result");
        if (absentLiteral(this.checker, node) === "undefined")
            return this.constant(node, undefined);
        const symbol = valueSymbolOf(this.checker, node);
        const declaration = symbol?.valueDeclaration;
        const local =
            this.defaultExport(node, declaredSymbol(this.checker, node)) ??
            (declaration && this.locals.get(declaration));
        if (local) {
            this.capture(local);
            return this.at(node, { kind: "local", local });
        }
        // A pinned engine export read as a value (a function passed on, a constant table).
        const engine = symbol && pinnedApiName(symbol);
        if (engine !== undefined)
            return this.at(node, { kind: "global", name: engine });
        if (declaredInDefaultLibrary(symbol)) {
            const number = GLOBAL_NUMBERS.get(
                libraryGlobal(this.checker, node) ?? "",
            );
            if (number !== undefined) return this.constant(node, number);
            const name = libraryGlobal(this.checker, node);
            if (name === undefined)
                this.fail(
                    node,
                    "a library binding that is no global",
                    node.text,
                );
            if (this.absentLibrary(name))
                return this.at(node, { kind: "unbound", name });
            return this.at(node, this.globalRead(node, name));
        }
        const irClass = this.namedClass(node);
        if (irClass) return this.at(node, { kind: "class", class: irClass });
        if (declaration && ts.isSourceFile(declaration) && symbol) {
            const reified = this.moduleNamespaceObject(node, symbol);
            if (reified) return reified;
            this.fail(node, "a namespace import", node.text);
        }
        if (declaration && ts.isEnumDeclaration(declaration))
            this.fail(node, "a const enum read as a value", node.text);
        // The checker's own `arguments` binding declares nothing.
        if (!symbol?.declarations?.length && node.text === "arguments")
            return this.argumentsObject(node);
        // So does its `globalThis`: the global object.
        if (!symbol?.declarations?.length && node.text === "globalThis")
            return this.at(node, this.globalRead(node, "globalThis"));
        // An ambient declaration nothing provides: its read throws.
        if (this.absentGlobal(node))
            return this.at(node, { kind: "unbound", name: node.text });
        if (this.webGpuInterface(node))
            return this.at(node, this.globalRead(node, node.text));
        return this.fail(
            node,
            "a read of a binding no program declaration lowers",
            node.text,
        );
    }

    /** Whether a read of a variable may find it unset, its type leaving that out and no test narrowing it. */
    private observesUnset(node: ts.Identifier): boolean {
        const symbol = valueSymbolOf(this.checker, node);
        const declaration = symbol?.valueDeclaration;
        if (
            !declaration ||
            !this.startsUnset(declaration) ||
            !this.unsetReads.of(declaration).has(node)
        )
            return false;
        const type = this.checker.getTypeOfSymbol(symbol);
        return (
            !admitsUndefined(type) &&
            this.checker.getTypeAtLocation(node) === type
        );
    }

    /**
     * The local holding the value of the `export default` that `symbol`,
     * a name `node` reads, stands for through its imports and re-exports;
     * undefined for another name.
     */
    private defaultExport(
        node: ts.Node,
        symbol: ts.Symbol | undefined,
    ): IrLocal | undefined {
        if (!symbol) return undefined;
        const declaration = (
            (symbol.flags & ts.SymbolFlags.Alias) !== 0
                ? aliasChain(this.checker, symbol)
                : [symbol]
        )
            .flatMap((each) => each.declarations ?? [])
            .find(ts.isExportAssignment);
        if (!declaration || !loweredSourceFile(declaration.getSourceFile()))
            return undefined;
        const local = this.locals.get(declaration);
        if (!local && this.exportedBinding(declaration) === undefined)
            this.fail(node, "a default export read before its module runs");
        return local;
    }

    /** The binding an `export default` of a name exports as it is: one nothing writes after its declaration. */
    private exportedBinding(
        statement: ts.ExportAssignment,
    ): ts.Declaration | undefined {
        const name = unwrapExpression(statement.expression);
        const binding = ts.isIdentifier(name)
            ? valueSymbolOf(this.checker, name)?.valueDeclaration
            : undefined;
        return binding && !this.writesBinding(binding) ? binding : undefined;
    }

    /**
     * In collect mode, the recorded refusal whose skipped unit declares
     * the binding `node` reads, through each import or export alias.
     */
    private skippedDeclaration(
        node: ts.Identifier,
    ): RecordedRefusal | undefined {
        for (const symbol of aliasChain(
            this.checker,
            declaredSymbol(this.checker, node),
        ))
            for (const declaration of symbol.declarations ?? []) {
                const skipped = skippedUnitOf(declaration);
                if (skipped) return skipped;
            }
        return undefined;
    }

    private thisExpression(node: ts.Node): IrExpression {
        const member = thisMember(node);
        if (!member) this.fail(node, "`this` at a module's top level");
        const irClass = this.staticThisClass(node);
        if (irClass) return this.at(node, { kind: "class", class: irClass });
        const owner = this.thisStates.get(member);
        if (!owner) this.fail(node, "`this` in a static method");
        if (owner === this.current) return this.at(node, { kind: "this" });
        if (!owner.thisLocal) {
            const local = this.newLocal(
                "this",
                owner.ir.declaration,
                this.checker.getTypeAtLocation(node),
                false,
                undefined,
                owner,
            );
            owner.ir.body.statements.splice(owner.thisAt, 0, {
                kind: "declare",
                local,
                initializer: this.at(node, { kind: "this" }),
            });
            owner.thisLocal = local;
        }
        return this.read(owner.thisLocal, node);
    }

    /**
     * `arguments`: one array-like object of what the call passed, made before the body
     * runs, an arrow function's that of the function around it. Only a rest
     * parameter tells the values past the declared parameters, and no
     * parameter a call may leave out.
     */
    private argumentsObject(node: ts.Identifier): IrExpression {
        let owner = this.current;
        while (owner.parent && ts.isArrowFunction(owner.ir.declaration))
            owner = owner.parent;
        const { parameters } = owner.ir;
        if (!owner.parent || !parameters.some(({ rest }) => rest))
            this.fail(node, "the arguments object");
        if (
            parameters.some(
                ({ local: { declaration } }) =>
                    ts.isParameter(declaration) &&
                    (declaration.questionToken ?? declaration.initializer),
            )
        )
            this.fail(
                node,
                "the arguments object of a function with an optional parameter",
            );
        if (!owner.argumentsLocal) {
            const local = this.newLocal(
                "arguments",
                node,
                this.checker.getTypeAtLocation(node),
                false,
                undefined,
                owner,
            );
            owner.ir.body.statements.unshift({
                kind: "declare",
                local,
                initializer: this.at(node, {
                    kind: "call",
                    callee: {
                        kind: "intrinsic",
                        name: ARGUMENTS_OBJECT,
                        optional: false,
                    },
                    optional: false,
                    arguments: parameters.map(({ local: passed, rest }) => ({
                        value: this.at(
                            node,
                            { kind: "local", local: passed },
                            passed.type,
                        ),
                        spread: rest,
                    })),
                }),
            });
            owner.thisAt++;
            owner.argumentsLocal = local;
        }
        return this.read(owner.argumentsLocal, node);
    }

    private arguments(elements: readonly ts.Expression[]): IrArgument[] {
        return elements.map((element) => {
            if (ts.isOmittedExpression(element))
                this.fail(element, "an array hole");
            return ts.isSpreadElement(element)
                ? { value: this.expression(element.expression), spread: true }
                : { value: this.expression(element), spread: false };
        });
    }

    /**
     * One layout per literal site. A literal of named data members only is
     * an `object`, its fields in creation order; one with spreads or
     * accessors sets its members in order (`object-members`), its layout
     * the properties its type names.
     */
    private objectLiteral(node: ts.ObjectLiteralExpression): IrExpression {
        const literalType = this.checker.getTypeAtLocation(node);
        const members = objectLiteralMembers(node, (name) =>
            this.memberField(name),
        );
        for (const member of members)
            if (member.kind === "proto")
                refuseProtoSetter(member.node, (at, message) =>
                    this.fail(at, "a literal's prototype setter", message),
                );
        const fieldType = (key: string, at: ts.Node): ts.Type => {
            // A name the checker keys otherwise (`1n`) is its own symbol.
            const property =
                (key === ITERATOR_FIELD
                    ? this.checker
                          .getPropertiesOfType(literalType)
                          .find((each) => fieldNameOf(each.name) === key)
                    : this.checker.getPropertyOfType(literalType, key)) ??
                (ts.isPropertyAssignment(at)
                    ? declaredSymbol(this.checker, at.name)
                    : undefined);
            if (!property)
                this.fail(at, "a literal member its type does not name", key);
            return this.checker.getTypeOfSymbol(property);
        };
        const value = (
            member: Exclude<ObjectMember, { kind: "spread" | "proto" }>,
        ): IrExpression =>
            member.kind === "property"
                ? this.expression(member.value)
                : member.kind === "shorthand"
                  ? this.identifier(member.value)
                  : this.at(member.node, {
                        kind: "closure",
                        function: this.functionOf(member.node),
                    });
        const keyOf = (member: ObjectMember): string => {
            if (member.key === undefined)
                this.fail(member.node, "a computed key that is no literal");
            return member.key;
        };
        if (
            !members.some(
                (member) =>
                    member.kind === "spread" ||
                    member.kind === "accessor" ||
                    (member.kind !== "proto" && member.key === undefined),
            )
        ) {
            const fields: IrField[] = [];
            const values: IrExpression[] = [];
            for (const member of members) {
                if (member.kind === "proto" || member.kind === "spread")
                    continue;
                const key = keyOf(member);
                if (fields.some((field) => field.name === key))
                    this.fail(
                        member.node,
                        "an object literal writing one key twice",
                        key,
                    );
                fields.push({ name: key, type: fieldType(key, member.node) });
                values.push(value(member));
            }
            const layout = addLiteralLayout(this.layouts, node, fields);
            return this.at(node, { kind: "object", layout, fields: values });
        }
        // The checker lists a spread's properties last to first: JavaScript
        // makes each key where a member first sets it.
        const made = this.madeKeys(node);
        const layout = addLiteralLayout(
            this.layouts,
            node,
            typeFields(this.checker, literalType).sort(
                (left, right) =>
                    (made.get(left.name) ?? made.size) -
                    (made.get(right.name) ?? made.size),
            ),
        );
        const fieldIndex = (key: string, at: ts.Node): number => {
            const index = layout.fields.findIndex(
                (field) => field.name === key,
            );
            if (index < 0)
                this.fail(at, "a literal member its type does not name", key);
            return index;
        };
        const result: IrObjectMember[] = [];
        const accessors = new Map<
            string,
            Mutable<IrObjectMember & { kind: "accessor" }>
        >();
        for (const member of members) {
            if (member.kind === "proto") continue;
            if (member.kind === "spread") {
                result.push({
                    kind: "spread",
                    value: this.expression(member.node.expression),
                });
                continue;
            }
            // A key only the run time knows sets what its value names.
            if (
                member.key === undefined &&
                member.kind !== "accessor" &&
                ts.isComputedPropertyName(member.node.name)
            ) {
                result.push({
                    kind: "keyed",
                    key: this.expression(member.node.name.expression),
                    value: value(member),
                });
                continue;
            }
            const key = keyOf(member);
            // One that spreads an `any` has no type to name its fields: it
            // sets each by its key.
            if (
                (literalType.flags & ts.TypeFlags.Any) !== 0 &&
                member.kind !== "accessor"
            ) {
                result.push({
                    kind: "keyed",
                    key: this.constant(member.node, key),
                    value: value(member),
                });
                continue;
            }
            const field = fieldIndex(key, member.node);
            if (member.kind !== "accessor") {
                result.push({ kind: "field", field, value: value(member) });
                continue;
            }
            const accessor = this.functionOf(member.node);
            const half = ts.isGetAccessorDeclaration(member.node)
                ? "get"
                : "set";
            const known = accessors.get(key);
            if (known) known[half] = accessor;
            else {
                const created: Mutable<IrObjectMember & { kind: "accessor" }> =
                    {
                        kind: "accessor",
                        field,
                        [half]: accessor,
                    };
                accessors.set(key, created);
                result.push(created);
            }
        }
        return this.at(node, {
            kind: "object-members",
            layout,
            members: result,
        });
    }

    /** The keys an object spread into a literal gives, each with its place in the order they are made. */
    private madeKeys(value: ts.Expression): ReadonlyMap<string, number> {
        const made = new Map<string, number>();
        const make = (key: string): void => {
            if (!made.has(key)) made.set(key, made.size);
        };
        const visit = (each: ts.Expression): void => {
            const inner = unwrapExpression(each);
            if (ts.isObjectLiteralExpression(inner))
                for (const member of objectLiteralMembers(inner, (name) =>
                    this.memberField(name),
                )) {
                    if (member.kind === "spread") visit(member.node.expression);
                    else if (
                        member.kind !== "proto" &&
                        member.key !== undefined
                    )
                        make(member.key);
                }
            else if (ts.isConditionalExpression(inner)) {
                visit(inner.whenTrue);
                visit(inner.whenFalse);
            } else if (
                ts.isBinaryExpression(inner) &&
                (inner.operatorToken.kind ===
                    ts.SyntaxKind.AmpersandAmpersandToken ||
                    inner.operatorToken.kind ===
                        ts.SyntaxKind.QuestionQuestionToken ||
                    inner.operatorToken.kind === ts.SyntaxKind.BarBarToken)
            ) {
                visit(inner.left);
                visit(inner.right);
            } else {
                const type = this.checker.getNonNullableType(
                    this.checker.getTypeAtLocation(inner),
                );
                for (const part of type.isUnion() ? type.types : [type])
                    for (const property of this.checker.getPropertiesOfType(
                        part,
                    ))
                        make(fieldNameOf(property.name));
            }
        };
        visit(value);
        return made;
    }

    /** The member an access names: none by a symbol the program makes, whose key only the run time knows. */
    private namedMember(node: ts.Node): NamedMember | undefined {
        const member = namedMember(this.checker, node);
        return member && !isProgramSymbolKey(member.name)
            ? { ...member, name: fieldNameOf(member.name) }
            : undefined;
    }

    private access(
        node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): IrExpression {
        if (
            ts.isPropertyAccessExpression(node) &&
            ts.isPrivateIdentifier(node.name)
        )
            return this.at(node, {
                kind: "private",
                object: this.expression(node.expression),
                name: this.privateName(node.name),
                optional: node.questionDotToken !== undefined,
            });
        if (node.expression.kind === ts.SyntaxKind.SuperKeyword) {
            const { owner, name } = this.superMember(node);
            return this.at(node, {
                kind: "super-property",
                class: owner,
                name,
                receiver: this.thisExpression(node.expression),
            });
        }
        // A RegExp match's index, input and groups, which the IR's match
        // (`regexp_exec`, a list of its captures) does not hold.
        const match = this.checker
            .getNonNullableType(this.checker.getTypeAtLocation(node.expression))
            .getSymbol();
        if (
            ts.isPropertyAccessExpression(node) &&
            ["index", "input", "groups", "indices"].includes(node.name.text) &&
            (match?.name === "RegExpExecArray" ||
                match?.name === "RegExpMatchArray") &&
            declaredInDefaultLibrary(match)
        )
            this.fail(
                node,
                "a RegExp match's index, input or groups",
                node.name.text,
            );
        // A namespace import's member is the binding it names.
        if (
            ts.isPropertyAccessExpression(node) &&
            ts.isIdentifier(node.name) &&
            this.namespaceImport(node.expression)
        )
            return this.identifier(node.name);
        const globals = (expression: ts.Expression): string | undefined =>
            libraryGlobal(this.checker, expression);
        const members = (at: ts.Node) => this.namedMember(at);
        const enumValue = enumMemberConstant(this.checker, node);
        if (enumValue !== undefined) return this.constant(node, enumValue);
        // `import.meta.url`: natively a module's URL is the package's public
        // root (`nativeModuleUrl`).
        if (isImportMetaUrlSyntax(node))
            return this.constant(node, nativeModuleUrl);
        // `import.meta.hot`: Vite dev-server HMR handle, absent in a compiled
        // native build so `import.meta.hot?.dispose(...)` short-circuits cleanly.
        if (
            ts.isPropertyAccessExpression(node) &&
            node.name.text === "hot" &&
            isImportMeta(node.expression)
        )
            return this.constant(node, undefined);
        // `import.meta.env` and `import.meta.env.<key>`: production AOT values
        // matching the packaged root (`capture-suite-reference.ts`).
        if (isImportMetaEnv(node.expression)) {
            const key = ts.isPropertyAccessExpression(node)
                ? node.name.text
                : ts.isStringLiteralLike(node.argumentExpression)
                  ? node.argumentExpression.text
                  : undefined;
            if (key !== undefined)
                return this.constant(
                    node,
                    Object.hasOwn(IMPORT_META_ENV, key)
                        ? IMPORT_META_ENV[key]
                        : undefined,
                );
        }
        if (isImportMetaEnv(node)) {
            const entries = Object.entries(IMPORT_META_ENV);
            const values = entries.map(([, value]) =>
                this.constant(node, value),
            );
            return this.at(
                node,
                {
                    kind: "object",
                    layout: addLiteralLayout(
                        this.layouts,
                        node,
                        entries.map(([name], index) => ({
                            name,
                            type: values[index]!.type,
                        })),
                    ),
                    fields: values,
                },
                this.checker.getTypeAtLocation(node),
            );
        }
        const math = mathConstantAccess(node, globals, members);
        if (math) return this.constant(node, math.value);
        const number = numberConstant(node, globals);
        if (number !== undefined) return this.constant(node, number);
        const library = libraryStaticMember(this.checker, node);
        if (library && this.absentMember(library))
            return this.constant(node, undefined);
        // A member of the global object no library declares (one a type of
        // the program names, a value a browser page injects) is the global
        // object's own property.
        const expando =
            library &&
            GLOBAL_OBJECT_NAMES.has(library.owner) &&
            ts.isPropertyAccessExpression(node) &&
            !declaredInDefaultLibrary(
                accessedPropertySymbol(this.checker, node),
            );
        if (library && !expando && !this.absentLibrary(library.owner)) {
            // A member of the global object is the global it names.
            const name = globals(node) ?? `${library.owner}.${library.name}`;
            return this.at(node, { kind: "global", name });
        }
        // A forwarded Window supports its listener interface and identity, not
        // dynamic reads of unrepresented browser services.
        if (
            libraryName(match) === "Window" &&
            ts.isPropertyAccessExpression(node) &&
            declaredInDefaultLibrary(accessedPropertySymbol(this.checker, node))
        )
            this.fail(
                node,
                "a library property read on a forwarded Window",
                node.name.text,
            );
        const member = members(node);
        // A static the class declares; any other member (`prototype`, `name`)
        // is the class value's own.
        const found = member && this.staticAccess(node, member.name, false);
        if (found) {
            const declaration = found.method?.declaration;
            if (
                declaration &&
                ts.isMethodDeclaration(declaration) &&
                readsOwnThis(declaration) &&
                !typesOwnThis(declaration) &&
                !this.forwardedOnClass(node, found.owner)
            )
                this.fail(
                    node,
                    "a static method that reads `this`, held as a value",
                    member.name,
                );
            return this.read(found.local, node);
        }
        const object = this.expression(node.expression);
        const optional = node.questionDotToken !== undefined;
        if (member && keyIndex(member.name) === undefined)
            return this.at(node, {
                kind: "property",
                object,
                name: member.name,
                optional,
            });
        if (!ts.isElementAccessExpression(node))
            this.fail(node, "a property access the frontend cannot name");
        return this.at(node, {
            kind: "element",
            object,
            index: this.expression(node.argumentExpression),
            optional,
        });
    }

    /** Where an assignment, a compound assignment or an update stores. */
    private place(target: ts.Expression): IrPlace {
        const node = unwrapExpression(target);
        if (ts.isOptionalChain(node))
            this.fail(node, "an optional chain as a target");
        if (
            ts.isPropertyAccessExpression(node) &&
            ts.isPrivateIdentifier(node.name)
        )
            return {
                kind: "private",
                object: this.expression(node.expression),
                name: this.privateName(node.name),
            };
        if (ts.isIdentifier(node)) {
            const declaration = valueSymbolOf(
                this.checker,
                node,
            )?.valueDeclaration;
            const local = declaration && this.locals.get(declaration);
            if (!local)
                this.fail(
                    node,
                    "an assignment to a binding no program declaration lowers",
                    node.text,
                );
            this.capture(local);
            local.reassigned = true;
            return { kind: "local", local };
        }
        if (isMemberAccess(node)) {
            if (node.expression.kind === ts.SyntaxKind.SuperKeyword)
                this.fail(node, "a `super` member access");
            const member = this.namedMember(node);
            const found = member && this.staticAccess(node, member.name, true);
            if (found) {
                found.local.reassigned = true;
                this.capture(found.local);
                return { kind: "static", local: found.local };
            }
            const object = this.expression(node.expression);
            if (member && keyIndex(member.name) === undefined)
                return { kind: "property", object, name: member.name };
            if (!ts.isElementAccessExpression(node))
                this.fail(node, "a property access the frontend cannot name");
            return {
                kind: "element",
                object,
                index: this.expression(node.argumentExpression),
            };
        }
        return this.fail(node, "an assignment target", syntaxName(node));
    }

    private assignLocal(
        local: IrLocal,
        node: ts.Node,
        value: IrExpression,
    ): IrExpression {
        this.capture(local);
        local.reassigned = true;
        return this.at(node, {
            kind: "assign",
            target: { kind: "local", local },
            value,
        });
    }

    private binary(node: ts.BinaryExpression): IrExpression {
        const kind = node.operatorToken.kind;
        const text = ts.tokenToString(kind) ?? syntaxName(node.operatorToken);
        if (isAssignmentOperator(kind)) {
            if (text !== "=") {
                const operator = COMPOUND_OPERATORS.get(text);
                if (!operator) this.fail(node, "an assignment operator", text);
                return this.at(node, {
                    kind: "assign",
                    target: this.place(node.left),
                    operator,
                    value: this.expression(node.right),
                });
            }
            if (isPattern(unwrapExpression(node.left)))
                this.fail(node, "a destructuring assignment used as a value");
            const target = this.place(node.left);
            return this.at(node, {
                kind: "assign",
                target,
                value: this.expression(node.right),
            });
        }
        const key = unwrapExpression(node.left);
        if (text === "in" && ts.isStringLiteralLike(key)) {
            const holder = libraryGlobal(this.checker, node.right) ?? "";
            if (this.absentLibrary(key.text) && GLOBAL_OBJECT_NAMES.has(holder))
                return this.constant(node, false);
            // A member the global has (`windowInterfaceTypeof`), as `typeof` answers it.
            const type = windowInterfaceTypeof(key.text, false);
            if (
                (holder === "window" || holder === "self") &&
                type &&
                type !== "undefined"
            )
                return this.constant(node, true);
        }
        // `#x in o`: a brand check, not a property key.
        if (text === "in" && ts.isPrivateIdentifier(node.left))
            return this.at(node, {
                kind: "has-private",
                name: this.privateName(node.left),
                object: this.expression(node.right),
            });
        if (text === ",")
            return this.at(node, {
                kind: "sequence",
                expressions: [
                    this.expression(node.left),
                    this.expression(node.right),
                ],
            });
        const logical = LOGICAL_OPERATORS.find((operator) => operator === text);
        if (logical)
            return this.at(node, {
                kind: "logical",
                operator: logical,
                // `rows[at]! ?? rest` tests the element for the absence its
                // `!` denies.
                left: this.expression(
                    logical === "&&" ? node.left : unwrapNonNull(node.left),
                ),
                right: this.expression(node.right),
            });
        const operator = BINARY_OPERATORS.find(
            (candidate) => candidate === text,
        );
        if (!operator) this.fail(node, "a binary operator", text);
        return this.at(node, {
            kind: "binary",
            operator,
            left: this.expression(node.left),
            right: this.expression(node.right),
        });
    }

    // ---- calls ------------------------------------------------------------

    private call(node: ts.CallExpression): IrExpression {
        // `Array(n)` makes what `new Array(n)` does.
        if (
            !node.questionDotToken &&
            libraryGlobal(this.checker, unwrapExpression(node.expression)) ===
                "Array"
        )
            return this.at(node, {
                kind: "new-intrinsic",
                name: "Array",
                arguments: this.arguments(node.arguments),
            });
        const callee = unwrapExpression(node.expression);
        // `fetch.bind(globalThis)`: a library function reading no receiver,
        // bound to the Window, is the function itself.
        const [bound, ...more] = node.arguments;
        if (
            ts.isPropertyAccessExpression(callee) &&
            callee.name.text === "bind" &&
            bound &&
            more.length === 0 &&
            RECEIVERLESS_LIBRARY_FUNCTIONS.has(
                libraryGlobal(this.checker, callee.expression) ?? "",
            ) &&
            isTopLevelWindow(libraryGlobal(this.checker, bound) ?? "")
        )
            return this.expression(callee.expression);
        if (callee.kind === ts.SyntaxKind.SuperKeyword) {
            const owner = this.current.ir.owner;
            const superCallee = owner && this.superConstructor(owner);
            if (!superCallee)
                this.fail(
                    node,
                    "a `super(...)` call outside a derived constructor",
                );
            return this.at(node, {
                kind: "call",
                callee: superCallee,
                arguments: this.arguments(node.arguments),
                optional: false,
            });
        }
        if (callee.kind === ts.SyntaxKind.ImportKeyword) {
            const [specifier, ...options] = node.arguments;
            if (!specifier || options.length > 0)
                this.fail(node, "a dynamic import with import options");
            // A `const ns = await import("./mod.js")` whose uses are all direct
            // member accesses (`ns.foo`) needs only a microtask tick, not a
            // materialized namespace object that would reference every export.
            let parent: ts.Node = node.parent;
            while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
            if (ts.isAwaitExpression(parent)) {
                let outer: ts.Node = parent.parent;
                while (ts.isParenthesizedExpression(outer))
                    outer = outer.parent;
                if (
                    ts.isVariableDeclaration(outer) &&
                    this.isDirectDynamicNamespaceBinding(outer)
                )
                    return this.at(node, {
                        kind: "call",
                        callee: {
                            kind: "intrinsic",
                            name: "Promise.resolve",
                            optional: false,
                        },
                        arguments: [
                            {
                                value: this.constant(node, undefined),
                                spread: false,
                            },
                        ],
                        optional: false,
                    });
            }
            const namespace = this.namespace(node);
            if (namespace)
                return this.at(node, {
                    kind: "call",
                    callee: {
                        kind: "intrinsic",
                        name: "Promise.resolve",
                        optional: false,
                    },
                    arguments: [{ value: namespace, spread: false }],
                    optional: false,
                });
            return this.at(node, {
                kind: "dynamic-import",
                specifier: this.expression(specifier),
            });
        }
        // `HavokPhysics(...)`: a native build reaches its solver through the
        // PAL, so the call reaches nothing and its value is undefined.
        if (this.physicsEngineModuleCall(node))
            return this.constant(node, undefined);
        const target = this.callee(node, callee);
        return this.at(node, {
            kind: "call",
            callee: target.callee,
            arguments: this.arguments(node.arguments),
            optional: target.optional,
        });
    }

    /** Whether an expression calls the physics engine module's import (`isPhysicsEngineModuleImport`). */
    private physicsEngineModuleCall(node: ts.Expression): boolean {
        const call = unwrapExpression(node);
        if (!ts.isCallExpression(call)) return false;
        const callee = unwrapExpression(call.expression);
        return (
            ts.isIdentifier(callee) &&
            isPhysicsEngineModuleImport(this.checker, callee)
        );
    }

    /**
     * Whether `callee` reads a member by a key whose names its type lists
     * (`rows[kind]()`), none of them of a function that reads `this`: the
     * call is the member's value's, on no receiver.
     */
    private callsThisFreeMember(callee: MemberAccess): boolean {
        if (!ts.isElementAccessExpression(callee)) return false;
        const names = stringLiteralValues(
            this.checker.getTypeAtLocation(callee.argumentExpression),
        );
        if (
            names === undefined ||
            names.size === 0 ||
            this.thisReaders.has(undefined) ||
            this.callsMovedThisReader(callee)
        )
            return false;
        const receiver = this.checker.getNonNullableType(
            this.checker.getTypeAtLocation(callee.expression),
        );
        return [...names].every(
            (name) =>
                !this.thisReaders.has(name) &&
                !this.checker
                    .getPropertyOfType(receiver, name)
                    ?.declarations?.some(declarationInDefaultLibrary),
        );
    }

    /** `Object.prototype.hasOwnProperty.call(object, key)`: `Object.hasOwn(object, key)`. */
    private asksOwnProperty(call: ts.CallExpression): boolean {
        const forwarded = forwardedCallShape(this.checker, call);
        const target =
            forwarded?.method === "call" && call.arguments.length === 2
                ? namedMember(this.checker, unwrapExpression(forwarded.target))
                : undefined;
        return (
            target?.name === "hasOwnProperty" &&
            isLibraryStatic(
                this.checker,
                unwrapExpression(target.expression),
                "Object",
                "prototype",
            )
        );
    }

    /**
     * What a call calls, and whether the call is `?.()`: skipped where the
     * function it calls is null or undefined. A method's or a library
     * method's own `optional` is its receiver link's `?.` (`o?.m()`). A
     * function the program declares, a static method and a library static
     * are never absent.
     */
    private callee(
        call: ts.CallExpression,
        callee: ts.Expression,
    ): { callee: IrCallee; optional: boolean } {
        const optional = call.questionDotToken !== undefined;
        // A namespace import's member (`vec3.create()`) is the binding it names.
        if (
            ts.isPropertyAccessExpression(callee) &&
            this.namespaceImport(callee.expression)
        )
            return this.callee(call, callee.name);
        const absent = this.absentCallee(callee);
        if (absent) return { callee: absent, optional };
        if (ts.isIdentifier(callee)) {
            const symbol = resolvedSymbol(this.checker, callee);
            const engine = symbol && pinnedApiName(symbol);
            if (engine !== undefined)
                return {
                    callee: {
                        kind: "intrinsic",
                        name: engine,
                        optional: false,
                    },
                    optional,
                };
            if (declaredInDefaultLibrary(symbol))
                return {
                    callee: {
                        kind: "intrinsic",
                        name: callee.text,
                        optional: false,
                    },
                    optional: false,
                };
            const declaration = symbol?.declarations?.find(
                (candidate) =>
                    (ts.isFunctionDeclaration(candidate) ||
                        ts.isFunctionExpression(candidate)) &&
                    isFunctionWithBody(candidate),
            );
            const fn =
                declaration && this.functionsByDeclaration.get(declaration);
            if (fn)
                return {
                    callee: { kind: "function", function: fn },
                    optional: false,
                };
        }
        if (!isMemberAccess(callee))
            return {
                callee: {
                    kind: "value",
                    value: this.expression(call.expression),
                },
                optional,
            };
        if (callee.expression.kind === ts.SyntaxKind.SuperKeyword)
            return { callee: this.superMethod(callee), optional };
        const receiverOptional = callee.questionDotToken !== undefined;
        if (
            ts.isPropertyAccessExpression(callee) &&
            ts.isPrivateIdentifier(callee.name)
        )
            return {
                callee: {
                    kind: "private",
                    receiver: this.expression(callee.expression),
                    name: this.privateName(callee.name),
                    optional: receiverOptional,
                },
                optional,
            };
        if (this.asksOwnProperty(call))
            return {
                callee: {
                    kind: "intrinsic",
                    name: "Object.hasOwn",
                    optional: false,
                },
                optional: false,
            };
        const statics = libraryStaticMember(this.checker, callee);
        if (statics)
            return {
                callee: {
                    kind: "intrinsic",
                    // A member of the global object (`window.setTimeout`)
                    // is the global it names (`libraryGlobal`), also where a
                    // type of the program declares it.
                    name:
                        libraryGlobal(this.checker, callee) ??
                        (isTopLevelWindow(statics.owner) &&
                        this.namesLibraryGlobal(statics.name)
                            ? statics.name
                            : `${statics.owner}.${statics.name}`),
                    optional: false,
                },
                optional: false,
            };
        if (
            (callsArrayElement(this.checker, callee) &&
                !this.callsMovedThisReader(callee)) ||
            this.callsThisFreeMember(callee)
        )
            return {
                callee: {
                    kind: "value",
                    value: this.expression(call.expression),
                },
                optional,
            };
        const member = this.namedMember(callee);
        if (!member) {
            if (!ts.isElementAccessExpression(callee))
                this.fail(
                    callee,
                    "a call through a key only the run time knows",
                );
            return {
                callee: {
                    kind: "keyed-method",
                    receiver: this.expression(callee.expression),
                    key: this.expression(callee.argumentExpression),
                    optional: receiverOptional,
                },
                optional,
            };
        }
        const declarations =
            accessedPropertySymbol(this.checker, callee)?.declarations ?? [];
        const library = declarations.filter(declarationInDefaultLibrary);
        if (library.length > 0) {
            // A declaration file beside the library's only types more of its
            // calls (`@webgpu/types`' `getContext("webgpu")` overload): the
            // member the call runs is still the library's.
            const typings = declarations.filter(
                (declaration) =>
                    !declarationInDefaultLibrary(declaration) &&
                    (declaration.getSourceFile().isDeclarationFile ||
                        ts.isMethodSignature(declaration) ||
                        ts.isPropertySignature(declaration)),
            );
            if (library.length + typings.length !== declarations.length)
                this.fail(
                    callee,
                    "a call of a member both the library and the program declare",
                    member.name,
                );
            return {
                callee: {
                    kind: "intrinsic",
                    name: this.prototypeMethod(
                        callee,
                        library[0]!,
                        member.name,
                    ),
                    receiver: this.expression(callee.expression),
                    optional: receiverOptional,
                },
                optional,
            };
        }
        const irClass = this.namedClass(callee.expression);
        const found = this.staticAccess(callee, member.name, false);
        if (found) {
            // One that types its `this` reads the class as such an object.
            const running = found.method?.declaration;
            const self =
                running &&
                ts.isMethodDeclaration(running) &&
                typesOwnThis(running) &&
                running.parameters[0];
            if (self)
                for (const { name } of this.checker
                    .getTypeAtLocation(self)
                    .getProperties())
                    this.refuseHeldStatic(
                        callee,
                        this.checker.getTypeAtLocation(callee.expression),
                        name,
                    );
            return found.method
                ? {
                      callee: {
                          kind: "function",
                          function: found.method,
                          // A static method reading `this` reads the class it is called on.
                          ...(readsOwnThis(found.method.declaration)
                              ? {
                                    receiver: irClass
                                        ? this.at(callee.expression, {
                                              kind: "class",
                                              class: irClass,
                                          })
                                        : this.expression(callee.expression),
                                }
                              : {}),
                      },
                      optional: false,
                  }
                : {
                      callee: {
                          kind: "value",
                          value: this.read(found.local, callee),
                      },
                      optional,
                  };
        }
        return {
            callee: {
                kind: "method",
                receiver: this.expression(callee.expression),
                name: member.name,
                optional: receiverOptional,
            },
            optional,
        };
    }

    /**
     * The callee of a call that names a global its realm does not have
     * (`absentLibrary`), itself or as the receiver: its read throws, but for
     * a member of the global object, which is undefined.
     */
    private absentCallee(callee: ts.Expression): IrCallee | undefined {
        const absent = (node: ts.Expression): boolean => {
            const member = libraryStaticMember(this.checker, node);
            return (
                this.absentLibrary(libraryGlobal(this.checker, node) ?? "") ||
                (member !== undefined && this.absentMember(member))
            );
        };
        if (absent(callee))
            return { kind: "value", value: this.expression(callee) };
        if (!isMemberAccess(callee) || !absent(callee.expression))
            return undefined;
        const receiver = this.expression(callee.expression);
        const member = this.namedMember(callee);
        return receiver.kind === "unbound" || !member
            ? { kind: "value", value: receiver }
            : {
                  kind: "method",
                  receiver,
                  name: member.name,
                  optional: callee.questionDotToken !== undefined,
              };
    }

    /** `super.m` called in an instance member: its class's base's `m`, on `this`. */
    private superMethod(callee: MemberAccess): IrCallee {
        const { owner, name } = this.superMember(callee);
        return {
            kind: "super-method",
            class: owner,
            name,
            receiver: this.thisExpression(callee.expression),
        };
    }

    /** The base class and key a `super.name` in an instance member reads. */
    private superMember(access: MemberAccess): {
        owner: IrClass;
        name: string;
    } {
        const member = thisMember(access);
        const owner =
            member &&
            ts.isClassLike(member.parent) &&
            !(ts.isClassElement(member) && isStaticMember(member))
                ? this.classesByDeclaration.get(member.parent)?.base
                : undefined;
        if (!owner)
            this.fail(
                access,
                "a `super` member outside an instance member of a class extending a program class",
            );
        const name = namedMember(this.checker, access)?.name;
        if (name === undefined)
            this.fail(
                access,
                "a `super` member read by a key only the run time knows",
            );
        return { owner, name };
    }

    /**
     * The parameters of the constructor `super(...)` runs: a program base's
     * (its own constructor, lowered before its derived classes'), or a
     * library base's longest construct signature's, each of any type: the
     * library converts what it is given itself.
     */
    private baseParameters(
        irClass: IrClass,
        declaration: ts.ClassLikeDeclaration,
    ): { name: string; type: ts.Type; rest: boolean }[] {
        if (irClass.base) {
            const construct = irClass.base.construct;
            if (!construct || !this.loweredConstructors.has(construct))
                this.fail(
                    declaration,
                    "a base class whose constructor is not lowered before its derived class's",
                );
            return construct.parameters.map((parameter) => ({
                name: parameter.local.name,
                type: parameter.local.type,
                rest: parameter.rest,
            }));
        }
        const heritage = classBaseExpression(declaration);
        if (!heritage)
            this.fail(declaration, "a library base the class does not name");
        const signatures = this.checker
            .getTypeAtLocation(heritage.expression)
            .getConstructSignatures();
        const longest = signatures.reduce<ts.Signature | undefined>(
            (best, signature) =>
                !best || signature.parameters.length > best.parameters.length
                    ? signature
                    : best,
            undefined,
        );
        if (!longest)
            this.fail(heritage, "a library base without a construct signature");
        return longest.parameters.map((parameter) => {
            const declared = parameter.valueDeclaration;
            return {
                name: parameter.name,
                type: this.checker.getAnyType(),
                rest:
                    declared !== undefined &&
                    ts.isParameter(declared) &&
                    declared.dotDotDotToken !== undefined,
            };
        });
    }

    /** What `super(...)` runs in a class's constructor: its program base's or its library base's. */
    private superConstructor(irClass: IrClass): IrCallee | undefined {
        if (irClass.base) return { kind: "super", class: irClass.base };
        return irClass.libraryBase === undefined
            ? undefined
            : { kind: "super-library", name: irClass.libraryBase };
    }

    /**
     * A tagged template: the tag's call with the site's strings and the
     * values. A member tag is called on its object, a library static
     * (`String.raw`) is its intrinsic.
     */
    private taggedTemplate(node: ts.TaggedTemplateExpression): IrExpression {
        const template = node.template;
        const spans = ts.isNoSubstitutionTemplateLiteral(template)
            ? []
            : template.templateSpans;
        const head = ts.isNoSubstitutionTemplateLiteral(template)
            ? template
            : template.head;
        const literals = [head, ...spans.map((span) => span.literal)];
        const tag = unwrapExpression(node.tag);
        const library = libraryStaticMember(this.checker, tag);
        const member = isMemberAccess(tag)
            ? namedMember(this.checker, tag)
            : undefined;
        const callee: IrCallee = library
            ? {
                  kind: "intrinsic",
                  name: `${library.owner}.${library.name}`,
                  optional: false,
              }
            : member
              ? {
                    kind: "method",
                    receiver: this.expression(member.expression),
                    name: member.name,
                    optional: false,
                }
              : { kind: "value", value: this.expression(node.tag) };
        return this.at(node, {
            kind: "tagged-template",
            callee,
            strings: literals.map((literal) => literal.text),
            values: spans.map((span) => this.expression(span.expression)),
        });
    }

    /** `Array.prototype.push`: the library prototype method a call on a value runs. */
    private prototypeMethod(
        callee: ts.Node,
        declaration: ts.Node,
        name: string,
    ): string {
        const owner = declaration.parent;
        if (!ts.isInterfaceDeclaration(owner))
            this.fail(
                callee,
                "a library member call the frontend cannot name",
                name,
            );
        const interfaceName = owner.name.text;
        if (interfaceName.endsWith("Constructor"))
            this.fail(
                callee,
                "a library constructor's member called on a value",
                `${interfaceName}.${name}`,
            );
        if (EVENT_TARGET_METHODS.has(name))
            return `EventTarget.prototype.${name}`;
        return `${PROTOTYPE_VIEWS.get(interfaceName) ?? interfaceName}.prototype.${name}`;
    }

    private construction(node: ts.NewExpression): IrExpression {
        const target = unwrapExpression(node.expression);
        const args = this.arguments(node.arguments ?? []);
        // A library global's constructor, or a library namespace's
        // (`Intl.NumberFormat`).
        const global = libraryGlobal(this.checker, target);
        const member =
            global === undefined
                ? libraryStaticMember(this.checker, target)
                : undefined;
        const library = global ?? (member && `${member.owner}.${member.name}`);
        if (library !== undefined && !this.absentLibrary(library))
            return this.at(node, {
                kind: "new-intrinsic",
                name: library,
                arguments: args,
            });
        const irClass = this.namedClass(target);
        if (!irClass)
            return this.at(node, {
                kind: "construct",
                target: this.expression(node.expression),
                arguments: args,
            });
        return this.at(node, { kind: "new", class: irClass, arguments: args });
    }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
    ? Omit<T, K>
    : never;

/**
 * A direct call of a declared function builds the callee's environment
 * where it is called, and a closure where it is created: so a function
 * captures what each function it calls or creates captures from its own
 * enclosing functions, until no function adds one. A local of a function
 * not enclosing the caller stays uncaptured (emission refuses that call).
 */
function carryCalleeCaptures(
    functions: readonly IrFunction[],
    parent: ReadonlyMap<IrFunction, IrFunction>,
): void {
    const reached = new Map<IrFunction, Set<IrFunction>>();
    for (const fn of functions) {
        const targets = new Set<IrFunction>();
        walkFunction(fn, (expression) => {
            if (expression.kind === "closure") targets.add(expression.function);
            else if (
                expression.kind === "call" &&
                expression.callee.kind === "function"
            )
                targets.add(expression.callee.function);
        });
        reached.set(fn, targets);
    }
    const encloses = (outer: IrFunction, inner: IrFunction): boolean => {
        for (let at = parent.get(inner); at; at = parent.get(at))
            if (at === outer) return true;
        return false;
    };
    for (let changed = true; changed;) {
        changed = false;
        for (const [fn, targets] of reached)
            for (const target of targets)
                for (const local of target.captures)
                    if (
                        local.function !== fn &&
                        !fn.captures.includes(local) &&
                        encloses(local.function, fn)
                    ) {
                        fn.captures.push(local);
                        changed = true;
                    }
    }
}

function labelled(label: string | undefined): { label?: string } {
    return label === undefined ? {} : { label };
}

function isPattern(
    node: ts.Expression,
): node is ts.ObjectLiteralExpression | ts.ArrayLiteralExpression {
    return (
        ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)
    );
}

/** Whether a function declares the type of its `this`. */
function typesOwnThis(declaration: ts.SignatureDeclaration): boolean {
    return ownParameters(declaration) !== declaration.parameters;
}

/** Whether a function's body reads its own `this` (an arrow's in it included). */
function readsOwnThis(declaration: ts.Node): boolean {
    return someAnalysisNode(
        declaration,
        (node) =>
            node.kind === ts.SyntaxKind.ThisKeyword &&
            thisMember(node) === declaration,
    );
}

/**
 * The engine API a symbol of the pinned package names, by its pinned
 * declaration: `babylon-lite#createSphere` for the package entry's
 * exports, and for a subpath module's export the entry re-exports as the
 * same binding (`findPublicExport`); `<module>#<name>` for another subpath
 * export. Undefined for any other symbol: a program's own `createSphere`
 * is a program function.
 */
function pinnedApiName(symbol: ts.Symbol): string | undefined {
    const declaration = symbol.declarations?.[0];
    if (!declaration || declarationOrigin(declaration) !== "babylon")
        return undefined;
    const module = pinnedTypingsModule(declaration.getSourceFile().fileName);
    const entry =
        module === undefined
            ? undefined
            : sharedUpstreamStore().findPublicExport(symbol.name);
    return module === undefined ||
        (entry?.modulePath === module && entry.importedName === symbol.name)
        ? `${PINNED_PACKAGE}#${symbol.name}`
        : `${module}#${symbol.name}`;
}

const IMPORT_META_ENV: Readonly<Record<string, string | boolean>> = {
    BASE_URL: "/",
    MODE: "production",
    PROD: true,
    DEV: false,
    SSR: false,
};

function isImportMeta(node: ts.Expression): boolean {
    const inner = unwrapExpression(node);
    return (
        ts.isMetaProperty(inner) &&
        inner.keywordToken === ts.SyntaxKind.ImportKeyword &&
        inner.name.text === "meta"
    );
}

function isImportMetaEnv(node: ts.Expression): boolean {
    const inner = unwrapExpression(node);
    return (
        ts.isPropertyAccessExpression(inner) &&
        inner.name.text === "env" &&
        isImportMeta(inner.expression)
    );
}

/** A member read as a value: the object it is read of, and the value. */
interface MemberRead {
    readonly owner: ts.Node;
    readonly value: ts.Node;
}

/** Whether a value of `type` may be a function the program calls. */
function mayBeCalled(type: ts.Type): boolean {
    return type.isUnion()
        ? type.types.some(mayBeCalled)
        : (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.TypeParameter)) !==
              0 || type.getCallSignatures().length > 0;
}

/** Whether `node` is in a declaration of type parameters, which its type may name. */
function inGenericDeclaration(node: ts.Node): boolean {
    return (
        ts.findAncestor(
            node,
            (each) =>
                (ts.isFunctionLike(each) || ts.isClassLike(each)) &&
                (each.typeParameters?.length ?? 0) > 0,
        ) !== undefined
    );
}

/**
 * Whether `callee` reads an array's element by its number, a function that
 * reads no `this`: the call is the element's, on no receiver.
 */
function callsArrayElement(
    checker: ts.TypeChecker,
    callee: MemberAccess,
): boolean {
    if (!ts.isElementAccessExpression(callee)) return false;
    const object = checker.getNonNullableType(
        checker.getTypeAtLocation(callee.expression),
    );
    const key = checker.getTypeAtLocation(callee.argumentExpression);
    if (
        !checker.isArrayLikeType(object) ||
        !(key.flags & ts.TypeFlags.NumberLike)
    )
        return false;
    const signatures = checker
        .getNonNullableType(checker.getTypeAtLocation(callee))
        .getCallSignatures();
    return (
        signatures.length > 0 &&
        signatures.every(({ declaration }) => {
            if (!declaration || ts.isJSDocSignature(declaration)) return false;
            const first = declaration.parameters[0]?.name;
            return (
                !ts.isMethodDeclaration(declaration) &&
                !ts.isMethodSignature(declaration) &&
                !(first && ts.isIdentifier(first) && first.text === "this")
            );
        })
    );
}

function syntaxName(node: ts.Node): string {
    return `syntax ${syntaxKindName(node.kind)}`;
}
