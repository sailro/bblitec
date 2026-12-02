import { EmissionWeakMap } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
/**
 * A URL a scene function produces from a canvas it draws, executed at
 * generation by the bake that consumes it.
 *
 * `npe-sprite2d-fixture.ts#createNpeSprite2DFlareUrl` draws a radial
 * gradient into an `OffscreenCanvas`, encodes it to a PNG blob and returns
 * `URL.createObjectURL(blob)`; the scene hands that URL to the graph
 * factory whose texture block loads it. The bytes are a browser
 * rasterizer's, exactly as `browser-texture-function.ts` says of the
 * rasterized face, so the function is not lowered. It is not executed
 * HERE either: the URL is meaningful only in the page that made it, and the
 * one consumer this compiler reaches is a node-particle graph factory whose
 * driver already runs in that page. So the call binds to the function's
 * identity -- its module and export -- and the driver runs it, in the same
 * browser, immediately before the build the scene awaited it for.
 *
 * What qualifies is bounded by the same structure the texture producer is:
 * a zero-parameter function whose same-file call closure owns a canvas and
 * reaches `URL.createObjectURL`, and reaches nothing from the pin. The
 * value it binds can only be handed to a graph factory or released through
 * `URL.revokeObjectURL`; every other use fails at the value.
 */
import ts from "typescript";
import { repositoryRelativePath } from "../upstream-source.js";
import { enclosingRepositoryRoot } from "../repository-root.js";
import {
    containsValueNode,
    importsAreExecutable,
    ownsCanvas,
    sameFileClosure,
} from "./browser-texture-function.js";
import type { Value } from "./types.js";
import { tryResolveFunctionDeclaration } from "./user-functions.js";
import { isLibraryStatic } from "./symbols.js";

interface ExecutedUrlCallContext extends Pick<
    LoweringServices,
    "checker" | "options" | "browserTextureFunctions" | "fail"
> {}

function createsObjectUrl(node: ts.Node, checker: ts.TypeChecker): boolean {
    return containsValueNode(
        node,
        (child) =>
            ts.isCallExpression(child) &&
            isLibraryStatic(
                checker,
                child.expression,
                "URL",
                "createObjectURL",
            ),
    );
}

/**
 * Whether a declaration is a bounded URL producer: zero parameters, a
 * same-file closure that owns a canvas and creates an object URL, and no
 * reach into the pin or into a foreign function.
 */
function isExecutedUrlFunction(
    checker: ts.TypeChecker,
    declaration: ts.FunctionDeclaration,
): boolean {
    if (!declaration.body || declaration.parameters.length !== 0) return false;
    if (!declaration.name || !ts.isSourceFile(declaration.parent)) return false;
    const sourceFile = declaration.parent;
    if (!sourceFile.text.includes("createObjectURL")) return false;
    if (!importsAreExecutable(sourceFile)) return false;
    const closure = sameFileClosure(checker, declaration, () => false);
    return (
        closure !== undefined &&
        closure.some((member) => ownsCanvas(member, checker)) &&
        closure.some((member) => createsObjectUrl(member, checker))
    );
}

/** The verdict per declaration, as the texture producer gate caches its shape. */
const urlProducers = new EmissionWeakMap<ts.Node, boolean>();

/**
 * The module and export a call of a bounded URL producer
 * (`isExecutedUrlFunction`) runs as, in the bake driver's page; a message
 * saying why the call cannot be one; undefined for another callee. Both
 * pipelines bind the call to it.
 */
export function executedUrlReference(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    callee: ts.Identifier,
):
    | { readonly module: string; readonly exportName: string }
    | string
    | undefined {
    const declaration = tryResolveFunctionDeclaration(checker, callee);
    if (!declaration || !ts.isFunctionDeclaration(declaration))
        return undefined;
    let qualifies = urlProducers.get(declaration);
    if (qualifies === undefined) {
        qualifies = isExecutedUrlFunction(checker, declaration);
        urlProducers.set(declaration, qualifies);
    }
    if (!qualifies) return undefined;
    const name = declaration.name!.text;
    if (call.arguments.length !== 0)
        return `'${name}' produces its URL in a browser canvas at generation and takes no arguments.`;
    if (
        (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) ===
        0
    )
        return `'${name}' is run by the bake driver in the browser, so it must be exported.`;
    const sourceFile = declaration.getSourceFile();
    const root = enclosingRepositoryRoot(sourceFile.fileName);
    const module =
        root === undefined
            ? undefined
            : repositoryRelativePath(root, sourceFile.fileName);
    if (module === undefined || module.startsWith(".."))
        return `'${name}' lives outside the repository.`;
    return { module, exportName: name };
}

export function compileExecutedUrlFunctionCall(
    context: ExecutedUrlCallContext,
    call: ts.CallExpression,
    callee: ts.Identifier,
): Value | undefined {
    const reference = executedUrlReference(context.checker, call, callee);
    if (reference === undefined) return undefined;
    if (typeof reference === "string") return context.fail(call, reference);
    context.browserTextureFunctions.add(reference.exportName);
    return { kind: "executed-url", cpp: "", executedUrl: reference };
}
