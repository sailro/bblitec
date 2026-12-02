/**
 * Bounded browser texture producers (`browserTextureFunctionShape`), as the
 * entry compiler bakes them: a call `producer(engine)` (awaited where the
 * producer is asynchronous) runs in Chromium at generation, and stands in
 * the program as what it returned, each texture a `bakedBrowserTexture`
 * call the engine reach spells (`bakedTextureCreation`).
 */
import { dirname, resolve } from "node:path";
import type ts from "typescript";
import {
    bakeBrowserTextureFunction,
    cachedBrowserTextureFunctionShape,
    type BakedBrowserTexture,
} from "../compiler/browser-texture-function.js";
import { findRepositoryRoot } from "../upstream-source.js";
import { unview } from "./engine.js";
import { PINNED_PACKAGE } from "./frontend.js";
import type { IrExpression, IrProgram } from "./model.js";
import { refuse } from "./refusal.js";
import { rewriteFunction, walkFunction } from "./walk.js";

/** The texture each `bakedBrowserTexture` call stands for, and the producers baked. */
export interface BakedTextureCalls {
    readonly textures: ReadonlyMap<IrExpression, BakedBrowserTexture>;
    readonly producers: ReadonlySet<string>;
}

/**
 * Rewrites each bounded browser texture producer's call to what its bake
 * returned: a texture's call, or the object literal it returns with each
 * field's. An asynchronous producer's call is awaited where it is made.
 */
export function bakeBrowserTextureCalls(
    program: IrProgram,
    checker: ts.TypeChecker,
    fileName: string,
): BakedTextureCalls {
    const textures = new Map<IrExpression, BakedBrowserTexture>();
    const producers = new Set<string>();
    /** The producer a call runs, with its one argument, the engine. */
    const producerCall = (value: IrExpression) => {
        const call = unview(value);
        if (call.kind !== "call" || call.callee.kind !== "function")
            return undefined;
        const fn = call.callee.function;
        const shape = cachedBrowserTextureFunctionShape(
            checker,
            fn.declaration,
        );
        const [engine, ...others] = call.arguments;
        if (!shape || !engine || engine.spread || others.length > 0)
            return undefined;
        return { call, fn, shape, engine };
    };
    const baked = (
        found: NonNullable<ReturnType<typeof producerCall>>,
    ): IrExpression => {
        const { call, fn, shape, engine } = found;
        let bake;
        try {
            bake = bakeBrowserTextureFunction(
                shape,
                findRepositoryRoot(dirname(resolve(fileName))),
            );
        } catch (error) {
            return refuse(call.node, (error as Error).message);
        }
        producers.add(shape.name);
        const texture = (
            index: number,
            node: ts.Node,
            type: ts.Type,
        ): IrExpression => {
            const made: IrExpression = {
                kind: "call",
                node,
                type,
                callee: {
                    kind: "intrinsic",
                    name: `${PINNED_PACKAGE}#bakedBrowserTexture`,
                    optional: false,
                },
                arguments: [engine],
                optional: false,
            };
            textures.set(made, bake.textures[index]!);
            return made;
        };
        const result = bake.result;
        if (result.kind === "texture")
            return texture(
                result.index,
                call.node,
                fn.async ? checker.getAwaitedType(call.type)! : call.type,
            );
        // The record its one return builds, each field the texture the
        // bake names for it.
        let returned: IrExpression | undefined;
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (statement.kind === "return" && statement.value)
                    returned = unview(statement.value);
            },
        );
        if (returned?.kind !== "object")
            return refuse(
                call.node,
                `'${shape.name}' returns its textures' record as an object literal of them.`,
            );
        const literal = returned;
        return {
            ...literal,
            fields: literal.layout.fields.map((field, index) => {
                const at = result.properties[field.name];
                const value = literal.fields[index]!;
                return at === undefined
                    ? refuse(
                          value.node,
                          `'${shape.name}' returns '${field.name}', which is no texture its bake made.`,
                      )
                    : texture(at, value.node, value.type);
            }),
        };
    };
    for (const fn of program.functions)
        rewriteFunction(fn, (value) => {
            if (value.kind === "await") {
                const found = producerCall(value.value);
                return found?.fn.async ? baked(found) : undefined;
            }
            const found = producerCall(value);
            if (!found) return undefined;
            return found.fn.async
                ? refuse(
                      found.call.node,
                      `'${found.shape.name}' produces its textures at generation: its call is awaited where it is made.`,
                  )
                : baked(found);
        });
    return { textures, producers };
}
