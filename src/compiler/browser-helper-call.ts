import ts from "typescript";
import { writesUnobservedCanvasMetadata } from "./canvas-instrumentation.js";
import { declaredInDomLibrary } from "./symbols.js";
import { callSignatures, isVoid, unionMembers } from "./type-facts.js";
import type { NativeHostUi } from "./types.js";

/** The two DOM types a drawing surface is declared as. */
const CANVAS_TYPE_NAMES: ReadonlySet<string> = new Set([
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
 * which {@link isBrowserOnlyHelperCall} decides over, from the checker.
 */
export interface BrowserHelperFacts {
    readonly checker: ts.TypeChecker;
    readonly sourceFiles: readonly ts.SourceFile[];
    readonly hostUi: NativeHostUi | undefined;
    readonly unwrap: (expression: ts.Expression) => ts.Expression;
    readonly libraryGlobal: (expression: ts.Expression) => string | undefined;
    readonly valueSymbol: (identifier: ts.Identifier) => ts.Symbol | undefined;
    /** Whether an argument is a canvas element (`isCanvasElement`). */
    readonly isCanvasElement: (expression: ts.Expression) => boolean;
    /** Whether an argument holds retained native state: a native UI value, an event target, retained UI elements. */
    readonly holdsNativeState: (argument: ts.Expression) => boolean;
}

/**
 * A helper whose whole body only writes canvas metadata nothing observes
 * (`writesUnobservedCanvasMetadata`) and that returns a record of void
 * methods only observes or mutates browser state: the call is erased as
 * one unit. A helper receiving the document, the window or retained native
 * state, or returning anything else, stays on the ordinary inliner.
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
        }) ||
        !writesOnlyCanvasMetadata
    )
        return false;
    const callee = facts.unwrap(call.expression);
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
    if (
        (observableResult.flags & ts.TypeFlags.Object) === 0 ||
        declaredInDomLibrary(observableResult.symbol) ||
        declaredInDomLibrary(observableResult.aliasSymbol)
    )
        return false;
    // A void method signature does not prove its effects are browser-only:
    // only the whole-body metadata proof permits erasing a record of them.
    // A record with a field (the platformer input controller's) is
    // application data, whose DOM statements are erased one by one.
    const properties = observableResult.getProperties();
    return (
        properties.length > 0 &&
        properties.every((property) => {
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
    );
}
