import type ts from "typescript";
import type { CompilerSymbols } from "./symbols.js";
import type {
    CompileAsset,
    Feature,
    RefusalSite,
    ResolvedCompileOptions,
} from "./types.js";
import type { EvaluationOrder } from "./evaluation-order.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import type { AssetRegistry } from "./asset-registry.js";

/** What the engine reach provides to the modules it calls; each selects the services it needs. */
export interface ReachServices {
    hasFeature(feature: Feature): boolean;
    failAtFile(message: string): never;
    attributeRefusalsTo<T>(site: RefusalSite, materialize: () => T): T;
    readonly sourceFile: ts.SourceFile;
    readonly checker: ts.TypeChecker;
    readonly options: ResolvedCompileOptions;
    readonly symbols: CompilerSymbols;
    readonly sceneManifest: SceneManifestRecorder;
    readonly assetRegistry: AssetRegistry;
    readonly evaluationOrder: EvaluationOrder;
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
    isRuntimeResourceConstruction(): boolean;
    /** The default-library global an expression names (symbols.ts `libraryGlobal`). */
    libraryGlobal(expression: ts.Expression): string | undefined;
    sourceFiles(): readonly ts.SourceFile[];
    isInRuntimeControlFlow(): boolean;
    /** Bound, so a walk can take it as its unwrap. */
    readonly unwrap: (expression: ts.Expression) => ts.Expression;
    reachFeature(feature: Feature, site?: ts.Node | string): void;
    /**
     * Refuses a site after lowering: a survey records it against the site's
     * statement and continues; generation stops. A cascade traces `subject`.
     */
    refuseLoweredSite(site: ts.Node, message: string, subject: ts.Node): void;
    cppString(value: string): string;
    hasRegisteredScene(): boolean;
    fail(
        node: ts.Node,
        message: string,
        reason?: import("./compile-error.js").CompileError["reason"],
    ): never;
}
