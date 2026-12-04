import type { LoweringServices } from "./lowering-services.js";
import type { CompilerSymbols } from "./symbols.js";
import type { ResolvedCompileOptions } from "./types.js";
// Browser environment recognition and bounded erasure. Platform-backed
// values stay on the native lowering path; deployment queries fold against
// the configured search string. Unrepresented browser instrumentation is
// handled separately from observable platform operations.
import ts from "typescript";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { argumentAt, stringLiteralText } from "./syntax.js";
import {
    namedMember,
    libraryStaticMember,
    isLibraryStatic,
    constInitializerOf,
} from "./symbols.js";
import { documentLookupId } from "../ui-selector.js";
import { HOST_PRIMARY_CANVAS_ID } from "../host-primary-canvas.js";

/**
 * Each program's primary canvas ids, keyed by its entry: a fact of the
 * parsed program, so a replay or a declined probe keeps it.
 */
const primaryCanvasIdsByEntry = new WeakMap<
    ts.SourceFile,
    { ids: ReadonlySet<string>; implicit: ReadonlySet<ts.CallExpression> }
>();

/**
 * What the engine canvas ids read of a program: its files and their
 * symbols, and whether a host page authors its canvas. The entry compiler
 * passes its lowering services; the IR builds one from its program.
 */
export interface PrimaryCanvasContext {
    readonly checker: ts.TypeChecker;
    readonly sourceFile: ts.SourceFile;
    sourceFiles(): readonly ts.SourceFile[];
    readonly symbols: Pick<CompilerSymbols, "valueSymbol" | "importedName">;
    unwrap(expression: ts.Expression): ts.Expression;
    readonly options: Pick<ResolvedCompileOptions, "hostPage">;
}

/**
 * The ids a document lookup finds the native primary canvas by:
 * the ids the program looks up the canvas it hands `createEngine` by,
 * followed through constant bindings and through the parameters of the
 * local functions that pass the canvas on. A program whose engine canvas
 * comes from anywhere else finds the primary canvas by the host page's
 * own id.
 */
export function primaryCanvasIds(
    context: PrimaryCanvasContext,
): ReadonlySet<string> {
    const ids = engineCanvasIds(context);
    return ids.size > 0 ? ids : new Set([HOST_PRIMARY_CANVAS_ID]);
}

/**
 * The document ids whose lookups flow into the expression `pick` takes from
 * a program call, followed through constant bindings and through the
 * parameters of the local functions that pass the element on.
 */
function documentIdsReaching(
    context: PrimaryCanvasContext,
    pick: (call: ts.CallExpression) => ts.Expression | undefined,
    lookup: (value: ts.Expression) => string | undefined = (value) =>
        elementIdLookup(context, value),
): Set<string> {
    const calls: ts.CallExpression[] = [];
    for (const file of context.sourceFiles()) {
        if (file.isDeclarationFile) continue;
        forEachAnalysisNode(file, (node) => {
            if (ts.isCallExpression(node)) calls.push(node);
        });
    }
    const ids = new Set<string>();
    const seen = new Set<ts.Node>();
    const collect = (expression: ts.Expression): void => {
        const value = context.unwrap(expression);
        if (seen.has(value)) return;
        seen.add(value);
        const id = lookup(value);
        if (id !== undefined) {
            ids.add(id);
            return;
        }
        if (!ts.isIdentifier(value)) return;
        const bound = constInitializer(context, value);
        if (bound) {
            collect(bound);
            return;
        }
        const parameter = context.symbols.valueSymbol(value)?.valueDeclaration;
        if (!parameter || !ts.isParameter(parameter)) return;
        const owner = parameter.parent;
        const index = owner.parameters.indexOf(parameter);
        const name = ts.isFunctionDeclaration(owner)
            ? owner.name
            : (ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) &&
                ts.isVariableDeclaration(owner.parent) &&
                ts.isIdentifier(owner.parent.name)
              ? owner.parent.name
              : undefined;
        const target = name && context.symbols.valueSymbol(name);
        if (!target) return;
        for (const call of calls) {
            const callee = context.unwrap(call.expression);
            const argument = call.arguments[index];
            if (
                argument &&
                ts.isIdentifier(callee) &&
                context.symbols.valueSymbol(callee) === target
            )
                collect(argument);
        }
    };
    for (const call of calls) {
        const picked = pick(call);
        if (picked) collect(picked);
    }
    return ids;
}

function engineCanvasLookups(context: PrimaryCanvasContext) {
    const cached = primaryCanvasIdsByEntry.get(context.sourceFile);
    if (cached) return cached;
    const implicit = new Set<ts.CallExpression>();
    const ids = documentIdsReaching(
        context,
        (call) =>
            context.symbols.importedName(call.expression) === "createEngine"
                ? call.arguments[0]
                : undefined,
        (value) => {
            if (ts.isCallExpression(value)) {
                if (
                    isLibraryStatic(
                        context.checker,
                        context.unwrap(value.expression),
                        "document",
                        "querySelector",
                    ) &&
                    value.arguments.length === 1 &&
                    lookupText(context, argumentAt(value, 0)) === "canvas"
                )
                    implicit.add(value);
            }
            return elementIdLookup(context, value);
        },
    );
    const result = { ids, implicit };
    primaryCanvasIdsByEntry.set(context.sourceFile, result);
    return result;
}

function hasImplicitCanvasHost(context: PrimaryCanvasContext): boolean {
    return context.options.hostPage === undefined;
}

/**
 * The engine canvases a window application's main creates in its window
 * document before the entry runs: the engine canvas ids no host element
 * stands for, at most one.
 */
export function implicitEngineCanvasIds(
    context: PrimaryCanvasContext,
    hostElementIds: Pick<ReadonlySet<string>, "has">,
    fail: (message: string) => never,
): string[] {
    const ids = [...engineCanvasIds(context)].filter(
        (id) => !hostElementIds.has(id),
    );
    if (ids.length > 1)
        fail(
            "Multiple implicit engine canvases require explicit host elements.",
        );
    return ids;
}

/** Engine canvas IDs, including the host's default for a proven bare canvas lookup. */
export function engineCanvasIds(
    context: PrimaryCanvasContext,
): ReadonlySet<string> {
    const { ids, implicit } = engineCanvasLookups(context);
    return implicit.size > 0 && hasImplicitCanvasHost(context)
        ? new Set([...ids, HOST_PRIMARY_CANVAS_ID])
        : ids;
}

const canvasContextIdsByEntry = new WeakMap<
    ts.SourceFile,
    ReadonlySet<string>
>();

/** Document IDs whose elements the program asks for a 2D context. */
export function canvasContextIds(
    context: PrimaryCanvasContext,
): ReadonlySet<string> {
    const cached = canvasContextIdsByEntry.get(context.sourceFile);
    if (cached) return cached;
    const ids = documentIdsReaching(context, (call) => {
        const callee = namedMember(
            context.checker,
            context.unwrap(call.expression),
        );
        const [kind] = call.arguments;
        return callee?.name === "getContext" &&
            kind !== undefined &&
            stringLiteralText(context.unwrap(kind)) === "2d"
            ? callee.expression
            : undefined;
    });
    canvasContextIdsByEntry.set(context.sourceFile, ids);
    return ids;
}

/**
 * The id a library `document.getElementById`/`querySelector` call finds one
 * element by (`documentLookupId`), its argument's text read by `textOf`.
 */
export function documentLookupCallId(
    context: Pick<LoweringServices, "checker" | "unwrap">,
    expression: ts.Expression,
    textOf: (argument: ts.Expression) => string | undefined,
): string | undefined {
    if (!ts.isCallExpression(expression) || expression.arguments.length !== 1)
        return undefined;
    const callee = libraryStaticMember(
        context.checker,
        context.unwrap(expression.expression),
    );
    if (
        callee?.owner !== "document" ||
        (callee.name !== "getElementById" && callee.name !== "querySelector")
    )
        return undefined;
    const text = textOf(argumentAt(expression, 0));
    return text === undefined ? undefined : documentLookupId(callee.name, text);
}

/** The id a library document lookup of one element looks up, read without a scope. */
function elementIdLookup(
    context: PrimaryCanvasContext,
    expression: ts.Expression,
): string | undefined {
    return documentLookupCallId(context, expression, (argument) =>
        lookupText(context, argument),
    );
}

function lookupText(context: PrimaryCanvasContext, argument: ts.Expression) {
    const value = context.unwrap(argument);
    const literal = ts.isIdentifier(value)
        ? constInitializer(context, value)
        : value;
    return literal && stringLiteralText(literal);
}

/**
 * The initializer a `const` binding was declared with, read from its
 * declaration alone: the program scan above runs outside any scope.
 */
export function constInitializer(
    context: Pick<LoweringServices, "checker" | "unwrap">,
    identifier: ts.Identifier,
): ts.Expression | undefined {
    const initializer = constInitializerOf(context.checker, identifier);
    return initializer && context.unwrap(initializer);
}
