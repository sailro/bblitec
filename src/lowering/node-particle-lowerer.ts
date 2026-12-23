// Particle rendering lowers pinned synchronization over frozen or live raw columns.
import ts from "typescript";
import {
    cppArrayDeclaration,
    doubleLiteral,
    floatLiteral,
} from "../cpp-literals.js";
import { LoweredSource, LoweringContext } from "./context.js";
import {
    blendFactorySymbol,
    nativeBlendFactor,
    pinnedBlendSwitchArms,
} from "./pinned-blend-table.js";
import {
    decodeAtlasImageCpp,
    gridSpriteAtlasFramesCpp,
    pushAtlasHandleCpp,
} from "./pinned-grid-atlas.js";
import {
    pinnedDefaultFlag,
    pinnedDefaultNumber,
    pinnedDefaultVec2,
} from "./pinned-material-defaults.js";
import { sprite2DLayerDefaults } from "./pinned-factory-defaults.js";
import { pixelsTextureOptionsCpp } from "../pinned-address-modes.js";
import type { NodeParticleSystemBake } from "../pinned-node-particle.js";
import {
    type LiveGraph,
    type LiveSystemFacts,
    type LoweredLiveSystem,
    type NodeParticleSnapshot,
    NodeParticleLiveLowerer,
} from "./node-particle-live-lowerer.js";
import type { CompileAsset, PixelsTextureSource } from "../compiler/types.js";
import { recordAt } from "../compiler/record-access.js";
import {
    particleBillboardPresentation,
    particleBillboardSync,
    particleRenderColumns,
    particleRenderColumnsDeclaration,
    particleRenderColumnsCpp,
    particleSpriteSync,
} from "./particle-sprite-sync.js";

const billboardModule = "src/particle/particle-billboard.ts";
const blendModule = "src/particle/particle-blend.ts";
const sceneModule = "src/particle/particle-scene.ts";
const blendSceneModule = "src/particle/particle-billboard-scene.ts";
const sprite2dModule = "src/particle/particle-sprite-2d.ts";
const sprite2dBlendModule = "src/particle/particle-sprite-2d-blend-modes.ts";

/** One baked system, with the asset its texture packaged under. */
export interface NodeParticleSystemEmit {
    bake: NodeParticleSystemBake;
    /**
     * Whether this system's set reached the exact-blend chain
     * (`buildNodeParticleSetWithBlendModes` or the enabler over any
     * builder). It selects which mapping the blend takes: the plain
     * builder's three-arm `blendForMode`, or `createParticleBlend`'s five.
     */
    exactBlend: boolean;
    /** `assets/<output>` of the packaged texture, for a graph texture. */
    textureAsset: string;
    /**
     * The native expression for a texture SCENE CODE assigned, which is a
     * `createTexture2DFromPixels` and therefore carries the pixels loader's
     * own sampler rather than `loadTexture2D`'s. The atlas is built from
     * that texture, exactly as `createGridSpriteAtlas` builds it from the
     * `Texture2D` the pin was handed.
     */
    texturePixels?: PixelsTextureSource;
    /**
     * The asset record the caller registers and materializes. The bake
     * builds it because only the pin knows the URL it resolved, and the
     * caller owns the manifest it belongs to.
     */
    asset?: CompileAsset;
    /**
     * A native simulation, driven by source calls or a registrar's frame
     * callback. The bake row above then carries
     * only what the atlas builder reads (the texture and its size); the
     * simulation is lowered from the graph and checked against the facts
     * the executed pin reported about its own build.
     */
    live?: { graph: LiveGraph; facts: LiveSystemFacts; provider?: true };
    continuation?: {
        graph: LiveGraph;
        facts: LiveSystemFacts;
        snapshot: NodeParticleSnapshot;
    };
}

/**
 * One registrar call, as the systems it actually walked.
 *
 * A set's system list is the graph's answer and `systems.push` can add one
 * built elsewhere, so the membership is the bake's observation rather than
 * a set index matched again at run time. `registerNodeParticleSet` needs
 * nothing else; the pure-2D call adds its own mapping below.
 */
export interface NodeParticleRegistrationEmit {
    systems: ReadonlyArray<{ set: number; system: number }>;
    autoStart?: boolean;
}

/**
 * One `registerNodeParticleSet2D*` call: the same walked systems, plus the
 * mapping constants, which unlike the system list are the scene's own.
 */
export interface NodeParticleSprite2DEmit extends NodeParticleRegistrationEmit {
    exact: boolean;
    /** Frozen simulation whose shared sprite-sheet cells remain live. */
    retainFrozen?: true;
    /**
     * `options.autoStart ?? true`: whether the registrar starts each
     * system. The frozen registrar replays it in the driver; the live one
     * calls the system's own start.
     */
    autoStart: boolean;
    pixelsPerUnit: number;
    originPx: readonly [number, number];
    invertY: boolean;
    opacity?: number;
    visible?: boolean;
    order?: number;
}

/**
 * The `set:system` key a baked system is looked up by.
 *
 * A system carries the pair it was BUILT as, and both registrars report the
 * pairs they walked, so every membership question in the family is one set
 * lookup on this key — here rather than spelled out at each of them.
 */
export function nodeParticleKey(entry: {
    set: number;
    system: number;
}): string {
    return `${entry.set}:${entry.system}`;
}

/** Every system a list of registrations or bindings walked. */
export function expandedSystems(
    bindings: readonly NodeParticleRegistrationEmit[],
): Set<string> {
    return new Set(
        bindings.flatMap((binding) => binding.systems.map(nodeParticleKey)),
    );
}

/**
 * Lowers the pinned particle-to-billboard bridge.
 *
 * Frozen columns fill their bridge once. Supported live graphs share the
 * same atlas and blend machinery while their registrar animates and syncs
 * from native columns each frame. Provider-backed systems additionally
 * expose the source-ordered lifecycle operations emitted by the compiler.
 */
export class NodeParticleLowerer {
    public constructor(private readonly context: LoweringContext) {}

    // -----------------------------------------------------------------
    // Pinned contracts
    // -----------------------------------------------------------------

    /**
     * A three-arm `blendForMode`, as the C++ the mapping is.
     *
     * The family owns TWO of these — `particle-billboard.ts` maps the same
     * three numbers onto billboard descriptors and `particle-sprite-2d.ts`
     * onto the 2D ones, whose alpha factors differ — so each is read from
     * its own declaration and neither is restated here. A pin that adds a
     * fourth arm fails in whichever module grew it.
     */
    private blendForModeCpp(
        module: string,
        family: "billboard" | "sprite",
        cppName: string,
        label: string,
    ): string {
        const { file, declaration } = this.context.functionDeclaration(
            module,
            "blendForMode",
        );
        const constant = (name: string): number =>
            this.context.numericValue(
                this.context.variableInitializer(file, name),
                file,
            );
        const returns = this.context
            .findNodes(declaration.body!, ts.isReturnStatement)
            .map((statement) => statement.expression);
        if (returns.length !== 3) {
            this.context.contractError(
                declaration,
                `${label} changed; expected three returns.`,
            );
        }
        const prefix =
            family === "billboard" ? "billboardBlend" : "spriteBlend";
        const arms: ReadonlyArray<readonly [string, number | null]> = [
            [`${prefix}Alpha`, constant("BLENDMODE_STANDARD")],
            [`${prefix}OneOne`, constant("BLENDMODE_ONEONE")],
            [`${prefix}Additive`, null],
        ];
        const lines = [
            `// ${module.split("/").pop()}#blendForMode.`,
            `SpriteBlendDescriptor ${cppName}(int mode) {`,
        ];
        for (const [index, [exportName, mode]] of arms.entries()) {
            this.context.assertExpressionShape(
                returns[index]!,
                exportName,
                `${label} arm ${index}`,
            );
            const factory = blendFactorySymbol(family, exportName);
            lines.push(
                mode === null
                    ? `    return ${factory}();`
                    : `    if (mode == ${mode}) return ${factory}();`,
            );
        }
        lines.push("}");
        return lines.join("\n");
    }

    /**
     * `createParticleBlend`, as the C++ the five-arm mapping is.
     *
     * This is the second mapping in the family and the exact one: the plain
     * builder's `blendForMode` names three public descriptors, while the
     * enabler resolves a private descriptor per mode -- including the two
     * Babylon.js modes the plain path degrades to Add. Both are read from
     * their own declarations rather than tabulated here, so a factor the pin
     * edits changes what we emit and a sixth arm refuses.
     */
    /**
     * How many render passes each serialized blend mode draws, read off the
     * pin's own arms.
     *
     * `createParticleBlend` carries the count as `createBlend`'s last
     * argument, so it is pinned data like the factors beside it — and the
     * same data decides which SHADER PROGRAMS a scene deploys. Reading it
     * once here is what keeps the two answers from drifting: a pin that
     * gave a third mode a second pass would otherwise emit correct C++
     * beside the wrong shader set.
     */
    public particlePassesByMode(): ReadonlyMap<number, number> {
        const { file, arms } = this.createBlendArms();
        const passes = new Map<number, number>();
        for (const { mode, call } of arms) {
            if (mode === undefined) continue;
            const count = call.arguments[5];
            passes.set(
                mode,
                count ? this.context.numericValue(count, file) : 0,
            );
        }
        return passes;
    }

    /**
     * `createParticleBlend`'s arms, each asserted to be the `createBlend`
     * call both readers above and below take their data from.
     */
    private createBlendArms(): {
        file: ts.SourceFile;
        declaration: ts.FunctionDeclaration;
        arms: { mode: number | undefined; call: ts.CallExpression }[];
    } {
        const { file, declaration, arms } = pinnedBlendSwitchArms(
            this.context,
            blendModule,
            "createParticleBlend",
        );
        return {
            file,
            declaration,
            arms: arms.map(({ mode, clause, returned }) => {
                if (
                    !returned ||
                    !ts.isCallExpression(returned) ||
                    !ts.isIdentifier(returned.expression) ||
                    returned.expression.text !== "createBlend"
                ) {
                    return this.context.contractError(
                        clause,
                        "createParticleBlend's arms are createBlend calls.",
                    );
                }
                return { mode, call: returned };
            }),
        };
    }

    private particleBlendCpp(): string {
        const { file, declaration, arms } = this.createBlendArms();
        const factory = this.context.functionDeclaration(
            blendModule,
            "createBlend",
        );
        // `createBlend` writes one add-operation state around the four
        // factors it is handed, so what varies per arm is exactly its
        // arguments; the shape around them is asserted once.
        const descriptor = this.context.findNodes(
            factory.declaration.body!,
            ts.isObjectLiteralExpression,
        )[0];
        if (!descriptor) {
            this.context.contractError(
                factory.declaration,
                "particle createBlend no longer returns a descriptor.",
            );
        }
        this.context.assertExpressionShape(
            this.context.propertyInitializer(descriptor, "_depthMode"),
            '"transparent"',
            "particle blend depth mode",
        );
        const state = this.context.propertyInitializer(
            descriptor,
            "_descriptor",
        );
        if (!ts.isObjectLiteralExpression(state)) {
            this.context.contractError(
                state,
                "particle createBlend's descriptor changed.",
            );
        }
        for (const side of ["color", "alpha"] as const) {
            const value = this.context.propertyInitializer(state, side);
            if (!ts.isObjectLiteralExpression(value)) {
                this.context.contractError(
                    value,
                    `particle createBlend's ${side} changed.`,
                );
            }
            this.context.assertExpressionShape(
                this.context.propertyInitializer(value, "srcFactor"),
                `${side}Src`,
                `particle blend ${side} source`,
            );
            this.context.assertExpressionShape(
                this.context.propertyInitializer(value, "dstFactor"),
                `${side}Dst`,
                `particle blend ${side} destination`,
            );
            this.context.assertExpressionShape(
                this.context.propertyInitializer(value, "operation"),
                '"add"',
                `particle blend ${side} operation`,
            );
        }
        const lines = [
            "// particle-blend.ts#createParticleBlend: the exact Babylon.js",
            "// particle blend for a serialized mode, with the pass count the",
            "// pin carries on the descriptor itself.",
            "SpriteBlendDescriptor create_particle_blend(int mode) {",
            "    SpriteBlendDescriptor blend;",
            "    blend.enabled = true;",
            "    blend.depth_mode = BillboardDepthMode::transparent;",
            "    blend.premultiplied_opacity = false;",
        ];
        let fallback: string | undefined;
        for (const { mode, call } of arms) {
            const [, colorSrc, colorDst, alphaSrc, alphaDst, passes] =
                call.arguments;
            const factor = (
                expression: ts.Expression | undefined,
                what: string,
            ): string => {
                if (!expression) {
                    this.context.contractError(
                        call,
                        `createParticleBlend arm is missing its ${what}.`,
                    );
                }
                return nativeBlendFactor(
                    this.context.stringValue(expression, file),
                );
            };
            const body = [
                `        blend.color.src = SpriteBlendFactor::${factor(colorSrc, "colour source")};`,
                `        blend.color.dst = SpriteBlendFactor::${factor(colorDst, "colour destination")};`,
                `        blend.alpha.src = SpriteBlendFactor::${factor(alphaSrc, "alpha source")};`,
                `        blend.alpha.dst = SpriteBlendFactor::${factor(alphaDst, "alpha destination")};`,
                `        blend.particle_passes = ${
                    passes ? this.context.numericValue(passes, file) : 0
                };`,
                "        return blend;",
            ].join("\n");
            if (mode === undefined) {
                fallback = body;
                continue;
            }
            lines.push(`    if (mode == ${mode}) {`, body, "    }");
        }
        if (fallback === undefined) {
            this.context.contractError(
                declaration,
                "createParticleBlend no longer has a default arm.",
            );
        }
        lines.push(fallback, "}");
        return lines.join("\n");
    }

    /**
     * `addFacingBillboardSystemWithParticleBlend`: the enabler's own rule for
     * which systems take the specialized path.
     *
     * Only the descriptor's `_particlePasses` decides it — a mode without one
     * delegates to the ordinary registrar — which is why the native record
     * carries the pass count rather than the mode.
     */
    private assertParticleBlendRegistrar(): void {
        const { declaration } = this.context.functionDeclaration(
            blendSceneModule,
            "addFacingBillboardSystemWithParticleBlend",
        );
        const guard = this.context.findNodes(
            declaration.body!,
            ts.isIfStatement,
        )[0];
        if (!guard) {
            this.context.contractError(
                declaration,
                "The particle blend registrar no longer forks on the " +
                    "descriptor's pass count.",
            );
        }
        this.context.assertExpressionShape(
            guard.expression,
            "billboard.blendMode._particlePasses",
            "particle blend registrar fork",
        );
        this.context.assertStatementShapes(
            guard,
            ts.isBlock(guard.thenStatement)
                ? guard.thenStatement.statements
                : [guard.thenStatement],
            `attachParticleMultiplyShader(billboard);
             billboard._sceneBuilder = (engine, buildBase) => buildParticleBlendBillboardRenderable(engine, billboard, buildBase);`,
            "particle blend scene attachment",
        );
        this.context.assertExpressionShape(
            this.context.callExpression(
                declaration,
                "addBillboardSystemToScene",
            ),
            "addBillboardSystemToScene(scene, billboard)",
            "particle billboard collection membership",
        );
    }

    /**
     * `registerNodeParticleSet`'s own body, as the two calls it makes per
     * system plus the per-frame callback it appends.
     *
     * The callback is what the frozen bake has to answer for, and it does so
     * by measurement rather than by argument: the driver takes each
     * registered system's state, steps it once more, and reports whether
     * anything moved. `assertRegistrable` refuses when it did.
     */
    private assertRegistrationRules(): void {
        const { declaration } = this.context.functionDeclaration(
            sceneModule,
            "registerNodeParticleSet",
        );
        for (const name of [
            "createParticleBillboard",
            "startParticleSystem",
            "animateParticleSystem",
            "syncParticleBillboard",
        ]) {
            if (!this.context.hasCall(declaration, name)) {
                this.context.contractError(
                    declaration,
                    `registerNodeParticleSet no longer calls '${name}'.`,
                );
            }
        }
        // The default half of the shape comes from the table the intrinsic
        // reads, so the resolved `autoStart` and the pin's own fallback are
        // one value with one anchor.
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "autoStart"),
            `options.autoStart ?? ${pinnedDefaultFlag(
                "nodeParticleAutoStart",
            )}`,
            "registerNodeParticleSet autoStart",
        );
        // The registrar the pin picks per system: the enabler's, when one is
        // installed, and `addBillboardSystemToScene` otherwise. Both reach the
        // same generated add; which blend the system carries is what differs,
        // and that is decided where the system is built.
        const registrar = this.context.findNodes(
            declaration.body!,
            ts.isParenthesizedExpression,
        )[0];
        if (!registrar) {
            this.context.contractError(
                declaration,
                "registerNodeParticleSet no longer selects its registrar.",
            );
        }
        this.context.assertExpressionShape(
            registrar.expression,
            "system._registerBillboard ?? addBillboardSystemToScene",
            "registerNodeParticleSet registrar",
        );
    }

    /**
     * The pinned grid-atlas cell rule, stated once for the two factories
     * that both declare it: a sprite sheet's positive cell size wins,
     * otherwise the whole texture is one cell.
     */
    private assertAtlasCellRule(
        atlasOptions: ts.ObjectLiteralExpression,
        labelPrefix: string,
    ): void {
        this.context.assertExpressionShape(
            this.context.propertyInitializer(atlasOptions, "cellWidthPx"),
            "sheet && sheet.cellWidth > 0 ? sheet.cellWidth : texture.width",
            `${labelPrefix} cell width`,
        );
        this.context.assertExpressionShape(
            this.context.propertyInitializer(atlasOptions, "cellHeightPx"),
            "sheet && sheet.cellHeight > 0 ? sheet.cellHeight : texture.height",
            `${labelPrefix} cell height`,
        );
    }

    /**
     * `createParticleSprite2DBridge`'s own rules: the atlas it grids, and
     * the layer it makes.
     *
     * The mirror of `assertBillboardRules`, and needed for the same reason:
     * the bridge has its OWN cell rule and its OWN layer options, so a port
     * that reused the billboard's answers would keep agreeing only while the
     * two pinned expressions happened to match. Returns the depth and pivot
     * the bridge's own layer literal names, which the generated registrar
     * emits rather than restating.
     */
    private sprite2dBridgeRules(): {
        depth: string;
        pivot: readonly [number, number];
    } {
        const { declaration } = this.context.functionDeclaration(
            sprite2dModule,
            "createParticleSprite2DBridge",
        );
        this.assertSprite2dDefaults(declaration);
        const call = (name: string): ts.CallExpression =>
            this.context.callExpression(declaration, name);
        const atlasOptions = call("createGridSpriteAtlas").arguments[1];
        if (!atlasOptions || !ts.isObjectLiteralExpression(atlasOptions)) {
            this.context.contractError(
                declaration,
                "The pure-2D bridge's atlas options changed.",
            );
        }
        // The same cell rule the billboard bridge states, which is what lets
        // one baked cell size serve both.
        this.assertAtlasCellRule(atlasOptions, "pure-2D bridge atlas");
        const layerOptions = call("createSprite2DLayer").arguments[1];
        if (!layerOptions || !ts.isObjectLiteralExpression(layerOptions)) {
            this.context.contractError(
                declaration,
                "The pure-2D bridge's layer options changed.",
            );
        }
        this.context.assertExpressionShape(
            this.context.propertyInitializer(layerOptions, "capacity"),
            "system.buffer.capacity",
            "pure-2D bridge layer capacity",
        );
        const file = declaration.getSourceFile();
        const depth = this.context.stringValue(
            this.context.propertyInitializer(layerOptions, "depth"),
            file,
        );
        const pivot = this.context.unwrapExpression(
            this.context.propertyInitializer(layerOptions, "pivot"),
        );
        if (
            !ts.isArrayLiteralExpression(pivot) ||
            pivot.elements.length !== 2
        ) {
            this.context.contractError(
                pivot,
                "The pure-2D bridge's layer pivot changed.",
            );
        }
        return {
            depth,
            pivot: [
                this.context.numericValue(pivot.elements[0]!, file),
                this.context.numericValue(pivot.elements[1]!, file),
            ],
        };
    }

    /**
     * The pure-2D bridge's mapping defaults, asserted against the table
     * the intrinsic resolves them from (`pinned-material-defaults.ts`).
     *
     * These `?? d` fallbacks never pass through a UBO writer's discard
     * site, so the anchor lives here, beside the family's other pinned
     * shapes: the default half of each expected shape is BUILT from the
     * table entry, which makes the intrinsic's resolved value and the
     * pin's own fallback one number with one guard.
     */
    private assertSprite2dDefaults(declaration: ts.FunctionDeclaration): void {
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "pixelsPerUnit"),
            `options.pixelsPerUnit ?? ${pinnedDefaultNumber(
                "sprite2dPixelsPerUnit",
            )}`,
            "pure-2D bridge pixelsPerUnit default",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "origin"),
            `options.originPx ?? [${pinnedDefaultVec2("sprite2dOriginPx").join(
                ", ",
            )}]`,
            "pure-2D bridge originPx default",
        );
        const returned = this.context
            .findNodes(declaration.body!, ts.isReturnStatement)
            .map((statement) => statement.expression)
            .find(
                (expression): expression is ts.ObjectLiteralExpression =>
                    expression !== undefined &&
                    ts.isObjectLiteralExpression(expression),
            );
        if (!returned) {
            this.context.contractError(
                declaration,
                "createParticleSprite2DBridge no longer returns its " +
                    "bridge record literal.",
            );
        }
        this.context.assertExpressionShape(
            this.context.propertyInitializer(returned, "invertY"),
            `options.invertY ?? ${pinnedDefaultFlag("sprite2dInvertY")}`,
            "pure-2D bridge invertY default",
        );
        const registrar = this.context.functionDeclaration(
            sprite2dModule,
            "registerNodeParticleSet2D",
        ).declaration;
        const autoStartShape = `options.autoStart ?? ${pinnedDefaultFlag(
            "sprite2dAutoStart",
        )}`;
        if (
            !this.context
                .findNodes(registrar.body!, ts.isIfStatement)
                .some((statement) =>
                    this.context.expressionMatchesShape(
                        statement.expression,
                        autoStartShape,
                    ),
                )
        ) {
            this.context.contractError(
                registrar,
                "registerNodeParticleSet2D no longer gates its start on " +
                    `'${autoStartShape}'.`,
            );
        }
    }

    /**
     * The exact Sprite2D Multiply fragment, as the pin's own text.
     *
     * It is the billboard fragment with the layer's opacity in place of the
     * system's, read out of the module that owns it rather than restated,
     * so the sprite composer wraps the pin's body exactly as it wraps a
     * scene's.
     */
    public sprite2dMultiplyFragment(): string {
        return this.context.pinnedString(
            sprite2dBlendModule,
            "MULTIPLY_FRAGMENT_WGSL",
        );
    }

    /**
     * The exact bridge's own rules: which descriptor replaces the layer's,
     * and that a two-pass mode adds a second layer over the SAME atlas
     * rather than a second system.
     */
    private assertSprite2dExactRules(): void {
        const { declaration } = this.context.functionDeclaration(
            sprite2dBlendModule,
            "createParticleSprite2DBridgeWithBlendModes",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "blendMode"),
            "createParticleBlend(system.blendMode)",
            "exact pure-2D bridge blend",
        );
        for (const name of [
            "setLayerBlendMode",
            "attachMultiplyShader",
            "createAdditionalPass",
        ]) {
            if (!this.context.hasCall(declaration, name)) {
                this.context.contractError(
                    declaration,
                    `The exact pure-2D bridge no longer calls '${name}'.`,
                );
            }
        }
        const additional = this.context.functionDeclaration(
            sprite2dBlendModule,
            "createAdditionalPass",
        );
        this.context.assertExpressionShape(
            this.context.callExpression(
                additional.declaration,
                "createSprite2DLayer",
            ).arguments[0]!,
            "source.atlas",
            "exact pure-2D second pass atlas",
        );
    }

    /**
     * `createParticleBillboard`'s own rules: which cell size the atlas takes,
     * and what the facing system is built with.
     */
    private assertBillboardRules(): void {
        const { declaration } = this.context.functionDeclaration(
            billboardModule,
            "createParticleBillboard",
        );
        const call = (name: string): ts.CallExpression =>
            this.context.callExpression(declaration, name);
        const atlasOptions = call("createGridSpriteAtlas").arguments[1];
        if (!atlasOptions || !ts.isObjectLiteralExpression(atlasOptions)) {
            this.context.contractError(
                declaration,
                "createParticleBillboard's atlas options changed.",
            );
        }
        this.assertAtlasCellRule(atlasOptions, "particle atlas");
        const systemOptions = call("createFacingBillboardSystem").arguments[1];
        if (!systemOptions || !ts.isObjectLiteralExpression(systemOptions)) {
            this.context.contractError(
                declaration,
                "createParticleBillboard's system options changed.",
            );
        }
        if (systemOptions.properties.length !== 4) {
            this.context.contractError(
                systemOptions,
                "createParticleBillboard names " +
                    `${systemOptions.properties.length} system options; four ` +
                    "are lowered.",
            );
        }
        this.context.assertExpressionShape(
            this.context.propertyInitializer(systemOptions, "capacity"),
            "system.buffer.capacity",
            "particle billboard capacity",
        );
        this.context.assertExpressionShape(
            this.context.propertyInitializer(systemOptions, "blendMode"),
            "blendForMode(system.blendMode)",
            "particle billboard blend",
        );
        // Validate order, visible, _sortDistance, _depthCompare, and attachParticleShader
        // through the shared single owner in particle-sprite-sync.ts.
        particleBillboardPresentation(this.context);
    }

    // -----------------------------------------------------------------
    // Emission
    // -----------------------------------------------------------------

    public lower(
        systems: readonly NodeParticleSystemEmit[],
        sprite2d: readonly NodeParticleSprite2DEmit[] = [],
        registrations: readonly NodeParticleRegistrationEmit[] = [],
        /**
         * A preformatted " (reached from <file:line>)" suffix naming the
         * scene call site that pulled the particle family in, appended to
         * the bake refusals; empty when the caller has no site to name.
         */
        refusalSite = "",
    ): LoweredSource {
        this.assertBillboardRules();
        // Every registrar upstream installs a per-frame step: the scene
        // one appends to `scene._beforeRender`, and BOTH pure-2D ones push
        // onto `renderer._beforeUpdate`. The frozen fold has to answer for
        // all of them, so the hooked set is derived once here rather than
        // read off whichever call site happened to be checked.
        const hooked = expandedSystems(sprite2d);
        const registeredSystems = expandedSystems(registrations);
        const isRegistered = (entry: NodeParticleSystemEmit): boolean =>
            registeredSystems.has(nodeParticleKey(entry.bake));
        // Which halves of the family this scene reaches. The two render
        // targets are exclusive per system, so a system a pure-2D binding
        // took draws no billboard — and a scene of nothing but bridges
        // compiles no billboard code at all.
        const usesBillboard = (entry: NodeParticleSystemEmit): boolean =>
            isRegistered(entry) || !hooked.has(nodeParticleKey(entry.bake));
        for (const entry of systems) {
            if (
                entry.continuation &&
                (isRegistered(entry) ||
                    !hooked.has(nodeParticleKey(entry.bake)))
            ) {
                throw new Error(
                    `Runtime particle initialization requires a pure-2D registration.${refusalSite}`,
                );
            }
            this.assertBakeable(
                entry,
                isRegistered(entry) || hooked.has(nodeParticleKey(entry.bake)),
                usesBillboard(entry),
                refusalSite,
            );
        }
        // The exact blend table is reached by either half: the billboard
        // enabler, or a pure-2D binding. EVERY pure-2D registrar references
        // it, because the emitted body carries both arms of its own
        // `bridge.exact ? …` fork, so the table's presence follows the
        // registrar rather than the binding's mode.
        const exact =
            systems.some((entry) => entry.exactBlend) || sprite2d.length > 0;
        const registered = registrations.length > 0;
        if (exact) {
            this.assertParticleBlendRegistrar();
        }
        if (registered) {
            this.assertRegistrationRules();
        }
        const sprite2dLayer =
            sprite2d.length > 0 ? this.sprite2dBridgeRules() : undefined;
        if (sprite2d.some((binding) => binding.exact)) {
            this.assertSprite2dExactRules();
        }
        // The live half: every system a live binding walks is lowered from
        // its graph, and the registrar for such a binding is the pin's own
        // per-frame animate-and-sync rather than a one-time fill.
        const liveSystems = systems.filter((entry) => entry.live);
        const liveRequests = new Set<number>();
        sprite2d.forEach((binding, request) => {
            const walked = binding.systems.map(nodeParticleKey);
            const live = walked.filter((key) =>
                liveSystems.some(
                    (entry) => nodeParticleKey(entry.bake) === key,
                ),
            );
            if (live.length === 0) return;
            if (live.length !== walked.length) {
                throw new Error(
                    "A pure-2D node-particle binding walks both live and " +
                        `frozen systems; the registrar takes one kind.${refusalSite}`,
                );
            }
            liveRequests.add(request);
        });
        const liveLowerer = new NodeParticleLiveLowerer(this.context);
        const nativeSystems = systems.filter(
            (entry) => entry.live || entry.continuation,
        );
        const lowered = new Map(
            nativeSystems.map((entry) => [
                nodeParticleKey(entry.bake),
                liveLowerer.lowerSystem(
                    (entry.live ?? entry.continuation)!.graph,
                    (entry.live ?? entry.continuation)!.facts,
                    entry.live?.provider,
                    entry.continuation?.snapshot,
                ),
            ]),
        );
        const simulation =
            nativeSystems.length > 0
                ? `${liveLowerer.sharedSource()}\n${[...lowered.values()].map((system) => system.source).join("\n\n")}`
                : "";
        const live =
            liveRequests.size > 0
                ? this.liveSectionCpp(lowered, sprite2d, liveRequests)
                : undefined;
        const providers = liveSystems.filter((entry) => entry.live!.provider);
        const native =
            providers.length > 0
                ? this.nativeSectionCpp(providers, lowered, registrations)
                : undefined;
        const retained = sprite2d.some((binding) => binding.retainFrozen);
        const frozen =
            retained ||
            systems.some((entry) => entry.bake.bufferColumns !== undefined)
                ? this.frozenSectionCpp(systems, sprite2d, lowered)
                : undefined;
        if (retained) this.assertLiveRules();
        const billboard = systems.some(usesBillboard);
        const provenance = this.context.provenance(
            billboardModule,
            "createParticleBillboard,syncParticleBillboard",
            "over a node-particle state baked at generation",
        );
        return {
            modulePath: billboardModule,
            symbolName: "createParticleBillboard,syncParticleBillboard",
            header: `#pragma once

// ${provenance}
#include <bblite/runtime.hpp>
${frozen || native ? "#include <bblite/js_data.hpp>\n" : ""}\

namespace bbl::upstream {

${
    !billboard
        ? ""
        : `/**
 * The billboard createParticleBillboard builds for one frozen node-particle
 * system: the pin's grid atlas over the texture the graph loaded, at the
 * buffer's capacity, on the blend its mode selects.
 */
BillboardSystemHandle create_node_particle_billboard(
    Engine& engine,
    int set_index,
    int system_index);

/**
 * syncParticleBillboard over the baked buffer: one
 * addBillboardSpriteIndex per live particle, in buffer order.
 */
void sync_node_particle_billboard(
    Engine& engine,
    int set_index,
    int system_index,
    BillboardSystemHandle billboard);`
}
${
    !registered
        ? ""
        : `
/**
 * registerNodeParticleSet over a set the scene froze: one billboard per
 * system, in \`set.systems\` order, each synced once and added to the scene.
 *
 * The pin's per-frame callback animates and re-synchronizes, and both are
 * the identity here: generation measured a further step against the baked
 * state and refused the registration when anything moved.
 */
void register_node_particle_set(
    Engine& engine,
    Scene& scene,
    int request);
`
}
${
    sprite2d.length === 0
        ? ""
        : `
/**
 * registerNodeParticleSet2D over a set the scene froze: one bridge-owned
 * Sprite2D layer per system, packed from the baked columns and attached to
 * the renderer in the pin's own order. The exact binding adds the Multiply
 * fragment and, for mode 4, the second Add layer over the same atlas.
 */
void register_node_particle_set_2d(
    Engine& engine,
    SpriteRendererHandle renderer,
    int request, std::optional<std::array<double, 2>> origin = {});
`
}${live?.header ?? ""}${native?.header ?? ""}${frozen?.header ?? ""}
}  // namespace bbl::upstream
`,
            source: `// ${provenance}
#include <bblite/pal.hpp>
#include <bblite/pal_image.hpp>
${
    billboard
        ? `#include <bblite/upstream/billboard_system.hpp>
`
        : ""
}// createGridSpriteAtlas, which every particle atlas partitions through.
#include <bblite/upstream/sprite_layer.hpp>
#include <bblite/upstream/node_particles.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
${frozen ? "#include <string_view>\n" : ""}\
#include <stdexcept>
#include <type_traits>
#include <utility>
#include <vector>

namespace bbl::upstream {
namespace {

${particleRenderColumnsDeclaration()}

${billboard ? `${particleBillboardPresentation(this.context)}\n\n${particleBillboardSync(this.context)}` : ""}

${sprite2d.length > 0 ? particleSpriteSync(this.context) : ""}

struct BakedSystem {
    int set_index{};
    int system_index{};
    double capacity{};
    int blend_mode{};
    // Whether the set reached the enabler, which is what decides WHICH
    // mapping the mode takes -- upstream installs it per system rather than
    // reading the mode differently.
    bool exact_blend{};
    const char* texture_asset{};
    // createParticleBillboard's own cell rule, resolved: the sprite sheet's
    // cell size, or the texture's own.
    double cell_width_px{};
    double cell_height_px{};
    std::size_t particle_count{};
    ParticleRenderColumns render_columns{};
    std::span<const std::int32_t> cells{};
    bool has_cells{};
    double rendering_group_id{};
    double creation_order{};
    Color4 texture_mask{1.0f, 1.0f, 1.0f, 1.0f};
    Vec2 translation_pivot{0.0f, 0.0f};
};

${
    billboard
        ? this.blendForModeCpp(
              billboardModule,
              "billboard",
              "blend_for_mode",
              "blendForMode",
          )
        : ""
}
${
    exact
        ? `
${this.particleBlendCpp()}
`
        : ""
}${
                sprite2d.length === 0
                    ? ""
                    : `
${this.blendForModeCpp(
    sprite2dModule,
    "sprite",
    "sprite_2d_blend_for_mode",
    "the pure-2D blendForMode",
)}
`
            }
/**
 * createGridSpriteAtlas over a loadTexture2D texture.
 *
 * The sampler is that loader's, not loadSpriteAtlas's: repeat addressing on
 * both axes, a mip chain, and the pin's maxAnisotropy rule -- all three
 * filters are linear here, so it asks for 4.
 */
SpriteAtlasHandle load_particle_atlas(
    Engine& engine,
    const std::string& path,
    double cell_w,
    double cell_h) {
${decodeAtlasImageCpp()}
    atlas.premultiplied_alpha = false;
    atlas.mip_maps = true;
    atlas.sampler.min_filter = TextureFilter::linear;
    atlas.sampler.mag_filter = TextureFilter::linear;
    atlas.sampler.mipmap_mode = TextureMipmapMode::linear;
    atlas.sampler.address_u = TextureAddressMode::repeat;
    atlas.sampler.address_v = TextureAddressMode::repeat;
    atlas.sampler.max_anisotropy = 4.0f;

${gridSpriteAtlasFramesCpp()}

${pushAtlasHandleCpp()}
}
${
    systems.some((entry) => entry.texturePixels)
        ? `
/**
 * The same grid over a texture SCENE CODE assigned.
 *
 * \`createGridSpriteAtlas\` is handed the \`Texture2D\` itself, so the atlas
 * rides whatever sampler that texture was created with --
 * \`createTexture2DFromPixels\` fixes nearest/clamp and builds no mip chain,
 * where \`loadTexture2D\` fixes linear/repeat and does. Nothing here decides
 * either: the record comes from the pin's own factory.
 */
SpriteAtlasHandle grid_atlas_from_pixels(
    Engine& engine,
    const PixelsTexture& texture,
    double cell_w,
    double cell_h) {
    require_planar_pixels_texture(texture);
    SpriteAtlasRecord atlas;
    atlas.rgba = share_texels(texture.rgba.snapshot());
    atlas.width = texture.width;
    atlas.height = texture.height;
    atlas.premultiplied_alpha = false;
    atlas.mip_maps = false;
    atlas.sampler = texture.sampler;

${gridSpriteAtlasFramesCpp()}

${pushAtlasHandleCpp()}
}
`
        : ""
}
${systems.map((entry, index) => particleColumnsCpp(entry, index, !entry.live && !entry.continuation)).join("\n\n")}

const BakedSystem baked_systems[] = {
${systems.map(bakedSystemRowCpp).join("\n")}
};
${frozen?.state ?? ""}\
${
    !registered
        ? ""
        : `
/** Which systems one registerNodeParticleSet call walked, as it walked them. */
struct RegisteredSystem {
    int request;
    int set_index;
    int system_index;
    bool auto_start;
};

const RegisteredSystem registered_systems[] = {
${registrations
    .flatMap((binding, request) =>
        binding.systems.map(
            (entry) =>
                `    {${request}, ${entry.set}, ${entry.system}, ${binding.autoStart ?? true}},`,
        ),
    )
    .join("\n")}
};
`
}
${
    sprite2d.length === 0
        ? ""
        : `
/** One pure-2D binding's mapping, per system it walks. */
struct Sprite2DBridge {
    int request;
    int set_index;
    int system_index;
    bool exact;
    bool auto_start;
    double pixels_per_unit;
    double origin_x;
    double origin_y;
    double y_sign;
    float opacity;
    bool has_opacity;
    bool visible;
    bool has_visible;
    float order;
    bool has_order;
};

const Sprite2DBridge sprite_2d_bridges[] = {
${sprite2d
    .flatMap((binding, request) =>
        binding.systems.map((entry) =>
            sprite2dBridgeRowCpp(binding, request, entry),
        ),
    )
    .join("\n")}
};
Sprite2DBridge bridge_with_origin(Sprite2DBridge bridge, std::optional<std::array<double, 2>> origin) {
    if (origin) {
        bridge.origin_x = (*origin)[0];
        bridge.origin_y = (*origin)[1];
    }
    return bridge;
}
`
}
const BakedSystem& baked(int set_index, int system_index) {
    for (const BakedSystem& candidate : baked_systems) {
        if (candidate.set_index == set_index &&
            candidate.system_index == system_index) {
            return candidate;
        }
    }
    throw std::runtime_error(
        "No baked node-particle system for this index.");
}

/**
 * The atlas createParticleBillboard grids, for one system.
 *
 * The pin is handed the Texture2D itself, so which loader produced it
 * decides the sampler and the mip chain; this dispatch is that fork, one arm
 * per system, resolved at generation because the assignment is static.
 */
SpriteAtlasHandle particle_atlas(
    Engine& engine,
    int set_index,
    int system_index) {
    const BakedSystem& system = baked(set_index, system_index);
${
    frozen
        ? `    const FrozenSystem* retained = frozen_system(set_index, system_index);
    const double cell_width = retained && retained->has_sheet
        ? (retained->cell_width > 0 ? retained->cell_width : retained->texture_width)
        : system.cell_width_px;
    const double cell_height = retained && retained->has_sheet
        ? (retained->cell_height > 0 ? retained->cell_height : retained->texture_height)
        : system.cell_height_px;
`
        : ""
}\
${systems
    .filter((entry) => entry.texturePixels)
    .map(
        (entry) => `    if (set_index == ${entry.bake.set} &&
        system_index == ${entry.bake.system}) {
        return grid_atlas_from_pixels(
            engine,
            ${pixelsTextureCpp(entry.texturePixels!)},
            ${frozen ? "cell_width" : "system.cell_width_px"},
            ${frozen ? "cell_height" : "system.cell_height_px"});
    }`,
    )
    .join("\n")}
    return load_particle_atlas(
        engine,
        asset_path(system.texture_asset),
        ${frozen ? "cell_width" : "system.cell_width_px"},
        ${frozen ? "cell_height" : "system.cell_height_px"});
}

${
    sprite2d.length === 0
        ? ""
        : `
/**
 * The layer options a bridge builds its layer with. The bridge owns
 * capacity, depth, blend and pivot; only the presentation fields come from
 * the caller, and an unnamed one takes createSprite2DLayer's own default,
 * as does the layer depth the bridge leaves out. Modes 3 and 4 draw the
 * pin's own Multiply fragment on the primary layer; mode 4's second layer
 * keeps the stock one.
 */
Sprite2DLayerOptions bridge_layer_options(
    const Sprite2DBridge& bridge,
    const BakedSystem& system) {
    const SpriteBlendDescriptor blend = bridge.exact
        ? create_particle_blend(system.blend_mode)
        : sprite_2d_blend_for_mode(system.blend_mode);
    return Sprite2DLayerOptions{
        .capacity = static_cast<double>(system.capacity),
        .blend_mode = blend,
        .opacity = bridge.has_opacity ? bridge.opacity : ${floatLiteral(sprite2DLayerDefaults().opacity)},
        .visible = bridge.has_visible ? bridge.visible : ${String(sprite2DLayerDefaults().visible)},
        .order = bridge.has_order ? bridge.order : ${floatLiteral(sprite2DLayerDefaults().order)},
        .depth_mode = Sprite2DDepthMode::${sprite2dDepthMode(sprite2dLayer!.depth)},
        .layer_z = ${doubleLiteral(sprite2DLayerDefaults().layerZ)},
        .pivot = Vec2d{${doubleLiteral(sprite2dLayer!.pivot[0])}, ${doubleLiteral(sprite2dLayer!.pivot[1])}},
        .custom_shader = blend.particle_passes >= 1,
        .custom_textures = {},
        .custom_texture_names = {},
    };
}

void write_bridge_sprites(
    Engine& engine, Sprite2DLayerHandle handle,
    const Sprite2DBridge& bridge, const BakedSystem& system) {
    Sprite2DLayerRecord& layer = ${recordAt("engine.sprite_layers", "handle")};
    const SpriteAtlasRecord& atlas = ${recordAt("engine.sprite_atlases", "layer.atlas")};
    sync_particle_sprite_2d_bridge(layer, atlas, bridge.pixels_per_unit,
        {bridge.origin_x, bridge.origin_y}, bridge.y_sign < 0,
        static_cast<double>(system.particle_count), system.render_columns, system.cells, system.has_cells);
}

`
}${simulation}${live?.anonymous ?? ""}${native?.anonymous ?? ""}${frozen?.registrar ?? ""}
}  // namespace

${
    !billboard
        ? ""
        : `BillboardSystemHandle create_node_particle_billboard(
    Engine& engine,
    int set_index,
    int system_index) {
    const BakedSystem& system = baked(set_index, system_index);
    const SpriteAtlasHandle atlas =
        particle_atlas(engine, set_index, system_index);
    // The plain builder maps three modes and degrades the rest to Add; the
    // enabler resolves all five exactly. Which one this system took is the
    // set's own answer, recorded at its build.
    const SpriteBlendDescriptor blend = ${
        exact
            ? [
                  "system.exact_blend",
                  "        ? create_particle_blend(system.blend_mode)",
                  "        : blend_for_mode(system.blend_mode)",
              ].join("\n")
            : "blend_for_mode(system.blend_mode)"
    };
    // Every member named: the C++20 designators pair each value to its
    // field by name (a renamed or reordered header field fails here),
    // and the full spelling means no member rides a header default the
    // generated code never stated. The values beyond the capacity and
    // blend are the pinned factory defaults.
    BillboardSystemOptions options{
        .capacity = system.capacity,
        .blend = blend,
        .opacity = 1.0f,
        .visible = particle_billboard_visible(system.rendering_group_id),
        .order = particle_billboard_order(
            system.rendering_group_id, system.creation_order),
        .has_order = true,
        .alpha_cutoff = 0.0f,
        .has_alpha_cutoff = false,
        .custom_shader = false,
        .custom_textures = {},
        .custom_texture_names = {},${
            exact
                ? [
                      "",
                      "        // The mode-4 wrapper's second pass, built where the",
                      "        // pin builds it: createParticleBlend(2) over the same",
                      "        // instances, with the ordinary particle shader.",
                      "        // Read only when the blend carries two passes.",
                      "        .add_pass_blend = blend.particle_passes == 2",
                      "            ? create_particle_blend(2)",
                      "            : SpriteBlendDescriptor{},",
                  ].join("\n")
                : [
                      "",
                      "        // The three-arm mapping never builds a two-pass",
                      "        // blend, so the second pass stays empty.",
                      "        .add_pass_blend = SpriteBlendDescriptor{},",
                  ].join("\n")
        }
        .sort_distance = particle_billboard_sort_distance(system.rendering_group_id),
        .depth_compare = particle_billboard_depth_compare(system.rendering_group_id),
        .texture_mask = system.texture_mask,
        .translation_pivot = system.translation_pivot};
    return create_billboard_system(
        engine,
        atlas,
        BillboardOrientation::facing,
        Vec3d{},
        std::move(options));
}

void sync_node_particle_billboard(
    Engine& engine,
    int set_index,
    int system_index,
    BillboardSystemHandle billboard) {
    const BakedSystem& system = baked(set_index, system_index);
    sync_particle_billboard(engine, billboard, static_cast<double>(system.particle_count),
        system.render_columns, system.cells, system.has_cells);
}`
}
${
    !registered || native
        ? ""
        : `
void register_node_particle_set(
    Engine& engine,
    Scene& scene,
    int request) {
    for (const RegisteredSystem& entry : registered_systems) {
        if (entry.request != request) continue;
        const BillboardSystemHandle billboard =
            create_node_particle_billboard(
                engine, entry.set_index, entry.system_index);
        sync_node_particle_billboard(
            engine, entry.set_index, entry.system_index, billboard);
        add_billboard_system(scene, billboard);
    }
}
`
}${
                sprite2d.length === 0
                    ? ""
                    : `
void register_node_particle_set_2d(
    Engine& engine,
    SpriteRendererHandle renderer,
    int request, std::optional<std::array<double, 2>> origin) {
    if (origin && (!std::isfinite((*origin)[0]) || !std::isfinite((*origin)[1])))
        throw std::runtime_error("Particle origin must be finite.");${
            retained
                ? `
    if (retained_frozen_request[request]) {
        register_retained_frozen_node_particle_set_2d(engine, renderer, request, origin);
        return;
    }`
                : ""
        }${
            live
                ? `
    if (live_request[request]) {
        register_live_node_particle_set_2d(engine, renderer, request, origin);
        return;
    }`
                : ""
        }
    for (const Sprite2DBridge& row : sprite_2d_bridges) {
        if (row.request != request) continue;
        const Sprite2DBridge bridge = bridge_with_origin(row, origin);
        const BakedSystem& system =
            baked(bridge.set_index, bridge.system_index);
        const SpriteAtlasHandle atlas =
            particle_atlas(engine, bridge.set_index, bridge.system_index);
        const Sprite2DLayerOptions options =
            bridge_layer_options(bridge, system);
        const Sprite2DLayerHandle layer =
            create_sprite_2d_layer(engine, atlas, options);
        write_bridge_sprites(engine, layer, bridge, system);
        add_sprite_renderer_layer(engine, renderer, layer);
        if (options.blend_mode.particle_passes != 2) continue;
        Sprite2DLayerOptions add = options;
        add.blend_mode = create_particle_blend(2);
        add.custom_shader = false;
        const Sprite2DLayerHandle second =
            create_sprite_2d_layer(engine, atlas, add);
        write_bridge_sprites(engine, second, bridge, system);
        add_sprite_renderer_layer(engine, renderer, second);
    }
}
`
            }${live?.publicFunctions ?? ""}${native?.publicFunctions ?? ""}${frozen?.publicFunctions ?? ""}
}  // namespace bbl::upstream
`,
        };
    }

    /** Frozen buffer observations and the retained sheet the renderer reads. */
    private frozenSectionCpp(
        systems: readonly NodeParticleSystemEmit[],
        bindings: readonly NodeParticleSprite2DEmit[],
        lowered: ReadonlyMap<string, LoweredLiveSystem>,
    ): {
        header: string;
        state: string;
        registrar: string;
        publicFunctions: string;
    } {
        const retainedKeys = expandedSystems(
            bindings.filter((binding) => binding.retainFrozen),
        );
        const observed = systems.filter(
            (entry) =>
                entry.bake.bufferColumns !== undefined ||
                retainedKeys.has(nodeParticleKey(entry.bake)),
        );
        if (bindings.some((binding) => binding.retainFrozen && binding.exact)) {
            const copy = this.context.functionDeclaration(
                sprite2dBlendModule,
                "copyLogicalState",
            ).declaration;
            for (const field of [
                "opacity",
                "visible",
                "order",
                "view.positionPx[0]",
                "view.positionPx[1]",
                "view.zoom",
                "view.rotation",
                "pivot[0]",
                "pivot[1]",
            ]) {
                this.context.expectShapeCount(
                    copy,
                    `target.${field} = source.${field}`,
                    "exact bridge presentation copy",
                );
            }
        }
        const number = (value: number): string =>
            Object.is(value, -0) ? "-0.0" : doubleLiteral(value);
        const tables: string[] = [];
        const stream = (symbol: string, values: readonly number[]): string => {
            const declaration = cppArrayDeclaration(
                symbol,
                "double",
                values,
                number,
                undefined,
                "span",
            );
            tables.push(...declaration.lines);
            return declaration.expression;
        };
        const continuations = observed.filter((entry) => entry.continuation);
        const rows = observed.map(({ bake, continuation }) => {
            const prefix = `frozen_${bake.set}_${bake.system}`;
            const columns = Object.entries(
                continuation ? {} : (bake.bufferColumns ?? {}),
            ).map(
                ([name, values]) =>
                    `    {${JSON.stringify(name)}, ${stream(`${prefix}_${name}`, values)}},`,
            );
            if (columns.length > 0) {
                tables.push(
                    `static const FrozenColumn ${prefix}_columns[] = {`,
                    ...columns,
                    "};",
                );
            }
            return `    {${bake.set}, ${bake.system}, ${bake.texture!.width}, ${bake.texture!.height},
        ${columns.length > 0 ? `std::span<const FrozenColumn>(${prefix}_columns)` : "std::span<const FrozenColumn>{}"}, false, 0, 0, {}, ${continuation ? `&runtime_${bake.set}_${bake.system}` : "nullptr"}},`;
        });
        return {
            header: `
void set_frozen_node_particle_sheet(
    int set, int system, double width, double height, bbl::js::I32Array cells);
double node_particle_frozen_capacity(int set, int system);
double node_particle_frozen_alive(int set, int system);
bbl::js::Nullable<double> node_particle_frozen_column(
    int set, int system, const char* column, double index);
void write_node_particle_column(int set, int system, const char* column, double index, double value);
`,
            state: `
struct FrozenColumn {
    std::string_view name;
    std::span<const double> values;
};

struct FrozenRuntime {
    double (*alive)();
    double (*read)(std::string_view, std::size_t);
    void (*write)(std::string_view, std::size_t, double);
    void (*animate)(double);
    void (*start)();
    ParticleRenderColumns (*render_columns)();
};
${continuations
    .map((entry) => {
        const ns = lowered.get(nodeParticleKey(entry.bake))!.namespace;
        return `namespace ${ns} {
double alive();
double read_column(std::string_view, std::size_t);
void write_column(std::string_view, std::size_t, double);
void animate(double);
void start();
ParticleRenderColumns render_columns();
}
const FrozenRuntime runtime_${entry.bake.set}_${entry.bake.system}{
    &${ns}::alive, &${ns}::read_column, &${ns}::write_column, &${ns}::animate, &${ns}::start, &${ns}::render_columns};`;
    })
    .join("\n")}

struct FrozenSystem {
    int set{};
    int system{};
    double texture_width{};
    double texture_height{};
    std::span<const FrozenColumn> columns;
    bool has_sheet = false;
    double cell_width = 0;
    double cell_height = 0;
    bbl::js::I32Array cells;
    const FrozenRuntime* runtime = nullptr;
};

${tables.join("\n")}
auto& frozen_systems() {
    static FrozenSystem states[] = {
${rows.join("\n")}
    };
    return states;
}

FrozenSystem* frozen_system(int set, int system) {
    for (FrozenSystem& candidate : frozen_systems()) {
        if (candidate.set == set && candidate.system == system) return &candidate;
    }
    return nullptr;
}
`,
            registrar:
                retainedKeys.size === 0
                    ? ""
                    : `
constexpr bool retained_frozen_request[] = {${bindings.map((binding) => !!binding.retainFrozen).join(", ")}};

void assert_frozen_bridge_ownership(const Sprite2DLayerRecord& layer) {
    if (layer.next_sprite_id != 1u) {
        throw std::runtime_error("A particle bridge-owned layer cannot use the Sprite2D Handle API.");
    }
}

void sync_frozen_bridge(Engine& engine, Sprite2DLayerHandle handle,
    const Sprite2DBridge& bridge, const BakedSystem& system, const FrozenSystem& state) {
    Sprite2DLayerRecord& layer = ${recordAt("engine.sprite_layers", "handle")};
    const SpriteAtlasRecord& atlas = ${recordAt("engine.sprite_atlases", "layer.atlas")};
    const double alive = state.runtime ? state.runtime->alive() : static_cast<double>(system.particle_count);
    const ParticleRenderColumns columns = state.runtime ? state.runtime->render_columns() : system.render_columns;
    if (state.has_sheet)
        sync_particle_sprite_2d_bridge(layer, atlas, bridge.pixels_per_unit,
            {bridge.origin_x, bridge.origin_y}, bridge.y_sign < 0, alive, columns, state.cells, true);
    else
        sync_particle_sprite_2d_bridge(layer, atlas, bridge.pixels_per_unit,
            {bridge.origin_x, bridge.origin_y}, bridge.y_sign < 0, alive, columns, system.cells, !system.cells.empty());
}

// Retained bridges sync shared sheet cells and any native continuation each frame.
void register_retained_frozen_node_particle_set_2d(
    Engine& engine, SpriteRendererHandle renderer, int request, std::optional<std::array<double, 2>> origin) {
    struct Mapping {
        Sprite2DBridge bridge;
        const BakedSystem* system;
        const FrozenSystem* state;
        Sprite2DLayerHandle primary;
        std::optional<Sprite2DLayerHandle> secondary;
    };
    std::vector<Mapping> mappings;
    for (const Sprite2DBridge& row : sprite_2d_bridges) {
        if (row.request != request) continue;
        const Sprite2DBridge bridge = bridge_with_origin(row, origin);
        const BakedSystem& system = baked(bridge.set_index, bridge.system_index);
        const FrozenSystem& state = *frozen_system(bridge.set_index, bridge.system_index);
        const SpriteAtlasHandle atlas = particle_atlas(engine, bridge.set_index, bridge.system_index);
        Sprite2DLayerOptions options = bridge_layer_options(bridge, system);
        const Sprite2DLayerHandle layer = create_sprite_2d_layer(engine, atlas, options);
        sync_frozen_bridge(engine, layer, bridge, system, state);
        Mapping mapping{bridge, &system, &state, layer, {}};
        if (options.blend_mode.particle_passes == 2) {
            options.blend_mode = create_particle_blend(2);
            options.custom_shader = false;
            const Sprite2DLayerHandle second = create_sprite_2d_layer(engine, atlas, options);
            sync_frozen_bridge(engine, second, bridge, system, state);
            mapping.secondary = second;
        }
        mappings.push_back(mapping);
    }
    for (const Mapping& mapping : mappings) {
        add_sprite_renderer_layer(engine, renderer, mapping.primary);
        if (mapping.secondary) add_sprite_renderer_layer(engine, renderer, *mapping.secondary);
    }
    for (const Mapping& mapping : mappings) {
        if (mapping.state->runtime && mapping.bridge.auto_start) mapping.state->runtime->start();
    }
    sprite_renderer_before_update(engine, renderer,
        [&engine, mappings = std::move(mappings)](double delta_ms) {
            for (const Mapping& mapping : mappings) {
                if (mapping.state->runtime) mapping.state->runtime->animate(delta_ms > 0 ? delta_ms / ${doubleLiteral(this.context.numericValue(this.context.moduleScopeConstant(this.context.sourceFile(sprite2dModule), "FRAME_MS")!, this.context.sourceFile(sprite2dModule)))} : 1);
                if (mapping.secondary) assert_frozen_bridge_ownership(${recordAt("engine.sprite_layers", "*mapping.secondary")});
                const Sprite2DBridge& bridge = mapping.bridge;
                sync_frozen_bridge(engine, mapping.primary, bridge, *mapping.system, *mapping.state);
                if (mapping.secondary) {
                    const Sprite2DLayerRecord& source = ${recordAt("engine.sprite_layers", "mapping.primary")};
                    Sprite2DLayerRecord& target = ${recordAt("engine.sprite_layers", "*mapping.secondary")};
                    target.opacity = source.opacity;
                    target.visible = source.visible;
                    target.order = source.order;
                    target.view = source.view;
                    target.pivot = source.pivot;
                    sync_frozen_bridge(engine, *mapping.secondary, bridge, *mapping.system, *mapping.state);
                }
            }
        });
}
`,
            publicFunctions: `
void set_frozen_node_particle_sheet(
    int set, int system, double width, double height, bbl::js::I32Array cells) {
    FrozenSystem* state = frozen_system(set, system);
    if (!state) throw std::runtime_error("No observed frozen particle buffer.");
    state->has_sheet = true;
    state->cell_width = width;
    state->cell_height = height;
    state->cells = std::move(cells);
}

double node_particle_frozen_capacity(int set, int system) {
    return baked(set, system).capacity;
}

double node_particle_frozen_alive(int set, int system) {
    const FrozenSystem* state = frozen_system(set, system);
    if (state && state->runtime) return state->runtime->alive();
    return static_cast<double>(baked(set, system).particle_count);
}

bbl::js::Nullable<double> node_particle_frozen_column(
    int set, int system, const char* column, double index) {
    const FrozenSystem* state = frozen_system(set, system);
    if (!state) return {};
    if (state->runtime) {
        if (!std::isfinite(index) || index < 0 || std::floor(index) != index || index >= baked(set, system).capacity) return {};
        return state->runtime->read(column, static_cast<std::size_t>(index));
    }
    const std::string_view name(column);
    for (const FrozenColumn& candidate : state->columns) {
        if (candidate.name == name && bbl::js::array_has_index(candidate.values, index)) {
            return candidate.values[static_cast<std::size_t>(index)];
        }
    }
    return {};
}

void write_node_particle_column(int set, int system, const char* column, double index, double value) {
    const FrozenSystem* state = frozen_system(set, system);
    if (!state || !state->runtime) throw std::runtime_error("No native particle continuation.");
    if (!std::isfinite(index) || index < 0 || std::floor(index) != index || index >= baked(set, system).capacity) return;
    state->runtime->write(column, static_cast<std::size_t>(index), value);
}
`,
        };
    }

    /** Native source operations and the pinned scene registrar over live columns. */
    private nativeSectionCpp(
        systems: readonly NodeParticleSystemEmit[],
        lowered: ReadonlyMap<string, LoweredLiveSystem>,
        registrations: readonly NodeParticleRegistrationEmit[],
    ): { header: string; anonymous: string; publicFunctions: string } {
        const { file, declaration } = this.context.functionDeclaration(
            sceneModule,
            "registerNodeParticleSet",
        );
        const frameMs = doubleLiteral(
            this.context.numericValue(
                this.context.moduleScopeConstant(file, "FRAME_MS")!,
                file,
            ),
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "ratio"),
            "deltaMs > 0 ? deltaMs / FRAME_MS : 1",
            "particle scene frame ratio",
        );
        const loop = this.context.findNodes(
            declaration,
            ts.isForOfStatement,
        )[0];
        if (!loop || !ts.isBlock(loop.statement)) {
            this.context.contractError(
                declaration,
                "The particle scene registrar no longer walks its systems in a block.",
            );
        }
        this.context.assertStatementInventory(
            loop,
            loop.statement.statements,
            "registerNodeParticleSet",
            "the native registrar restates a per-system body",
            [
                "if statement",
                "if statement",
                "variable statement",
                "variable statement",
                "if statement",
                "if statement",
                "if statement",
                "if statement",
                "if statement",
                "variable statement",
                "expression statement",
            ],
        );
        const [
            sceneDisposedBefore,
            disposedGuard,
            billboardDecl,
            attachDecl,
            attachIf,
            sceneDisposedAfter,
            list,
            add,
            start,
            tickDecl,
            frame,
        ] = loop.statement.statements;
        this.context.assertStatementShapes(
            loop,
            [sceneDisposedBefore!, disposedGuard!],
            `if (scene._z) { return; }
             if (system._disposed) { continue; }`,
            "particle scene disposed guards",
        );
        this.context.assertStatementShapes(
            loop,
            [billboardDecl!, attachDecl!, attachIf!, sceneDisposedAfter!],
            `let billboard: FacingBillboardSpriteSystem | undefined;
             const attach = (): void => {
                 billboard = createParticleBillboard(system);
                 (system._registerBillboard ?? addBillboardSystemToScene)(scene, billboard);
             };
             if (system.texture) { attach(); }
             if (scene._z) { return; }`,
            "particle scene billboard attachment",
        );
        // The scene's particle discovery list is read only by
        // getParticleSystems, which has no compiler route.
        this.context.assertAccessedOnlyIn("_particleSystems", [
            [sceneModule, "registerNodeParticleSet"],
            [sceneModule, "getParticleSystems"],
        ]);
        this.context.assertStatementShapes(
            loop,
            [list!, add!],
            `if (!scene._particleSystems) {
                const systems: ParticleSystem[] = (scene._particleSystems = []);
                scene._disposables.push(() => { systems.length = 0; });
            }
            if (!scene._particleSystems.includes(system)) { scene._particleSystems.push(system); }`,
            "particle scene discovery list",
        );
        this.context.assertExpressionShape(
            loop.expression,
            "set.systems",
            "particle scene system order",
        );
        const autoStart = start as ts.IfStatement;
        if (!ts.isBlock(autoStart.thenStatement) || autoStart.elseStatement) {
            this.context.contractError(
                autoStart,
                "Particle auto-start must have one block and no else arm.",
            );
        }
        this.context.assertExpressionShape(
            autoStart.expression,
            "autoStart",
            "particle scene start condition",
        );
        this.context.assertStatementInventory(
            autoStart,
            autoStart.thenStatement.statements,
            "registerNodeParticleSet",
            "auto-start restates one call",
            ["expression statement"],
        );
        this.context.assertExpressionShape(
            (autoStart.thenStatement.statements[0] as ts.ExpressionStatement)
                .expression,
            "startParticleSystem(system)",
            "particle scene start",
        );
        const tickInit = this.context.variableInitializer([tickDecl!], "tick");
        this.context.assertExpressionShape(
            tickInit,
            `(deltaMs: number): void => {
                if (!billboard && system.texture && !system._disposed) {
                    attach();
                }
                if (billboard) {
                    if (!system._disposed) {
                        const ratio = deltaMs > 0 ? deltaMs / FRAME_MS : 1;
                        animateParticleSystem(system, ratio);
                    }
                    if (system._started && !system._disposed) {
                        syncParticleBillboard(system, billboard);
                    } else {
                        clearBillboardSprites(billboard);
                    }
                }
                if (system._disposed) {
                    queueMicrotask(() => {
                        const ticks = scene._beforeRender;
                        const tickIndex = ticks.indexOf(tick);
                        if (tickIndex < 0) {
                            return;
                        }
                        ticks.splice(tickIndex, 1);
                        const systems = scene._particleSystems;
                        const systemIndex = systems ? systems.indexOf(system) : -1;
                        if (systemIndex >= 0) {
                            systems!.splice(systemIndex, 1);
                        }
                        if (billboard) {
                            removeBillboardSystemFromScene(scene, billboard);
                        }
                    });
                }
            }`,
            "particle scene frame tick",
        );
        this.context.assertExpressionShape(
            (frame as ts.ExpressionStatement).expression,
            "scene._beforeRender.push(tick)",
            "particle scene frame callback",
        );
        const rows = systems.map((entry) => {
            const system = lowered.get(nodeParticleKey(entry.bake))!;
            const ops = `NativeParticleOps<${system.namespace}::state>`;
            return `    {${entry.bake.set}, ${entry.bake.system}, &${ops}::init, &${ops}::start, &${ops}::stop, &${ops}::animate, &${ops}::scalar, &${ops}::alive, &${ops}::capacity, &${ops}::started, &${ops}::disposed, &${ops}::sync},`;
        });
        return {
            header: `
/** The provider wrapper samples immediately; each started frame samples again. */
std::array<float, 16> sample_node_particle_emitter(const bbl::js::Callback<bbl::js::F32Array()>& provider);
void initialize_native_node_particle_set(int set, const bbl::js::Callback<bbl::js::F32Array()>& provider, const std::array<float, 16>& snapshot);
void start_native_node_particle_system(int set, int system);
void stop_native_node_particle_system(int set, int system);
void animate_native_node_particle_system(int set, int system, double ratio);
void set_native_node_particle_scalar(int set, int system, const char* name, double value);
double native_node_particle_alive(int set, int system);
double native_node_particle_capacity(int set, int system);
`,
            anonymous: `
// Live particle sheets are outside the admitted live graph surface.
template <typename State>
void sync_native_particle_billboard(Engine& engine, BillboardSystemHandle billboard, const State& state) {
    sync_particle_billboard(engine, billboard, state.alive,
        ${particleRenderColumnsCpp("state")}, std::span<const std::int32_t>{}, false);
}

/** One system's operations, over the state its namespace's accessor owns. */
template <auto state>
struct NativeParticleOps {
    static void init(const bbl::js::Callback<bbl::js::F32Array()>& provider, const std::array<float, 16>& snapshot) {
        state().emitter_provider = bbl::js::make_closure(provider, [](auto& callback) {
            return sample_node_particle_emitter(callback);
        });
        initialize(state(), snapshot);
    }
    static void start() { start_particle_system(state()); }
    static void stop() { stop_particle_system(state()); }
    static void animate(double ratio) { animate_particle_system(state(), ratio); }
    static void scalar(const char* name, double value) {
        const std::string_view field(name);
        if (field == "emitRate") state().emit_rate = value;
        else if (field == "updateSpeed") state().update_speed = value;
        else if (field == "targetStopDuration") state().target_stop_duration = value;
        else throw std::runtime_error("Unknown native particle scalar.");
    }
    static double alive() { return state().alive; }
    static double capacity() { return state().capacity; }
    static bool started() { return state().started; }
    static bool disposed() { return state().disposed; }
    static void sync(Engine& engine, BillboardSystemHandle billboard) {
        sync_native_particle_billboard(engine, billboard, state());
    }
};

struct NativeParticleSystem {
    int set;
    int system;
    void (*init)(const bbl::js::Callback<bbl::js::F32Array()>&, const std::array<float, 16>&);
    void (*start)();
    void (*stop)();
    void (*animate)(double);
    void (*scalar)(const char*, double);
    double (*alive)();
    double (*capacity)();
    bool (*started)();
    bool (*disposed)();
    void (*sync)(Engine&, BillboardSystemHandle);
};
const NativeParticleSystem native_particle_systems[] = {
${rows.join("\n")}
};

const NativeParticleSystem& native_particle_system(int set, int system) {
    for (const auto& entry : native_particle_systems) {
        if (entry.set == set && entry.system == system) return entry;
    }
    throw std::runtime_error("No native particle system for this index.");
}
`,
            publicFunctions: `
${
    registrations.length > 0
        ? `
void register_node_particle_set(Engine& engine, Scene& scene, int request) {
    for (const RegisteredSystem& entry : registered_systems) {
        if (entry.request != request) continue;
        if (scene.state->disposed) return;
        const auto& system = native_particle_system(entry.set_index, entry.system_index);
        if (system.disposed()) continue;
        const BillboardSystemHandle billboard = create_node_particle_billboard(engine, entry.set_index, entry.system_index);
        add_billboard_system(scene, billboard);
        if (scene.state->disposed) return;
        if (entry.auto_start) system.start();
        scene.before_render.push_back([&engine, billboard, system = &system](double delta_ms) {
            if (!system->disposed()) {
                const double ratio = delta_ms > 0 ? delta_ms / ${frameMs} : 1.0;
                system->animate(ratio);
            }
            if (system->started() && !system->disposed()) {
                system->sync(engine, billboard);
            } else {
                clear_billboard_sprites(engine, billboard);
            }
        });
    }
}
`
        : ""
}
std::array<float, 16> sample_node_particle_emitter(const bbl::js::Callback<bbl::js::F32Array()>& provider) {
    const auto provided = npe_sample_provider(provider);
    std::array<float, 16> snapshot{};
    npe_copy_matrix(provided, snapshot);
    return snapshot;
}

void initialize_native_node_particle_set(int set, const bbl::js::Callback<bbl::js::F32Array()>& provider, const std::array<float, 16>& snapshot) {
    bool found = false;
    for (const auto& entry : native_particle_systems) {
        if (entry.set != set) continue;
        entry.init(provider, snapshot);
        found = true;
    }
    if (!found) throw std::runtime_error("No native particle set for this index.");
}
void start_native_node_particle_system(int set, int system) { native_particle_system(set, system).start(); }
void stop_native_node_particle_system(int set, int system) { native_particle_system(set, system).stop(); }
void animate_native_node_particle_system(int set, int system, double ratio) { native_particle_system(set, system).animate(ratio); }
void set_native_node_particle_scalar(int set, int system, const char* name, double value) { native_particle_system(set, system).scalar(name, value); }
double native_node_particle_alive(int set, int system) { return native_particle_system(set, system).alive(); }
double native_node_particle_capacity(int set, int system) { return native_particle_system(set, system).capacity(); }
`,
        };
    }

    /**
     * The live half of the pure-2D registrar.
     *
     * Each live system's simulation is lowered by
     * `NodeParticleLiveLowerer` into its own namespace; what this emits
     * around it is `registerNodeParticleSet2D`'s own sequence -- build and
     * sync every bridge, attach every layer, start every system, push one
     * hook that animates and re-synchronizes each frame -- and the two
     * accessors scene code reaches on a bridge: its `originPx`, which the
     * demo moves per frame, and its system's live count. The sync is
     * `syncParticleSprite2DBridge` over the simulated columns instead of a
     * baked table: the same thirteen writes, saved sizes, count and dirty
     * range emitted by the shared pinned Sprite2D sync.
     */
    private liveSectionCpp(
        lowered: ReadonlyMap<string, LoweredLiveSystem>,
        sprite2d: readonly NodeParticleSprite2DEmit[],
        liveRequests: ReadonlySet<number>,
    ): { header: string; anonymous: string; publicFunctions: string } {
        this.assertLiveRules();
        // One mapping row per bridge of a live binding, naming its row in
        // the bridge table; both tables list the bindings' systems in the
        // same nesting order, so the bridge row is the running count.
        const rows: string[] = [];
        let bridgeRow = 0;
        sprite2d.forEach((binding, request) => {
            binding.systems.forEach((entry, bridge) => {
                if (liveRequests.has(request)) {
                    const system = lowered.get(nodeParticleKey(entry));
                    if (!system) {
                        throw new Error(
                            `No live lowering for node-particle system ${nodeParticleKey(entry)}.`,
                        );
                    }
                    const ops = `LiveOps<${system.namespace}::state>`;
                    rows.push(
                        `    {&sprite_2d_bridges[${bridgeRow}], ${bridge}, ` +
                            `${binding.autoStart}, ${binding.originPx[0]}, ` +
                            `${binding.originPx[1]}, {}, &${ops}::animate, ` +
                            `&${ops}::sync, &${ops}::start, &${ops}::alive},`,
                    );
                }
                bridgeRow += 1;
            });
        });
        const sprite2dFile = this.context.sourceFile(sprite2dModule);
        const frameMs = doubleLiteral(
            this.context.numericValue(
                this.context.moduleScopeConstant(sprite2dFile, "FRAME_MS")!,
                sprite2dFile,
            ),
        );
        return {
            header: `
/**
 * \`bridge.originPx[axis] = value\` on a live pure-2D binding's bridge: the
 * mapping the per-frame sync reads, moved by scene code.
 */
void set_node_particle_2d_origin(
    int request,
    int bridge,
    int axis,
    double value);

/** \`bridge.system.buffer.alive\` on a live pure-2D binding's bridge. */
double node_particle_2d_alive(int request, int bridge);
`,
            anonymous: `
/**
 * One live bridge, as the pin's ParticleSprite2DBridge record keeps it: its
 * row in the bridge table for the fixed mapping, the origin as its own pair
 * because that is what a scene moves per frame, the layer once built, and
 * the four operations on the system it simulates.
 */
struct LiveMapping {
    const Sprite2DBridge* row;
    int bridge;
    bool auto_start;
    double origin_x;
    double origin_y;
    Sprite2DLayerHandle layer;
    void (*animate)(double ratio);
    void (*sync)(Engine& engine, const LiveMapping& mapping);
    void (*start)();
    double (*alive)();
};

// registerNodeParticleSet2D's hook: \`deltaMs > 0 ? deltaMs / FRAME_MS : 1\`.
constexpr double live_frame_ms = ${frameMs};

template <typename State>
void sync_live_bridge(Engine& engine, const LiveMapping& mapping, const State& state) {
    Sprite2DLayerRecord& layer = ${recordAt("engine.sprite_layers", "mapping.layer")};
    const SpriteAtlasRecord& atlas = ${recordAt("engine.sprite_atlases", "layer.atlas")};
    sync_particle_sprite_2d_bridge(layer, atlas, mapping.row->pixels_per_unit,
        {mapping.origin_x, mapping.origin_y}, mapping.row->y_sign < 0,
        state.alive, ${particleRenderColumnsCpp("state")}, std::span<const std::int32_t>{}, false);
}

/**
 * The four operations of one lowered system over its own state; the
 * system's namespace supplies the functions through the state's type.
 */
template <auto state>
struct LiveOps {
    static void animate(double ratio) { animate_particle_system(state(), ratio); }
    static void sync(Engine& engine, const LiveMapping& mapping) {
        sync_live_bridge(engine, mapping, state());
    }
    static void start() { start_particle_system(state()); }
    static double alive() { return state().alive; }
};

LiveMapping live_mappings[] = {
${rows.join("\n")}
};

// Which requests the live registrar owns; the frozen fill takes the rest.
constexpr bool live_request[] = {${sprite2d
                .map((_, request) => liveRequests.has(request))
                .join(", ")}};

LiveMapping& live_mapping(int request, int bridge) {
    for (LiveMapping& mapping : live_mappings) {
        if (mapping.row->request == request && mapping.bridge == bridge) {
            return mapping;
        }
    }
    throw std::runtime_error("No live pure-2D bridge for this binding.");
}

/**
 * registerNodeParticleSet2D over a live set, in the pin's own order: every
 * bridge built and synced, every layer attached, every system started when
 * autoStart holds, and one hook on the renderer that animates and
 * re-synchronizes each bridge with the frame's ratio.
 */
void register_live_node_particle_set_2d(
    Engine& engine,
    SpriteRendererHandle renderer,
    int request, std::optional<std::array<double, 2>> origin) {
    for (LiveMapping& mapping : live_mappings) {
        const Sprite2DBridge& row = *mapping.row;
        if (row.request != request) continue;
        if (origin) {
            mapping.origin_x = (*origin)[0];
            mapping.origin_y = (*origin)[1];
        }
        const BakedSystem& system = baked(row.set_index, row.system_index);
        const Sprite2DLayerOptions options = bridge_layer_options(row, system);
        if (options.blend_mode.particle_passes == 2) {
            throw std::runtime_error(
                "A live pure-2D binding does not draw the two-pass MultiplyAdd mode.");
        }
        mapping.layer = create_sprite_2d_layer(
            engine,
            particle_atlas(engine, row.set_index, row.system_index),
            options);
        mapping.sync(engine, mapping);
    }
    for (const LiveMapping& mapping : live_mappings) {
        if (mapping.row->request != request) continue;
        add_sprite_renderer_layer(engine, renderer, mapping.layer);
    }
    for (const LiveMapping& mapping : live_mappings) {
        if (mapping.row->request == request && mapping.auto_start) {
            mapping.start();
        }
    }
    sprite_renderer_before_update(
        engine,
        renderer,
        [&engine, request](double delta_ms) {
            const double ratio = delta_ms > 0
                ? delta_ms / live_frame_ms
                : 1.0;
            for (LiveMapping& mapping : live_mappings) {
                if (mapping.row->request != request) continue;
                mapping.animate(ratio);
                mapping.sync(engine, mapping);
            }
        });
}
`,
            publicFunctions: `
void set_node_particle_2d_origin(
    int request,
    int bridge,
    int axis,
    double value) {
    LiveMapping& mapping = live_mapping(request, bridge);
    (axis == 0 ? mapping.origin_x : mapping.origin_y) = value;
}

double node_particle_2d_alive(int request, int bridge) {
    return live_mapping(request, bridge).alive();
}
`,
        };
    }

    /**
     * What the live registrar restates of `registerNodeParticleSet2D`,
     * asserted against the pin: the hook's ratio and its animate-then-sync
     * body, the one sync before attachment, the attach, the start and the
     * hook push.
     */
    private assertLiveRules(): void {
        const registrar = this.context.functionDeclaration(
            sprite2dModule,
            "registerNodeParticleSet2D",
        ).declaration;
        this.context.assertExpressionShape(
            this.context.variableInitializer(registrar, "ratio"),
            "deltaMs > 0 ? deltaMs / FRAME_MS : 1",
            "registerNodeParticleSet2D hook ratio",
        );
        const hook = this.context.variableInitializer(registrar, "hook");
        this.context.expectShapeCount(
            hook,
            "animateParticleSystem(bridge.system, ratio)",
            "registerNodeParticleSet2D hook animate",
        );
        this.context.expectShapeCount(
            hook,
            "syncParticleSprite2DBridge(bridge)",
            "registerNodeParticleSet2D hook sync",
        );
        this.context.expectShapeCount(
            registrar,
            "syncParticleSprite2DBridge(bridge)",
            "registerNodeParticleSet2D sync calls",
            2,
        );
        this.context.expectShapeCount(
            registrar,
            "addSpriteRendererLayer(renderer, bridge.layer)",
            "registerNodeParticleSet2D attach",
        );
        this.context.expectShapeCount(
            registrar,
            "startParticleSystem(bridge.system)",
            "registerNodeParticleSet2D start",
        );
        this.context.expectShapeCount(
            registrar,
            "renderer._beforeUpdate.push(hook)",
            "registerNodeParticleSet2D hook push",
        );
    }

    /**
     * Refuse a bake the emitted loader cannot serve.
     *
     * Both cases are the pin's own: `createParticleBillboard` throws without
     * a texture, and a texture block asking for a flipped upload reaches an
     * arm the sprite atlas record does not carry.
     */
    private assertBakeable(
        entry: NodeParticleSystemEmit,
        perFrameStep: boolean,
        usesBillboard: boolean,
        refusalSite: string,
    ): void {
        // A registered system carries the pin's own per-frame callback,
        // which animates and re-synchronizes. Both are the identity only for
        // a system the scene froze, and that is measured rather than argued:
        // the driver stepped this system once more and compared every column
        // the sync reads. A live system runs that callback for real.
        if (perFrameStep && !entry.live && !entry.continuation) {
            if (entry.bake.updateSpeed !== 0) {
                throw new Error(
                    "A registered node-particle set animates its systems " +
                        "every frame; this one's updateSpeed is " +
                        `${entry.bake.updateSpeed}, so the frozen bake is ` +
                        `not the image it renders.${refusalSite}`,
                );
            }
            if (!entry.bake.stepIsIdentity) {
                throw new Error(
                    "A registration's per-frame step moved this system's " +
                        "particles at generation, so one frozen state " +
                        `cannot answer for it.${refusalSite}`,
                );
            }
        }
        if (!entry.bake.texture) {
            throw new Error(
                "A node-particle system reached createParticleBillboard " +
                    `without a texture; the pin throws there.${refusalSite}`,
            );
        }
        if (entry.bake.texture.invertY) {
            throw new Error(
                "A node-particle texture block asked for a flipped upload; " +
                    `the reached atlas path uploads unflipped.${refusalSite}`,
            );
        }
        if (usesBillboard) {
            if (entry.bake.isBillboardBased === false) {
                throw new Error(
                    "A node-particle billboard system with isBillboardBased = false " +
                        "requires direction-aligned particle shader support, which is " +
                        `not lowered.${refusalSite}`,
                );
            }
            const mode = entry.bake.billboardMode;
            if (mode === 2 || mode === 8 || mode === 9) {
                throw new Error(
                    `A node-particle billboard system with billboardMode = ${mode} ` +
                        "requires specialized particle shader support, which is not " +
                        `lowered.${refusalSite}`,
                );
            }
            const usesParticleUbo =
                entry.exactBlend && entry.bake.blendMode === 3;
            if (!usesParticleUbo) {
                const mask = entry.bake.textureMask;
                if (
                    mask &&
                    (mask[0] !== 1 ||
                        mask[1] !== 1 ||
                        mask[2] !== 1 ||
                        mask[3] !== 1)
                ) {
                    throw new Error(
                        "A non-Multiply node-particle billboard system with a custom " +
                            `textureMask is not lowered.${refusalSite}`,
                    );
                }
                const pivot = entry.bake.translationPivot;
                if (pivot && (pivot[0] !== 0 || pivot[1] !== 0)) {
                    throw new Error(
                        "A non-Multiply node-particle billboard system with a non-zero " +
                            `translationPivot is not lowered.${refusalSite}`,
                    );
                }
            }
        }
    }
}

/**
 * The `createTexture2DFromPixels` call a texture assignment named, written
 * against the atlas builder's own engine parameter.
 *
 * The sampler literals travel as the pin's own spellings and are mapped
 * through the shared name-to-enumerator tables here, so a mode with no row
 * fails generation naming it -- the same rule the call site applies.
 */
function pixelsTextureCpp(texture: PixelsTextureSource): string {
    const options = pixelsTextureOptionsCpp(texture.options, (message) => {
        throw new Error(message);
    });
    return (
        "create_texture_2d_from_pixels(\n                engine," +
        `\n                asset_path(${texture.asset}),` +
        `\n                ${texture.width}.0,` +
        `\n                ${texture.height}.0` +
        (options ? `,\n                ${options}` : "") +
        ")"
    );
}

/** A pinned Sprite2D `depth` string as the native layer's depth mode. */
function sprite2dDepthMode(depth: string): string {
    const modes: Readonly<Record<string, string>> = {
        none: "none",
        test: "test",
        "test-write": "test_write",
    };
    const mode = modes[depth];
    if (mode === undefined) {
        throw new Error(
            `The pure-2D bridge names Sprite2D depth '${depth}', which is not lowered.`,
        );
    }
    return mode;
}

/** Preserve finite baked Float32 values through native source-width storage. */
function bakedFloatLiteral(value: number): string {
    if (!Number.isFinite(value)) {
        throw new Error(
            `The node-particle bake produced a non-finite float ` +
                `(${value}); the frozen particle table cannot carry it.`,
        );
    }
    return floatLiteral(value);
}

/** Source-width columns; size products remain in the pinned sync body. */
function particleColumnsCpp(
    entry: NodeParticleSystemEmit,
    index: number,
    bakedColumns: boolean,
): string {
    const { bake } = entry;
    if (bakedColumns && bake.alive > 0 && !bake.sizeColumns)
        throw new Error(
            "A frozen particle bake must retain its raw size columns.",
        );
    const component = (
        values: readonly number[],
        width: number,
        lane: number,
    ) =>
        Array.from(
            { length: bake.alive },
            (_, row) => values[row * width + lane]!,
        );
    const columns:
        | Record<(typeof particleRenderColumns)[number][0], readonly number[]>
        | undefined = bakedColumns
        ? {
              posX: component(bake.positions, 3, 0),
              posY: component(bake.positions, 3, 1),
              posZ: component(bake.positions, 3, 2),
              size: bake.sizeColumns?.size ?? [],
              scaleX: bake.sizeColumns?.scaleX ?? [],
              scaleY: bake.sizeColumns?.scaleY ?? [],
              angle: bake.rotations,
              colorR: component(bake.colors, 4, 0),
              colorG: component(bake.colors, 4, 1),
              colorB: component(bake.colors, 4, 2),
              colorA: component(bake.colors, 4, 3),
          }
        : undefined;
    const declarations: string[] = [];
    const spans = columns
        ? particleRenderColumns.map(([source, native]) => {
              const values = columns[source].slice(0, bake.alive);
              if (values.length !== bake.alive)
                  throw new Error(
                      `Particle column '${source}' does not cover its live range.`,
                  );
              const declaration = cppArrayDeclaration(
                  `sprite_${index}_${native}`,
                  "float",
                  values,
                  bakedFloatLiteral,
                  undefined,
                  "span",
              );
              declarations.push(...declaration.lines);
              return declaration.expression;
          })
        : [];
    const cells = cppArrayDeclaration(
        `sprite_${index}_cells`,
        "std::int32_t",
        bake.frames ?? [],
        (value) => `${value}`,
        undefined,
        "span",
    );
    return `\n${declarations.join("\n")}\nconst ParticleRenderColumns render_columns_${index}{${spans.join(", ")}};\n${cells.lines.join("\n")}\nconst auto sprite_cells_${index} = ${cells.expression};\n`;
}

/** One row of the pure-2D bridge table, per system a binding walks. */
function sprite2dBridgeRowCpp(
    binding: NodeParticleSprite2DEmit,
    request: number,
    entry: { set: number; system: number },
): string {
    const optional = (value: number | boolean | undefined, fallback: string) =>
        value === undefined
            ? `${fallback}, false`
            : `${typeof value === "boolean" ? value : bakedFloatLiteral(value)}, true`;
    return (
        `    {${request}, ${entry.set}, ${entry.system}, ${binding.exact}, ${binding.autoStart ?? true}, ` +
        `${binding.pixelsPerUnit}, ${binding.originPx[0]}, ` +
        `${binding.originPx[1]}, ${binding.invertY ? -1 : 1}, ` +
        `${optional(binding.opacity, "0.0f")}, ` +
        `${optional(binding.visible, "false")}, ` +
        `${optional(binding.order, "0.0f")}},`
    );
}

/** One row of the table `baked()` looks a (set, system) pair up in. */
function bakedSystemRowCpp(
    entry: NodeParticleSystemEmit,
    index: number,
): string {
    const { bake, textureAsset } = entry;
    const sheet = bake.spriteSheet;
    const cellWidth =
        sheet && sheet.cellWidth > 0 ? sheet.cellWidth : bake.texture!.width;
    const cellHeight =
        sheet && sheet.cellHeight > 0 ? sheet.cellHeight : bake.texture!.height;
    const group = bake.renderingGroupId ?? 0;
    const creationOrder = bake.creationOrder ?? index;
    const mask = bake.textureMask ?? [1, 1, 1, 1];
    const pivot = bake.translationPivot ?? [0, 0];
    return (
        `    {${bake.set}, ${bake.system}, ${bake.capacity}, ` +
        `${bake.blendMode}, ${entry.exactBlend}, ` +
        `${JSON.stringify(textureAsset)}, ` +
        `${cellWidth}, ${cellHeight}, ${bake.alive}, render_columns_${index}, sprite_cells_${index}, ${bake.frames !== null}, ` +
        `${doubleLiteral(group)}, ${doubleLiteral(creationOrder)}, ` +
        `Color4{${bakedFloatLiteral(mask[0])}, ${bakedFloatLiteral(mask[1])}, ${bakedFloatLiteral(mask[2])}, ${bakedFloatLiteral(mask[3])}}, ` +
        `Vec2{${bakedFloatLiteral(pivot[0])}, ${bakedFloatLiteral(pivot[1])}}},`
    );
}
