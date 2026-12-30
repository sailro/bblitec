/**
 * Scene, asset, mesh, CSG, node-particle, text, physics, animation, sprite,
 * and billboard operation reach (`src/ir/engine-reach.ts`).
 */
import ts from "typescript";
import { reachPickOptions } from "./pick-discard.js";
import { configureDecoderBase } from "../compiler/asset-decoders.js";
import {
    assetPathCpp,
    executedModuleReference,
    resolveBundledAsset,
    splatContainerByLoader,
} from "../compiler/assets.js";
import { bakedGeometryCpp, bakedMeshAsset } from "../compiler/baked-mesh.js";
import {
    CSG_OUTPUT,
    CSG_OUTPUT_MESH,
    CSG2_OUTPUT,
    CSG2_READY_REFUSAL,
    CSG2_SOLID_REFUSAL,
    CSG2_SOURCE_REFUSAL,
    csg2MaterialSlot,
    csgSourceCall,
    csgSourceMesh,
} from "../compiler/csg-sources.js";
import type { HandleKind } from "../compiler/data-types/handle-kinds.js";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import { executedUrlReference } from "../compiler/executed-url-function.js";
import { BAKED_VIDEO } from "../compiler/executed-video-function.js";
import {
    BABYLON_LOAD_OPTIONS,
    BABYLON_LOAD_OPTIONS_REFUSAL,
    generatedGltfExternalRefusal,
    GLTF_CPU_TANGENTS_ORDER_REFUSAL,
    rawGltfDataRefusal,
    rawGltfExternalResource,
    registerBabylonLoad,
    registerGltfContainer,
} from "../compiler/intrinsics/asset.js";
import {
    HIERARCHY_POOL_ROOT_REFUSAL,
    reachThinInstanceGpuCulling,
} from "../compiler/intrinsics/mesh.js";
import {
    PARTICLE_BUILD_OPTIONS,
    PARTICLE_BUILD_OPTIONS_REFUSAL,
    particleBillboardCpp,
    particleBillboardSyncCpp,
    particleRegistrationCpp,
    particleSprite2DCpp,
    type ParticleSprite2DOptions,
    recordParticleBillboard,
    recordParticleBillboardSync,
    recordParticleBlendModes,
    recordParticleRegistration,
    recordParticleSprite2D,
    recordParticleStep,
    requireOneParticleKind,
    SPRITE2D_OPTIONS,
    sprite2dDefaults,
} from "../compiler/intrinsics/particle.js";
import {
    AGGREGATE_OPTIONS,
    expectPinnedBodyEnumArgument,
    PHYSICS_AGGREGATE_OPTIONS_REFUSAL,
    PHYSICS_SHAPE_OPTIONS,
    PHYSICS_SHAPE_REFUSAL,
    physicsAggregateOptionsCpp,
    physicsShapeArm,
    physicsShapeTypeMember,
} from "../compiler/intrinsics/physics.js";
import {
    blendDescriptorFeature,
    blendModeCpp,
    pinnedDefaultBlendCpp,
    SPRITE_ATLAS_FROM_FRAMES,
    spriteAtlasAddressMode,
    type SpriteAtlasLoadOptions,
    spriteAtlasLoadOptionsCpp,
    spriteAtlasSampling,
    spriteDepthMode,
} from "../compiler/intrinsics/sprite.js";
import {
    isTextLayoutNumber,
    loadTextFont,
    promoteLiveTextData,
    recordTextData,
    staticTextLayoutOptions,
    textDataCreationCpp,
} from "../compiler/intrinsics/text.js";
import { VAT_BONE_CAPTURE_FIELDS } from "../compiler/intrinsics/vat.js";
import { NATIVE_NODE_PARTICLES } from "../compiler/particle-buffer.js";
import {
    PHYSICS_DEBUG_EXTRACTION_REFUSAL,
    physicsViewerColor,
    physicsViewerCpp,
    reachPhysicsViewerMaterialProgram,
    recordPhysicsDebugMesh,
    SHOWN_BODY_DISCARDED_REFUSAL,
    showPhysicsBodyCpp,
} from "../compiler/physics-viewer-material.js";
import {
    type AnimationDocument,
    propertyAnimationClip,
    propertyAnimationGroupCpp,
    propertyAnimationGroupOptions,
    propertyAnimationTargetsCpp,
} from "../compiler/property-animation.js";
import { packagedModuleUrl } from "../compiler/deployment.js";
import {
    packagedAssetLookupCpp,
    packagedAssetTableCpp,
} from "../compiler/static-fetch.js";
import { valueSymbolOf } from "../compiler/symbols.js";
import { unwrapExpression } from "../compiler/syntax.js";
import { tableEntry } from "../compiler/table-options.js";
import { holdsOnly, isNullable, unionMembers } from "../compiler/type-facts.js";
import type { CompileAsset, Feature } from "../compiler/types.js";
import { doubleLiteral, floatLiteral, stringLiteral } from "../cpp-literals.js";
import {
    ANIMATION_ADDITIVE,
    animationFadeTargetCpp,
    animationMaskInclude,
    babylonLoadOptionsCpp,
    billboardSystemOptionsCpp,
    BONE_CONTROL,
    crossFadeAnimationGroupsCpp,
    engineOperation,
    FRAME_GRAPH_CONTEXT_TASK_OPERATIONS,
    gltfAnimationGroupOnly,
    gltfLoadCpp,
    gltfRealmLoadCpp,
    madeMaterialFacts,
    nullablePhysicsFieldCpp,
    optionCpp,
    PHYSICS_CHILD_PLACEMENT_REFUSAL,
    PHYSICS_CONSTRAINT_LIMIT,
    PHYSICS_CONSTRAINT_OPTIONS,
    PHYSICS_CONSTRAINT_REFUSALS,
    PHYSICS_CONSTRAINT_VECTORS,
    physicsContainerShapeCpp,
    physicsMeshShapeCpp,
    physicsPrimitiveShapeCpp,
    POLYHEDRON,
    PROPERTY_GROUP_OPERATIONS,
    recordSceneLight,
    retainedMeshFromDataCpp,
    runtimeStreamsMeshCpp,
    SCENE_REMOVAL,
    type SpelledField,
    spelledNumber,
    SPRITE_CUSTOM_SHADER_FAMILIES,
    SPRITE_DEPTH_HOST_REFUSAL,
    SPRITE_RENDERER_DEPTH_REFUSAL,
    sprite2DLayerOptionsCpp,
    spellEngineOperation,
    spriteCustomShaderCpp,
    spriteCustomShaderFields,
    spriteCustomShaderProgram,
    spriteCustomShaderRefusals,
    thinInstanceGpuCullingDefault,
} from "../engine-operations.js";
import { spriteAtlasAssetSource } from "../executed-module-assets.js";
import { parseBlendExport } from "../lowering/pinned-blend-table.js";
import {
    billboardSystemDefaults,
    loadSpriteAtlasDefaults,
    sprite2DLayerDefaults,
} from "../lowering/pinned-factory-defaults.js";
import { pinnedDefaultFlag } from "../lowering/pinned-material-defaults.js";
import { navMeshBuildArm } from "../navigation-shapes.js";
import {
    physicsShapeParametersCpp,
    SHAPE_PARAMETERS,
} from "../physics-shape-parameters.js";
import { csgBooleanNames } from "../pinned-csg.js";
import { csg2BooleanNames } from "../pinned-csg2.js";
import type { NodeParticleGraphSource } from "../pinned-node-particle.js";
import { isScreenSpaceIntrinsic } from "../pinned-screen-space.js";
import type { StaticTextLayout } from "../pinned-text-data.js";
import {
    postProcessComposite,
    postProcessEffect,
} from "../post-process-effects.js";
import {
    bakedPixels,
    bakedTexture,
    customPostProcessCall,
    customShaderOption,
    postProcessCall,
    screenSpaceCall,
    splatFragments,
    storedTexture,
} from "./engine-reach-materials.js";
import {
    containerWalk,
    flowMapCamera,
    optionalFlowMapCamera,
    reparentRoot,
    sceneNodeKinds,
    storeSceneCamera,
    subtreeVisible,
    mayBeOwnContainer,
} from "./engine-reach-members.js";
import { engineHandleKind } from "./storage.js";
import {
    reachRenderOperation,
    UNHANDLED_OPERATION,
} from "./engine-reach-ops-render.js";
import {
    argument,
    exclusiveArms,
    executedModule,
    isRuntimeGltfSource,
    knownFieldsBut,
    ownContainersHoldLights,
    makesOwnMeshes,
    recordField,
    pinnedEnumArgument,
    preparedCall,
    preparedKey,
    type PreparedKeyValue,
    type Reached,
    reachFeature,
    type ReachState,
    readingAsset,
    refuseUnknownOperation,
    sceneNodeKind,
    spelledHandle,
    spelledOperand,
    noteEnvironment,
    onEveryPath,
    sceneValue,
} from "./engine-reach-state.js";
import {
    generationUrl,
    knownString,
    libraryUrlSources,
    patternUrls,
    promisedCalls,
    realmLoadCpp,
    retainedClearColor,
    selectedUrls,
} from "./engine-reach-ui.js";
import {
    bakedVideoOf,
    callbackFunction,
    engineCallName,
    engineConstantName,
    generationDocument,
    generationValue,
    type GenerationValue,
    isFetchedGltfData,
    isGeneratedGltfData,
    isGenerationList,
    isGenerationRecord,
    knownOptionRecord,
    localInitializer,
    numberLanes,
    objectField,
    objectFields,
    programCallee,
    returnedLast,
    unchangedLocal,
    UNKNOWN_AT_GENERATION,
    unview,
    vectorLanes,
} from "./engine.js";
import type { IrExpression, IrLocal } from "./model.js";
import {
    recordAnimationPaths,
    recordAnimationTargetCpp,
} from "./record-animation.js";
import { noteRecomposition } from "./built-materials.js";
import { recordSceneAddition } from "./scene-environments.js";
import { refuse } from "./refusal.js";
import { walkFunction } from "./walk.js";

/**
 * `createSprite2DLayer`'s options struct from options generation knows,
 * over the pin's defaults, its custom shader the descriptor value spelled
 * where the run holds it (`spriteCustomShaderFields`); a view refuses.
 */
function sprite2DLayerOptions(value: IrExpression): {
    readonly cpp: (
        descriptor: string | undefined,
        field: (name: string) => string,
    ) => string;
    readonly depth: string;
    readonly customShader?: IrExpression;
    readonly runtime: readonly string[];
    readonly key: PreparedKeyValue;
} {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const { known, blend, customShader, runtime } = spriteFactoryOptions(
        value,
        "createSprite2DLayer",
        "sprite",
        ["capacity", "opacity", "visible", "order", "depth", "layerZ", "pivot"],
        ["capacity", "opacity", "order", "layerZ"],
    );
    const number = (
        name: "capacity" | "opacity" | "order" | "layerZ",
        precision: "float" | "double",
        field: (name: string) => string,
    ) => {
        // A number only the run knows, converted as the pin's field holds it.
        if (runtime.includes(name))
            return {
                [name]:
                    precision === "float"
                        ? `static_cast<float>(${field(name)})`
                        : field(name),
            };
        const value = known[name];
        if (value === undefined) return {};
        if (typeof value !== "number")
            return fail(`createSprite2DLayer's ${name} takes a number.`);
        return {
            [name]:
                precision === "float"
                    ? floatLiteral(value)
                    : doubleLiteral(value),
        };
    };
    const visible = known.visible;
    if (visible !== undefined && typeof visible !== "boolean")
        fail("createSprite2DLayer's visible takes a boolean.");
    const pivot =
        known.pivot === undefined ? undefined : numberLanes(known.pivot, 2);
    if (known.pivot !== undefined && !pivot)
        fail("createSprite2DLayer's pivot takes two numbers.");
    const defaults = sprite2DLayerDefaults();
    const depth = known.depth ?? defaults.depth;
    if (typeof depth !== "string")
        return fail("createSprite2DLayer's depth takes a string.");
    const blendCpp =
        blend ?? pinnedDefaultBlendCpp("sprite", defaults.blendMode, fail);
    const depthCpp = tableEntry(
        { fail: (_node, message) => fail(message) },
        spriteDepthMode,
        depth,
        site,
    );
    const cpp = (
        descriptor: string | undefined,
        field: (name: string) => string,
    ) =>
        sprite2DLayerOptionsCpp({
            ...number("capacity", "double", field),
            blend: blendCpp,
            ...number("opacity", "float", field),
            ...(typeof visible === "boolean"
                ? { visible: String(visible) }
                : {}),
            ...number("order", "float", field),
            depth: depthCpp,
            ...number("layerZ", "double", field),
            ...(pivot ? { pivot: pivot.map(doubleLiteral) } : {}),
            ...spriteCustomShaderFields(descriptor),
        });
    const knownNumber = (name: "capacity" | "opacity" | "order" | "layerZ") =>
        typeof known[name] === "number" ? known[name] : null;
    return {
        cpp,
        depth,
        runtime,
        key: [
            knownNumber("capacity"),
            knownNumber("opacity"),
            typeof visible === "boolean" ? visible : null,
            knownNumber("order"),
            depth,
            knownNumber("layerZ"),
            pivot ?? null,
            blendCpp,
            depthCpp,
            runtime,
        ],
        ...(customShader === undefined ? {} : { customShader }),
    };
}

/**
 * A sprite or billboard factory's options: a `blendMode` naming one of
 * the pin's `family` descriptor exports, with the feature it reaches
 * (`blendDescriptorFeature`), and the `names` options as values
 * generation knows; any other option refuses.
 */
function spriteFactoryOptions(
    value: IrExpression,
    operation: string,
    family: "sprite" | "billboard",
    names: readonly string[],
    runtimeNumbers: readonly string[] = [],
): {
    known: Record<string, GenerationValue>;
    /** The `runtimeNumbers` options only the run knows, each a number. */
    runtime: string[];
    blend?: string;
    feature?: Feature;
    customShader?: IrExpression;
} {
    const site = value.node;
    const object = unview(value);
    if (object.kind !== "object")
        return refuse(
            site,
            `${operation}'s options are an object literal here.`,
        );
    const fail = (message: string): never => refuse(site, message);
    let blend: string | undefined;
    let feature: Feature | undefined;
    let customShader: IrExpression | undefined;
    const known: Record<string, GenerationValue> = {};
    const runtime: string[] = [];
    for (const [index, field] of object.layout.fields.entries()) {
        const part = object.fields[index];
        if (!part) continue;
        // A descriptor value the run holds (`spriteCustomShaderFields`).
        if (field.name === "customShader") {
            customShader = part;
            continue;
        }
        if (field.name === "blendMode") {
            const name = engineConstantName(part);
            if (name === undefined)
                return fail(
                    `${operation}'s blendMode names a pinned descriptor here.`,
                );
            blend = blendModeCpp(family, name, fail);
            const named = parseBlendExport(name);
            feature = named && blendDescriptorFeature(named);
            continue;
        }
        if (!names.includes(field.name))
            fail(`${operation}'s '${field.name}' is not reached yet.`);
        const knownPart = generationValue(part);
        if (
            knownPart === UNKNOWN_AT_GENERATION &&
            runtimeNumbers.includes(field.name) &&
            holdsOnly(part.type, ["number"])
        ) {
            runtime.push(field.name);
            continue;
        }
        if (knownPart === UNKNOWN_AT_GENERATION)
            return fail(
                `${operation}'s ${field.name} is not a value generation knows here.`,
            );
        known[field.name] = knownPart;
    }
    return {
        known,
        runtime,
        ...(blend === undefined ? {} : { blend }),
        ...(feature === undefined ? {} : { feature }),
        ...(customShader === undefined ? {} : { customShader }),
    };
}

/**
 * A billboard system factory's options struct from options generation
 * knows, over the pin's defaults, its custom shader the descriptor value
 * spelled where the run holds it (`spriteCustomShaderFields`), and the
 * feature its blend mode reaches.
 */
function billboardSystemOptions(
    value: IrExpression,
    operation: string,
): {
    readonly cpp: (descriptor: string | undefined) => string;
    readonly feature?: Feature;
    readonly customShader?: IrExpression;
    readonly key: PreparedKeyValue;
} {
    const site = value.node;
    const fail = (message: string): never => refuse(site, message);
    const { known, blend, feature, customShader } = spriteFactoryOptions(
        value,
        operation,
        "billboard",
        ["capacity", "opacity", "visible", "order", "alphaCutoff"],
    );
    const number = (name: "capacity" | "opacity" | "order" | "alphaCutoff") => {
        const field = known[name];
        if (field === undefined) return {};
        if (typeof field !== "number")
            return fail(`${operation}'s ${name} takes a number.`);
        return { [name]: floatLiteral(field) };
    };
    const visible = known.visible;
    if (visible !== undefined && typeof visible !== "boolean")
        fail(`${operation}'s visible takes a boolean.`);
    const blendCpp =
        blend ??
        pinnedDefaultBlendCpp(
            "billboard",
            billboardSystemDefaults().blendMode,
            fail,
        );
    const cpp = (descriptor: string | undefined) =>
        billboardSystemOptionsCpp({
            ...number("capacity"),
            blend: blendCpp,
            ...number("opacity"),
            ...(typeof visible === "boolean"
                ? { visible: String(visible) }
                : {}),
            ...number("order"),
            ...number("alphaCutoff"),
            ...spriteCustomShaderFields(descriptor),
        });
    const knownNumber = (
        name: "capacity" | "opacity" | "order" | "alphaCutoff",
    ) => (typeof known[name] === "number" ? known[name] : null);
    return {
        cpp,
        key: [
            knownNumber("capacity"),
            knownNumber("opacity"),
            typeof visible === "boolean" ? visible : null,
            knownNumber("order"),
            knownNumber("alphaCutoff"),
            blendCpp,
        ],
        ...(feature === undefined ? {} : { feature }),
        ...(customShader === undefined ? {} : { customShader }),
    };
}

/** `loadSpriteAtlas`'s options, as generation knows them; refuses others. */
function spriteAtlasOptions(
    value: IrExpression,
    site: ts.Node,
): SpriteAtlasLoadOptions {
    const known = knownOptionRecord(
        generationValue(value),
        [
            "gridSize",
            "sampling",
            "premultipliedAlpha",
            "premultiplyOnLoad",
            "textureOptions",
        ],
        () =>
            refuse(
                value.node,
                "loadSpriteAtlas's options are not an object generation knows here.",
            ),
        (name) =>
            refuse(site, `loadSpriteAtlas's '${name}' is not reached yet.`),
    );
    const grid = numberLanes(known.gridSize, 2);
    if (!grid)
        return refuse(
            site,
            "loadSpriteAtlas takes a [width, height] gridSize generation knows.",
        );
    const flag = (name: "premultipliedAlpha" | "premultiplyOnLoad") => {
        const field = known[name];
        if (field === undefined) return {};
        if (typeof field !== "boolean")
            refuse(site, `loadSpriteAtlas's ${name} takes a boolean.`);
        return { [name]: String(field) };
    };
    const textureOptions = knownOptionRecord(
        known.textureOptions ?? {},
        ["addressModeU", "addressModeV"],
        () => refuse(site, "loadSpriteAtlas's textureOptions is an object."),
        (name) =>
            refuse(
                site,
                `loadSpriteAtlas textureOptions '${name}' is not lowered.`,
            ),
    );
    const addressMode = (name: "addressModeU" | "addressModeV") => {
        const mode = textureOptions[name] ?? loadSpriteAtlasDefaults()[name];
        if (typeof mode !== "string")
            return refuse(site, `loadSpriteAtlas's ${name} takes a string.`);
        return tableEntry(
            { fail: refuse },
            spriteAtlasAddressMode(name),
            mode,
            site,
        );
    };
    const sampling = known.sampling;
    if (sampling !== undefined && typeof sampling !== "string")
        refuse(site, "loadSpriteAtlas's sampling takes a string.");
    return {
        cellWidth: floatLiteral(grid[0]!),
        cellHeight: floatLiteral(grid[1]!),
        ...(typeof sampling === "string"
            ? {
                  sampling: tableEntry(
                      { fail: refuse },
                      spriteAtlasSampling,
                      sampling,
                      site,
                  ),
              }
            : {}),
        ...flag("premultipliedAlpha"),
        ...flag("premultiplyOnLoad"),
        addressModeU: addressMode("addressModeU"),
        addressModeV: addressMode("addressModeV"),
    };
}

/**
 * `createTextRenderable`'s options, snapshotted at run time: each field in
 * source order, a transform's components each read once in source order
 * then stored whole; `{}` where none are passed.
 */
function textRenderableOptionsCpp(
    options: IrExpression | undefined,
    bag: SpelledField | undefined,
): string {
    if (!options || generationValue(options) === undefined) return "{}";
    const object = unview(options);
    if (object.kind !== "object" || !bag?.field)
        return refuse(
            options.node,
            "Text renderable options require a direct object literal.",
        );
    const fail = (node: ts.Node, message: string): never =>
        refuse(node, message);
    const statements: string[] = [];
    let lanes = 0;
    for (const [index, { name }] of object.layout.fields.entries()) {
        const value = object.fields[index]!;
        const field =
            bag.field(name) ??
            fail(
                value.node,
                `Text renderable option '${name}' is not spelled here.`,
            );
        if (
            name === "position" ||
            name === "scaling" ||
            name === "rotationQuaternion"
        ) {
            const vector = unview(value);
            const axes =
                name === "rotationQuaternion"
                    ? ["x", "y", "z", "w"]
                    : ["x", "y", "z"];
            if (vector.kind !== "object")
                return fail(
                    value.node,
                    "Text transform options require direct component literals; retained vector options are not represented.",
                );
            const names = vector.layout.fields.map((each) => each.name);
            if (
                names.length !== axes.length ||
                !axes.every((axis) => names.includes(axis))
            )
                fail(
                    vector.node,
                    "Text transform options require every component, each once.",
                );
            const read = new Map<string, string>();
            for (const axis of names) {
                const lane = `text_lane_${lanes++}`;
                statements.push(
                    `const double ${lane} = ${
                        field.field?.(axis)?.number?.() ??
                        fail(
                            vector.node,
                            "Text transform options require named numeric components.",
                        )
                    };`,
                );
                read.set(axis, lane);
            }
            statements.push(
                `options.${name === "rotationQuaternion" ? "rotation_quaternion" : name} = bbl::${name === "rotationQuaternion" ? "TextQuaternion" : "Vec3d"}{${axes.map((axis) => read.get(axis)!).join(", ")}};`,
            );
        } else if (name === "opacity" || name === "order")
            statements.push(
                `options.${name} = ${optionCpp(field, "number", `options.${name}`, `Text renderable ${name}`)};`,
            );
        else if (name === "ignoreDepth")
            statements.push(
                `options.ignore_depth = ${optionCpp(field, "boolean", "options.ignore_depth", "Text renderable ignoreDepth")};`,
            );
        else
            fail(
                value.node,
                `Text renderable option '${name}' is not represented.`,
            );
    }
    return `[&]() { bbl::TextRenderableOptions options; ${statements.join(" ")} return options; }()`;
}

/**
 * `createPhysicsAggregate`'s options, which emission spells at run time
 * (`physicsAggregateOptionsFromBag`): an object literal of the options
 * read, its mass named.
 */
function checkPhysicsAggregateOptions(options: IrExpression): void {
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createPhysicsAggregate's options are an object literal here.",
        );
    const names: readonly string[] = AGGREGATE_OPTIONS;
    for (const field of object.layout.fields)
        if (!names.includes(field.name))
            refuse(options.node, PHYSICS_AGGREGATE_OPTIONS_REFUSAL);
    if (!objectField(options, "mass"))
        refuse(options.node, "createPhysicsAggregate's options name its mass.");
    for (const [pinned, , shape] of SHAPE_PARAMETERS)
        if (shape === "vec3") checkVectorLiteral(options, pinned);
}

/**
 * An options bag's field `name`, where it is an object literal, as an
 * `{ x, y, z }` one; another value's lanes are the run's reads of the
 * object it holds (`nullablePhysicsFieldCpp`).
 */
function checkVectorLiteral(options: IrExpression, name: string): void {
    const field = objectField(options, name);
    if (
        field &&
        unview(field).kind === "object" &&
        !["x", "y", "z"].every((lane) => objectField(field, lane))
    )
        refuse(
            field.node,
            `The physics option ${name} is an { x, y, z } object literal here.`,
        );
}

/** `createPhysicsAggregate`'s options at run time (`physicsAggregateOptionsCpp`). */
function physicsAggregateOptionsFromBag(bag: SpelledField): string {
    const number = (name: string) =>
        nullablePhysicsFieldCpp(bag.field?.(name), "number", name);
    const mass = bag.field?.("mass");
    // A shape the program built (`createPhysicsShape`), which the
    // aggregate's body takes instead of one from its geometry.
    const shape = bag.field?.("shape");
    if (shape && shape.handle !== "physics-shape")
        shape.fail("createPhysicsAggregate's shape is a physics shape here.");
    return physicsAggregateOptionsCpp({
        mass: mass
            ? spelledNumber(mass, "mass")
            : bag.fail("createPhysicsAggregate's options name its mass."),
        friction: number("friction"),
        restitution: number("restitution"),
        ...(shape ? { shape: shape.cpp } : {}),
        geometry: physicsGeometryLanes(bag),
        startAsleep: optionCpp(
            bag.field?.("startAsleep"),
            "boolean",
            "false",
            "startAsleep",
        ),
    });
}

/**
 * The pinned shape geometry (`SHAPE_PARAMETERS`) of an options bag at run
 * time, each a nullable lane: a number, or an `{ x, y, z }` object literal
 * (`checkVectorLiteral`).
 */
function physicsGeometryLanes(bag: SpelledField | undefined): string[] {
    return SHAPE_PARAMETERS.map(([pinned, , shape]) =>
        nullablePhysicsFieldCpp(bag?.field?.(pinned), shape, pinned),
    );
}

/**
 * `createPhysicsShape`'s `parameters` at run time: a literal's geometry
 * lanes (`physicsGeometryLanes`), else those a record the run holds has,
 * read once, each absent where it is nullish (the pin's `??`).
 */
function physicsShapeParametersFromBag(
    parameters: SpelledField | undefined,
): string {
    return parameters && !parameters.names && parameters.readOnce
        ? parameters.readOnce((property) =>
              physicsShapeParametersCpp(
                  SHAPE_PARAMETERS.map(([pinned, , shape]) =>
                      nullablePhysicsFieldCpp(property(pinned), shape, pinned),
                  ),
              ),
          )
        : physicsShapeParametersCpp(physicsGeometryLanes(parameters));
}

/**
 * A `createPhysicsShape` call by its arm (`physicsShapeArm`), over its
 * world's C++ and its options as emission spells them at run time: a
 * container, a primitive from `parameters` (an object literal of
 * `SHAPE_PARAMETERS`) or a collider from a scene node's geometry.
 */
function physicsShapeCall(
    options: IrExpression,
    member: string,
    reach: (feature: Feature) => void,
): (world: string, bag: SpelledField) => string {
    const object = unview(options);
    if (object.kind !== "object")
        return refuse(
            options.node,
            "createPhysicsShape's options are an object literal here.",
        );
    const names = object.layout.fields.map((field) => field.name);
    const supported: readonly string[] = PHYSICS_SHAPE_OPTIONS;
    const unsupported = names.find((name) => !supported.includes(name));
    if (unsupported !== undefined)
        refuse(
            objectField(options, unsupported)?.node ?? options.node,
            PHYSICS_SHAPE_REFUSAL.option,
        );
    const arm = physicsShapeArm(member, names, (message, option) =>
        refuse(
            (option && objectField(options, option)?.node) || options.node,
            message,
        ),
    );
    if (arm === "container") {
        reach("physics:container");
        return (world) => physicsContainerShapeCpp(world);
    }
    if (arm === "primitive") {
        const parameters = objectField(options, "parameters");
        const geometry = parameters && unview(parameters);
        const pinned: readonly string[] = SHAPE_PARAMETERS.map(
            ([name]) => name,
        );
        // A literal names only the pinned geometry; another record's is
        // read at run time (`physicsGeometryLanes`).
        if (
            geometry?.kind === "object" &&
            geometry.layout.fields.some((field) => !pinned.includes(field.name))
        )
            refuse(
                geometry.node,
                `createPhysicsShape's parameters are an object literal of ${pinned.join(", ")} here.`,
            );
        for (const [name, , shape] of SHAPE_PARAMETERS)
            if (parameters && shape === "vec3")
                checkVectorLiteral(parameters, name);
        return (world, bag) =>
            physicsPrimitiveShapeCpp(
                world,
                member,
                physicsShapeParametersFromBag(bag.field?.("parameters")),
            );
    }
    const mesh = objectField(options, "mesh");
    if (!mesh) return refuse(options.node, PHYSICS_SHAPE_REFUSAL.mesh);
    if (!sceneNodeKind(mesh)) refuse(mesh.node, PHYSICS_SHAPE_REFUSAL.node);
    return (world, bag) =>
        physicsMeshShapeCpp(
            world,
            member,
            bag.field?.("mesh")?.cpp ?? bag.fail(PHYSICS_SHAPE_REFUSAL.mesh),
            bag.field?.("includeChildMeshes")?.cpp ?? "false",
        );
}

/**
 * A property animation's document as generation knows it
 * (`AnimationDocument`): numbers and booleans spelled as the literals
 * they are, refusals at `site`.
 */
function animationDocument(
    known: GenerationValue | typeof UNKNOWN_AT_GENERATION,
    site: ts.Node,
): AnimationDocument {
    const fail = (message: string): never => refuse(site, message);
    const document: AnimationDocument = {
        fail,
        field: (name) => {
            if (!isGenerationRecord(known))
                return fail(
                    "A property animation's record is an object generation knows here.",
                );
            const value = Object.hasOwn(known, name) ? known[name] : undefined;
            return value === undefined
                ? undefined
                : animationDocument(value, site);
        },
        elements: () =>
            isGenerationList(known)
                ? known.map((element) => animationDocument(element, site))
                : fail(
                      "A property animation's list is an array generation knows here.",
                  ),
        resolved: () => document,
        number: (precision) =>
            typeof known === "number"
                ? precision === "float"
                    ? floatLiteral(known)
                    : doubleLiteral(known)
                : fail(
                      "A property animation's number is one generation knows here.",
                  ),
        boolean: () =>
            typeof known === "boolean"
                ? String(known)
                : fail(
                      "A property animation's flag is a boolean generation knows here.",
                  ),
        knownBoolean: () => (typeof known === "boolean" ? known : undefined),
        knownString: (refusal) =>
            typeof known === "string" ? known : fail(refusal),
    };
    return document;
}

/**
 * A pure-2D binding's options as generation knows them (`SPRITE2D_OPTIONS`),
 * over the pin's defaults; `runtimeOrigin` where a literal's `originPx`
 * is a pair the run computes, which the binding then takes at run time
 * (`particleSprite2DCpp`).
 */
function sprite2dKnownOptions(options: IrExpression | undefined): {
    readonly options: ParticleSprite2DOptions;
    readonly runtimeOrigin: boolean;
} {
    const resolved: ParticleSprite2DOptions = sprite2dDefaults();
    if (!options) return { options: resolved, runtimeOrigin: false };
    const literal = unview(options);
    const origin =
        literal.kind === "object"
            ? objectFields(literal)?.get("originPx")
            : undefined;
    const runtimeOrigin =
        origin !== undefined &&
        generationValue(origin) === UNKNOWN_AT_GENERATION;
    // The fields generation knows, the run's origin left out.
    const known = runtimeOrigin
        ? knownFieldsBut(literal, "originPx")
        : generationValue(options);
    const fail = (message: string): never => refuse(options.node, message);
    const record = (
        value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
        keys: readonly string[],
        refusal: string,
    ): { readonly [key: string]: GenerationValue } =>
        isGenerationRecord(value) &&
        Object.keys(value).every((key) => keys.includes(key))
            ? value
            : fail(refusal);
    const bag = record(
        known,
        SPRITE2D_OPTIONS.keys,
        SPRITE2D_OPTIONS.keysRefusal,
    );
    const typed = <T>(
        value: GenerationValue,
        test: (each: GenerationValue) => each is T & GenerationValue,
        what: string,
    ): T | undefined =>
        value === undefined
            ? undefined
            : test(value)
              ? value
              : fail(
                    `A pure-2D node-particle binding's ${what} is a value generation knows.`,
                );
    const isBoolean = (each: GenerationValue): each is boolean =>
        typeof each === "boolean";
    const isNumber = (each: GenerationValue): each is number =>
        typeof each === "number";
    const isPair = (each: GenerationValue): each is readonly [number, number] =>
        isGenerationList(each) && each.length === 2 && each.every(isNumber);
    const autoStart = typed(bag["autoStart"], isBoolean, "autoStart");
    const invertY = typed(bag["invertY"], isBoolean, "invertY");
    const pixelsPerUnit = typed(
        bag["pixelsPerUnit"],
        isNumber,
        "pixelsPerUnit",
    );
    const originPx = typed(bag["originPx"], isPair, "originPx");
    const layer =
        bag["layer"] === undefined
            ? {}
            : record(
                  bag["layer"],
                  SPRITE2D_OPTIONS.layerKeys,
                  SPRITE2D_OPTIONS.layerKeysRefusal,
              );
    const opacity = typed(layer["opacity"], isNumber, "layer opacity");
    const visible = typed(layer["visible"], isBoolean, "layer visible");
    const order = typed(layer["order"], isNumber, "layer order");
    return {
        options: {
            autoStart: autoStart ?? resolved.autoStart,
            invertY: invertY ?? resolved.invertY,
            pixelsPerUnit: pixelsPerUnit ?? resolved.pixelsPerUnit,
            originPx: originPx ?? resolved.originPx,
            ...(opacity === undefined ? {} : { opacity }),
            ...(visible === undefined ? {} : { visible }),
            ...(order === undefined ? {} : { order }),
        },
        runtimeOrigin,
    };
}

/** A CSG2 solid an operation takes: generation's plan, live. */
function liveSolid(
    state: ReachState,
    value: Reached | undefined,
    call: IrExpression,
): Reached & { kind: "csg2-solid" } {
    return value?.kind === "csg2-solid" && !state.disposedSolids.has(value)
        ? value
        : refuse(call.node, CSG2_SOLID_REFUSAL);
}

/**
 * The CSG source mesh an argument names (`csgSourceCall`,
 * `csgSourceMesh`): the builder call proved unchanged, its options
 * read as the numbers generation knows.
 */
function csgSource(state: ReachState, mesh: IrExpression) {
    const named = unview(mesh);
    if (!ts.isIdentifier(named.node) && !ts.isCallExpression(named.node))
        return undefined;
    const builder = csgSourceCall(
        {
            unwrap: unwrapExpression,
            valueSymbol: (node) => valueSymbolOf(state.checker, node),
        },
        named.node,
    );
    const call =
        named.kind === "call"
            ? named
            : named.kind === "local" && !named.local.reassigned
              ? localInitializer(named.local)
              : undefined;
    const made = call && unview(call);
    if (!builder || !made || made.node !== builder) return undefined;
    const options = argument(made, 1);
    const read = options && unview(options);
    const number = (value: IrExpression): number | undefined => {
        const known = generationValue(value);
        return typeof known === "number" ? known : undefined;
    };
    return csgSourceMesh(
        engineCallName(made),
        !read
            ? { kind: "absent" }
            : read.kind === "object"
              ? {
                    kind: "bag",
                    option: (name) => {
                        const field = objectField(read, name);
                        return field ? number(field) : "absent";
                    },
                }
              : { kind: "scalar", value: number(read) },
    );
}

/**
 * A CSG output call of either version (`createMeshFromCsg`:
 * `CSG_OUTPUT`; `createMeshFromCsg2` / `createMeshesFromCsg2`:
 * `CSG2_OUTPUT`): the solid's plan baked (`output.bake`), each output
 * a scene mesh from its packaged streams (`CSG_OUTPUT_MESH`) with its
 * slot's Standard material, spelled in output order.
 */
function csgMeshes(
    state: ReachState,
    call: IrExpression,
    partitioned: boolean,
    args: readonly (Reached | undefined)[],
    output: {
        readonly defaultName: string;
        readonly nameRefusal: string;
        readonly bake: (
            name: string,
            materialCount: number | undefined,
            fail: (message: string) => never,
        ) => readonly {
            readonly name: string;
            readonly materialSlot?: number | undefined;
            readonly geometry: Parameters<typeof bakedMeshAsset>[1];
        }[];
    },
): Reached {
    const fail = (message: string): never => refuse(call.node, message);
    const list = partitioned ? args[2] : undefined;
    if (partitioned && list?.kind !== "tuple")
        fail(CSG2_OUTPUT.materialListRefusal);
    const materials = (list?.kind === "tuple" ? list.values : []).map(
        (material) =>
            material?.kind === "material" && material.value.standardMaterial
                ? material
                : fail(CSG2_OUTPUT.standardRefusal),
    );
    const nameArgument = argument(call, partitioned ? 3 : 2);
    const known = nameArgument
        ? generationValue(nameArgument)
        : output.defaultName;
    const name = typeof known === "string" ? known : fail(output.nameRefusal);
    const outputs = output
        .bake(name, partitioned ? materials.length : undefined, fail)
        .map((baked) => {
            const material =
                baked.materialSlot === undefined
                    ? undefined
                    : materials[baked.materialSlot];
            if (partitioned && !material) fail(CSG2_OUTPUT.absentSlotRefusal);
            return {
                name: baked.name,
                slot: material ? baked.materialSlot : undefined,
                asset: bakedMeshAsset(state.assetRegistry, baked.geometry),
                sceneMeshIndex: CSG_OUTPUT_MESH.record(
                    state.sceneManifest,
                    material?.value,
                ),
            };
        });
    state.preparedCalls.set(
        call,
        preparedCall(
            preparedKey(
                "createMeshesFromCsg2",
                partitioned,
                outputs.map((output) => [
                    output.name,
                    output.slot ?? null,
                    output.asset,
                ]),
            ),
            (engine, operands) => {
                const at = spelledOperand(
                    call,
                    "createMeshesFromCsg2",
                    operands,
                );
                const spelled = partitioned ? at(2).elements?.() : undefined;
                const meshes = outputs.map((output) => {
                    const material =
                        output.slot === undefined
                            ? undefined
                            : (spelled?.[output.slot]?.cpp ??
                              fail(CSG2_OUTPUT.materialListRefusal));
                    return `[&]() { const auto geometry = ${bakedGeometryCpp(output.asset)}; auto mesh = ${CSG_OUTPUT_MESH.meshCpp(engine, output.name, { positions: "geometry.positions", normals: "geometry.normals", indices: "geometry.indices", uvs: "geometry.uvs" })};${material ? ` ${CSG_OUTPUT_MESH.materialCpp(engine, "mesh", material)}` : ""} return mesh; }()`;
                });
                return partitioned
                    ? `bbl::ir::engine_array(bbl::js::Array<bbl::MeshHandle>{${meshes.join(", ")}})`
                    : meshes[0]!;
            },
        ),
    );
    const meshes = outputs.map((output): Reached => ({
        kind: "mesh",
        sceneMeshIndex: output.sceneMeshIndex,
    }));
    return partitioned ? { kind: "tuple", values: meshes } : meshes[0]!;
}

/**
 * A node-particle graph: a JSON document generation knows, or a scene
 * module's export (or zero-argument factory) generation runs.
 */
function particleGraph(
    state: ReachState,
    source: IrExpression,
): NodeParticleGraphSource {
    const document = generationDocument(source);
    if (document !== UNKNOWN_AT_GENERATION) {
        const graph: unknown =
            typeof document === "string" ? JSON.parse(document) : document;
        if (!isGenerationRecord(graph))
            return refuse(
                source.node,
                "A node-particle graph is a JSON object.",
            );
        return { kind: "literal", graph };
    }
    const read = unview(source);
    // A factory's arguments, the static JSON generation knows of each; a
    // URL a producer
    // draws travels as the producer, which the driver runs in the same
    // page before the build (`executedUrlLocal`).
    const urlArguments: {
        index: number;
        module: string;
        exportName: string;
    }[] = [];
    const args =
        read.kind === "call"
            ? read.arguments.map((argument, index) => {
                  const produced =
                      !argument.spread &&
                      executedUrlLocal(state, argument.value);
                  if (produced) {
                      urlArguments.push({ index, ...produced.reference });
                      return null;
                  }
                  return argument.spread
                      ? UNKNOWN_AT_GENERATION
                      : generationValue(argument.value);
              })
            : undefined;
    const reference =
        read.kind === "call"
            ? args?.every((each) => each !== UNKNOWN_AT_GENERATION)
                ? executedModule(state, read)
                : undefined
            : ts.isExpression(read.node)
              ? executedModuleReference(state.moduleReferences, read.node)
              : undefined;
    if (!reference)
        return refuse(
            source.node,
            "A node-particle graph must be a static JSON literal or a module export this compiler can run at generation.",
        );
    // A produced URL is generation's alone: so is the call passing it.
    if (urlArguments.length > 0) state.consumedOptions.add(source);
    return {
        kind: "module",
        module: reference.module,
        exportName: reference.exportName,
        ...(args ? { args } : {}),
        ...(urlArguments.length > 0 ? { urlArguments } : {}),
    };
}

/**
 * A local a bounded URL producer's call initializes (`const url = await
 * producer()`, `executedUrlReference`): the producer, which the bake
 * driver runs; the local is generation's, its call and a revocation of
 * it erased (`executedUrlUses`).
 */
export function executedUrlLocal(
    state: ReachState,
    value: IrExpression,
):
    | {
          local: IrLocal;
          reference: {
              readonly module: string;
              readonly exportName: string;
          };
      }
    | undefined {
    const read = unview(value);
    if (read.kind !== "local" || read.local.reassigned) return undefined;
    const initializer = localInitializer(read.local);
    const held = initializer && unview(initializer);
    const call = held?.kind === "await" ? unview(held.value) : held;
    if (
        call?.kind !== "call" ||
        !ts.isCallExpression(call.node) ||
        !ts.isIdentifier(call.node.expression)
    )
        return undefined;
    const reference = executedUrlReference(
        state.checker,
        call.node,
        call.node.expression,
    );
    if (typeof reference === "string") return refuse(call.node, reference);
    if (!reference) return undefined;
    state.generationLocals.add(read.local);
    return { local: read.local, reference };
}

/** A build's emitter and texture base URL, values generation knows. */
function particleBuildOptions(options: IrExpression | undefined): {
    emitter: readonly [number, number, number];
    textureBaseUrl?: string;
} {
    const object = options && unview(options);
    if (!options) return { emitter: [0, 0, 0] };
    if (object?.kind !== "object")
        return refuse(
            options.node,
            "A node-particle build's options are an object literal here.",
        );
    if (
        object.layout.fields.some(
            (field) => !PARTICLE_BUILD_OPTIONS.includes(field.name),
        )
    )
        refuse(options.node, PARTICLE_BUILD_OPTIONS_REFUSAL);
    const emitter = objectField(options, "emitter");
    const lanes = emitter && vectorLanes(generationValue(emitter));
    if (emitter && lanes?.length !== 3)
        refuse(
            emitter.node,
            "A node-particle build's emitter is an { x, y, z } generation knows.",
        );
    const base = objectField(options, "textureBaseUrl");
    const url = base && generationValue(base);
    if (base && typeof url !== "string")
        refuse(
            base.node,
            "A node-particle build's textureBaseUrl is a string generation knows.",
        );
    const [x = 0, y = 0, z = 0] = lanes ?? [];
    return {
        emitter: [x, y, z],
        ...(typeof url === "string" ? { textureBaseUrl: url } : {}),
    };
}

/**
 * A sprite atlas: drawn by a scene module's zero-argument export, which
 * generation runs and bakes, or an image at a URL generation knows.
 */
function spriteAtlasAsset(
    state: ReachState,
    source: IrExpression,
): CompileAsset {
    // The factory call first: also where generation folded
    // the call to the data URL it returns (`foldBrowserGeneratedStrings`).
    const drawn = unview(source);
    const reference = executedModule(state, drawn);
    if (reference) {
        if (
            ts.isCallExpression(drawn.node) &&
            drawn.node.arguments.length !== 0
        )
            refuse(
                drawn.node,
                "A drawn sprite atlas factory takes no arguments.",
            );
        return state.assetRegistry.registerAsset(
            spriteAtlasAssetSource(reference.module, reference.exportName),
            "sprite-atlas",
        );
    }
    const url = generationValue(source);
    if (typeof url === "string")
        return state.assetRegistry.registerAsset(url, "texture");
    return refuse(
        source.node,
        "loadSpriteAtlas takes a URL generation knows or a scene module's atlas factory.",
    );
}

function depthLayers(state: ReachState): boolean {
    return (state.depth ??= state.program.functions.some((fn) => {
        let found = false;
        walkFunction(fn, (each) => {
            if (engineCallName(each) !== "createSprite2DLayer") return;
            const options = argument(each, 1);
            const field = options && objectField(options, "depth");
            if (
                !options ||
                unview(options).kind !== "object" ||
                (field && generationValue(field) !== "none")
            )
                found = true;
        });
        return found;
    }));
}

function attachesPools(state: ReachState): boolean {
    return (state.pools ??= state.program.functions.some((fn) => {
        let attaches = false;
        walkFunction(fn, (each) => {
            if (engineCallName(each) === "setThinInstances") attaches = true;
        });
        return attaches;
    }));
}

/**
 * Whether a mesh is a local of a synchronous function, never
 * reassigned, an engine operation made, read in that function: the
 * read runs in the segment that made the mesh, before any frame
 * draws it.
 */
function madeInSegment(mesh: IrExpression | undefined): boolean {
    const read = mesh && unview(mesh);
    if (read?.kind !== "local" || read.local.reassigned || read.local.captured)
        return false;
    const fn = read.local.function;
    const made = localInitializer(read.local);
    if (fn.async || fn.generator || !made) return false;
    return engineCallName(unview(made)) !== undefined;
}

/**
 * The lights among the entities of a container the program makes, where run
 * order knows every entity it holds; undefined where only the run does.
 */
function ownContainerLights(
    state: ReachState,
    container: Reached | undefined,
    atRunTime: boolean,
): readonly (Reached & { kind: "light" })[] | undefined {
    const entities =
        !atRunTime && container?.kind === "record"
            ? recordField(state, container, "entities")
            : undefined;
    return entities?.kind === "tuple" &&
        entities.values.every((entity) => entity !== undefined)
        ? entities.values.filter((entity) => entity?.kind === "light")
        : undefined;
}

/**
 * Dispatches a reached engine operation: shared preamble, rendering operations
 * (`reachRenderOperation`), and scene/asset/mesh/CSG/particle/text/physics/
 * animation/sprite operations.
 */
export function operation(
    state: ReachState,
    name: string,
    call: IrExpression,
    args: readonly (Reached | undefined)[],
    atRunTime = false,
): Reached | undefined {
    if (name === "bakedBrowserTexture") return bakedTexture(state, call);
    if (name === "bakedCanvasPixels") return bakedPixels(state, call);
    const reached = engineOperation(name);
    if (!reached) return refuseUnknownOperation(name, call);
    libraryUrlSources(state, name, call, reached);
    noteRecomposition(state, name, args, atRunTime);
    // A group operation on a property group runs the property one in
    // place of the glTF one its row spells (`PROPERTY_GROUP_OPERATIONS`).
    const propertyVariant =
        args[0]?.kind === "property-animation-group"
            ? PROPERTY_GROUP_OPERATIONS[name]
            : undefined;
    // A task add on a frame-graph context runs the context's, which
    // builds no default render task (`FRAME_GRAPH_CONTEXT_TASK_OPERATIONS`).
    const contextVariant =
        args[0]?.kind === "frame-graph-context"
            ? FRAME_GRAPH_CONTEXT_TASK_OPERATIONS[name]
            : undefined;
    for (const feature of (propertyVariant ?? contextVariant)?.features ??
        reached.features)
        reachFeature(state, feature, call.node);
    if (name === "pickAsync") reachPickOptions(state, argument(call, 3));
    if (reached.audioLibraryRoot)
        state.sceneManifest.recordAudioLibraryRoot(name);
    if (contextVariant)
        state.preparedCalls.set(
            call,
            preparedCall(
                preparedKey(name, "frame-graph-context"),
                (engine, [context, task]) =>
                    task?.handle === "task"
                        ? contextVariant.spell(engine, [
                              context?.cpp ?? "",
                              task.cpp,
                          ])
                        : refuse(
                              call.node,
                              `${name} adds a render task to a frame-graph context here.`,
                          ),
                { features: contextVariant.features },
            ),
        );
    if (propertyVariant)
        state.preparedCalls.set(
            call,
            preparedCall(
                preparedKey(name, "property-animation-group"),
                (engine, [group, ...operands]) =>
                    propertyVariant.spell(engine, [
                        spelledHandle(
                            call,
                            name,
                            group,
                            "property-animation-group",
                        ),
                        ...operands.map(
                            (operand) =>
                                operand.number?.() ??
                                refuse(
                                    call.node,
                                    `${name}'s operand is a number here.`,
                                ),
                        ),
                    ]),
                { features: propertyVariant.features },
            ),
        );
    state.walk.reachCallbacks(name, call, reached);
    // A step generation consumes whole, or an inert call, spells
    // nothing at run time.
    if (reached.generation || reached.inert) state.generated.add(call);
    // A height map's packaged texture, which the ground displaces by.
    if (name === "createGroundFromHeightMap") {
        const { value, url } = knownString(state, call, 1, name);
        state.prepared.set(
            value,
            stringLiteral(
                state.assetRegistry.registerAsset(url, "texture").output,
            ),
        );
    }
    // A scene mesh's clone, or a loaded one's, a mesh of its own
    // (`EngineOperation.cloneOf`); a mesh
    // the program types as one where the reach knows none, a clone of
    // any thin-instance owner. Out of run order, one record for the
    // site, a clone of any owner, as a callback's.
    const clonedArgument =
        reached.cloneOf === undefined
            ? undefined
            : argument(call, reached.cloneOf);
    const cloned =
        reached.cloneOf === undefined ? undefined : args[reached.cloneOf];
    if (
        cloned?.kind === "mesh" ||
        (cloned?.kind === "runtime-mesh" && !cloned.whole) ||
        (cloned === undefined &&
            clonedArgument !== undefined &&
            pinnedHandleKind(clonedArgument.type) === "mesh")
    ) {
        if (!atRunTime)
            return {
                kind: "mesh",
                sceneMeshIndex: state.sceneManifest.recordMeshClone(
                    cloned?.kind === "mesh" ? cloned.sceneMeshIndex : undefined,
                ),
            };
        let sceneMeshIndex = state.runTimeClones.get(call);
        if (sceneMeshIndex === undefined)
            state.runTimeClones.set(
                call,
                (sceneMeshIndex =
                    state.sceneManifest.recordMeshClone(undefined)),
            );
        return { kind: "mesh", sceneMeshIndex };
    }
    if (reached.sceneMesh !== undefined)
        return {
            kind: "mesh",
            sceneMeshIndex: state.sceneManifest.recordSceneMesh(
                reached.sceneMesh,
                reached.sceneMeshStreams,
            ),
        };
    if (reached.material) {
        state.sceneManifest.recordSceneMaterialSlot();
        return {
            kind: "material",
            value: {
                ...madeMaterialFacts(reached.material),
            },
        };
    }
    if (reached.lightKind !== undefined)
        return {
            kind: "light",
            value: {
                lightKind: reached.lightKind,
                lightIdentity: {},
            },
        };
    if (name === "createCustomPostProcessTask")
        return customPostProcessCall(state, call);
    if (postProcessEffect(name) || postProcessComposite(name))
        return postProcessCall(state, name, call);
    if (isScreenSpaceIntrinsic(name)) return screenSpaceCall(state, name, call);
    const rendered = reachRenderOperation(
        state,
        name,
        call,
        args,
        reached,
        atRunTime,
    );
    if (rendered !== UNHANDLED_OPERATION) return rendered;
    switch (name) {
        case "cloneTransformNode":
            return { kind: "node-clone" };
        // A pool over a node clone's hierarchy; its meshes the pool's,
        // which generation does not know (`recordThinInstanceMesh`).
        case "createHierarchyInstancePool":
            if (args[0]?.kind !== "node-clone")
                return refuse(call.node, HIERARCHY_POOL_ROOT_REFUSAL);
            state.sceneManifest.recordThinInstanceMesh(undefined);
            return { kind: "hierarchy-pool" };
        case "createMorphTargets":
            return { kind: "morph-targets" };
        case "setMorphTargetWeights": {
            const weights = argument(call, 2);
            if (!weights)
                return refuse(
                    call.node,
                    "setMorphTargetWeights takes its weights array.",
                );
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name), (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const weightsOperand = at(2);
                    let weightsCpp: string;
                    if (weights.type.symbol?.getName() === "Float32Array") {
                        weightsCpp =
                            weightsOperand.typedArray?.("f32", name) ??
                            refuse(
                                weights.node,
                                "setMorphTargetWeights's Float32Array is not held as a value here.",
                            );
                    } else if (weightsOperand.elements) {
                        const elems = weightsOperand
                            .elements()
                            .map(
                                (el) =>
                                    `static_cast<float>(${el.number?.() ?? el.cpp})`,
                            );
                        weightsCpp = `std::vector<float>{${elems.join(", ")}}`;
                    } else {
                        const boxed =
                            weightsOperand.boxed?.() ??
                            refuse(
                                weights.node,
                                "setMorphTargetWeights's weights array is not held as a value here.",
                            );
                        weightsCpp = `bbl::ir::number_list(${boxed})`;
                    }
                    return spellEngineOperation(reached, engine, [
                        at(0).cpp,
                        at(1).asHandle?.("morph-targets") ?? at(1).cpp,
                        weightsCpp,
                    ]);
                }),
            );
            return undefined;
        }
        case "createSkeleton":
            return { kind: "scene-skeleton" };
        // The build arm its options' gates select (`navMeshBuildArm`):
        // a gate generation does not know leaves the arm to the run.
        case "createNavMesh":
        case "createNavMeshFromSources": {
            const options = argument(call, 2);
            const fields = options ? objectFields(options) : undefined;
            if (!fields && name === "createNavMesh")
                refuse(
                    call.node,
                    "createNavMesh's options are an object literal here.",
                );
            const gate = (fieldName: string): number | undefined => {
                if (!fields) return undefined;
                const value = fields.get(fieldName);
                if (!value) return 0;
                const known = generationValue(value);
                return typeof known === "number" ? known : undefined;
            };
            const arm = navMeshBuildArm({
                obstacles: gate("maxObstacles"),
                tiles: gate("tileSize"),
                tileSize: fields ? fields.has("tileSize") : true,
                connections: () =>
                    fields ? fields.has("offMeshConnections") : false,
            });
            if ("refusal" in arm)
                refuse(
                    (fields?.get(arm.at) ?? options ?? call).node,
                    arm.refusal,
                );
            for (const feature of arm.features)
                reachFeature(state, feature, call.node);
            return undefined;
        }
        // The loader's bone-control chunk, which a load before it would
        // not take (`BONE_CONTROL.order`).
        case "enableBoneControl":
            if (atRunTime || state.assetRegistry.gltfAlreadyLoaded())
                refuse(call.node, BONE_CONTROL.order);
            return undefined;
        // The loader's camera activation, in run order; the call
        // spells nothing.
        case "enableGltfCameras":
            if (atRunTime)
                refuse(
                    call.node,
                    "enableGltfCameras out of run order is not reached yet: the loads after it in run order take the document's cameras.",
                );
            state.assetRegistry.enableGltfCameras(call.node);
            state.generated.add(call);
            return undefined;
        // The loader's CPU tangent retention, before the first load in
        // run order.
        case "enableGltfCpuTangents":
            if (atRunTime || state.assetRegistry.gltfAlreadyLoaded())
                refuse(call.node, GLTF_CPU_TANGENTS_ORDER_REFUSAL);
            state.generated.add(call);
            return undefined;
        case "exportSceneAsGlb":
            state.heldResults.set(call, "value");
            return undefined;
        case "loadGltf": {
            const sourceArg = argument(call, 1);
            const fetchedGltfUrl =
                args[1]?.kind === "fetched-url" ? args[1].url : undefined;
            if (
                fetchedGltfUrl === undefined &&
                isRuntimeGltfSource(state.checker, sourceArg)
            ) {
                reachFeature(state, "loader:gltf-runtime", call.node);
                reachFeature(state, "platform:web-objects", call.node);
                reachFeature(state, "material:pbr", call.node);
                reachFeature(state, "mesh:parenting", call.node);
                reachFeature(state, "scene:node-transforms", call.node);
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(name, "runtime-bytes"),
                        (_engine, [engine, source]) =>
                            `bbl::load_gltf_bytes(${engine?.cpp ?? ""}, bbl::ir::gltf_source_bytes(${
                                source?.boxed?.() ??
                                refuse(
                                    sourceArg?.node ?? call.node,
                                    "loadGltf's runtime source is not held as a value here.",
                                )
                            }))`,
                        { features: ["loader:gltf-runtime"] },
                    ),
                );
                return undefined;
            }
            reachFeature(state, "loader:gltf", call.node);
            if (state.unorderedDepth > 0) {
                state.sceneManifest.recordProfiledGltfLoads();
            }
            const withCameras = state.features.has("loader:gltf-cameras");
            // In an application realm, a load consumed as a promise reads and
            // prepares the GLB on NativeWorkers while the realm keeps running.
            const realmLoad =
                state.facts.realm && promisedCalls(state).has(call);
            if (realmLoad) state.heldResults.set(call, "value");
            const loadGltfCallCpp = (
                engine: string,
                path: string,
                cameras: boolean,
            ) =>
                realmLoad
                    ? realmLoadCpp(gltfRealmLoadCpp(engine, path, cameras))
                    : gltfLoadCpp(engine, path, cameras);
            const urls =
                fetchedGltfUrl === undefined && sourceArg
                    ? (selectedUrls(state, sourceArg) ??
                      (typeof generationUrl(state, sourceArg) !== "string"
                          ? (patternUrls(state, sourceArg) ??
                            state.mirrorPublicDirUrls("gltf"))
                          : undefined))
                    : undefined;
            if (urls && sourceArg) {
                const table = packagedAssetTableCpp(
                    urls.map((entry) => ({
                        key: entry,
                        output: readingAsset(call.node, () =>
                            registerGltfContainer(
                                state.gltf,
                                call.node,
                                packagedModuleUrl(entry),
                            ),
                        ).asset.output,
                    })),
                    stringLiteral,
                );
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(
                            name,
                            "table",
                            Boolean(realmLoad),
                            withCameras,
                            table,
                        ),
                        (engine, operands) =>
                            loadGltfCallCpp(
                                engine,
                                packagedAssetLookupCpp(
                                    table,
                                    spelledOperand(
                                        call,
                                        name,
                                        operands,
                                    )(1).text?.() ??
                                        refuse(
                                            sourceArg.node,
                                            "loadGltf's URL is a string here.",
                                        ),
                                ),
                                withCameras,
                            ),
                        {
                            features: withCameras
                                ? ["loader:gltf-cameras"]
                                : [],
                        },
                    ),
                );
                return undefined;
            }
            const { value, url } =
                fetchedGltfUrl !== undefined && sourceArg
                    ? { value: sourceArg, url: fetchedGltfUrl }
                    : knownString(state, call, 1, name);
            const { asset, assetContainer } = readingAsset(call.node, () => {
                // A document a producer built at generation, self-
                // contained.
                if (isGeneratedGltfData(value)) {
                    const external = rawGltfExternalResource(
                        url,
                        state.fileName,
                    );
                    if (external !== undefined)
                        refuse(
                            call.node,
                            generatedGltfExternalRefusal(external),
                        );
                    return registerGltfContainer(state.gltf, call.node, url);
                }
                if (!isFetchedGltfData(value))
                    return registerGltfContainer(state.gltf, call.node, url);
                // A packaged fetch's bytes: the file, parsed as raw
                // data with no base URL.
                const source = resolveBundledAsset(
                    url,
                    state.fileName,
                    state.options,
                );
                const external = rawGltfExternalResource(
                    source,
                    state.fileName,
                );
                if (external !== undefined)
                    refuse(value.node, rawGltfDataRefusal(external));
                return registerGltfContainer(state.gltf, call.node, source);
            });
            state.prepared.set(value, assetPathCpp(asset.output));
            if (realmLoad || withCameras)
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(
                            name,
                            asset.output,
                            Boolean(realmLoad),
                            withCameras,
                        ),
                        (_engine, [engine]) =>
                            loadGltfCallCpp(
                                engine?.cpp ?? "",
                                assetPathCpp(asset.output),
                                withCameras,
                            ),
                        {
                            features: withCameras
                                ? ["loader:gltf-cameras"]
                                : [],
                        },
                    ),
                );
            return {
                kind: "asset",
                asset,
                ...(assetContainer !== undefined
                    ? { container: assetContainer }
                    : {}),
            };
        }
        // A loaded container's meshes, a run-time list: each a mesh of
        // its asset, which no walk of the program proves whole.
        case "getContainerMeshes": {
            const [container] = args;
            const walk =
                container?.kind === "asset"
                    ? containerWalk(container)
                    : undefined;
            return {
                kind: "runtime-meshes",
                ...(walk ? { walk } : {}),
            };
        }
        case "loadBabylon": {
            const { value, url } = knownString(state, call, 1, name);
            const options = argument(call, 2);
            const fields = options && unview(options);
            if (options && fields?.kind !== "object")
                refuse(
                    options.node,
                    "loadBabylon's options are reached as an object literal only.",
                );
            if (
                fields?.kind === "object" &&
                fields.layout.fields.some(
                    (field) => !BABYLON_LOAD_OPTIONS.includes(field.name),
                )
            )
                refuse(fields.node, BABYLON_LOAD_OPTIONS_REFUSAL);
            // Each option a boolean generation knows; true where omitted.
            const flag = (option: string): string => {
                const field = options && objectField(options, option);
                if (!field) return "true";
                const known = generationValue(field);
                if (typeof known !== "boolean")
                    return refuse(
                        field.node,
                        `loadBabylon's ${option} is reached as a boolean generation knows only.`,
                    );
                return String(known);
            };
            const loadCamera = flag("loadCamera");
            const loadTextures = flag("loadTextures");
            const { asset } = registerBabylonLoad(
                {
                    assetRegistry: state.assetRegistry,
                    reachFeature: (feature, site) =>
                        reachFeature(state, feature, site),
                },
                call.node,
                url,
                loadCamera,
                loadTextures,
            );
            state.prepared.set(value, assetPathCpp(asset.output));
            if (options)
                state.prepared.set(
                    options,
                    babylonLoadOptionsCpp(loadCamera, loadTextures),
                );
            return { kind: "asset", asset };
        }
        // A packaging input generation consumes: the call is erased.
        case "setDracoBaseUrl":
        case "setMeshoptBaseUrl":
            configureDecoderBase(
                state.assetRegistry,
                name,
                knownString(state, call, 0, name).url,
                call.node,
            );
            state.generated.add(call);
            return undefined;
        // Its frame sources, records the run holds, read at run time into
        // the native views over their pixels (`SPRITE_ATLAS_FROM_FRAMES`);
        // its sampling and sRGB generation knows.
        case "createSpriteAtlasFromFrames": {
            const options = argument(call, 2);
            const known = (
                name: string,
            ): GenerationValue | typeof UNKNOWN_AT_GENERATION | undefined => {
                const field = options && objectField(options, name);
                return field ? generationValue(field) : undefined;
            };
            if (options && unview(options).kind !== "object")
                return refuse(
                    options.node,
                    "createSpriteAtlasFromFrames' options are an object literal here.",
                );
            const sampling = known("sampling");
            if (
                sampling !== undefined &&
                sampling !== "nearest" &&
                sampling !== "linear"
            )
                return refuse(
                    options!.node,
                    SPRITE_ATLAS_FROM_FRAMES.refusals.sampling,
                );
            const srgb = known("srgb");
            if (srgb !== undefined && srgb !== false)
                return refuse(
                    options!.node,
                    SPRITE_ATLAS_FROM_FRAMES.refusals.srgb,
                );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        options !== undefined,
                        sampling ?? null,
                        srgb ?? null,
                    ),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const field = (key: string) =>
                            options ? at(2).field?.(key) : undefined;
                        const number = (key: string): string =>
                            optionCpp(
                                field(key),
                                "number",
                                "std::optional<double>{}",
                                key,
                                (value) => `std::optional<double>{${value}}`,
                            );
                        const capacity = field("capacityPx")?.lanes?.(2);
                        const list =
                            at(1).boxed?.() ??
                            at(1).fail(
                                SPRITE_ATLAS_FROM_FRAMES.refusals.sources,
                            );
                        const read = (key: string) =>
                            `bbl::ir::get(source, ${stringLiteral(key)}, cache_${key})`;
                        const optionalNumber = (key: string) =>
                            `[](const bbl::ir::Value& value) { return value.is<bbl::ir::Undefined>() ? std::optional<double>{} : std::optional<double>{bbl::ir::to_number(value)}; }(${read(key)})`;
                        const keys = [
                            "pixels",
                            "width",
                            "height",
                            "srcX",
                            "srcY",
                            "srcStrideBytes",
                            "pivot",
                        ];
                        return (
                            `[&]() { ${keys.map((key) => `static bbl::ir::PropertyCache cache_${key}; `).join("")}` +
                            `const bbl::js::Array<bbl::ir::Value> sources = bbl::ir::array_of(${list}); ` +
                            `std::vector<bbl::js::U8Array> pixels; pixels.reserve(sources.size()); ` +
                            `for (const bbl::ir::Value& source : sources) pixels.push_back(bbl::ir::u8_array(${read("pixels")}, "createSpriteAtlasFromFrames")); ` +
                            `std::vector<bbl::SpriteAtlasFramePixelsView> frames; frames.reserve(sources.size()); ` +
                            `for (std::size_t index = 0; index < sources.size(); ++index) { const bbl::ir::Value& source = sources[index]; ` +
                            `frames.push_back(${SPRITE_ATLAS_FROM_FRAMES.frameViewCpp(
                                {
                                    pixels: "&pixels[index]",
                                    width: `bbl::ir::to_number(${read("width")})`,
                                    height: `bbl::ir::to_number(${read("height")})`,
                                    srcX: optionalNumber("srcX"),
                                    srcY: optionalNumber("srcY"),
                                    srcStrideBytes:
                                        optionalNumber("srcStrideBytes"),
                                    pivot: `[](const bbl::ir::Value& pivot) { return pivot.is<bbl::ir::Undefined>() ? std::optional<bbl::Vec2d>{} : std::optional<bbl::Vec2d>{bbl::Vec2d{bbl::ir::tuple_number(pivot, 0), bbl::ir::tuple_number(pivot, 1)}}; }(${read("pivot")})`,
                                },
                            )}); } ` +
                            `return ${SPRITE_ATLAS_FROM_FRAMES.callCpp(
                                at(0).cpp,
                                "frames",
                                SPRITE_ATLAS_FROM_FRAMES.packOptionsCpp({
                                    padding: number("paddingPx"),
                                    maxWidth: number("maxWidthPx"),
                                    sampling:
                                        typeof sampling === "string"
                                            ? `std::string(${stringLiteral(sampling)})`
                                            : "std::nullopt",
                                    premultiplied: optionCpp(
                                        field("premultipliedAlpha"),
                                        "boolean",
                                        "std::optional<bool>{}",
                                        "premultipliedAlpha",
                                        (value) =>
                                            `std::optional<bool>{${value}}`,
                                    ),
                                    capacity: capacity
                                        ? SPRITE_ATLAS_FROM_FRAMES.capacityCpp([
                                              capacity[0]!,
                                              capacity[1]!,
                                          ])
                                        : "std::nullopt",
                                }),
                            )}; }()`
                        );
                    },
                ),
            );
            return undefined;
        }
        // A producer's baked video (`foldVideoProducers`): its frame a
        // packaged asset (`BAKED_VIDEO.createCpp`).
        case "createBakedVideo": {
            const video = bakedVideoOf(call);
            const operand = argument(call, 0);
            const producer = operand && generationValue(operand);
            if (!video || !operand || typeof producer !== "string")
                return refuse(
                    call.node,
                    "createBakedVideo is the engine stage's, for a video producer it folded.",
                );
            state.bakedVideoProducers.add(producer);
            const asset = state.assetRegistry.registerAsset(
                BAKED_VIDEO.frameSource(video.frame),
                "pixels",
            );
            state.prepared.set(
                operand,
                BAKED_VIDEO.createCpp(assetPathCpp(asset.output), video),
            );
            return undefined;
        }
        case "setBakedVideoReadyState": {
            const readyState = argument(call, 1);
            const known = readyState && generationValue(readyState);
            if (!readyState || typeof known !== "number")
                return refuse(
                    call.node,
                    "setBakedVideoReadyState takes the readyState generation measured.",
                );
            state.prepared.set(readyState, String(known));
            return undefined;
        }
        // Composition decorates the meshes a call can reach; one the
        // reach does not name can be any.
        case "setMeshOpacity": {
            const [mesh] = args;
            state.sceneManifest.recordMeshOpacityTarget(
                mesh?.kind === "mesh" ? mesh.sceneMeshIndex : undefined,
            );
            return undefined;
        }
        case "setSubtreeVisible":
            subtreeVisible(state, call);
            return undefined;
        // The node-particle family's frozen path: generation builds and
        // steps each set, the bake draws it; what generation consumes
        // the reach erases (`generated`).
        // Prepared VAT payloads the run builds: each record's own
        // fields, its bone captures none (`bbl::ir::vat_bakes`).
        // CSG and CSG2 (`csg-sources.ts`): each solid is generation's
        // plan, which an output's bake replays; the run spells only
        // the output meshes.
        case "createCsgFromMesh": {
            const mesh = argument(call, 0);
            const source =
                (mesh && csgSource(state, mesh)) ??
                refuse(mesh?.node ?? call.node, CSG_OUTPUT.sourceRefusal);
            const slot = argument(call, 1);
            const materialSlot = slot ? generationValue(slot) : 0;
            return typeof materialSlot === "number"
                ? {
                      kind: "csg-solid",
                      plan: { op: "from-mesh", source, materialSlot },
                  }
                : refuse(
                      slot?.node ?? call.node,
                      CSG_OUTPUT.materialSlotRefusal,
                  );
        }
        case "csgUnion":
        case "csgSubtract":
        case "csgIntersect": {
            const op =
                csgBooleanNames.find((each) => each === name) ??
                refuse(call.node, `${name} is no CSG boolean.`);
            const [left, right] = [args[0], args[1]].map((each) =>
                each?.kind === "csg-solid"
                    ? each.plan
                    : refuse(call.node, CSG_OUTPUT.solidRefusal),
            );
            return {
                kind: "csg-solid",
                plan: { op, left: left!, right: right! },
            };
        }
        case "createMeshFromCsg": {
            const solid =
                args[1]?.kind === "csg-solid"
                    ? args[1]
                    : refuse(call.node, CSG_OUTPUT.solidRefusal);
            return csgMeshes(state, call, false, args, {
                defaultName: CSG_OUTPUT.defaultName,
                nameRefusal: CSG_OUTPUT.nameRefusal,
                bake: (output) => CSG_OUTPUT.bake(solid.plan, output),
            });
        }
        case "initializeCsg2Async":
            state.csg2Ready = true;
            return undefined;
        case "createCsg2FromMesh": {
            if (!state.csg2Ready) return refuse(call.node, CSG2_READY_REFUSAL);
            const mesh = argument(call, 0);
            const source =
                (mesh && csgSource(state, mesh)) ??
                refuse(mesh?.node ?? call.node, CSG2_SOURCE_REFUSAL);
            const slot = argument(call, 1);
            const known = slot ? generationValue(slot) : 0;
            const materialSlot = csg2MaterialSlot(
                typeof known === "number" ? known : undefined,
                (message) => refuse(slot?.node ?? call.node, message),
            );
            return {
                kind: "csg2-solid",
                plan: { op: "from-mesh", source, materialSlot },
            };
        }
        case "csg2Subtract":
        case "csg2Intersect":
        case "csg2Add": {
            const op =
                csg2BooleanNames.find((each) => each === name) ??
                refuse(call.node, `${name} is no CSG2 boolean.`);
            const left = liveSolid(state, args[0], call);
            const right = liveSolid(state, args[1], call);
            return {
                kind: "csg2-solid",
                plan: { op, left: left.plan, right: right.plan },
            };
        }
        case "disposeCsg2":
            state.disposedSolids.add(liveSolid(state, args[0], call));
            return undefined;
        case "createMeshFromCsg2":
        case "createMeshesFromCsg2": {
            const solid = liveSolid(state, args[1], call);
            return csgMeshes(
                state,
                call,
                name === "createMeshesFromCsg2",
                args,
                {
                    defaultName: CSG2_OUTPUT.defaultName,
                    nameRefusal: CSG2_OUTPUT.nameRefusal,
                    bake: (output, materialCount, fail) =>
                        CSG2_OUTPUT.bake(
                            solid.plan,
                            output,
                            materialCount,
                            fail,
                        ),
                },
            );
        }
        case "createVatBakeResults": {
            const prepared = argument(call, 1);
            const list = prepared && unview(prepared);
            if (
                list?.kind === "array" &&
                !list.elements.some((each) => each.spread)
            ) {
                for (const element of list.elements) {
                    const record = unview(element.value);
                    const called = programCallee(record);
                    const returned = called && returnedLast(called)?.returned;
                    const fields =
                        objectFields(record) ??
                        (returned && objectFields(returned));
                    if (!fields)
                        refuse(
                            element.value.node,
                            "A prepared VAT record is an object literal, or a function's returned one, here.",
                        );
                    for (const capture of Object.keys(VAT_BONE_CAPTURE_FIELDS))
                        if (fields.has(capture))
                            refuse(
                                element.value.node,
                                `A prepared VAT record's ${capture} is not reached yet.`,
                            );
                }
            } else {
                const elementType = prepared
                    ? state.checker.getIndexTypeOfType(
                          state.checker.getNonNullableType(prepared.type),
                          ts.IndexKind.Number,
                      )
                    : undefined;
                if (!prepared || !elementType || !state.facts.realm)
                    return refuse(
                        prepared?.node ?? call.node,
                        "createVatBakeResults takes an array literal of its prepared records here.",
                    );
            }
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name), (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    const records = at(1);
                    return `bbl::ir::vat_bakes(${at(0).cpp}, ${records.boxed?.() ?? records.cpp})`;
                }),
            );
            return undefined;
        }
        // A native set's emitter provider: its function, which the
        // engine calls each frame, walked as a callback; its value the
        // function, which the build samples.
        case "withNodeParticleEmitterProvider": {
            if (atRunTime)
                refuse(call.node, NATIVE_NODE_PARTICLES.providerOrder);
            if (
                state.sceneManifest.reachedNodeParticles.steps.some(
                    (step) => step.op === "random",
                )
            )
                refuse(call.node, NATIVE_NODE_PARTICLES.providerAfterRandom);
            const provider = argument(call, 0);
            const fn =
                (provider && callbackFunction(provider)) ??
                refuse(
                    provider?.node ?? call.node,
                    `${name}'s provider is reached as a function literal or a local declared with one only.`,
                );
            if (fn.parameters.length > 0)
                refuse(
                    provider?.node ?? call.node,
                    `${name}'s provider declares more parameters than the runtime passes it.`,
                );
            state.callbacks.add(fn);
            state.walk.reachUnorderedFunction(fn);
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name), (_engine, operands) => {
                    const given = spelledOperand(call, name, operands)(0);
                    return (
                        given.typedArrayProvider?.("f32") ??
                        given.fail("its provider is held in no form here.")
                    );
                }),
            );
            return {
                kind: "particle-provider",
                options: particleBuildOptions(argument(call, 1)),
            };
        }
        case "parseNodeParticleSource": {
            const source = argument(call, 0);
            if (!source)
                return refuse(
                    call.node,
                    "parseNodeParticleSource takes its graph.",
                );
            state.generated.add(call);
            return {
                kind: "particle-graph",
                graph: particleGraph(state, source),
            };
        }
        // The graph marked for the pin's normalizer, which the bake runs
        // where the scene ran it (`NodeParticleGraphSource.normalized`).
        case "normalizeNodeParticleGraph": {
            const [graph] = args;
            if (graph?.kind !== "particle-graph")
                return refuse(
                    call.node,
                    `${name} takes a graph parseNodeParticleSource parsed.`,
                );
            return {
                kind: "particle-graph",
                graph: { ...graph.graph, normalized: true },
            };
        }
        case "buildNodeParticleSet":
        case "buildNodeParticleSetWithBlendModes":
        case "buildNodeParticleSetWithFlowMaps":
        case "buildNodeParticleSetWithNoiseTextures": {
            const graph = args[2];
            if (graph?.kind !== "particle-graph")
                return refuse(
                    call.node,
                    `${name} takes a graph parseNodeParticleSource parsed.`,
                );
            // A provider made where it is passed (`withNodeParticleEmitterProvider`)
            // makes the set native: built at run time over the provider.
            const passed = argument(call, 3);
            const provider =
                args[3]?.kind === "particle-provider" ? args[3] : undefined;
            if (
                provider &&
                engineCallName(unview(passed ?? call)) !==
                    "withNodeParticleEmitterProvider"
            )
                refuse(
                    passed?.node ?? call.node,
                    "A native emitter provider is reached where its build is passed it only.",
                );
            if (provider && atRunTime)
                refuse(call.node, NATIVE_NODE_PARTICLES.buildOrder);
            requireOneParticleKind(state.particleBake, !!provider, call.node);
            const options = provider?.options ?? particleBuildOptions(passed);
            const camera =
                name === "buildNodeParticleSetWithFlowMaps"
                    ? flowMapCamera(state, args[1], call.node)
                    : optionalFlowMapCamera(state, args[1]);
            const sets = state.sceneManifest.reachedNodeParticles.sets;
            sets.push({
                graph: graph.graph,
                builder: name,
                ...options,
                ...(camera ? { camera } : {}),
                ...(provider ? { native: true as const } : {}),
            });
            const set = sets.length - 1;
            if (!provider) {
                state.generated.add(call);
                return { kind: "particle-set", set };
            }
            state.generated.delete(call);
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name, set), (_engine, operands) => {
                    // The callback `withNodeParticleEmitterProvider` is spelled as.
                    const callback = spelledOperand(
                        call,
                        name,
                        operands,
                    )(3).cpp;
                    return `[&](const auto& provider) { ${NATIVE_NODE_PARTICLES.initializeCpp(set, "provider", NATIVE_NODE_PARTICLES.sampleCpp("provider"))}; return bbl::ir::Value(); }(${callback})`;
                }),
            );
            return { kind: "particle-set", set };
        }
        case "startParticleSystem":
        case "stopParticleSystem":
        case "animateParticleSystem": {
            const [system] = args;
            if (system?.kind !== "particle-system")
                return refuse(
                    call.node,
                    "This particle system did not come from a built node-particle set.",
                );
            const { set, system: index } = system;
            // A native set's system runs at run time.
            if (state.sceneManifest.reachedNodeParticles.sets[set]?.native) {
                state.generated.delete(call);
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey(name, set, index),
                        (_engine, operands) =>
                            name === "animateParticleSystem"
                                ? NATIVE_NODE_PARTICLES.animateCpp(
                                      set,
                                      index,
                                      spelledOperand(
                                          call,
                                          name,
                                          operands,
                                      )(1).number?.() ??
                                          refuse(
                                              call.node,
                                              "animateParticleSystem's scaled ratio is a number here.",
                                          ),
                                  )
                                : NATIVE_NODE_PARTICLES.lifecycleCpp(
                                      set,
                                      index,
                                      name === "startParticleSystem",
                                  ),
                    ),
                );
                return undefined;
            }
            const ratio =
                name === "animateParticleSystem"
                    ? generationValue(argument(call, 1) ?? call)
                    : undefined;
            if (name === "animateParticleSystem" && typeof ratio !== "number")
                refuse(
                    call.node,
                    "animateParticleSystem's scaled ratio is a number generation knows.",
                );
            recordParticleStep(
                state.particleBake,
                typeof ratio === "number"
                    ? { op: "animate", set, system: index, ratio }
                    : {
                          op: name === "startParticleSystem" ? "start" : "stop",
                          set,
                          system: index,
                      },
                call.node,
            );
            state.generated.add(call);
            return undefined;
        }
        // The text family's static path: the font loaded and each
        // default text data shaped at generation (`loadTextFont`,
        // `recordTextData`).
        case "loadFont": {
            const source = argument(call, 0);
            const url = source && generationValue(source);
            if (typeof url !== "string")
                return refuse(
                    call.node,
                    "loadFont takes a font URL generation knows.",
                );
            const loaded = readingAsset(call.node, () =>
                loadTextFont(state.textRecords, url),
            );
            if (typeof loaded === "string") return refuse(call.node, loaded);
            state.generated.add(call);
            return { kind: "text-font", font: loaded };
        }
        case "createDefaultTextData": {
            const [font] = args;
            if (font?.kind !== "text-font")
                return refuse(
                    call.node,
                    "createDefaultTextData takes a font loadFont loaded.",
                );
            const size = generationValue(argument(call, 1) ?? call);
            if (!isTextLayoutNumber(size))
                return refuse(
                    call.node,
                    "Text font size must be finite and not negative zero for static materialization.",
                );
            const content = argument(call, 2);
            const text = content && generationValue(content);
            if (text !== UNKNOWN_AT_GENERATION && typeof text !== "string")
                return refuse(
                    content?.node ?? call.node,
                    "Text content requires a string.",
                );
            const layout: StaticTextLayout = {
                fontSizePx: size,
                text: typeof text === "string" ? text : "",
                ...(typeof text === "string" ? {} : { live: true }),
            };
            const color = argument(call, 3);
            const known = color && generationValue(color);
            // A colour the run computes (slider values) makes the text
            // live, its colour read at run time.
            const liveColor = known === UNKNOWN_AT_GENERATION;
            if (liveColor) layout.live = true;
            else if (color && known !== undefined) {
                if (
                    !Array.isArray(known) ||
                    known.length !== 4 ||
                    !known.every(isTextLayoutNumber)
                )
                    return refuse(
                        color.node,
                        "Static text color requires four known numeric components; a colour the run computes is not spelled yet.",
                    );
                layout.color = known;
            }
            const options = argument(call, 4);
            const bag = options && unview(options);
            if (options && generationValue(options) !== undefined) {
                if (bag?.kind !== "object")
                    return refuse(
                        options.node,
                        "Text layout options must be a direct static object literal; retained or dynamic option records are not materialized.",
                    );
                layout.options = staticTextLayoutOptions(
                    bag.layout.fields.map(({ name }, index) => [
                        name,
                        generationValue(bag.fields[index]!),
                    ]),
                    (_option, message) => refuse(options.node, message),
                );
            }
            const row = recordTextData(state.textRecords, font.font, layout);
            if (typeof row === "string") return refuse(call.node, row);
            if (row.layout.live) reachFeature(state, "text:layout", call.node);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        row.id,
                        row.layout.live ?? false,
                        liveColor,
                    ),
                    (_engine, operands) => {
                        if (!row.layout.live)
                            return textDataCreationCpp(row, "");
                        const at = spelledOperand(call, name, operands);
                        const text =
                            at(2).text?.() ??
                            refuse(
                                call.node,
                                "A live text data's text is a string here.",
                            );
                        if (!liveColor) return textDataCreationCpp(row, text);
                        // The colour's lanes, bound with the operands that run
                        // code in source order (the engine call's bindings).
                        const lanes =
                            at(3).lanes?.(4) ??
                            refuse(
                                color?.node ?? call.node,
                                "A live text colour is an array of four numbers here.",
                            );
                        return textDataCreationCpp(
                            row,
                            text,
                            `bbl::js::Tuple<4>{${lanes.join(", ")}}`,
                        );
                    },
                    row.layout.live ? { features: ["text:layout"] } : undefined,
                ),
            );
            return undefined;
        }
        // A text update or a weight write lays the text out at run time:
        // every text data is live.
        case "updateDefaultTextData":
        case "updateTextData":
        case "loadFontWeightOffset":
            promoteLiveTextData(state.textRecords);
            return undefined;
        case "createTextRenderable":
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name), (_engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return `bbl::create_text_renderable(${at(0).cpp}, ${textRenderableOptionsCpp(argument(call, 1), operands[1])})`;
                }),
            );
            return undefined;
        // The scene's text list is settled before the engine's start.
        case "addTextRenderableToScene":
            if (state.started)
                refuse(
                    call.node,
                    "Text attachment requires definite initialization; live text list rebuilding is not represented.",
                );
            state.textAttached = true;
            return undefined;
        // The pin's enabler returns the set it installed on.
        case "enableNodeParticleBlendModes": {
            const [set] = args;
            if (set?.kind !== "particle-set")
                return refuse(
                    call.node,
                    "enableNodeParticleBlendModes takes a set a node-particle build made.",
                );
            recordParticleBlendModes(state.particleBake, set.set, call.node);
            state.generated.add(call);
            return set;
        }
        case "registerNodeParticleSet": {
            const set = args[1];
            if (set?.kind !== "particle-set")
                return refuse(
                    call.node,
                    "registerNodeParticleSet takes a set a node-particle build made.",
                );
            const options = argument(call, 2);
            const known = options && generationValue(options);
            if (
                options &&
                (!isGenerationRecord(known) ||
                    Object.keys(known).some((key) => key !== "autoStart") ||
                    (known["autoStart"] !== undefined &&
                        typeof known["autoStart"] !== "boolean"))
            )
                return refuse(
                    options.node,
                    "registerNodeParticleSet takes 'autoStart', a boolean generation knows.",
                );
            const autoStart =
                isGenerationRecord(known) &&
                typeof known["autoStart"] === "boolean"
                    ? known["autoStart"]
                    : pinnedDefaultFlag("nodeParticleAutoStart");
            const earlier = state.particleRegistrations.get(set.set) ?? [];
            const registration = recordParticleRegistration(
                state.particleBake,
                set.set,
                autoStart,
                call.node,
                earlier.length > 0 &&
                    earlier.every((each) => exclusiveArms(state, each, call)),
            );
            state.particleRegistrations.set(set.set, [...earlier, call]);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, registration),
                    (engine, operands) =>
                        particleRegistrationCpp(
                            engine,
                            spelledOperand(call, name, operands)(0).cpp,
                            registration,
                        ),
                ),
            );
            return undefined;
        }
        // A frozen set's pure-2D binding, its options generation knows.
        case "registerNodeParticleSet2D":
        case "registerNodeParticleSet2DWithBlendModes": {
            const set = args[1];
            if (set?.kind !== "particle-set")
                return refuse(
                    call.node,
                    `${name} takes a set a node-particle build made.`,
                );
            const { options, runtimeOrigin } = sprite2dKnownOptions(
                argument(call, 2),
            );
            const { request, live } = recordParticleSprite2D(
                state.particleBake,
                set.set,
                name === "registerNodeParticleSet2DWithBlendModes",
                options,
                call.node,
            );
            // A live set draws from the seeded JS generator, natively.
            if (live) state.jsRandomReached = true;
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, request, runtimeOrigin),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const lanes = runtimeOrigin
                            ? (at(2).field?.("originPx")?.lanes?.(2) ??
                              refuse(
                                  call.node,
                                  "A pure-2D binding's run-time originPx is spelled as a pair.",
                              ))
                            : undefined;
                        return particleSprite2DCpp(
                            engine,
                            at(0).cpp,
                            request,
                            lanes && [lanes[0]!, lanes[1]!],
                        );
                    },
                ),
            );
            return { kind: "particle-2d-binding", request, live };
        }
        case "createParticleBillboard": {
            const [system] = args;
            if (system?.kind !== "particle-system")
                return refuse(
                    call.node,
                    "This particle system did not come from a built node-particle set.",
                );
            recordParticleBillboard(
                state.particleBake,
                system.set,
                system.system,
                call.node,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, system.set, system.system),
                    (engine) =>
                        particleBillboardCpp(engine, system.set, system.system),
                ),
            );
            return undefined;
        }
        case "syncParticleBillboard": {
            const [system] = args;
            if (system?.kind !== "particle-system")
                return refuse(
                    call.node,
                    "This particle system did not come from a built node-particle set.",
                );
            recordParticleBillboardSync(
                state.particleBake,
                system.set,
                system.system,
                call.node,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, system.set, system.system),
                    (engine, [, billboard]) =>
                        particleBillboardSyncCpp(
                            engine,
                            system.set,
                            system.system,
                            billboard?.cpp ?? "",
                        ),
                ),
            );
            return undefined;
        }
        // A primitive physics aggregate: its pinned shape type by name,
        // its options spelled at run time.
        case "createPhysicsAggregate": {
            const shape = argument(call, 2);
            const options = argument(call, 3);
            if (!shape || !options)
                return refuse(
                    call.node,
                    "createPhysicsAggregate takes its shape type and options.",
                );
            const member = physicsShapeTypeMember(
                pinnedEnumArgument(state, shape, "PhysicsShapeType"),
                false,
                (message) => refuse(shape.node, message),
            );
            checkPhysicsAggregateOptions(options);
            state.preparedCalls.set(
                call,
                preparedCall(preparedKey(name, member), (engine, operands) => {
                    const at = spelledOperand(call, name, operands);
                    return spellEngineOperation(reached, engine, [
                        at(0).cpp,
                        at(1).cpp,
                        member,
                        physicsAggregateOptionsFromBag(at(3)),
                    ]);
                }),
            );
            return undefined;
        }
        // A constraint between two bodies: its pinned type (each arm of
        // a conditional), options of anchor vectors written as
        // `{ x, y, z }` and limits of whole rows, all spelled at run time.
        case "createPhysicsConstraint": {
            const type = argument(call, 3);
            if (!type)
                return refuse(
                    call.node,
                    "createPhysicsConstraint takes its constraint type.",
                );
            const arms = (value: IrExpression): IrExpression[] => {
                const read = unview(value);
                return read.kind === "conditional"
                    ? [...arms(read.then), ...arms(read.otherwise)]
                    : [value];
            };
            for (const arm of arms(type))
                if (!pinnedEnumArgument(state, arm, "PhysicsConstraintType"))
                    refuse(
                        arm.node,
                        "A constraint type other than a PhysicsConstraintType member is not reached.",
                    );
            const options = argument(call, 4);
            const object = options && unview(options);
            if (
                object &&
                (object.kind !== "object" ||
                    object.layout.fields.some(
                        (field) =>
                            !PHYSICS_CONSTRAINT_OPTIONS.includes(field.name),
                    ))
            )
                refuse(object.node, PHYSICS_CONSTRAINT_REFUSALS.options);
            for (const [vector] of PHYSICS_CONSTRAINT_VECTORS)
                if (options) checkVectorLiteral(options, vector);
            const limits = argument(call, 5);
            const rows = limits && unview(limits);
            if (rows && rows.kind !== "array")
                refuse(rows.node, PHYSICS_CONSTRAINT_REFUSALS.limits);
            for (const row of rows?.kind === "array" ? rows.elements : []) {
                const limit = unview(row.value);
                if (
                    row.spread ||
                    limit.kind !== "object" ||
                    limit.layout.fields.some(
                        (field) =>
                            !PHYSICS_CONSTRAINT_LIMIT.includes(field.name),
                    )
                )
                    refuse(
                        row.value.node,
                        PHYSICS_CONSTRAINT_REFUSALS.limitFields,
                    );
                if (
                    !PHYSICS_CONSTRAINT_LIMIT.every((name) =>
                        objectField(row.value, name),
                    )
                )
                    refuse(
                        row.value.node,
                        PHYSICS_CONSTRAINT_REFUSALS.limitBounds,
                    );
                const axis = objectField(row.value, "axis");
                if (
                    axis &&
                    !pinnedEnumArgument(state, axis, "PhysicsConstraintAxis")
                )
                    refuse(
                        axis.node,
                        "A limit axis other than a PhysicsConstraintAxis member is not reached.",
                    );
            }
            return undefined;
        }
        // A physics shape by its pinned type's arm, its geometry or
        // mesh spelled at run time.
        case "createPhysicsShape": {
            const options = argument(call, 1);
            const type = options && objectField(options, "type");
            if (!options || !type)
                return refuse(
                    options?.node ?? call.node,
                    PHYSICS_SHAPE_REFUSAL.type,
                );
            const member = physicsShapeTypeMember(
                pinnedEnumArgument(state, type, "PhysicsShapeType"),
                true,
                (message) => refuse(type.node, message),
            );
            const shapeFeatures: Feature[] = [];
            const shape = physicsShapeCall(options, member, (feature) => {
                shapeFeatures.push(feature);
                reachFeature(state, feature, call.node);
            });
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, member),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        return shape(at(0).cpp, at(1));
                    },
                    { features: shapeFeatures },
                ),
            );
            return undefined;
        }
        // A mesh's thin-instance pool and its streams
        // (`THIN_INSTANCE_OPERATIONS`); a pool attached out of run order (whether a frame draws
        // the mesh without it is the run's) is not reached yet.
        case "setThinInstances":
        case "setThinInstanceColors":
        case "setThinInstanceColor":
        case "setThinInstanceCount":
        case "setThinInstanceDrawCount":
        case "enableThinInstanceDynamicDrawCount":
        case "setThinInstanceCullBoundsPad":
        case "setThinInstanceMatrix":
        case "flushThinInstances":
        case "addThinInstance":
        case "removeThinInstance":
        case "enableThinInstanceGpuCulling": {
            const mesh = args[0];
            // A mesh the reach does not know, in a program making no
            // mesh of its own, is a loaded one: no scene mesh profile of
            // its pool is recorded.
            if (
                name === "setThinInstances" &&
                mesh === undefined &&
                !makesOwnMeshes(state)
            )
                return undefined;
            // A pool's stream or count on a mesh only the run knows,
            // which names one owning a pool (`attachesPools`).
            if (
                mesh === undefined &&
                name !== "setThinInstances" &&
                name !== "enableThinInstanceGpuCulling" &&
                attachesPools(state)
            ) {
                if (
                    name === "setThinInstanceColors" ||
                    name === "setThinInstanceColor"
                )
                    state.sceneManifest.recordThinInstanceColorMesh(undefined);
                return undefined;
            }
            if (
                (mesh === undefined || mesh.kind === "runtime-mesh") &&
                name === "enableThinInstanceGpuCulling" &&
                (state.features.has("loader:gltf") || state.facts.realm)
            ) {
                const flag = argument(call, 1);
                const known = flag
                    ? generationValue(flag)
                    : thinInstanceGpuCullingDefault();
                if (known !== false)
                    reachFeature(
                        state,
                        "mesh:thin-instance-gpu-culling",
                        call.node,
                    );
                return undefined;
            }
            if (mesh?.kind !== "mesh") {
                if (state.facts.realm) {
                    state.sceneManifest.recordPossibleThinInstanceMesh(
                        undefined,
                    );
                    if (
                        name === "setThinInstanceColors" ||
                        name === "setThinInstanceColor"
                    )
                        state.sceneManifest.recordThinInstanceColorMesh(
                            undefined,
                        );
                    return undefined;
                }
                return refuse(
                    call.node,
                    `${name} takes a mesh the engine reach knows.`,
                );
            }
            if (name === "setThinInstances") {
                // Out of run order, on a mesh its synchronous function
                // made before: no frame draws the mesh without it. In a realm
                // application, mark the mesh profile as possibly instanced.
                if (atRunTime && !madeInSegment(args[0] && argument(call, 0))) {
                    if (state.facts.realm) {
                        state.sceneManifest.recordPossibleThinInstanceMesh(
                            mesh.sceneMeshIndex,
                        );
                        return undefined;
                    }
                    refuse(
                        call.node,
                        "A thin-instance pool attached out of run order is not reached yet.",
                    );
                }
                state.sceneManifest.recordThinInstanceMesh(mesh.sceneMeshIndex);
            } else if (
                name === "setThinInstanceColors" ||
                name === "setThinInstanceColor"
            )
                state.sceneManifest.recordThinInstanceColorMesh(
                    mesh.sceneMeshIndex,
                );
            // A pool's count or its matrices' publication, wherever
            // the run updates it (`THIN_INSTANCE_UPDATES`).
            else if (
                name === "setThinInstanceCount" ||
                name === "setThinInstanceDrawCount" ||
                name === "enableThinInstanceDynamicDrawCount" ||
                name === "setThinInstanceCullBoundsPad" ||
                name === "setThinInstanceMatrix" ||
                name === "flushThinInstances" ||
                name === "addThinInstance" ||
                name === "removeThinInstance"
            )
                state.sceneManifest.recordThinInstanceMesh(mesh.sceneMeshIndex);
            else {
                const flag = argument(call, 1);
                const known = flag
                    ? generationValue(flag)
                    : thinInstanceGpuCullingDefault();
                if (
                    !reachThinInstanceGpuCulling(
                        state.sceneManifest,
                        {
                            sceneMeshIndex: mesh.sceneMeshIndex,
                        },
                        typeof known === "boolean" ? known : undefined,
                        (feature) => reachFeature(state, feature, call.node),
                        (message) => refuse(call.node, message),
                    )
                )
                    refuse(
                        call.node,
                        "An enableThinInstanceGpuCulling the pin returns early from is not spelled yet.",
                    );
            }
            return undefined;
        }
        // A body enum argument, a value of its pinned enum, narrows at
        // the generated enum boundary; a body binds to a scene node.
        // A scene node `setParent` moves that may be an imported root:
        // later writes through that root are stale (`assetRootWrite`).
        case "setParent": {
            const node = argument(call, 0);
            if (node && !sceneNodeKind(node)) {
                if (atRunTime)
                    return refuse(
                        call.node,
                        "A setParent of a scene node that may be an imported root, out of run order, is not reached yet: the writes through the root it makes stale are run order's.",
                    );
                reparentRoot(state, args[0]);
            }
            return undefined;
        }
        case "createPhysicsBody":
        case "setPhysicsBodyMotionType":
        case "setPhysicsBodyPrestepType": {
            if (!ts.isCallExpression(call.node))
                return refuse(call.node, `${name} is a call.`);
            const [index, enumName] =
                name === "setPhysicsBodyPrestepType"
                    ? ([1, "PhysicsPrestepType"] as const)
                    : ([2, "PhysicsMotionType"] as const);
            expectPinnedBodyEnumArgument(
                state.checker,
                call.node,
                index,
                enumName,
                refuse,
            );
            const node = argument(call, 1);
            if (
                name === "createPhysicsBody" &&
                !(node && sceneNodeKinds(state, node))
            )
                return refuse(
                    node?.node ?? call.node,
                    "createPhysicsBody binds a body to a scene node: a mesh or a transform node.",
                );
            return undefined;
        }
        // A child shape placed by its node's pose under its parent's:
        // each a mesh or a transform node.
        case "addPhysicsShapeChildFromParent": {
            for (const index of [2, 4]) {
                const node = argument(call, index);
                if (!(node && sceneNodeKinds(state, node)))
                    refuse(
                        node?.node ?? call.node,
                        PHYSICS_CHILD_PLACEMENT_REFUSAL,
                    );
            }
            return undefined;
        }
        // The group operations the engine spells for a glTF group; a
        // property group shares its pinned type, and its manager
        // drives it.
        case "goToFrame":
        case "playAnimation":
        case "pauseAnimation":
        case "stopAnimation":
            // A property group's (`PROPERTY_GROUP_OPERATIONS`), its seek
            // taking no engine argument.
            if (args[0]?.kind === "property-animation-group")
                return argument(call, 2) === undefined
                    ? undefined
                    : refuse(
                          call.node,
                          "goToFrame on a property-animation group takes no engine argument.",
                      );
            // Beside property groups, only a group the reach knows is
            // a glTF one: emission spells the glTF row on it.
            if (
                state.propertyGroups &&
                args[0]?.kind !== "gltf-animation-group"
            )
                refuse(
                    call.node,
                    `${name} in a program with property animation groups is not reached yet.`,
                );
            return undefined;
        // A polyhedron's table row by the type generation knows, its
        // sizes and flatness spelled at run time (`POLYHEDRON`).
        case "createPolyhedron": {
            const options = argument(call, 1);
            const fields = options && unview(options);
            if (
                options &&
                (fields?.kind !== "object" ||
                    fields.layout.fields.some(
                        (field) =>
                            !POLYHEDRON.options.some(
                                (option) => option === field.name,
                            ),
                    ))
            )
                return refuse(options.node, POLYHEDRON.optionsRefusal);
            const typeField =
                fields?.kind === "object"
                    ? objectField(fields, "type")
                    : undefined;
            const type = typeField && generationValue(typeField);
            if (typeField && typeof type !== "number")
                return refuse(typeField.node, POLYHEDRON.typeRefusal);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, typeof type === "number" ? type : null),
                    (engine, [, spelled]) =>
                        POLYHEDRON.cpp(
                            engine,
                            typeof type === "number" ? type : undefined,
                            (name, absent, given) =>
                                optionCpp(
                                    spelled?.field?.(name),
                                    name === "flat" ? "boolean" : "number",
                                    absent,
                                    `createPolyhedron's ${name}`,
                                    given,
                                ),
                        ),
                ),
            );
            return {
                kind: "mesh",
                sceneMeshIndex: state.sceneManifest.recordSceneMesh(
                    "from-data",
                    {
                        hasUv2: false,
                        hasTangents: false,
                        hasColors: false,
                    },
                ),
            };
        }
        // A glTF group's additive reference, resolved here
        // (`ANIMATION_ADDITIVE`).
        case "setAnimationAdditive": {
            if (args[0]?.kind === "property-animation-group")
                return refuse(call.node, gltfAnimationGroupOnly(name));
            if (state.propertyGroups)
                refuse(
                    call.node,
                    `${name} in a program with property animation groups is not reached yet.`,
                );
            const options = argument(call, 1);
            const fields = options && unview(options);
            if (
                options &&
                (fields?.kind !== "object" ||
                    fields.layout.fields.some(
                        (field) =>
                            !ANIMATION_ADDITIVE.options.some(
                                (option) => option === field.name,
                            ),
                    ))
            )
                return refuse(options.node, ANIMATION_ADDITIVE.optionsRefusal);
            const time =
                fields?.kind === "object"
                    ? objectField(fields, "referenceTime")
                    : undefined;
            const frame =
                fields?.kind === "object"
                    ? objectField(fields, "referenceFrame")
                    : undefined;
            if (time && frame)
                refuse((fields ?? call).node, ANIMATION_ADDITIVE.bothRefusal);
            const selected = time ?? frame;
            const reference = selected ? generationValue(selected) : 0;
            if (typeof reference !== "number")
                return refuse(
                    (selected ?? call).node,
                    ANIMATION_ADDITIVE.unknownRefusal,
                );
            const invalid = ANIMATION_ADDITIVE.invalid(reference);
            if (invalid) refuse((selected ?? call).node, invalid);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, time !== undefined, reference),
                    (engine, [group]) =>
                        ANIMATION_ADDITIVE.cpp(
                            engine,
                            spelledHandle(call, name, group, "animation-group"),
                            {
                                time: time !== undefined,
                                cpp: doubleLiteral(reference),
                            },
                        ),
                ),
            );
            return undefined;
        }
        // A mesh from its streams: the optional ones present decide its
        // scene mesh profile; one the
        // run may leave undefined is the run's, its mesh selecting its
        // attribute features at run time (`runtimeStreamsMeshCpp`).
        case "createMeshFromData": {
            const present = [5, 6, 7, 8].map((index): boolean | "run" => {
                const stream = argument(call, index);
                if (!stream || generationValue(stream) === undefined)
                    return false;
                return isNullable(stream.type) ? "run" : true;
            });
            const runtimeStreams = present.includes("run");
            const sceneMeshIndex = state.sceneManifest.recordSceneMesh(
                "from-data",
                {
                    hasUv2: present[1] === true,
                    hasTangents: present[2] === true,
                    hasColors: present[3] === true,
                    ...(runtimeStreams
                        ? { runtimeStreams: true as const }
                        : {}),
                },
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, present, runtimeStreams),
                    (engine, operands) => {
                        const [
                            ,
                            meshName,
                            positions,
                            normals,
                            indices,
                            ...streams
                        ] = operands;
                        const typed = (
                            stream: SpelledField | undefined,
                            element: "f32" | "u32",
                        ): string =>
                            stream?.typedArray?.(element, name) ??
                            refuse(
                                call.node,
                                "createMeshFromData's streams are typed arrays held as values here.",
                            );
                        const factory = retainedMeshFromDataCpp(
                            engine,
                            meshName?.text?.() ??
                                refuse(
                                    call.node,
                                    "createMeshFromData's name is a string here.",
                                ),
                            typed(positions, "f32"),
                            typed(normals, "f32"),
                            typed(indices, "u32"),
                            present.map((held, index) =>
                                held === "run"
                                    ? `bbl::ir::optional_typed_array<float>(${streams[index]?.boxed?.() ?? refuse(call.node, "createMeshFromData's streams are held as values here.")}, ${stringLiteral(name)})`
                                    : held
                                      ? `std::optional<bbl::js::F32Array>(${typed(streams[index], "f32")})`
                                      : "std::nullopt",
                            ),
                        );
                        return runtimeStreams
                            ? runtimeStreamsMeshCpp(engine, factory)
                            : factory;
                    },
                ),
            );
            return { kind: "mesh", sceneMeshIndex };
        }
        // Each group's fade target by its kind; the fade's duration and
        // weight spelled from its options.
        case "crossFadeAnimationGroups": {
            const [, from, to] = args;
            const options = argument(call, 3);
            const fields = options && unview(options);
            if (
                fields?.kind !== "object" ||
                fields.layout.fields.some(
                    (field) =>
                        field.name !== "durationMs" &&
                        field.name !== "toWeight",
                )
            )
                return refuse(
                    options?.node ?? call.node,
                    "Cross-fade options support durationMs and toWeight.",
                );
            if (!objectField(fields, "durationMs"))
                return refuse(
                    fields.node,
                    "crossFadeAnimationGroups requires durationMs.",
                );
            const property = (group: Reached | undefined) =>
                group?.kind === "property-animation-group";
            const gltfGroups = !property(from) || !property(to);
            if (gltfGroups)
                reachFeature(state, "animation:gltf-groups", call.node);
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, property(from), property(to)),
                    (engine, [manager, fromGroup, toGroup, spelled]) => {
                        const number = (field: string) =>
                            spelled?.field?.(field)?.number?.();
                        const target = (
                            each: SpelledField | undefined,
                            reached: Reached | undefined,
                        ) =>
                            animationFadeTargetCpp(
                                spelledHandle(
                                    call,
                                    name,
                                    each,
                                    property(reached)
                                        ? "property-animation-group"
                                        : "animation-group",
                                ),
                                property(reached),
                            );
                        return crossFadeAnimationGroupsCpp(
                            manager?.cpp ??
                                refuse(
                                    call.node,
                                    "crossFadeAnimationGroups takes its manager.",
                                ),
                            engine,
                            target(fromGroup, from),
                            target(toGroup, to),
                            number("durationMs") ??
                                refuse(
                                    call.node,
                                    "A cross-fade's durationMs is a number here.",
                                ),
                            number("toWeight"),
                        );
                    },
                    gltfGroups
                        ? { features: ["animation:gltf-groups"] }
                        : undefined,
                ),
            );
            return undefined;
        }
        // A mask's names and mode, folded at generation; the store that
        // takes it spells them (`animationGroupMaskCpp`).
        case "createAnimationGroupMask": {
            const listed = argument(call, 0);
            // A list a local holds is known while no read changes it.
            const read = listed && unview(listed);
            const names =
                read && (read.kind !== "local" || unchangedLocal(read.local))
                    ? generationDocument(read)
                    : UNKNOWN_AT_GENERATION;
            if (
                !isGenerationList(names) ||
                !names.every((each) => typeof each === "string")
            )
                return refuse(
                    listed?.node ?? call.node,
                    "An animation group mask lists static target names.",
                );
            const mode = argument(call, 1);
            return {
                kind: "animation-group-mask",
                names,
                include:
                    mode === undefined ||
                    animationMaskInclude(
                        pinnedEnumArgument(
                            state,
                            mode,
                            "AnimationGroupMaskMode",
                        ),
                        (message) => refuse(mode.node, message),
                    ),
            };
        }
        // A clip's tracks and keys, as generation knows them; its
        // groups spell it (`propertyAnimationClip`).
        case "createPropertyAnimationClip": {
            const known = (index: number) => {
                const value = argument(call, index);
                return (
                    value &&
                    animationDocument(generationValue(value), value.node)
                );
            };
            return {
                kind: "animation-clip",
                clip: propertyAnimationClip(
                    known(0) ??
                        refuse(
                            call.node,
                            "createPropertyAnimationClip takes its name.",
                        ),
                    known(1) ??
                        refuse(
                            call.node,
                            "createPropertyAnimationClip takes its tracks.",
                        ),
                    known(2),
                    stringLiteral,
                ),
            };
        }
        // A mesh's or a camera's group over a clip generation knows,
        // spelled whole; a camera it animates replays no build.
        case "createPropertyAnimationGroup": {
            const [, target, made] = args;
            if (made?.kind !== "animation-clip")
                return refuse(
                    call.node,
                    "createPropertyAnimationGroup takes a clip generation knows here.",
                );
            const { clip } = made;
            // A plain record's paths, where the target is no engine
            // object the clip animates (`recordAnimationPaths`).
            const record =
                target?.kind !== "mesh" && target?.kind !== "camera"
                    ? recordAnimationPaths(
                          state.checker,
                          argument(call, 1),
                          clip.paths,
                          (message) => refuse(call.node, message),
                      )
                    : undefined;
            if (!record && target?.kind !== clip.target)
                return refuse(
                    call.node,
                    "A property animation group of a target other than a mesh or a camera its clip animates, or a plain record, is not reached yet.",
                );
            if (target?.kind === "camera")
                state.cameraPrograms.set(target, null);
            const options = argument(call, 3);
            const spelledOptions = propertyAnimationGroupOptions(
                options &&
                    animationDocument(generationValue(options), options.node),
                clip,
                (message) => refuse(call.node, message),
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(
                        name,
                        clip.target,
                        clip.cpp,
                        record
                            ? record.map((path) => [
                                  path.path,
                                  path.owners,
                                  path.property,
                              ])
                            : null,
                        spelledOptions,
                    ),
                    (engine, [manager, owner]) => {
                        const spelledTarget =
                            owner ??
                            refuse(
                                call.node,
                                "createPropertyAnimationGroup takes its target.",
                            );
                        return propertyAnimationGroupCpp(
                            manager?.cpp ??
                                refuse(
                                    call.node,
                                    "createPropertyAnimationGroup takes its manager.",
                                ),
                            engine,
                            record
                                ? `{${record
                                      .map((path) =>
                                          recordAnimationTargetCpp(
                                              spelledTarget.boxed?.() ??
                                                  refuse(
                                                      call.node,
                                                      "A property animation record target is not held as a value.",
                                                  ),
                                              path,
                                          ),
                                      )
                                      .join(", ")}}`
                                : propertyAnimationTargetsCpp(
                                      clip.target,
                                      spelledTarget.cpp,
                                      clip.paths.length,
                                  ),
                            clip.cpp,
                            spelledOptions,
                        );
                    },
                ),
            );
            return { kind: "property-animation-group" };
        }
        // A descriptor: its fragment and extra texture names known at
        // generation, its program recorded (`spriteCustomShaderProgram`),
        // its textures pixel textures the run binds.
        case "createSprite2DCustomShader":
        case "createBillboardCustomShader": {
            const refusals = spriteCustomShaderRefusals(name);
            const options = argument(call, 0);
            const object = options && unview(options);
            if (!options || object?.kind !== "object")
                return refuse(options?.node ?? call.node, refusals.fragment);
            for (const field of object.layout.fields)
                if (field.name !== "fragment" && field.name !== "extraTextures")
                    refuse(
                        object.node,
                        `${name}'s '${field.name}' is not reached yet.`,
                    );
            const fragmentField = objectField(options, "fragment");
            const fragment = fragmentField && generationValue(fragmentField);
            if (typeof fragment !== "string")
                return refuse(
                    fragmentField?.node ?? options.node,
                    refusals.fragment,
                );
            const extras = objectField(options, "extraTextures");
            const listed = extras && unview(extras);
            if (
                extras &&
                (listed?.kind !== "array" ||
                    listed.elements.some((element) => element.spread))
            )
                return refuse(extras.node, refusals.extraTextures);
            const entries = (
                listed?.kind === "array" ? listed.elements : []
            ).map((element) => {
                const entryName = objectField(element.value, "name");
                const known = entryName && generationValue(entryName);
                const texture = objectField(element.value, "texture");
                if (typeof known !== "string" || !texture)
                    return refuse(element.value.node, refusals.extraTexture);
                return {
                    name: known,
                    spell: storedTexture(
                        state,
                        texture,
                        "pixels",
                        refusals.extraTexture,
                    ),
                };
            });
            const names = entries.map((entry) => entry.name);
            const program = spriteCustomShaderProgram(
                state.sceneManifest,
                name,
                fragment,
                names,
                (message) => refuse(call.node, message),
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, program, names),
                    (_engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        const textures =
                            entries.length === 0
                                ? []
                                : (at(0)
                                      .field?.("extraTextures")
                                      ?.elements?.() ??
                                  refuse(call.node, refusals.extraTextures));
                        return spriteCustomShaderCpp(
                            program,
                            entries.map((entry, index) =>
                                entry.spell(
                                    textures[index]?.field?.("texture")?.cpp ??
                                        refuse(
                                            call.node,
                                            refusals.extraTexture,
                                        ),
                                ),
                            ),
                            names,
                        );
                    },
                    entries.length > 0
                        ? { textureStorage: "pixels" }
                        : undefined,
                ),
            );
            return {
                kind: "sprite-custom-shader",
                family: SPRITE_CUSTOM_SHADER_FAMILIES[name],
            };
        }
        // The params vec4: the lanes generation knows, else the run's.
        case "setSprite2DShaderParams":
        case "setBillboardShaderParams": {
            const value = argument(call, 1);
            const lanes = numberLanes(value && generationValue(value), 4)?.map(
                floatLiteral,
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, lanes ?? null),
                    (engine, operands) => {
                        const at = spelledOperand(call, name, operands);
                        // An array literal's lanes, else a held list's first four.
                        const fail = (): never =>
                            at(1).fail(`${name}'s params take four numbers.`);
                        const literal = at(1)
                            .elements?.()
                            .map((lane) => lane.number?.() ?? fail());
                        if (literal && literal.length !== 4) fail();
                        const params =
                            lanes ??
                            (literal ?? at(1).lanes?.(4) ?? fail()).map(
                                (lane) => `static_cast<float>(${lane})`,
                            );
                        return spellEngineOperation(reached, engine, [
                            at(0).cpp,
                            `bbl::Vec4{${params.join(", ")}}`,
                        ]);
                    },
                ),
            );
            return undefined;
        }
        case "createSprite2DLayer": {
            const options = argument(call, 1);
            if (!options)
                return refuse(
                    call.node,
                    "createSprite2DLayer without options is not reached yet.",
                );
            const layer = sprite2DLayerOptions(options);
            customShaderOption(state, call, name, "sprite", options, layer);
            return { kind: "sprite-layer", depth: layer.depth };
        }
        case "createSpriteRenderer": {
            const options = argument(call, 1);
            if (!options) return undefined;
            // A depth-enabled layer draws inside a scene pass, never in
            // the standalone renderer pass, which has no depth attachment.
            const layers = objectField(options, "layers");
            const listed = layers && unview(layers);
            // A list only the run knows (pushed to, spread into) holds
            // the program's layers, none of which has depth.
            if (layers && listed?.kind !== "array") {
                if (depthLayers(state))
                    return refuse(
                        options.node,
                        "createSpriteRenderer's layers, a list only the run knows in a program with a depth layer, are not reached yet.",
                    );
                if (atRunTime) state.walk.runtimeValue(layers);
                else state.walk.expression(layers);
            }
            for (const element of listed?.kind === "array"
                ? listed.elements
                : []) {
                // A layer, or a spread's list, the reach knows each of;
                // or one only the run knows, of a program none of
                // whose layers has depth (`depthLayers`); out of run
                // order, what the run holds.
                const reached = atRunTime
                    ? state.walk.runtimeValue(element.value)
                    : state.walk.expression(element.value);
                const layers =
                    reached?.kind === "tuple" && element.spread
                        ? reached.values
                        : reached === undefined && !depthLayers(state)
                          ? []
                          : [reached];
                for (const layer of layers) {
                    if (layer?.kind !== "sprite-layer")
                        return refuse(
                            element.value.node,
                            "A sprite renderer layer the engine reach does not know.",
                        );
                    if (layer.depth !== "none")
                        refuse(
                            element.value.node,
                            SPRITE_RENDERER_DEPTH_REFUSAL,
                        );
                }
            }
            // A literal colour the program retains is spelled with a
            // reader: generation knows its channels too.
            retainedClearColor(
                objectField(options, "clearValue"),
                true,
                "A sprite clear colour generation does not know is not reached yet.",
            );
            state.sceneManifest.recordPureSpriteVertex();
            return undefined;
        }
        // A standalone renderer's layer, one the reach knows created
        // without depth.
        case "addSpriteRendererLayer": {
            const added = argument(call, 1);
            const layer = added && state.walk.expression(added);
            if (!added || layer?.kind !== "sprite-layer")
                return refuse(
                    added?.node ?? call.node,
                    "A sprite renderer layer the engine reach does not know.",
                );
            if (layer.depth !== "none")
                refuse(added.node, SPRITE_RENDERER_DEPTH_REFUSAL);
            return undefined;
        }
        // A depth-hosted layer, one the reach knows created with a depth.
        case "addDepthHostedSpriteLayerToScene": {
            const argumentLayer = argument(call, 1);
            const layer = argumentLayer && state.walk.expression(argumentLayer);
            if (!argumentLayer || layer?.kind !== "sprite-layer")
                return refuse(
                    argumentLayer?.node ?? call.node,
                    "A depth-hosted sprite layer the engine reach does not know.",
                );
            if (layer.depth === "none")
                refuse(argumentLayer.node, SPRITE_DEPTH_HOST_REFUSAL);
            return undefined;
        }
        case "createFacingBillboardSystem":
        case "createAxisLockedBillboardSystem": {
            const options = argument(
                call,
                name === "createAxisLockedBillboardSystem" ? 2 : 1,
            );
            if (!options)
                return refuse(
                    call.node,
                    `${name} without options is not reached yet.`,
                );
            const system = billboardSystemOptions(options, name);
            if (system.feature)
                reachFeature(state, system.feature, options.node);
            if (system.customShader && name !== "createFacingBillboardSystem")
                return refuse(
                    system.customShader.node,
                    `${name}'s customShader is not reached yet.`,
                );
            customShaderOption(state, call, name, "billboard", options, system);
            return undefined;
        }
        case "loadSpriteAtlas": {
            const source = argument(call, 1);
            const options = argument(call, 2);
            if (!source || !options)
                return refuse(
                    call.node,
                    "loadSpriteAtlas takes its atlas and its options.",
                );
            state.prepared.set(
                source,
                assetPathCpp(spriteAtlasAsset(state, source).output),
            );
            state.prepared.set(
                options,
                spriteAtlasLoadOptionsCpp(
                    spriteAtlasOptions(options, call.node),
                ),
            );
            return undefined;
        }
        // A splat cloud, packaged under its container's kind.
        case "loadSplat":
        case "loadSPZ":
        case "loadSOG": {
            const { value, url } = knownString(state, call, 1, name);
            state.prepared.set(
                value,
                assetPathCpp(
                    state.assetRegistry.registerAsset(
                        url,
                        splatContainerByLoader(name)?.kind ?? "splat",
                    ).output,
                ),
            );
            const fragments = argument(call, 2);
            if (fragments)
                state.sceneManifest.recordSplatFragments(
                    splatFragments(state, fragments),
                    call.node,
                );
            return undefined;
        }
        // The physics debug viewer over its line material's variant,
        // folded from its colour.
        case "createPhysicsViewer": {
            if (state.facts.realm)
                refuse(call.node, PHYSICS_DEBUG_EXTRACTION_REFUSAL);
            const options = argument(call, 2);
            const known = options && generationValue(options);
            if (known === UNKNOWN_AT_GENERATION)
                refuse(
                    options?.node ?? call.node,
                    "Physics viewer options are construction-known here.",
                );
            const variant = reachPhysicsViewerMaterialProgram(
                { sceneManifest: state.sceneManifest, fail: refuse },
                call.node,
                physicsViewerColor(known, (message) =>
                    refuse(options?.node ?? call.node, message),
                ),
            );
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, variant.id),
                    (_engine, [scene, world]) =>
                        physicsViewerCpp(
                            scene?.cpp ??
                                refuse(call.node, `${name} takes its scene.`),
                            world?.cpp ??
                                refuse(call.node, `${name} takes its world.`),
                            variant.id,
                        ),
                ),
            );
            return {
                kind: "physics-viewer",
                variant: variant.name,
                scene: args[0],
            };
        }
        // A body's debug mesh, drawn with the viewer's variant: a mesh
        // from data the call builds at run time, of a profile of its own.
        case "showPhysicsBody": {
            const [viewer] = args;
            if (!state.discardedCalls.has(call))
                refuse(call.node, SHOWN_BODY_DISCARDED_REFUSAL);
            if (viewer?.kind !== "physics-viewer")
                return refuse(
                    call.node,
                    "A physics viewer the engine reach does not know.",
                );
            // One profile per call and variant, on each path it runs.
            const shown = state.shownBodyProfiles.get(call);
            const profile =
                shown?.variant === viewer.variant
                    ? shown.profile
                    : recordPhysicsDebugMesh(
                          state.sceneManifest,
                          viewer.variant,
                      );
            state.shownBodyProfiles.set(call, {
                variant: viewer.variant,
                profile,
            });
            state.preparedCalls.set(
                call,
                preparedCall(
                    preparedKey(name, profile),
                    (_engine, [shown, body]) =>
                        showPhysicsBodyCpp(
                            shown?.cpp ??
                                refuse(call.node, `${name} takes its viewer.`),
                            body?.cpp ??
                                refuse(call.node, `${name} takes its body.`),
                            profile,
                        ),
                ),
            );
            return undefined;
        }
        // A container's variant, folded to one selection for the whole
        // run (`selectGltfVariant`); the call is erased.
        case "selectVariant": {
            const [container] = args;
            if (container?.kind !== "asset" || container.asset?.kind !== "gltf")
                return refuse(
                    call.node,
                    "selectVariant requires the container a glTF load returned.",
                );
            if (atRunTime)
                refuse(
                    call.node,
                    "selectVariant out of run order is not reached yet: generation folds it to one selection for the whole run.",
                );
            const { url } = knownString(state, call, 1, name);
            state.assetRegistry.selectGltfVariant(
                container.asset,
                url,
                call.node,
            );
            state.generated.add(call);
            return undefined;
        }
        case "addToScene": {
            const [scene, resource] = args;
            // Out of run order, a light joins whichever scene the run
            // gives it, as does, anywhere, a light (one its type names)
            // the reach knows none of: the scene composes its dynamic
            // light arms, as a light without an identity.
            const added = argument(call, 1);
            const kinds = added
                ? unionMembers(
                      state.checker.getNonNullableType(added.type),
                  ).map(pinnedHandleKind)
                : [];
            const typed = (kind: HandleKind): boolean =>
                kinds.length > 0 && kinds.every((each) => each === kind);
            recordSceneAddition(state, call, resource, kinds);
            if (resource?.kind === "camera" || typed("camera")) {
                storeSceneCamera(
                    state,
                    scene,
                    resource,
                    atRunTime || resource === undefined,
                    call.node,
                );
                return undefined;
            }
            const topology = sceneValue(scene)?.sceneTopologyState;
            if (topology && resource?.kind === "mesh" && onEveryPath(state))
                state.addedMeshes.set(
                    topology,
                    (state.addedMeshes.get(topology) ?? new Set()).add(
                        resource.sceneMeshIndex,
                    ),
                );
            const assetTyped = typed("asset");
            // A glTF asset may bring an environment (EXT_lights_image_based).
            if (assetTyped || resource?.kind === "asset")
                noteEnvironment(state, call, scene);
            if (assetTyped) {
                const sceneExpr = argument(call, 0);
                const sceneIsCall =
                    sceneExpr !== undefined &&
                    unview(sceneExpr).kind === "call";
                state.preparedCalls.set(
                    call,
                    preparedCall(
                        preparedKey("addToScene", "asset", sceneIsCall),
                        (_engine, operands) => {
                            const at = spelledOperand(call, name, operands);
                            const sceneArg = at(0);
                            const assetArg = at(1);
                            const sceneCpp =
                                sceneArg.handle === "scene"
                                    ? sceneIsCall
                                        ? `bbl::ir::as_lvalue(${sceneArg.cpp})`
                                        : sceneArg.cpp
                                    : (sceneArg.asHandle?.("scene") ??
                                      sceneArg.fail(
                                          "addToScene requires a scene.",
                                      ));
                            const assetCpp =
                                assetArg.handle === "asset"
                                    ? assetArg.cpp
                                    : (assetArg.asHandle?.("asset") ??
                                      assetArg.fail(
                                          "addToScene requires an asset.",
                                      ));
                            return `bbl::add_to_scene(${sceneCpp}, ${assetCpp})`;
                        },
                    ),
                );
            }
            if (added && mayBeOwnContainer(state, added, resource)) {
                const lights = ownContainerLights(state, resource, atRunTime);
                if (scene?.kind === "scene" && lights)
                    for (const light of lights)
                        recordSceneLight(
                            state.sceneManifest,
                            scene.value,
                            light.value,
                        );
                else if (ownContainersHoldLights(state))
                    state.sceneManifest.addDynamicSceneLight();
                return undefined;
            }
            if (
                (atRunTime && resource?.kind === "light") ||
                (resource === undefined && typed("light"))
            ) {
                state.sceneManifest.addDynamicSceneLight();
                if (resource?.kind === "light") {
                    recordSceneLight(
                        state.sceneManifest,
                        scene?.kind === "scene" ? scene.value : {},
                        resource.value,
                    );
                }
                return undefined;
            }
            if (resource?.kind !== "light") return undefined;
            if (scene?.kind !== "scene")
                return refuse(
                    call.node,
                    "A light added to a scene the engine reach does not know.",
                );
            recordSceneLight(state.sceneManifest, scene.value, resource.value);
            return undefined;
        }
        // A light leaves the scene's light topology; a node reaches the
        // node transforms. A
        // mesh, whichever builder made it, records nothing: its type
        // says so (`outOfOrderReach`'s rule).
        case "removeFromScene": {
            const [scene, resource] = args;
            const removed = argument(call, 1);
            if (removed && mayBeOwnContainer(state, removed, resource)) {
                reachFeature(state, SCENE_REMOVAL.nodeFeature, call.node);
                const lights = ownContainerLights(state, resource, atRunTime);
                if (scene?.kind === "scene" && lights)
                    for (const light of lights)
                        state.sceneManifest.removeSceneLight(
                            scene.value,
                            light.value,
                        );
                else if (ownContainersHoldLights(state))
                    state.sceneManifest.addDynamicSceneLight();
                return undefined;
            }
            const type =
                removed && state.checker.getNonNullableType(removed.type);
            const kinds = type ? unionMembers(type).map(pinnedHandleKind) : [];
            if (kinds.length > 0 && kinds.every((kind) => kind === "mesh"))
                return undefined;
            // An entity its type does not name is told apart by the run,
            // which may find any (`bbl::ir::SceneEntity`).
            if (type && engineHandleKind(type) === undefined)
                reachFeature(state, SCENE_REMOVAL.nodeFeature, call.node);
            const only = kinds.length === 1 ? kinds[0] : undefined;
            if (resource?.kind === "camera" || only === "camera") {
                storeSceneCamera(
                    state,
                    scene,
                    undefined,
                    atRunTime || resource === undefined,
                    call.node,
                );
                return undefined;
            }
            // An entity only the run knows, of the kinds its type names; a
            // light's slot in the scene's topology is run order's.
            if (
                resource === undefined &&
                kinds.length > 0 &&
                kinds.every(
                    (kind) =>
                        kind === "mesh" ||
                        kind === "camera" ||
                        (kind !== undefined &&
                            (
                                SCENE_REMOVAL.nodeKinds as readonly string[]
                            ).includes(kind)),
                )
            ) {
                reachFeature(state, SCENE_REMOVAL.nodeFeature, call.node);
                if (kinds.includes("camera"))
                    storeSceneCamera(state, scene, undefined, true, call.node);
                return undefined;
            }
            if (resource?.kind === "light") {
                if (scene?.kind !== "scene")
                    return refuse(
                        call.node,
                        "A light removed from a scene the engine reach does not know.",
                    );
                state.sceneManifest.removeSceneLight(
                    scene.value,
                    resource.value,
                );
            } else if (
                resource?.kind === "asset" ||
                resource?.kind === "node-clone"
            )
                reachFeature(state, SCENE_REMOVAL.nodeFeature, call.node);
            else if (
                resource?.kind !== "mesh" &&
                resource?.kind !== "runtime-mesh"
            )
                return refuse(
                    call.node,
                    "removeFromScene takes a mesh, a light, a camera, a node or a container here: another entity, a shadow generator alone or one the engine reach does not know, is not reached yet.",
                );
            return undefined;
        }
        default:
            return undefined;
    }
}
