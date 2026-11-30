import ts from "typescript";
import { writesUnobservedCanvasMetadata } from "./canvas-instrumentation.js";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { EmissionSet } from "./emission-transaction.js";
import { declaredInDomLibrary, namedMember } from "./symbols.js";
import { callSignatures, isVoid, unionMembers } from "./type-facts.js";
import type { NativeHostUi } from "./types.js";

/** The two DOM types a drawing surface is declared as. */
const CANVAS_TYPE_NAMES: ReadonlySet<string> = new EmissionSet([
    "HTMLCanvasElement",
    "OffscreenCanvas",
]);

/**
 * Whether every member of an expression's type is one of the DOM
 * library's two canvas types. A program's own type that shares a canvas
 * name is not a canvas, and neither is a member without a symbol.
 */
export function isCanvasElement(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    const members = unionMembers(checker.getTypeAtLocation(expression));
    return (
        members.length > 0 &&
        members.every((member) => {
            const symbol = member.getSymbol();
            return (
                symbol !== undefined &&
                CANVAS_TYPE_NAMES.has(symbol.getName()) &&
                declaredInDomLibrary(symbol)
            );
        })
    );
}

/**
 * What a pipeline knows of a helper call's arguments and of the program,
 * which {@link isBrowserOnlyHelperCall} decides over: the entry
 * compiler's from its bindings and lowered values, the IR's from the
 * checker alone.
 */
export interface BrowserHelperFacts {
    readonly checker: ts.TypeChecker;
    readonly sourceFiles: readonly ts.SourceFile[];
    readonly hostUi: NativeHostUi | undefined;
    readonly unwrap: (expression: ts.Expression) => ts.Expression;
    readonly libraryGlobal: (expression: ts.Expression) => string | undefined;
    readonly valueSymbol: (identifier: ts.Identifier) => ts.Symbol | undefined;
    /** The pinned API a name binds (`CompilerSymbols.importedName`): a module none names reaches no Babylon. */
    readonly importedName: (identifier: ts.Identifier) => string | undefined;
    /** Whether an argument is a canvas element (`isCanvasElement`). */
    readonly isCanvasElement: (expression: ts.Expression) => boolean;
    /** Whether an argument holds retained native state: a native UI value, an event target, retained UI elements. */
    readonly holdsNativeState: (argument: ts.Expression) => boolean;
    /** Whether a non-callable result property's type is native application data. */
    readonly isNativeData: (
        type: ts.Type,
        declaration: ts.Declaration,
    ) => boolean;
    /** Whether an argument is browser input: a browser value other than a query-resolved primitive. */
    readonly isBrowserInput: (argument: ts.Expression) => boolean;
    /** Whether an argument is a browser value or literal configuration. */
    readonly isHelperArgument: (argument: ts.Expression) => boolean;
    /** A static factory of a nullable DOM-only class (`isBrowserOnlyNullableClassFactoryCall`). */
    readonly isNullableClassFactoryCall: (call: ts.CallExpression) => boolean;
    /** Each module's {@link isBrowserUtilitySource} answer, once. */
    readonly utilitySources: {
        get(source: ts.SourceFile): boolean | undefined;
        set(source: ts.SourceFile, browserOnly: boolean): unknown;
    };
}

/**
 * An imported helper with no route to Babylon and no native input can
 * only observe or mutate browser state. Erasing the call as one unit is
 * both safer and more faithful than trying to lower implementation
 * details such as fetch wrappers, streams, timers, and DOM progress UI.
 *
 * The two guards are deliberately conservative: every explicit argument
 * must be a browser value or literal configuration, and the declaration's
 * entire module must reach no Babylon import. A helper receiving an engine,
 * mesh, runtime data, or callback therefore stays on the ordinary inliner.
 */
export function isBrowserOnlyHelperCall(
    facts: BrowserHelperFacts,
    call: ts.CallExpression,
): boolean {
    const { checker } = facts;
    // A helper receiving retained controls has native effects even when
    // its returned interface consists entirely of void methods (focus,
    // navigation, click). Do not erase that interface as browser chrome.
    let writesOnlyCanvasMetadata = false;
    if (
        call.arguments.some((argument, index) => {
            const global = facts.libraryGlobal(argument);
            if (global === "document" || global === "window") return true;
            if (
                facts.isCanvasElement(argument) &&
                writesUnobservedCanvasMetadata(
                    checker,
                    facts.sourceFiles,
                    call,
                    index,
                    facts.hostUi,
                )
            ) {
                writesOnlyCanvasMetadata = true;
                return false;
            }
            return facts.holdsNativeState(argument);
        })
    )
        return false;
    const callee = facts.unwrap(call.expression);
    if (namedMember(checker, callee) && facts.isNullableClassFactoryCall(call))
        return true;
    if (!ts.isIdentifier(callee)) return false;
    const declaration = facts
        .valueSymbol(callee)
        ?.declarations?.find(ts.isFunctionDeclaration);
    if (!declaration?.body) return false;
    const resultType = checker.getTypeAtLocation(call);
    // An async browser setup helper exposes `Promise<void>` at the call
    // site, but its observable result after the surrounding `await` is
    // still void. Inspect the promised value rather than rejecting the
    // Promise object's own `then`/`catch` surface as native application
    // data.
    const observableResult = checker.getAwaitedType(resultType) ?? resultType;
    if ((observableResult.flags & ts.TypeFlags.Object) !== 0) {
        const directlyDom =
            declaredInDomLibrary(observableResult.symbol) ||
            declaredInDomLibrary(observableResult.aliasSymbol);
        if (!directlyDom) {
            const carriesNativeData = observableResult
                .getProperties()
                .some((property) => {
                    const site =
                        property.valueDeclaration ?? property.declarations?.[0];
                    if (!site) return false;
                    const propertyType = checker.getTypeOfSymbolAtLocation(
                        property,
                        site,
                    );
                    return (
                        callSignatures(checker, propertyType, "exact")
                            .length === 0 &&
                        facts.isNativeData(propertyType, site)
                    );
                });
            if (carriesNativeData) {
                // A DOM-using helper may still return an application
                // record whose native fields are polled later (the
                // platformer input controller). Erase its DOM statements
                // individually rather than tainting the whole object.
                return false;
            }
            // A void method signature does not prove its effects are
            // browser-only. Only the existing whole-body metadata proof
            // permits erasing an otherwise represented method record.
            if (
                writesOnlyCanvasMetadata &&
                observableResult.getProperties().length > 0 &&
                observableResult.getProperties().every((property) => {
                    const site =
                        property.valueDeclaration ?? property.declarations?.[0];
                    if (!site) return false;
                    const signatures = callSignatures(
                        checker,
                        checker.getTypeOfSymbolAtLocation(property, site),
                        "exact",
                    );
                    return (
                        signatures.length > 0 &&
                        signatures.every((signature) =>
                            isVoid(checker.getReturnTypeOfSignature(signature)),
                        )
                    );
                })
            )
                return true;
        }
    }
    const hasBrowserInput = call.arguments.some(facts.isBrowserInput);
    const returnsVoid = isVoid(observableResult);
    if (
        !hasBrowserInput ||
        (!returnsVoid && !call.arguments.every(facts.isHelperArgument))
    )
        return false;
    return isBrowserUtilitySource(facts, declaration.getSourceFile());
}

/** Whether a module names no pinned API anywhere: a browser utility module. */
export function isBrowserUtilitySource(
    facts: Pick<BrowserHelperFacts, "importedName" | "utilitySources">,
    source: ts.SourceFile,
): boolean {
    const cached = facts.utilitySources.get(source);
    if (cached !== undefined) return cached;
    let reachesBabylon = false;
    forEachAnalysisNode(source, (node) => {
        if (reachesBabylon) return "skip";
        if (ts.isIdentifier(node) && facts.importedName(node) !== undefined) {
            reachesBabylon = true;
            return "skip";
        }
    });
    facts.utilitySources.set(source, !reachesBabylon);
    return !reachesBabylon;
}
