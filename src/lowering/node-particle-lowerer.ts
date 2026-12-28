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
import {
    particleBillboardPresentation,
    particleBillboardSync,
    particleRenderColumns,
    particleRenderColumnsDeclaration,
    particleRenderColumnsCpp,
    particleSpriteSync,
} from "./particle-sprite-sync.js";
import {
    particleOpsDeclaration,
    particleSprite2DRegistration,
} from "./node-particle-sprite-2d.js";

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
     * The pure-2D bridge's mapping defaults, asserted against the table
     * the intrinsic resolves them from (`pinned-material-defaults.ts`).
     *
     * These `?? d` fallbacks never pass through a UBO writer's discard
     * site, so the anchor lives here, beside the family's other pinned
     * shapes: the default half of each expected shape is BUILT from the
     * table entry, which makes the intrinsic's resolved value and the
     * pin's own fallback one number with one guard.
     */
    private assertSprite2dDefaults(): void {
        const { declaration } = this.context.functionDeclaration(
            sprite2dModule,
            "createParticleSprite2DBridge",
        );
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
        // enabler, or an exact pure-2D binding.
        const exact =
            systems.some((entry) => entry.exactBlend) ||
            sprite2d.some((binding) => binding.exact);
        const registered = registrations.length > 0;
        if (exact) {
            this.assertParticleBlendRegistrar();
        }
        if (registered) {
            this.assertRegistrationRules();
        }
        if (sprite2d.length > 0) {
            this.assertSprite2dDefaults();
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
        const providers = liveSystems.filter((entry) => entry.live!.provider);
        const native =
            providers.length > 0
                ? this.nativeSectionCpp(providers, lowered)
                : undefined;
        const retained = sprite2d.some((binding) => binding.retainFrozen);
        const frozen =
            retained ||
            systems.some((entry) => entry.bake.bufferColumns !== undefined)
                ? this.frozenSectionCpp(systems, sprite2d, lowered)
                : undefined;
        const live =
            liveRequests.size > 0
                ? liveSimulationsCpp(lowered, sprite2d, liveRequests)
                : undefined;
        const registration =
            sprite2d.length > 0
                ? particleSprite2DRegistration(
                      this.context,
                      sprite2d.map((binding, request) => ({
                          ...binding,
                          retained: !!binding.retainFrozen,
                          systems: binding.systems.map((entry) => ({
                              ...entry,
                              ...(liveRequests.has(request)
                                  ? { simulation: simulationSymbol(entry) }
                                  : {}),
                          })),
                      })),
                  )
                : undefined;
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
${registration?.header ?? ""}${native?.header ?? ""}${frozen?.header ?? ""}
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
${(registration?.includes ?? []).map((path) => `#include <${path}>\n`).join("")}\
#include <stdexcept>
#include <utility>
#include <vector>

namespace bbl::upstream {
namespace {

${particleRenderColumnsDeclaration()}
${sprite2d.length > 0 || frozen ? `\n${particleOpsDeclaration}\n` : ""}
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
    double texture_width{};
    double texture_height{};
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
 * createGridSpriteAtlas over one system's texture, at the cells its bridge
 * names.
 *
 * The pin is handed the Texture2D itself, so which loader produced it
 * decides the sampler and the mip chain; this dispatch is that fork, one arm
 * per system, resolved at generation because the assignment is static.
 */
SpriteAtlasHandle particle_atlas(
    Engine& engine,
    const BakedSystem& system,
    double cell_width,
    double cell_height) {
${systems
    .filter((entry) => entry.texturePixels)
    .map(
        (entry) => `    if (system.set_index == ${entry.bake.set} &&
        system.system_index == ${entry.bake.system}) {
        return grid_atlas_from_pixels(
            engine,
            ${pixelsTextureCpp(entry.texturePixels!)},
            cell_width,
            cell_height);
    }`,
    )
    .join("\n")}
    return load_particle_atlas(
        engine,
        asset_path(system.texture_asset),
        cell_width,
        cell_height);
}

${
    billboard
        ? `
/** createParticleBillboard's atlas: a frozen system's retained sheet, or the baked cells. */
SpriteAtlasHandle billboard_atlas(Engine& engine, const BakedSystem& system) {
${
    frozen
        ? `    const FrozenSystem* retained = frozen_system(system.set_index, system.system_index);
    if (retained && retained->has_sheet)
        return particle_atlas(engine, system,
            retained->cell_width > 0 ? retained->cell_width : system.texture_width,
            retained->cell_height > 0 ? retained->cell_height : system.texture_height);
`
        : ""
}\
    return particle_atlas(engine, system, system.cell_width_px, system.cell_height_px);
}
`
        : ""
}${simulation}${live ?? ""}${native?.anonymous ?? ""}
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
        billboard_atlas(engine, system);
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
        .is_particle_shader = true,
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
${registered ? sceneRegistrarCpp(native?.frameMs) : ""}${native?.publicFunctions ?? ""}${frozen?.publicFunctions ?? ""}
}  // namespace bbl::upstream
${registration?.source ?? ""}`,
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
            return `    {${bake.set}, ${bake.system},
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
    ParticleOps simulation;
    double (*read)(std::string_view, std::size_t);
    void (*write)(std::string_view, std::size_t, double);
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
    {&${ns}::alive, &${ns}::animate, &${ns}::start, &${ns}::render_columns}, &${ns}::read_column, &${ns}::write_column};`;
    })
    .join("\n")}

struct FrozenSystem {
    int set{};
    int system{};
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
    if (state && state->runtime) return state->runtime->simulation.alive();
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
    ): {
        header: string;
        anonymous: string;
        publicFunctions: string;
        frameMs: string;
    } {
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
            frameMs,
            publicFunctions: `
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
/** The `ParticleOps` of one live system of a pure-2D binding. */
function simulationSymbol(entry: { set: number; system: number }): string {
    return `live_simulation_${entry.set}_${entry.system}`;
}

/**
 * The simulations the live pure-2D bindings walk, each lowered by
 * `NodeParticleLiveLowerer` into its own namespace.
 */
function liveSimulationsCpp(
    lowered: ReadonlyMap<string, LoweredLiveSystem>,
    sprite2d: readonly NodeParticleSprite2DEmit[],
    liveRequests: ReadonlySet<number>,
): string {
    const rows = new Map<string, string>();
    sprite2d.forEach((binding, request) => {
        if (!liveRequests.has(request)) return;
        for (const entry of binding.systems) {
            const system = lowered.get(nodeParticleKey(entry));
            if (!system)
                throw new Error(
                    `No live lowering for node-particle system ${nodeParticleKey(entry)}.`,
                );
            rows.set(
                simulationSymbol(entry),
                `live_simulation<${system.namespace}::state>`,
            );
        }
    });
    return `
/** One lowered system's operations, over the state its namespace's accessor owns. */
template <auto state>
constexpr ParticleOps live_simulation{
    [] { return state().alive; },
    [](double ratio) { animate_particle_system(state(), ratio); },
    [] { start_particle_system(state()); },
    [] { return ${particleRenderColumnsCpp("state()")}; }};
${[...rows].map(([symbol, value]) => `constexpr const ParticleOps& ${symbol} = ${value};`).join("\n")}
`;
}

/**
 * `registerNodeParticleSet`, over the systems one call walked. A frozen
 * system is synced once: its per-frame callback animates and syncs a state
 * generation measured as still. `frameMs` is a simulated set's frame.
 */
function sceneRegistrarCpp(frameMs: string | undefined): string {
    const simulated = frameMs !== undefined;
    return `
void register_node_particle_set(Engine& engine, Scene& scene, int request) {
    for (const RegisteredSystem& entry : registered_systems) {
        if (entry.request != request) continue;
${
    simulated
        ? `        if (scene.state->disposed) return;
        const auto& system = native_particle_system(entry.set_index, entry.system_index);
        if (system.disposed()) continue;
`
        : ""
}\
        const BillboardSystemHandle billboard = create_node_particle_billboard(engine, entry.set_index, entry.system_index);
${simulated ? "" : "        sync_node_particle_billboard(engine, entry.set_index, entry.system_index, billboard);\n"}\
        add_billboard_system(scene, billboard);
${
    simulated
        ? `        if (scene.state->disposed) return;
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
`
        : ""
}\
    }
}
`;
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
    const group = bake.renderingGroupId;
    const creationOrder = bake.creationOrder;
    const mask = bake.textureMask;
    const pivot = bake.translationPivot;
    return (
        `    {${bake.set}, ${bake.system}, ${bake.capacity}, ` +
        `${bake.blendMode}, ${entry.exactBlend}, ` +
        `${JSON.stringify(textureAsset)}, ${bake.texture!.width}, ${bake.texture!.height}, ` +
        `${cellWidth}, ${cellHeight}, ${bake.alive}, render_columns_${index}, sprite_cells_${index}, ${bake.frames !== null}, ` +
        `${doubleLiteral(group)}, ${doubleLiteral(creationOrder)}, ` +
        `Color4{${bakedFloatLiteral(mask[0])}, ${bakedFloatLiteral(mask[1])}, ${bakedFloatLiteral(mask[2])}, ${bakedFloatLiteral(mask[3])}}, ` +
        `Vec2{${bakedFloatLiteral(pivot[0])}, ${bakedFloatLiteral(pivot[1])}}},`
    );
}
