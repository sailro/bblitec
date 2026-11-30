import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { staticBooleanOf } from "../values/model.js";
import { argumentAt, outermostWrapper } from "../syntax.js";
import { rejectedWhenRefused } from "../promises.js";
import type { Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import { ENGINE_OPERATIONS } from "../../engine-operations.js";
import {
    recordShadowTaskCasters,
    SHADOW_GENERATOR_FACTORIES,
    shadowGeneratorOptionCpp,
    type ShadowGeneratorFactory,
} from "../shadow-generator-factories.js";
import {
    compilePositiveInteger,
    discardOption,
    booleanCondition,
    resolveConditionalOptions,
    staticNumberValue,
    validateObjectProperties,
    type ConditionalOptionsContext,
    type DiscardOptionContext,
    type ObjectValidationContext,
    type PositiveIntegerContext,
} from "../option-helpers.js";

export interface ShadowIntrinsicContext
    extends
        IntrinsicCallContext,
        ObjectValidationContext,
        ConditionalOptionsContext,
        PositiveIntegerContext,
        DiscardOptionContext,
        Pick<
            LoweringServices,
            | "admissions"
            | "checker"
            | "compileNumber"
            | "compileBoolean"
            | "callbacks"
            | "allocateTemporaryCppName"
            | "emit"
            | "expectObjectLiteral"
            | "objectProperty"
            | "handleCollections"
            | "requireEngine"
            | "ensureDefaultRenderTask"
            | "fail"
            | "sceneManifest"
            | "expectSameEngine"
            | "options"
            | "unwrap"
        > {}

/** The options `enableCsmStaticCache` takes, in the native call's order. */
const csmStaticCacheOptions = [
    "refitAngle",
    "refitMaxIntervalMs",
    "staticCascadesPerFrame",
    "cascadeCoveragePadding",
] as const;

/** One pinned generator factory call, against its own row. */
function compileShadowGeneratorFactory(
    context: ShadowIntrinsicContext,
    call: ts.CallExpression,
    spec: ShadowGeneratorFactory,
): Value {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const light = context.compileValue(argumentAt(call, 1));
    context.expectKind(light, "light", argumentAt(call, 1));
    if (light.lightKind !== spec.lightKind) {
        context.fail(
            argumentAt(call, 1),
            `${spec.article} takes a ${spec.lightKind} light, received a ` +
                `${light.lightKind ?? "unknown"} light.`,
        );
    }
    // What the ESM family's own resources are sized by. Filled only for the
    // options that resolve here, so an option the scene omits stays omitted
    // and the pinned factory applies its own default when generation runs
    // it -- restating one here would be a second copy of a pinned default.
    const sizes: Record<string, number> = {};
    const compileOption = (name: string, expression: ts.Expression): string =>
        shadowGeneratorOptionCpp(
            spec,
            name,
            {
                knownBoolean: () => {
                    const value = context.compileValue(expression);
                    context.expectKind(value, "boolean", expression);
                    return staticBooleanOf(value);
                },
                knownNumber: () => staticNumberValue(context, expression),
                count: () => compilePositiveInteger(context, expression),
                number: () => context.compileNumber(expression, "double"),
                condition: () => booleanCondition(context, expression),
                fail: (message) => context.fail(expression, message),
            },
            sizes,
        );
    // Each option's pinned default, in the order the emitted options struct
    // takes them. An option the scene omits keeps the folded constant, which
    // is the factory's own `??` value read out of the pin.
    const resolveOptions = (
        options: ts.ObjectLiteralExpression,
        once: (member: ts.Expression, compile: () => string) => string,
    ): Record<string, string> => {
        const resolved: Record<string, string> = { ...spec.defaults };
        validateObjectProperties(
            context,
            options,
            [...spec.options, ...(spec.unread ?? [])],
            `${spec.article} options`,
        );
        for (const name of spec.unread ?? []) {
            const expression = context.objectProperty(options, name);
            if (!expression) continue;
            once(expression, () => {
                discardOption(context, options, expression);
                return "";
            });
        }
        for (const name of spec.options) {
            const expression = context.objectProperty(options, name);
            if (!expression) continue;
            resolved[name] = once(expression, () =>
                compileOption(name, expression),
            );
        }
        return resolved;
    };
    const resolved = call.arguments[2]
        ? resolveConditionalOptions(
              context,
              context.expectObjectLiteral(call.arguments[2]),
              resolveOptions,
              [...spec.generationResolved, "forceRefreshEveryFrame"],
          )
        : { ...spec.defaults };
    if (spec.kind === "esm-directional") {
        // The row this generator's recorded resources sit at, which is
        // generation's answer rather than an option the scene passes.
        resolved["esmIndex"] =
            `${context.sceneManifest.esmGeneratorOrdinal()}u`;
    }
    const index = context.sceneManifest.recordShadowGenerator({
        kind: spec.kind,
        // The generator may precede addToScene, but an unresolved slot must
        // never alias the valid first light. addSceneLight patches this
        // sentinel before composition or manifest finalization.
        lightIndex: light.lightIdentity?.sceneLightIndex ?? -1,
        ...(light.lightIdentity ? { lightIdentity: light.lightIdentity } : {}),
        ...(spec.kind === "esm-directional" ? { esm: sizes } : {}),
        site: call,
    });
    for (const feature of spec.features) {
        context.reachFeature(feature, call);
    }
    return {
        kind: "shadow-generator",
        cpp:
            `${spec.factory}(${engine.cpp}, ${light.cpp}, ` +
            `${spec.optionsStruct}{` +
            `${spec.emitted.map((name) => resolved[name]).join(", ")}})`,
        engineCpp: engine.engineCpp ?? engine.cpp,
        shadowGeneratorIndex: index,
    };
}

export function compileShadowIntrinsic(
    context: ShadowIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    switch (importedName) {
        case "setShadowGeneratorEnabled": {
            context.expectArgumentCount(call, 2, 2);
            const generator = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                generator,
                "shadow-generator",
                argumentAt(call, 0),
            );
            context.reachFeature("shadow:pcf", call);
            return {
                kind: "void",
                cpp: `bbl::upstream::set_shadow_generator_enabled(${context.requireEngine(generator, call)}, ${generator.cpp}, ${context.compileBoolean(argumentAt(call, 1))})`,
            };
        }
        case "createPcfSpotlightShadowGenerator":
        case "createPcfDirectionalShadowGenerator":
        case "createCsmDirectionalShadowGenerator":
        case "createEsmDirectionalShadowGenerator":
            return compileShadowGeneratorFactory(
                context,
                call,
                SHADOW_GENERATOR_FACTORIES[importedName]!,
            );

        case "getCsmReceiverTexture": {
            context.expectArgumentCount(call, 1, 1);
            const generator = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                generator,
                "shadow-generator",
                argumentAt(call, 0),
            );
            // The generator keeps its receiver texture, which a later
            // enableCsmStaticCache refuses. The texture's native value is
            // the generator's handle, so one a record stored serves too.
            return {
                kind: "texture",
                cpp: `bbl::get_csm_receiver_texture(${context.requireEngine(generator, call)}, ${generator.cpp})`,
                engineCpp: context.requireEngine(generator, call),
                isDepthTexture: true,
                csmReceiverTexture: true,
            };
        }

        case "enableCsmStaticCache": {
            // `enableCsmStaticCache(engine, sg, options)`: the pin rejects
            // its promise rather than throwing, so the native rejection
            // becomes the awaited promise's.
            context.expectArgumentCount(call, 3, 3);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            const generator = context.compileValue(argumentAt(call, 1));
            context.expectKind(
                generator,
                "shadow-generator",
                argumentAt(call, 1),
            );
            context.expectSameEngine(engine, generator, call);
            const resolved = resolveConditionalOptions(
                context,
                context.expectObjectLiteral(argumentAt(call, 2)),
                (options, once) => {
                    validateObjectProperties(
                        context,
                        options,
                        csmStaticCacheOptions,
                        "enableCsmStaticCache options are refitAngle, refitMaxIntervalMs, staticCascadesPerFrame and cascadeCoveragePadding.",
                    );
                    if (!context.objectProperty(options, "refitAngle"))
                        context.fail(
                            options,
                            "enableCsmStaticCache requires refitAngle.",
                        );
                    return Object.fromEntries(
                        csmStaticCacheOptions.map((name) => {
                            const value = context.objectProperty(options, name);
                            if (!value) return [name, "std::nullopt"];
                            const cpp = once(value, () =>
                                context.compileNumber(value, "double"),
                            );
                            return [
                                name,
                                name === "refitAngle"
                                    ? cpp
                                    : `std::optional<double>{${cpp}}`,
                            ];
                        }),
                    );
                },
            );
            context.reachFeature("shadow:csm-static-cache", call);
            const rejection = context.allocateTemporaryCppName(
                "csm_cache_rejection",
            );
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: rejection,
                initializer: `bbl::enable_csm_static_cache(${engine.cpp}, ${generator.cpp}, ${csmStaticCacheOptions.map((name) => resolved[name]).join(", ")})`,
            });
            if (context.options.workers)
                return {
                    kind: "promise",
                    cpp: rejectedWhenRefused(
                        rejection,
                        "bbl::js::PromiseVoid",
                        "bbl::js::Promise<bbl::js::PromiseVoid>::resolved({})",
                    ),
                    promiseType: "bbl::js::PromiseVoid",
                    promiseResult: { kind: "void", cpp: "" },
                };
            // A scene's awaits complete in order: the awaited rejection is a
            // throw at the await, and an unawaited one has no scene spelling.
            if (!ts.isAwaitExpression(outermostWrapper(call).parent))
                context.fail(
                    call,
                    "A scene awaits enableCsmStaticCache directly; its rejection is the await's throw.",
                );
            return {
                kind: "void",
                cpp: `(${rejection} ? std::rethrow_exception(*${rejection}) : void())`,
            };
        }

        case "onCsmReceiverUpdate": {
            context.expectArgumentCount(call, 2, 2);
            const generator = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                generator,
                "shadow-generator",
                argumentAt(call, 0),
            );
            const callback = context.callbacks.compileF32ArrayCallback(
                argumentAt(call, 1),
            );
            const disposer = context.allocateTemporaryCppName(
                "csm_receiver_disposer",
            );
            context.emit({
                kind: "declaration",
                type: "bbl::js::Callback<void()>",
                name: disposer,
                initializer:
                    `bbl::on_csm_receiver_update(` +
                    `${context.requireEngine(generator, call)}, ` +
                    `${generator.cpp}, ${callback})`,
            });
            return {
                kind: "callback",
                cpp: disposer,
                dataType: { kind: "function", parameters: [] },
                nativeCallbackParameterTypes: [],
            };
        }

        // Upstream each installs a bounds provider into a WeakMap and wraps
        // each caster in a proxy mesh whose boundMin/boundMax it rewrites
        // per frame. This port fills one caster carrier per fit, so the
        // registration is a flag on the generator and the carrier reads it
        // where it fills the bounds -- same provider, no proxy.
        case "enableMorphTargetShadows":
        case "enableSkeletonShadows": {
            context.expectArgumentCount(call, 1, 1);
            const generator = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                generator,
                "shadow-generator",
                argumentAt(call, 0),
            );
            const morph = importedName === "enableMorphTargetShadows";
            context.reachFeature(
                morph ? "shadow:morph-bounds" : "shadow:skeleton-bounds",
                call,
            );
            return {
                kind: "void",
                cpp:
                    `bbl::${morph ? "enable_morph_target_shadows" : "enable_skeleton_shadows"}(` +
                    `${context.requireEngine(generator, call)}, ` +
                    `${generator.cpp})`,
            };
        }

        // The pin keeps the caster list as a lazy task input rather than on
        // the generator, so this is a registration and not a property write;
        // what it decides here is which materials compose a no-colour view.
        case "setShadowTaskCasterMeshes": {
            context.expectArgumentCount(call, 2, 2);
            const generator = context.compileValue(argumentAt(call, 0));
            context.expectKind(
                generator,
                "shadow-generator",
                argumentAt(call, 0),
            );
            const generatorIndex = generator.shadowGeneratorIndex;
            const runtimeSelectedGenerator =
                generatorIndex === undefined &&
                generator.dataType?.kind === "handle" &&
                generator.dataType.handle === "shadow-generator";
            if (generatorIndex === undefined && !runtimeSelectedGenerator) {
                context.fail(
                    argumentAt(call, 0),
                    "This shadow generator was not created in this scene.",
                );
            }
            // An array literal at the call site, or a local the scene grew
            // with `push` inside a loop generation unrolls -- which is how
            // scene 207 writes it. One reader answers for both.
            const listNode = argumentAt(call, 1);
            const entries =
                context.handleCollections.staticHandleList(listNode);
            if (!entries) {
                const list = context.compileValue(listNode);
                const collection =
                    list.kind === "handle-collection" &&
                    list.handleCollection?.elementKind === "mesh"
                        ? list.handleCollection
                        : undefined;
                if (
                    !collection &&
                    (list.kind !== "data" ||
                        list.dataType?.kind !== "vector" ||
                        list.dataType.element.kind !== "handle" ||
                        list.dataType.element.handle !== "mesh")
                ) {
                    context.fail(
                        listNode,
                        "A shadow generator's caster list must be an array of meshes.",
                    );
                }
                // A runtime list selects from the generator's dynamically
                // composed caster-view universe. The first registration may
                // itself be runtime-built (Break Meshes fills allPieces in a
                // native loop), and later registrations filter that list.
                recordShadowTaskCasters(
                    context.sceneManifest,
                    generatorIndex,
                    undefined,
                );
                context.reachFeature("material:no-color-view", call);
                return {
                    kind: "void",
                    cpp:
                        `bbl::set_shadow_task_caster_meshes(` +
                        `${context.requireEngine(generator, call)}, ` +
                        `${generator.cpp}, ${collection ? collection.containerCpp : `bbl::js::array_to_vector(${list.cpp})`})`,
                };
            }
            for (const { value: mesh, node } of entries)
                context.expectKind(mesh, "mesh", node);
            const emitted = entries.map(({ value }) => value.cpp);
            recordShadowTaskCasters(
                context.sceneManifest,
                generatorIndex,
                entries.map(({ value }) => value.sceneMeshIndex),
            );
            // The caster pass draws each mesh through its material's own
            // no-colour view, which is the same composition arm scene 116
            // reaches from scene code.
            context.reachFeature("material:no-color-view", call);
            const storedList = context.compileValue(listNode);
            const casterListCpp =
                storedList.kind === "data" &&
                storedList.dataType?.kind === "vector" &&
                storedList.dataType.element.kind === "handle" &&
                storedList.dataType.element.handle === "mesh"
                    ? `bbl::js::array_to_vector(${storedList.cpp})`
                    : `{${emitted.join(", ")}}`;
            return {
                kind: "void",
                cpp:
                    `bbl::set_shadow_task_caster_meshes(` +
                    `${context.requireEngine(generator, call)}, ` +
                    `${generator.cpp}, ${casterListCpp})`,
            };
        }

        // `registerSceneWithShadowSupport` is `registerScene` plus the
        // scene-owned `ShadowTask`, unshifted ahead of the render task the
        // scene already carries. Upstream splits the two entry points so an
        // ordinary bundle retains no shadow scheduling code, and the split
        // survives here as a different generated call.
        case "registerSceneWithShadowSupport": {
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            context.admissions.noteTemporalRecordBoundary(
                call,
                importedName,
                "registration",
                scene,
            );
            for (const feature of ENGINE_OPERATIONS
                .registerSceneWithShadowSupport.features)
                context.reachFeature(feature, call);
            // The pin's shadow task is a frame-graph task unshifted ahead of
            // the scene's own render task, so a scene that reaches one has a
            // frame graph -- the same thing `addTask` says by materializing
            // the default render task before adding to it.
            const defaultTask = context.ensureDefaultRenderTask(scene, call);
            return {
                kind: "void",
                cpp:
                    `${defaultTask.setup};\n` +
                    `        bbl::register_scene_with_shadow_support(${defaultTask.sceneCpp})`,
            };
        }

        default:
            return undefined;
    }
}
