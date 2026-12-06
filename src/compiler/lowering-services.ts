import type ts from "typescript";
import type { DataType } from "./data-types.js";
import type { CompilerSymbols } from "./symbols.js";
import type {
    CompileAsset,
    Feature,
    RefusalSite,
    ResolvedCompileOptions,
    Value,
} from "./types.js";
import type { NativeStatement } from "./native-statements.js";
import type { EvaluationOrder } from "./evaluation-order.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import type { AssetRegistry } from "./asset-registry.js";
import type {
    ExecutedArgument,
    ExecutedTarget,
} from "./executed-application-function.js";

/** A shader stage's text and the uniforms it reads its lifted numbers from. */
export interface ShaderSourceText {
    source: string;
}

/** Where a native declaration was emitted (`emissionMark`). */
export interface EmissionMark {
    readonly emission: number;
    readonly block: number;
}

/** Shared compiler operations; each lowering module selects its required services. */
export interface LoweringServices {
    isInFrameCallback(): boolean;
    hasFeature(feature: Feature): boolean;
    failAtFile(message: string): never;
    attributeRefusalsTo<T>(site: RefusalSite, materialize: () => T): T;
    readonly sourceFile: ts.SourceFile;
    readonly program: ts.Program;
    readonly checker: ts.TypeChecker;
    readonly options: ResolvedCompileOptions;
    readonly symbols: CompilerSymbols;
    readonly sceneManifest: SceneManifestRecorder;
    readonly assetRegistry: AssetRegistry;
    readonly evaluationOrder: EvaluationOrder;
    jsDataReached: boolean;
    fileReaderReached: boolean;
    jsRandomReached: boolean;
    readonly browserTextureFunctions: Set<string>;
    readonly executedVideoFunctions: Set<string>;
    readonly canvasReadbackFunctions: Set<string>;
    readonly assets: Map<string, CompileAsset>;
    readonly assetOutputs: Map<string, CompileAsset>;
    readonly assetPayloads: Map<string, string>;
    readonly erasedBrowserExpressions: Set<number>;
    readonly erasedBrowserInstrumentation: Set<number>;
    readonly unwrappedAwaitExpressions: Set<number>;
    hasMainEntry: boolean;
    defaultRenderTaskAdapted: boolean;
    compileValue(expression: ts.Expression): Value;
    isRuntimeResourceConstruction(): boolean;
    isRuntimeCallback(): boolean;
    /**
     * A static list's elements, a spread of a list generation settles
     * (`...decls()`, `...(flag ? [a] : [])`) contributing its own.
     */
    expectStaticArrayElements(expression: ts.Expression): ts.Expression[];
    referenceSearch(): string;
    /** The default-library global an expression names (symbols.ts `libraryGlobal`). */
    libraryGlobal(expression: ts.Expression): string | undefined;
    objectProperty(
        object: ts.ObjectLiteralExpression,
        name: string,
    ): ts.Expression | undefined;
    propertyName(name: ts.PropertyName): string | undefined;
    allocateTemporaryCppName(label: string): string;
    compileStaticString(expression: ts.Expression): string;
    /**
     * An application function (or a closed call) run once at generation per
     * declaration and arguments; its plain-data result. `pinnedStandIn`
     * binds pinned imports the run may reach (`executeApplicationFunction`).
     */
    runGenerationFunction(
        declaration: ExecutedTarget,
        args: readonly (ExecutedArgument | undefined)[],
        label: string,
        pinnedStandIn?: (name: string) => unknown,
    ): unknown;
    resolveStaticExpression(
        expression: ts.Expression,
        resolving?: ReadonlySet<ts.Symbol>,
    ): ts.Expression;
    probeStaticArrayLiteral(
        expression: ts.Expression,
    ): ts.ArrayLiteralExpression | undefined;
    sourceFiles(): readonly ts.SourceFile[];
    isInRuntimeControlFlow(): boolean;
    withRecordScopes<T>(owner: Value, work: () => T, method?: ts.Node): T;
    dataValue(cpp: string, dataType: DataType): Value;
    isCanvasElement(expression: ts.Expression): boolean;
    /** Bound, so a walk can take it as its unwrap. */
    readonly unwrap: (expression: ts.Expression) => ts.Expression;
    compileStoredDataFunction(
        expression:
            | ts.Identifier
            | ts.FunctionDeclaration
            | ts.ArrowFunction
            | ts.FunctionExpression
            | ts.MethodDeclaration,
        dataType: DataType & {
            kind: "function";
        },
        owner?: Value,
        prototypeMethod?: boolean,
        /** What a non-arrow method's `this` reads, when not the owner record itself. */
        receiver?: Value,
    ): string;
    reachFeature(feature: Feature, site?: ts.Node | string): void;
    importedName(identifier: ts.Identifier): string | undefined;
    /**
     * Refuses a site after lowering: a survey records it against the site's
     * statement and continues; generation stops. A cascade traces `subject`.
     */
    refuseLoweredSite(site: ts.Node, message: string, subject: ts.Node): void;
    cppString(value: string): string;
    hasRegisteredScene(): boolean;
    emit(line: string | NativeStatement): void;
    fail(
        node: ts.Node,
        message: string,
        reason?: import("./compile-error.js").CompileError["reason"],
    ): never;
}
