import type ts from "typescript";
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

/** Shared compiler operations; each lowering module selects its required services. */
export interface LoweringServices {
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
    readonly unwrappedAwaitExpressions: Set<number>;
    hasMainEntry: boolean;
    compileValue(expression: ts.Expression): Value;
    isRuntimeResourceConstruction(): boolean;
    /** The default-library global an expression names (symbols.ts `libraryGlobal`). */
    libraryGlobal(expression: ts.Expression): string | undefined;
    objectProperty(
        object: ts.ObjectLiteralExpression,
        name: string,
    ): ts.Expression | undefined;
    propertyName(name: ts.PropertyName): string | undefined;
    allocateTemporaryCppName(label: string): string;
    compileStaticString(expression: ts.Expression): string;
    resolveStaticExpression(
        expression: ts.Expression,
        resolving?: ReadonlySet<ts.Symbol>,
    ): ts.Expression;
    sourceFiles(): readonly ts.SourceFile[];
    isInRuntimeControlFlow(): boolean;
    withRecordScopes<T>(owner: Value, work: () => T, method?: ts.Node): T;
    /** Bound, so a walk can take it as its unwrap. */
    readonly unwrap: (expression: ts.Expression) => ts.Expression;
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
