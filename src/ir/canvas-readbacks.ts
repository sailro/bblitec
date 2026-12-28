/**
 * A Canvas2D readback a closed producer's canvas answers
 * (`canvasReadbackProducer`): the producer
 * runs in Chromium at generation (`bakeCanvasReadback`), and the readback
 * stands in the program as the pixels it read, a `bakedCanvasPixels` call
 * the engine reach spells over their packaged bytes. What the bake drew
 * runs no more natively: the canvas's 2D context's draws, the images drawn
 * there closed, a branch left empty, and the loads of those images
 * (`pureLoader`) go.
 */
import type ts from "typescript";
import {
    bakeCanvasReadback,
    canvasReadbackProducer,
} from "../compiler/canvas-readback.js";
import type { Value } from "../compiler/types.js";
import {
    directCalls,
    dropUncalledDeclarations,
    type IrEntryOptions,
    generationValue,
    rewriteBlocks,
    unview,
    UNKNOWN_AT_GENERATION,
} from "./engine.js";
import { hasEffects } from "./effects.js";
import { pinnedOperationCall } from "./frontend.js";
import type { IrExpression, IrFunction, IrLocal, IrProgram } from "./model.js";
import { refuse } from "./refusal.js";
import { engineHandleKind } from "./storage.js";
import { rewriteFunction, walkFunction } from "./walk.js";

/** A readback's pixels and the images its producer's directory held. */
export interface BakedReadback {
    readonly pixels: Uint8Array;
    readonly images: readonly { source: string; logicalPath: string }[];
}

/** The readback each `bakedCanvasPixels` call stands for, and the producers baked. */
export interface BakedReadbacks {
    readonly calls: ReadonlyMap<IrExpression, BakedReadback>;
    readonly producers: ReadonlySet<string>;
}

/** The library calls a pure image loader makes: a fetch, its body, a bitmap of it. */
const LOADER_CALLS: ReadonlySet<string> = new Set([
    "fetch",
    "Body.prototype.blob",
    "Body.prototype.arrayBuffer",
    "createImageBitmap",
    "Error",
    "String",
]);

/**
 * Rewrites each readback a closed producer's canvas answers to its baked
 * pixels, and erases what the bake drew.
 */
export function bakeCanvasReadbackCalls(
    program: IrProgram,
    checker: ts.TypeChecker,
    options: IrEntryOptions,
): BakedReadbacks {
    const calls = new Map<IrExpression, BakedReadback>();
    const producers = new Set<string>();
    const sites = directCalls(program);
    const byDeclaration = new Map<ts.Node, IrFunction>(
        program.functions.map((fn) => [fn.declaration, fn]),
    );
    // An argument as the bake reads it: the engine, or data generation
    // knows; any other the bake's closed exported data function reads.
    const argumentValue = (argument: IrExpression): Value => {
        if (engineHandleKind(argument.type) === "engine")
            return { kind: "engine", cpp: "" };
        const known = generationValue(argument);
        return typeof known === "string"
            ? { kind: "string", cpp: "", staticString: known }
            : typeof known === "number"
              ? { kind: "number", cpp: "", staticNumber: known }
              : typeof known === "boolean"
                ? { kind: "boolean", cpp: "", staticBoolean: known }
                : known !== UNKNOWN_AT_GENERATION &&
                    known !== undefined &&
                    known !== null
                  ? { kind: "data", cpp: "", staticJson: known }
                  : { kind: "data", cpp: "" };
    };
    const context = {
        checker,
        options: options as never,
        userFunctions: {
            invocationFor: (owner: ts.Node) => {
                const fn = byDeclaration.get(owner);
                const list = fn && sites.get(fn);
                const [call, ...others] = list ?? [];
                if (
                    !call ||
                    others.length > 0 ||
                    call.kind !== "call" ||
                    call.arguments.some((argument) => argument.spread)
                )
                    return undefined;
                return {
                    call: call.node as ts.CallExpression,
                    arguments: call.arguments.map((argument) =>
                        argumentValue(argument.value),
                    ),
                };
            },
        },
        canvasReadbackFunctions: producers,
        fail: (node: ts.Node, message: string): never => refuse(node, message),
    } as unknown as Parameters<typeof canvasReadbackProducer>[0];
    const owners = new Map<IrFunction, IrLocal>();
    for (const fn of program.functions)
        rewriteFunction(fn, (expression) => {
            if (
                expression.kind !== "call" ||
                expression.callee.kind !== "intrinsic" ||
                expression.callee.name !==
                    "CanvasImageData.prototype.getImageData" ||
                !expression.callee.receiver
            )
                return undefined;
            const node = expression.node as ts.CallExpression;
            const producer = canvasReadbackProducer(context, node);
            const context2d = unview(expression.callee.receiver);
            const owner = producer && byDeclaration.get(producer.owner);
            if (!producer || !owner || context2d.kind !== "local")
                return undefined;
            owners.set(owner, context2d.local);
            const made = pinnedOperationCall(
                expression.node,
                expression.type,
                "bakedCanvasPixels",
                [],
            );
            calls.set(made, bakeCanvasReadback(context, node, producer));
            return made;
        });
    for (const [owner, context2d] of owners) eraseBakedDraws(owner, context2d);
    // An image loader no call runs any more goes.
    if (owners.size > 0) dropUncalledDeclarations(program);
    return { calls, producers };
}

/**
 * Erases what a baked readback's canvas drew natively: each statement
 * calling its 2D context or storing to it, each `close()` of an image it
 * drew, a branch on a read that runs no code left empty, and a local only such
 * statements read, declared with an awaited call of a pure image loader
 * (`pureLoader`).
 */
function eraseBakedDraws(fn: IrFunction, context2d: IrLocal): void {
    const onContext = (value: IrExpression): boolean => {
        const target =
            value.kind === "assign" && value.target.kind === "property"
                ? value.target.object
                : value.kind === "call" &&
                    (value.callee.kind === "intrinsic" ||
                        value.callee.kind === "method")
                  ? value.callee.receiver
                  : undefined;
        const held = target && unview(target);
        return held?.kind === "local" && held.local === context2d;
    };
    /** The local an image `close()` is called on; undefined for another value. */
    const closed = (value: IrExpression): IrLocal | undefined => {
        const image =
            value.kind === "call" &&
            value.callee.kind === "intrinsic" &&
            value.callee.name === "ImageBitmap.prototype.close" &&
            value.callee.receiver
                ? unview(value.callee.receiver)
                : undefined;
        return image?.kind === "local" ? image.local : undefined;
    };
    // The images the canvas drew: what its erased calls take.
    const drawn = new Set<IrLocal>();
    const reads = (local: IrLocal): number => {
        let count = 0;
        walkFunction(fn, (expression) => {
            if (expression.kind === "local" && expression.local === local)
                count++;
        });
        return count;
    };
    for (let changed = true; changed;) {
        changed = false;
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind === "expression") {
                const image = closed(statement.value);
                const draws = onContext(statement.value);
                if (draws && statement.value.kind === "call")
                    for (const { value } of statement.value.arguments) {
                        const taken = unview(value);
                        if (taken.kind === "local") drawn.add(taken.local);
                    }
                if (draws || (image && drawn.has(image))) {
                    changed = true;
                    return null;
                }
            }
            if (
                statement.kind === "if" &&
                statement.then.statements.length === 0 &&
                (statement.otherwise?.statements.length ?? 0) === 0 &&
                !hasEffects(statement.test, true)
            ) {
                changed = true;
                return null;
            }
            const awaited =
                statement.kind === "declare" && statement.initializer
                    ? unview(statement.initializer)
                    : undefined;
            const loaded =
                awaited?.kind === "await" ? unview(awaited.value) : undefined;
            if (
                statement.kind === "declare" &&
                loaded?.kind === "call" &&
                loaded.callee.kind === "function" &&
                pureLoader(loaded.callee.function) &&
                !loaded.arguments.some((argument) =>
                    hasEffects(argument.value, true),
                ) &&
                reads(statement.local) === 0
            ) {
                changed = true;
                return null;
            }
            return undefined;
        });
    }
}

/**
 * Whether a function only loads an image: its calls a fetch, its body and
 * a bitmap of it (`LOADER_CALLS`), it stores to no place of its caller's,
 * and its value is all it hands back.
 */
function pureLoader(fn: IrFunction): boolean {
    let pure = true;
    walkFunction(fn, (expression) => {
        if (expression.kind === "call")
            pure &&=
                expression.callee.kind === "intrinsic" &&
                LOADER_CALLS.has(expression.callee.name);
        if (expression.kind === "new") pure = false;
        if (
            expression.kind === "assign" &&
            !(
                expression.target.kind === "local" &&
                expression.target.local.function === fn
            )
        )
            pure = false;
    });
    return pure;
}
