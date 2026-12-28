/**
 * Scene-code factories' own option defaults, read from the pin.
 *
 * An intrinsic that seeds a native options record states every member --
 * the records carry no member defaults of their own -- and a member the
 * scene left out takes the factory's own `?? <default>`, read here from
 * that operator through the shared readers in `pinned-option-defaults.ts`.
 * A pin that retunes one regenerates; one that stops defaulting it fails
 * naming the option.
 */
import ts from "typescript";
import { lightKindFacts, type LightKind } from "../compiler/types.js";
import { sharedPinnedContext } from "./context.js";
import {
    nullishFallback,
    pinnedOptionFallback,
    pinnedOptionFlag,
    pinnedOptionNumber,
    pinnedOptionTuple,
    type PinnedOptionSite,
} from "./pinned-option-defaults.js";

/** Memoize one factory's defaults per process, as the pin is fixed. */
function once<T>(read: () => T): () => T {
    let value: T | undefined;
    return () => (value ??= read());
}

/** One pinned factory's declaration and the typed readers over its `??`s. */
function factory(module: string, symbol: string) {
    const context = sharedPinnedContext();
    const { file, declaration } = context.functionDeclaration(module, symbol);
    return {
        context,
        file,
        declaration,
        number: (site: PinnedOptionSite): number =>
            pinnedOptionNumber(context, declaration, site, file),
        flag: (site: PinnedOptionSite): boolean =>
            pinnedOptionFlag(context, declaration, site),
        color: (site: PinnedOptionSite): [number, number, number] =>
            pinnedOptionTuple(context, declaration, site, file),
        string: (site: PinnedOptionSite): string =>
            context.stringValue(
                pinnedOptionFallback(context, declaration, site),
                file,
            ),
        /** A two-lane default (`?? [x, y]`). */
        pair: (site: PinnedOptionSite): readonly [number, number] => {
            const fallback = pinnedOptionFallback(context, declaration, site);
            if (
                !ts.isArrayLiteralExpression(fallback) ||
                fallback.elements.length !== 2
            ) {
                return context.contractError(
                    fallback,
                    "Expected a pinned two-lane default.",
                );
            }
            return [
                context.numericValue(fallback.elements[0]!, file),
                context.numericValue(fallback.elements[1]!, file),
            ];
        },
        /** A default that names one of the pin's own exports. */
        export: (site: PinnedOptionSite): string => {
            const fallback = pinnedOptionFallback(context, declaration, site);
            return ts.isIdentifier(fallback)
                ? fallback.text
                : context.contractError(
                      fallback,
                      "Expected a pinned default naming an export.",
                  );
        },
    };
}

/**
 * `createSprite2DLayer`'s defaults. The pivot is two lanes the pin
 * defaults one at a time (`opts.pivot?.[i] ?? <lane>`), read lane by lane
 * off the layer literal that writes them.
 */
export const sprite2DLayerDefaults = once(() => {
    const layer = factory("src/sprite/sprite-2d.ts", "createSprite2DLayer");
    const pivot = layer.context.unwrapExpression(
        layer.context.propertyInitializer(
            layer.context.objectInitializer(layer.declaration, "layer"),
            "pivot",
        ),
    );
    if (!ts.isArrayLiteralExpression(pivot) || pivot.elements.length !== 2) {
        return layer.context.contractError(
            pivot,
            "Expected createSprite2DLayer to default a two-lane pivot.",
        );
    }
    const lane = (index: number): number =>
        layer.context.numericValue(
            nullishFallback(
                layer.context,
                pivot.elements[index]!,
                `pivot[${index}]`,
            ),
            layer.file,
        );
    return {
        /** The export `blendMode` falls back to (`spriteBlendAlpha`). */
        blendMode: layer.export({ local: "blendMode" }),
        /** `Math.max(1, opts.capacity ?? DEFAULT_CAPACITY)`'s default. */
        capacity: layer.number({ wrapped: "capacity" }),
        depth: layer.string({ local: "depth" }),
        opacity: layer.number({ member: "opacity" }),
        visible: layer.flag({ member: "visible" }),
        order: layer.number({ member: "order" }),
        layerZ: layer.number({ member: "layerZ" }),
        pivot: [lane(0), lane(1)] as const,
    };
});

/**
 * The billboard systems' defaults: `createBillboardSystem`'s own, the
 * opacity `resolveOpacity` resolves, and the axis the facing factory
 * hands it.
 */
export const billboardSystemDefaults = once(() => {
    const module = "src/sprite/billboard-sprite.ts";
    const system = factory(module, "createBillboardSystem");
    const facing = factory(module, "createFacingBillboardSystem");
    const call = facing.context.callExpression(
        facing.declaration,
        "createBillboardSystem",
    );
    const axis = call.arguments[2];
    if (!axis) {
        return facing.context.contractError(
            call,
            "Expected createFacingBillboardSystem to hand its axis on.",
        );
    }
    return {
        blendMode: system.export({ local: "blendMode" }),
        capacity: system.number({ wrapped: "capacity" }),
        visible: system.flag({ member: "visible" }),
        opacity: factory(module, "resolveOpacity").number({
            local: "opacity",
        }),
        facingAxis: facing.context.numericTuple(axis, facing.file),
    };
});

/**
 * `loadSpriteAtlas`'s two premultiplication flags, and the address mode its
 * texture options literal stamps before the caller's spread.
 */
export const loadSpriteAtlasDefaults = once(() => {
    const loader = factory(
        "src/sprite/shared/sprite-atlas.ts",
        "loadSpriteAtlas",
    );
    const texture = loader.context.objectInitializer(
        loader.declaration,
        "texOpts",
    );
    const addressMode = (name: string): string =>
        loader.context.stringValue(
            loader.context.propertyInitializer(texture, name),
            loader.file,
        );
    return {
        premultipliedAlpha: loader.flag({ member: "premultipliedAlpha" }),
        premultiplyOnLoad: loader.flag({ member: "premultiplyOnLoad" }),
        addressModeU: addressMode("addressModeU"),
        addressModeV: addressMode("addressModeV"),
    };
});

/** The default of a factory's own parameter (`intensity = 1.0`). */
function parameterDefault(
    { context, declaration }: ReturnType<typeof factory>,
    name: string,
): ts.Expression {
    const parameter = declaration.parameters.find(
        (candidate) =>
            ts.isIdentifier(candidate.name) && candidate.name.text === name,
    );
    return parameter?.initializer
        ? context.unwrapExpression(parameter.initializer)
        : context.contractError(
              declaration,
              `Expected ${declaration.name?.text ?? "a pinned factory"} to default its '${name}'.`,
          );
}

/** The named lanes of a pinned `{ r, g, b, a }` or `{ x, y, z }` default. */
function lanes(
    { context, file }: ReturnType<typeof factory>,
    value: ts.Expression,
    names: string,
): number[] {
    const literal = context.unwrapExpression(value);
    return ts.isObjectLiteralExpression(literal)
        ? [...names].map((name) =>
              context.numericValue(
                  context.propertyInitializer(literal, name),
                  file,
              ),
          )
        : context.contractError(
              literal,
              `Expected a pinned { ${[...names].join(", ")} } default.`,
          );
}

const lightFactory = (kind: LightKind): ReturnType<typeof factory> => {
    const { modulePath, factory: symbol } = lightKindFacts[kind];
    return factory(modulePath, symbol);
};

/** Each light factory's default intensity. */
const lightIntensities = new Map<LightKind, number>();
export function lightIntensityDefault(kind: LightKind): number {
    let value = lightIntensities.get(kind);
    if (value === undefined) {
        const light = lightFactory(kind);
        value = light.context.numericValue(
            parameterDefault(light, "intensity"),
            light.file,
        );
        lightIntensities.set(kind, value);
    }
    return value;
}

/** `createHemisphericLight`'s default direction. */
export const hemisphericDirectionDefault = once(() => {
    const light = lightFactory("hemispheric");
    return light.context.numericTuple(
        parameterDefault(light, "direction"),
        light.file,
    );
});

/** `createSpriteRenderer`'s `opts.clearValue ?? { r, g, b, a }`. */
export const spriteRendererClearColor = once(() => {
    const renderer = factory(
        "src/sprite/sprite-renderer.ts",
        "createSpriteRenderer",
    );
    return lanes(
        renderer,
        pinnedOptionFallback(renderer.context, renderer.declaration, {
            member: "clearValue",
        }),
        "rgba",
    );
});

/** `createEffectRenderer`'s `options?.clearColor ?? { r, g, b, a }`. */
export const effectRendererClearColor = once(() => {
    const renderer = factory(
        "src/effect/effect-renderer.ts",
        "createEffectRenderer",
    );
    return lanes(
        renderer,
        pinnedOptionFallback(renderer.context, renderer.declaration, {
            local: "clearColor",
        }),
        "rgba",
    );
});

/** `createEffectRenderTask`'s `config.clearColor ??= { r, g, b, a }`. */
export const effectRenderTaskClearColor = once(() => {
    const task = factory(
        "src/effect/effect-renderer.ts",
        "createEffectRenderTask",
    );
    const [store] = task.context.findNodes(
        task.declaration,
        (node): node is ts.BinaryExpression =>
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind ===
                ts.SyntaxKind.QuestionQuestionEqualsToken &&
            task.context.expressionMatchesShape(node.left, "config.clearColor"),
    );
    return store
        ? lanes(task, store.right, "rgba")
        : task.context.contractError(
              task.declaration,
              "Expected createEffectRenderTask to default its clear colour.",
          );
});

/** `createBankedFreeCamera`'s default up vector. */
export const bankedFreeCameraUp = once(() => {
    const camera = factory(
        "src/camera/banked-free-camera.ts",
        "createBankedFreeCamera",
    );
    return lanes(camera, parameterDefault(camera, "up"), "xyz");
});
