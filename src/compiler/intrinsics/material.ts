import { ENGINE_OPERATIONS } from "../../engine-operations.js";
import { texture2DFromRecord } from "../data-sinks/resources.js";
import { creationSideTables } from "../shader-side-tables.js";
import { isPbrMaterialValue } from "../values/model.js";
import {
    compileCreateExternalTexture,
    compileIsExternalTextureReady,
    compileSetShaderExternalTexture,
} from "./external-texture.js";
import {
    EmissionMap,
    EmissionWeakMap,
    writable,
} from "../emission-transaction.js";
import { sharedPinnedContext } from "../../lowering/context.js";
import { lowerMaterialPredicate } from "../../lowering/material-predicate.js";
import { lowerMaterialTracking } from "../../lowering/material-tracking.js";
import { lowerShaderPipelinePreparation } from "../../lowering/shader-pipeline-preparation.js";
import { shaderMatrixWriteProvenance } from "../../lowering/shader-matrix-write.js";
import {
    compileCreateStorageBuffer,
    type StorageBufferIntrinsicContext,
} from "./storage-buffer.js";
import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { argumentAt, unwrapExpression } from "../syntax.js";
import {
    doubleLiteral,
    float32Literal,
    floatLiteral,
} from "../../cpp-literals.js";
import {
    compileLocalCubemapIntrinsic,
    type LocalCubemapIntrinsicContext,
} from "./local-cubemap.js";
import { commonResourceValue, isStringValue, type Value } from "../types.js";
import {
    emitMaterialPluginResources,
    foldMaterialPluginList,
    type MaterialPluginResourceContext,
} from "../material-plugin.js";
import type { IntrinsicCallContext } from "./context.js";
import { enclosingLoopControl } from "../loop-control.js";
import { requiredStaticColor3, staticColor3Value } from "./material-options.js";
import { isToneMappingExport } from "../../pinned-tone-mapping.js";
import { linearDepthDefaultPlanes } from "../linear-depth-material.js";
import {
    compileBlockLoader,
    type NodeMaterialContext,
} from "../node-material.js";
import { isTypedArrayType, type DataType } from "../data-types.js";
import {
    compileOptionalStaticBoolean,
    conditionalOptionObjects,
    compileStaticNumber,
    staticNumberValue,
    validateObjectProperties,
    type ObjectValidationContext,
    type PositiveIntegerContext,
} from "../option-helpers.js";
import type {
    SceneMeshNamePredicate,
    ScenePbrLightmapManifest,
} from "../types.js";
import { recordAt } from "../record-access.js";
import { compileSetParallaxOcclusion } from "./material-parallax.js";
import {
    isStoredTextureHandle,
    setPbrTextureCpp,
    storedTextureCpp,
    type PbrTextureSlot,
} from "../pbr-texture-slots.js";
import { shaderUniformSlots } from "../../shader-material-programs.js";
import { shadowCasterMaterialWrite } from "../shadow-caster-material.js";
import { knownCondition, shaderVariantFacts } from "../values/model.js";
import { namedMember } from "../symbols.js";
import type { CompiledShaderMaterialOptions } from "../shader-material.js";
import {
    compileDerivedShaderMaterial,
    derivedRecipeSpread,
    optionsBinding,
    type ShaderDerivationContext,
} from "../shader-derivations.js";
import { compileCreateMaterialView } from "../shader-material-views.js";

export interface MaterialIntrinsicContext
    extends
        IntrinsicCallContext,
        StorageBufferIntrinsicContext,
        NodeMaterialContext,
        LocalCubemapIntrinsicContext,
        ObjectValidationContext,
        PositiveIntegerContext,
        MaterialPluginResourceContext,
        ShaderDerivationContext,
        Pick<
            LoweringServices,
            | "engineLifecycle"
            | "hasRegisteredScene"
            | "sceneManifest"
            | "assetRegistry"
            | "pbrLightmapEnabled"
            | "boundPixelsTextures"
            | "expectSameEngine"
            | "requireDefaultEngine"
            | "reachShaderCreations"
            | "requireEngine"
            | "compileNumber"
            | "compileBoolean"
            | "evaluator"
            | "compileColor3"
            | "captureNativeExpression"
            | "compileStringLiteral"
            | "propertyAccess"
            | "intrinsicOptions"
            | "allocateTemporaryCppName"
            | "emit"
            | "emitDiscardedValue"
            | "isRuntimeResourceConstruction"
            | "isRuntimeCallback"
            | "expectObjectLiteral"
            | "objectProperty"
            | "cppString"
            | "fail"
            | "bindings"
            | "nativeEmission"
            | "unwrap"
            | "evaluationOrder"
            | "conditions"
            | "captureEmittedLines"
            | "enterRuntimeControlFlow"
            | "leaveRuntimeControlFlow"
        > {}

function compileStorageBufferData(
    context: MaterialIntrinsicContext,
    expression: ts.Expression,
    intrinsic: "createStorageBuffer" | "updateStorageBuffer",
) {
    const data = context.compileValue(expression);
    if (
        data.kind !== "data" ||
        (!isTypedArrayType(data.dataType) &&
            data.dataType?.kind !== "dataview" &&
            data.dataType?.kind !== "bufferview")
    ) {
        context.fail(expression, `${intrinsic} requires an ArrayBufferView.`);
    }
    return data;
}

/**
 * The mesh-name test a scene's own walk wrote, as the closed predicate
 * generation can evaluate against a document.
 *
 * Nothing here interprets a name: the grammar is equality, `startsWith`
 * and the three boolean operators, which is what the reached filter is
 * written in, and every other shape refuses naming itself. That is the
 * point — the selection decides which materials compose the lightmap arm,
 * and a filter this cannot represent has to fail rather than be
 * approximated into stamping the wrong set.
 */
function compileMeshNamePredicate(
    context: MaterialIntrinsicContext,
    binding: string,
    expression: ts.Expression,
): SceneMeshNamePredicate {
    const resolved = context.resolveStaticExpression(expression);
    const node = unwrapExpression(resolved);
    if (node !== resolved) {
        return compileMeshNamePredicate(context, binding, node);
    }
    if (
        ts.isPrefixUnaryExpression(node) &&
        node.operator === ts.SyntaxKind.ExclamationToken
    ) {
        return {
            kind: "not",
            operand: compileMeshNamePredicate(context, binding, node.operand),
        };
    }
    // `<binding>.name`, the only value the grammar reads.
    const readsName = (candidate: ts.Expression): boolean => {
        const inner = context.resolveStaticExpression(candidate);
        return (
            ts.isPropertyAccessExpression(inner) &&
            inner.name.text === "name" &&
            ts.isIdentifier(inner.expression) &&
            inner.expression.text === binding
        );
    };
    const literal = (candidate: ts.Expression): string | undefined => {
        const inner = context.resolveStaticExpression(candidate);
        return ts.isStringLiteralLike(inner) ? inner.text : undefined;
    };
    if (ts.isBinaryExpression(node)) {
        const operator = node.operatorToken.kind;
        if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
            return {
                kind: "and",
                operands: [
                    compileMeshNamePredicate(context, binding, node.left),
                    compileMeshNamePredicate(context, binding, node.right),
                ],
            };
        }
        if (operator === ts.SyntaxKind.BarBarToken) {
            return {
                kind: "or",
                operands: [
                    compileMeshNamePredicate(context, binding, node.left),
                    compileMeshNamePredicate(context, binding, node.right),
                ],
            };
        }
        if (
            operator === ts.SyntaxKind.EqualsEqualsEqualsToken ||
            operator === ts.SyntaxKind.ExclamationEqualsEqualsToken
        ) {
            const value = readsName(node.left)
                ? literal(node.right)
                : readsName(node.right)
                  ? literal(node.left)
                  : undefined;
            if (value !== undefined) {
                const equals: SceneMeshNamePredicate = {
                    kind: "equals",
                    value,
                };
                return operator === ts.SyntaxKind.EqualsEqualsEqualsToken
                    ? equals
                    : { kind: "not", operand: equals };
            }
        }
    }
    const startsWith = ts.isCallExpression(node)
        ? namedMember(context.checker, node.expression)
        : undefined;
    if (
        ts.isCallExpression(node) &&
        startsWith?.name === "startsWith" &&
        node.arguments.length === 1 &&
        readsName(startsWith.expression)
    ) {
        const value = literal(argumentAt(node, 0));
        if (value !== undefined) return { kind: "startsWith", value };
    }
    context.fail(
        expression,
        "A lightmap walk's mesh filter is folded into a compile-time " +
            "material selection, so it is read in a closed grammar: " +
            '`mesh.name === "..."`, `mesh.name.startsWith("...")`, and ' +
            "`!`/`&&`/`||` over those. This test is outside it, and " +
            "approximating it would stamp the wrong materials.",
    );
}

/**
 * The statements a folded walk's body may hold after its filter.
 *
 * The filter is the only selector the fold represents, so a second one —
 * a `continue` further down, a `break`, an early `return` — would make the
 * runtime loop visit a set the fold cannot see. Each refuses by name.
 */
function assertNoSecondSelector(
    context: MaterialIntrinsicContext,
    statement: ts.Statement,
): void {
    // One traversal with the container walk's own guard: it stops at a
    // nested loop, at a function-like and — for an unqualified `break` — at
    // a nested `switch`, so a loop or switch inside the body is not
    // mistaken for a second exit from this one.
    const second = enclosingLoopControl(statement, { returns: true });
    if (second) {
        context.fail(
            second,
            "A lightmap walk's body selects with its leading mesh-name " +
                "filter alone: generation folds that filter into the " +
                "materials it composes, and a second exit would leave " +
                "the run-time loop visiting a different set.",
        );
    }
}

/**
 * The walk a `setPbrLightmap` on a LOADED material sits inside, folded.
 *
 * A loaded material has no scene-side record a setter could name, so the
 * only compile-time identity is the document its container composes — the
 * same position `setPbrUnlit` is in. What differs is the selection: this
 * walk stamps by mesh name, and PBR composition is settled per material at
 * generation, so the filter has to reach generation with it. Hence the
 * licence is minted by the loop itself: `for (const m of scene.meshes)`
 * demonstrably visits every renderable in the scene, and its own leading
 * filter is what narrows that to the materials this returns.
 */
function foldedLightmapMeshWalk(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): SceneMeshNamePredicate {
    let node: ts.Node = call;
    while (node.parent && !ts.isForOfStatement(node.parent)) {
        node = node.parent;
        // A function boundary ends the climb: a `setPbrLightmap` factored
        // into a helper is not lexically inside the walk, so the walk's
        // own proof does not reach it.
        if (ts.isFunctionLike(node)) break;
    }
    const walk = node.parent;
    if (!walk || !ts.isForOfStatement(walk)) {
        context.fail(
            call,
            "setPbrLightmap on a loaded material is lowered only inside a " +
                "`for (const mesh of scene.meshes)` walk: a loaded material " +
                "has no compile-time identity of its own, and the walk is " +
                "the proof that the materials generation stamps are the " +
                "ones the run-time loop reaches.",
        );
    }
    const subject = walk.expression;
    if (
        !ts.isPropertyAccessExpression(subject) ||
        subject.name.text !== "meshes" ||
        !ts.isIdentifier(subject.expression) ||
        context.bindings.lookupOptional(subject.expression)?.kind !== "scene"
    ) {
        context.fail(
            walk.expression,
            "A lightmap walk iterates `scene.meshes`, which is what reaches " +
                "every renderable the scene holds; another collection " +
                "carries no such proof.",
        );
    }
    const declarations = ts.isVariableDeclarationList(walk.initializer)
        ? walk.initializer.declarations
        : [];
    const binding =
        declarations.length === 1 && ts.isIdentifier(declarations[0]!.name)
            ? declarations[0]!.name.text
            : undefined;
    if (binding === undefined) {
        context.fail(
            walk.initializer,
            "A lightmap walk binds each mesh to one identifier.",
        );
    }
    const statements = ts.isBlock(walk.statement)
        ? [...walk.statement.statements]
        : [walk.statement];
    // The filter: a leading `if (<test>) continue;` and nothing else that
    // decides membership. A walk without one stamps every renderable,
    // which is the same shape `setPbrUnlit` over a container takes.
    const head = statements[0];
    const guard =
        head !== undefined && ts.isIfStatement(head) && !head.elseStatement
            ? head
            : undefined;
    const thenBody =
        guard === undefined
            ? []
            : ts.isBlock(guard.thenStatement)
              ? [...guard.thenStatement.statements]
              : [guard.thenStatement];
    const filter =
        thenBody.length === 1 && ts.isContinueStatement(thenBody[0]!)
            ? guard
            : undefined;
    for (const statement of statements.slice(filter ? 1 : 0)) {
        assertNoSecondSelector(context, statement);
    }
    if (!filter) return { kind: "always" };
    return {
        kind: "not",
        operand: compileMeshNamePredicate(context, binding, filter.expression),
    };
}

/**
 * Shared lowering for setShaderUniform/setShaderFloat/setShaderVector3:
 * the uniform name resolves through the variant's reflected value layout
 * at compile time and the write emits the generic offset setter.
 */
function compileShaderUniformWrite(
    context: MaterialIntrinsicContext,
    material: Value,
    call: ts.CallExpression,
    expectedCounts: number[],
    compiledName?: string,
): Value {
    if (!material.shaderVariant) {
        const target = context.bindings.pinValueToTemporary(
            material,
            "uniform_material",
            call,
        );
        const name = context.bindings.pinValueToTemporary(
            context.compileValue(argumentAt(call, 1)),
            "uniform_name",
            call,
        );
        return compileDynamicShaderUniformWrite(context, call, target, name);
    }
    const uniform = context.intrinsicOptions.resolveShaderUniform(
        material,
        argumentAt(call, 1),
        expectedCounts,
        compiledName,
    );
    const { offset } = uniform;
    const components = context.intrinsicOptions.compileShaderUniformComponents(
        argumentAt(call, 2),
        uniform,
        "setUniformValue",
    );
    const engine = context.requireEngine(material, call);
    if (components.length > 4) {
        const target =
            material.sceneMaterialSlot === undefined
                ? material.cpp
                : `${engine}.scene_material_slots[${material.sceneMaterialSlot}u]`;
        const guard =
            material.sceneMaterialSlot === undefined
                ? ""
                : `if (${material.sceneMaterialSlot}u >= ${engine}.scene_material_slots.size() || ${target}.value == bbl::invalid_handle) return; `;
        return {
            kind: "void",
            cpp: `([&]() { const std::array<float, ${components.length}> values{${components.join(", ")}}; ${guard}bbl::set_shader_uniform_values(${engine}, ${target}, ${offset}u, ${components.length}u, values.data()); }())`,
        };
    }
    if (material.sceneMaterialSlot !== undefined) {
        return {
            kind: "void",
            cpp:
                `bbl::set_scene_shader_uniform_value(` +
                `${engine}, ${material.sceneMaterialSlot}u, ${offset}u, ` +
                `${components.join(", ")})`,
        };
    }
    return {
        kind: "void",
        cpp:
            `bbl::set_shader_uniform_value(` +
            `${engine}, ${material.cpp}, ${offset}u, ` +
            `${components.join(", ")})`,
    };
}

function compileGetShaderUniform(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 2);
    const argument = argumentAt(call, 0);
    const material = context.bindings.pinValueToTemporary(
        context.compileValue(argument),
        "uniform_material",
        argument,
    );
    context.expectKind(material, "material", argument);
    const name = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 1)),
        "uniform_name",
        call,
    );
    if (!isStringValue(name))
        context.fail(
            argumentAt(call, 1),
            "Shader uniform names require a string.",
        );
    context.reachFeature("material:shader", call);
    const cpp = `bbl::get_shader_uniform(${context.requireEngine(material, call)}, ${material.cpp}, ${name.cpp})`;
    if (material.shaderVariant && name.staticString !== undefined) {
        const program = context.sceneManifest.reachedShaderProgram(
            material.shaderVariant,
            call,
        );
        const slot = shaderUniformSlots(program.uniforms).find(
            (slot) => slot.name === name.staticString,
        );
        if (slot)
            return slot.count === 1
                ? { kind: "number", cpp: `std::get<double>(${cpp})` }
                : {
                      kind: "data",
                      cpp: `std::get<bbl::js::F32Array>(${cpp})`,
                      dataType: { kind: "f32array" },
                  };
    }
    return {
        kind: "data",
        cpp,
        dataType: {
            kind: "union",
            members: [{ kind: "number" }, { kind: "f32array" }],
        },
    };
}

/** The pin's per-scene before-render range upload over one shader material's slots. */
function compileEnableShaderUniformRangeUpdates(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 2);
    const scene = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 0)),
        "range_scene",
        argumentAt(call, 0),
    );
    context.expectKind(scene, "scene", argumentAt(call, 0));
    const material = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 1)),
        "range_material",
        argumentAt(call, 1),
    );
    context.expectKind(material, "material", argumentAt(call, 1));
    context.reachFeature("material:shader", call);
    context.reachFeature("material:shader-uniform-ranges", call);
    return {
        kind: "void",
        cpp: `bbl::enable_shader_uniform_range_updates(${context.requireEngine(material, call)}, ${scene.cpp}, ${material.cpp})`,
    };
}

/** Runtime selector names use the pin's map lookup and existing number/array union storage. */
function compileDynamicShaderUniformWrite(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    material: Value,
    name: Value,
): Value {
    if (!isStringValue(name))
        context.fail(
            argumentAt(call, 1),
            "Shader uniform names require a string.",
        );
    const input = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 2)),
        "uniform_input",
        call,
    );
    const numeric = (type: NonNullable<Value["dataType"]>): boolean =>
        type.kind === "number" ||
        type.kind === "tuple" ||
        isTypedArrayType(type) ||
        (type.kind === "vector" && type.element.kind === "number") ||
        (type.kind === "union" && type.members.every(numeric));
    const number: DataType = { kind: "number" };
    // A literal's lanes are each read as the number sink reads one, a
    // parsed member's included.
    const tuple = input.kind === "tuple" ? input.tupleElements : undefined;
    // A value the source types as a number or number array (a parsed
    // member) is stored as that sink reads it.
    const declaredNumeric = (): DataType => {
        const declared = context.dataLowerer.dataTypeAt(argumentAt(call, 2));
        return declared &&
            (declared.kind === "number" ||
                (declared.kind === "vector" &&
                    declared.element.kind === "number"))
            ? declared
            : context.fail(
                  argumentAt(call, 2),
                  "Dynamic shader uniform values require a number or numeric array.",
              );
    };
    const converted =
        input.kind === "number" ||
        tuple ||
        (input.kind === "data" && input.dataType && numeric(input.dataType))
            ? undefined
            : context.dataLowerer.compileKnownValueForSink(
                  input,
                  declaredNumeric(),
                  argumentAt(call, 2),
              );
    context.reachFeature("material:shader", call);
    const value = tuple
        ? `std::array<double, ${tuple.length}>{${tuple
              .map((element) =>
                  element.kind === "number"
                      ? element.cpp
                      : context.dataLowerer.compileKnownValueForSink(
                            element,
                            number,
                            argumentAt(call, 2),
                        ),
              )
              .join(", ")}}`
        : (converted ?? input.cpp);
    return {
        kind: "void",
        cpp: `bbl::set_shader_uniform(${context.requireEngine(material, call)}, ${material.cpp}, ${name.cpp}, ${value})`,
    };
}

const materialPredicates = new EmissionWeakMap<object, Map<string, string>>();

function compileMaterialPredicate(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    api: "isShaderMaterial" | "isStandardMaterial",
): Value {
    context.expectArgumentCount(call, 1, 1);
    const argument = argumentAt(call, 0);
    const material = context.bindings.pinValueToTemporary(
        context.compileValue(argument),
        "material_predicate",
        argument,
    );
    context.expectKind(material, "material", argument);
    let functions = materialPredicates.get(context);
    if (!functions) {
        functions = new EmissionMap();
        materialPredicates.set(context, functions);
    }
    let name = functions.get(api);
    if (!name) {
        name = context.allocateTemporaryCppName("material_predicate");
        const lowered = lowerMaterialPredicate(
            sharedPinnedContext(),
            api,
            name,
        );
        context.nativeEmission.registerNativeFunction(
            lowered.prototype,
            lowered.lines,
        );
        functions.set(api, name);
    }
    return {
        kind: "boolean",
        cpp: `bblscene::${name}(${context.requireEngine(material, call)}, ${material.cpp})`,
    };
}

/**
 * A pinned tone-mapping record a scene imports by name.
 *
 * Upstream models a tone mapping as a value -- `{ id, helpersWGSL, callWGSL }`
 * -- and `pbr-renderable.ts` composes whichever record the scene assigned, so
 * what the identifier carries here is the export's own name. Generation reads
 * that export's WGSL out of the module that owns it; nothing about the curve
 * reaches run time, which is why the value has no native expression.
 */
export function compileMaterialConstant(
    importedName: string,
): Value | undefined {
    if (!isToneMappingExport(importedName)) return undefined;
    return { kind: "tone-mapping", cpp: "", staticString: importedName };
}

export function compileMaterialIntrinsic(
    context: MaterialIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    const localCubemap = compileLocalCubemapIntrinsic(
        context,
        importedName,
        call,
    );
    if (localCubemap) return localCubemap;
    return materialIntrinsicHandlers.get(importedName)?.(context, call);
}

function compileIsPbrMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const isPbr = isPbrMaterialValue(material);
    if (!isPbr && !material.standardMaterial) {
        context.fail(
            argumentAt(call, 0),
            "isPbrMaterial requires a material whose family is known at generation.",
        );
    }
    return {
        kind: "boolean",
        cpp: isPbr ? "true" : "false",
        staticBoolean: isPbr,
    };
}

function compileCreateSolidTexture2D(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 4, 5);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const channels = call.arguments
        .slice(1)
        .map((argument) => context.compileNumber(argument, "float"));
    if (channels.length === 3) {
        channels.push("1.0f");
    }
    context.reachFeature("texture:file", call);
    return {
        kind: "texture",
        textureStorage: "solid",
        cpp:
            `bbl::create_solid_texture(` +
            `${engine.cpp}, ${channels.join(", ")})`,
        engineCpp: engine.engineCpp ?? engine.cpp,
    };
}

function compileCreatePbrMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 0, 1);
    const engine = context.requireDefaultEngine(call);
    // Babylon Lite's PbrMaterialProps has neither field: the pin's
    // createPbrMaterial spreads its props, and refraction lives on
    // `_transmissive`/`_subsurface`, which only `setPbrTransmission` writes
    // -- the call that also registers the scene transmission hook. Neither
    // option reaches anything upstream, so neither may reach it here.
    const props = call.arguments[0]
        ? context.expectObjectLiteral(call.arguments[0])
        : ts.factory.createObjectLiteralExpression();
    for (const name of ["transmissive", "subsurface"] as const) {
        const option = context.objectProperty(props, name);
        if (option) {
            context.fail(
                option,
                `createPbrMaterial takes no '${name}' option: Babylon Lite ` +
                    "writes refraction only through setPbrTransmission, " +
                    "which is not lowered, and subsurface state through " +
                    "setPbrSubsurface.",
            );
        }
    }
    const {
        baseColor,
        baseColorFactor,
        hasBaseColorTexture,
        sourceBaseColorFactor,
        orm,
        normal,
        metallicFactor,
        roughnessFactor,
        directIntensity,
        environmentIntensity,
        environmentIntensityProperty,
        alpha,
        alphaBlend,
        reflectance,
        unlit,
        doubleSided,
        doubleSidedProperty,
        enableSpecularAA,
        skyboxMode,
        transmission,
        indexOfRefraction,
        thickness,
        useThicknessAsDepth,
        hasVolume,
        attenuationColor,
        attenuationDistance,
        occlusionStrength,
        metallicF0Factor,
        usePhysicalLightFalloff,
        scenePbrMaterialIndex,
        plugins,
    } = context.intrinsicOptions.compilePbrMaterialOptions(props);
    context.expectSameEngine(baseColor, orm, call);
    if (normal) context.expectSameEngine(baseColor, normal.texture, call);
    context.reachFeature("material:pbr", call);
    context.reachFeature("renderer:scene", call);
    // A solid texel is a creation option; any other texture attaches after
    // creation through its slot, whatever its storage, and the creation
    // takes the neutral white fallback the pinned fragment samples without
    // one. The normal slot has no creation fallback: an absent texture
    // composes no normal-map arm.
    const attached = (texture: Value, property: string): string | undefined =>
        texture.textureStorage === "solid" && !isStoredTextureHandle(texture)
            ? undefined
            : storedTextureCpp(context, texture, call, property);
    const slotTextures: [PbrTextureSlot, string | undefined][] = [
        ["base_color", attached(baseColor, "baseColorTexture")],
        ["orm", attached(orm, "ormTexture")],
        [
            "normal",
            normal &&
                storedTextureCpp(
                    context,
                    normal.texture,
                    call,
                    "normalTexture",
                ),
        ],
    ];
    const white = "bbl::SolidTexture{bbl::Color4{1.0f, 1.0f, 1.0f, 1.0f}}";
    const baseColorCpp = slotTextures[0]![1] ? white : baseColor.cpp;
    const ormCpp = slotTextures[1]![1] ? white : orm.cpp;
    // Designated rather than positional: the option list is long
    // enough that a member emitted at the wrong index would compile
    // and shade wrong, which is the hazard `CompiledPbrMaterialOptions`
    // stopped being a tuple to avoid. C++20 requires them in
    // declaration order, so a reordered `PbrMaterialOptions` is a
    // compile error here rather than a silent remap.
    const creation =
        `bbl::create_pbr_material(${engine}, ` +
        `bbl::PbrMaterialOptions{` +
        `.base_color = ${baseColorCpp}, ` +
        `.base_color_factor = ${baseColorFactor}, ` +
        `.has_base_color_texture = ${hasBaseColorTexture}, ` +
        `.source_base_color_factor = ${sourceBaseColorFactor}, ` +
        `.orm = ${ormCpp}, ` +
        `.metallic_factor = ${metallicFactor}, ` +
        `.roughness_factor = ${roughnessFactor}, ` +
        `.direct_intensity = ${directIntensity}, ` +
        `.environment_intensity = ${environmentIntensity}, ` +
        `.alpha = ${alpha}, ` +
        `.alpha_blend = ${alphaBlend}, ` +
        `.reflectance = ${reflectance}, ` +
        `.unlit = ${unlit}, ` +
        `.double_sided = ${doubleSided}, ` +
        (doubleSidedProperty === undefined
            ? ""
            : `.source_double_sided = ${doubleSidedProperty}, `) +
        `.specular_aa = ${enableSpecularAA}, ` +
        `.skybox_mode = ${skyboxMode}, ` +
        `.transmission_factor = ${transmission}, ` +
        `.index_of_refraction = ${indexOfRefraction}, ` +
        `.thickness = ${thickness}, ` +
        `.use_thickness_as_depth = ${useThicknessAsDepth}, ` +
        `.has_volume = ${hasVolume}, ` +
        `.attenuation_color = ${attenuationColor}, ` +
        `.attenuation_distance = ${attenuationDistance}, ` +
        `.occlusion_strength = ${occlusionStrength}, ` +
        `.metallic_f0_factor = ${metallicF0Factor}, ` +
        `.use_physical_light_falloff = ` +
        `${usePhysicalLightFalloff}, ` +
        `.composition_profile = ${scenePbrMaterialIndex}u})`;
    if (
        slotTextures.some(([, texture]) => texture) ||
        plugins ||
        environmentIntensityProperty !== undefined
    ) {
        const temporary = context.allocateTemporaryCppName("material");
        context.emit({
            kind: "declaration",
            type: "auto",
            name: temporary,
            initializer: creation,
        });
        if (environmentIntensityProperty !== undefined)
            context.emit({
                kind: "expression",
                code: `${recordAt(`${engine}.materials`, temporary)}.source_environment_intensity = ${environmentIntensityProperty};`,
            });
        for (const [slot, texture] of slotTextures) {
            if (!texture) continue;
            context.emit({
                kind: "expression",
                code: setPbrTextureCpp(engine, temporary, slot, texture),
            });
        }
        // The pin's UBO writer reads the scale for the normal-map arm.
        if (normal) {
            context.emit({
                kind: "expression",
                code: `${recordAt(`${engine}.materials`, temporary)}.normal_texture_scale = ${normal.scale};`,
            });
        }
        if (plugins) {
            const folded = foldMaterialPluginList(context, plugins, "pbr");
            context.sceneManifest.recordScenePbrPlugins(
                folded.manifests,
                scenePbrMaterialIndex,
            );
            emitMaterialPluginResources(
                context,
                {
                    kind: "material",
                    cpp: temporary,
                    engineCpp: engine,
                    scenePbrMaterialIndex,
                },
                plugins,
                folded,
                context.sceneManifest.pbrPluginSignature(folded.manifests),
            );
        }
        return {
            kind: "material",
            cpp: temporary,
            engineCpp: engine,
            scenePbrMaterialIndex,
        };
    }
    return {
        kind: "material",
        cpp: creation,
        engineCpp: engine,
        scenePbrMaterialIndex,
    };
}

function compileEnableSceneTransmission(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const scene = context.compileValue(argumentAt(call, 0));
    const engine = context.compileValue(argumentAt(call, 1));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 1));
    context.expectSameEngine(scene, engine, call);
    context.reachFeature("renderer:scene", call);
    context.reachFeature("renderer:transmission", call);
    context.reachFeature("material:pbr-linear-image-processing", call);
    return {
        kind: "void",
        cpp: `bbl::enable_scene_transmission(${scene.cpp})`,
    };
}

function compileCreateGridMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The pin's grid is a ShaderMaterial its factory builds from the
    // options; generation runs that factory, and the material it built
    // draws through the shader-material family like any other.
    const materialSlot = context.sceneManifest.recordSceneMaterialSlot();
    const runtimeProfile = context.isRuntimeResourceConstruction();
    context.expectArgumentCount(call, 0, 1);
    const engine = context.requireDefaultEngine(call);
    const grid = context.intrinsicOptions.reachGridMaterial(
        call,
        call.arguments[0],
    );
    context.reachFeature("material:shader", call);
    context.reachFeature("renderer:scene", call);
    const creation = `bbl::create_shader_material(${engine}, ${grid.id}u)`;
    const material = context.allocateTemporaryCppName("grid_material");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: material,
        initializer: runtimeProfile
            ? creation
            : `bbl::remember_scene_material(${engine}, ${materialSlot}u, ${creation})`,
    });
    // Each typed uniform carries the value the factory computed and the
    // material normalized to float32.
    for (const uniform of grid.uniforms) {
        context.emit({
            kind: "expression",
            code:
                `bbl::set_shader_uniform_value(${engine}, ${material}, ` +
                `${uniform.offset}u, ${uniform.values.map(float32Literal).join(", ")});`,
        });
    }
    return {
        kind: "material",
        cpp: material,
        engineCpp: engine,
        shaderVariant: grid.name,
        sceneShaderVariant: grid.name,
        ...(runtimeProfile ? {} : { sceneMaterialSlot: materialSlot }),
    };
}

function compileCreateNoColorMaterialView(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    importedName:
        | "createStandardNoColorMaterialView"
        | "createPbrNoColorMaterialView"
        | "createShaderNoColorMaterialView",
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const source = context.compileValue(argumentAt(call, 0));
    context.expectKind(source, "material", argumentAt(call, 0));
    const engineCpp = context.requireEngine(source, call);
    context.reachFeature("material:no-color-view", call);
    context.reachFeature("renderer:scene", call);
    if (importedName === "createShaderNoColorMaterialView") {
        context.reachFeature("material:shader", call);
        context.sceneManifest.recordSceneMaterialSlot();
        return {
            kind: "material",
            cpp: `bbl::create_shader_no_color_material_view(${engineCpp}, ${source.cpp})`,
            engineCpp,
            ...(source.shaderVariant
                ? { shaderVariant: source.shaderVariant }
                : {}),
            ...(source.sceneShaderVariant
                ? { sceneShaderVariant: source.sceneShaderVariant }
                : {}),
        };
    }
    if (importedName === "createStandardNoColorMaterialView") {
        context.sceneManifest.recordSceneMaterialSlot();
        return {
            kind: "material",
            cpp: `bbl::create_standard_no_color_material_view(${engineCpp}, ${source.cpp})`,
            engineCpp,
        };
    }
    return {
        kind: "material",
        cpp: `bbl::create_pbr_no_color_material_view(${engineCpp}, ${source.cpp})`,
        engineCpp,
        scenePbrMaterialIndex: context.sceneManifest.recordScenePbrNoColorView(
            scenePbrMaterialAt(context, call, source),
        ),
    };
}

/**
 * The scene-code PBR material record `material` stands for, which a setter
 * stamps: a value createPbrMaterial produced, or one a mesh's material was
 * assigned to. Any other material -- of another family, or one that reached
 * the call through storage -- refuses at `call`.
 */
function scenePbrMaterialAt(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    material: Value,
): number {
    const index = material.scenePbrMaterialIndex;
    if (index === undefined)
        context.fail(
            call,
            `${call.expression.getText()} names no scene-code PBR material; only a value ` +
                "createPbrMaterial produced, or a mesh one was assigned " +
                "to, resolves which record to stamp.",
        );
    return index;
}

function compileSetStandardLightmapTexture(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    if (
        context.hasRegisteredScene() ||
        context.engineLifecycle.engineHasStarted()
    )
        context.fail(
            call,
            "Standard lightmap texture binding requires setup before scene registration.",
        );
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const texture = context.compileValue(argumentAt(call, 1));
    const empty = texture.kind === "json-null";
    if (!empty) {
        context.expectKind(texture, "texture", argumentAt(call, 1));
        if (!texture.textureFile)
            context.fail(
                argumentAt(call, 1),
                "Standard lightmaps require a loaded file texture or null.",
            );
        context.expectSameEngine(material, texture, call);
        context.boundPixelsTextures.add(texture.cpp);
    }
    context.reachFeature("material:standard-lightmap", call);
    return {
        kind: "void",
        cpp: `bbl::set_standard_lightmap_texture(${context.requireEngine(material, call)}, ${material.cpp}, ${empty ? "bbl::FileTexture{}" : texture.cpp})`,
    };
}

function compileSetStandardBumpTexture(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const texture = context.compileValue(argumentAt(call, 1));
    const empty = texture.kind === "json-null";
    if (!empty && texture.kind === "texture")
        context.expectSameEngine(material, texture, call);
    // Standard composition reads the texture presence from the material.
    if (material.standardMaterialInput && !empty)
        writable(material.standardMaterialInput).bumpTexture = {};
    context.reachFeature("material:standard-bump", call);
    return {
        kind: "void",
        cpp: `bbl::set_standard_bump_texture(${context.requireEngine(material, call)}, ${material.cpp}, ${empty ? "bbl::StoredTexture{}" : storedTextureCpp(context, texture, argumentAt(call, 1), "setStandardBumpTexture")})`,
    };
}

function compileSetStandardEmissiveTexture(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // 1.23 moved the optional Standard textures behind per-texture
    // setters so a scene bundles only the fragments it uses; the
    // record write is what the assignment did, and registering the
    // extension is generation's own (`pinned-standard-variants.ts`
    // registers all eight before composing anything).
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const texture = context.compileValue(argumentAt(call, 1));
    context.expectSameEngine(material, texture, call);
    // The slot takes either source the pin's one Texture2D can be.
    // Which arm the composed variant takes follows from that: only
    // a render target carries `_sampleType === "depth"`, which is
    // what selects the extension's unfilterable-float binding.
    if (texture.kind === "texture" && texture.textureFile) {
        context.reachFeature("material:standard-emissive-file-texture", call);
        return {
            kind: "void",
            cpp:
                `bbl::set_standard_emissive_file_texture(` +
                `${context.requireEngine(material, call)}, ` +
                `${material.cpp}, ${texture.cpp})`,
        };
    }
    context.expectKind(texture, "render-texture", argumentAt(call, 1));
    context.reachFeature("material:standard-emissive-render-texture", call);
    return {
        kind: "void",
        cpp:
            `bbl::set_standard_emissive_texture(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${texture.cpp})`,
    };
}

function compileMarkMaterialUboDirty(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const engine = context.requireEngine(material, call);
    // Defined beside the material views (`material_views.cpp`).
    context.reachFeature("material:ubo-dirty", call);
    for (const [field, value] of material.materialUboArrayFields ?? []) {
        context.emit({
            kind: "expression",
            code: `${recordAt(`${engine}.materials`, material.cpp)}.${field} = ${value.cpp};`,
        });
    }
    return {
        kind: "void",
        cpp: `bbl::mark_material_ubo_dirty(` + `${engine}, ${material.cpp})`,
    };
}

function compileReleaseMaterialViewGpu(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const view = context.compileValue(argumentAt(call, 1));
    context.expectKind(view, "material", argumentAt(call, 1));
    context.expectSameEngine(engine, view, call);
    // Defined beside the material views (`material_views.cpp`).
    context.reachFeature("material:view-gpu-release", call);
    return {
        kind: "void",
        cpp: `bbl::release_material_view_gpu(${context.requireEngine(view, call)}, ${view.cpp})`,
    };
}

function compileCreateShaderMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    let leaves = 0;
    const compile = (options: ts.ObjectLiteralExpression): Value => {
        const selection = conditionalOptionObjects(context, options);
        if (!selection) {
            if (++leaves > 64)
                context.fail(
                    options,
                    "Shader material options exceed 64 static variants.",
                );
            return compileShaderMaterialCreation(context, call, options);
        }
        const condition = context.conditions.compileCondition(
            selection.condition,
        );
        if (knownCondition(condition) !== undefined)
            return compile(
                knownCondition(condition) === true
                    ? selection.whenTrue
                    : selection.whenFalse,
            );
        const arm = (options: ts.ObjectLiteralExpression): Value => {
            let value!: Value;
            context.enterRuntimeControlFlow();
            try {
                const lines = context.captureEmittedLines(() => {
                    value = compile(options);
                });
                return {
                    ...value,
                    cpp: context.dataLowerer.armExpression(
                        options,
                        lines,
                        value.cpp,
                    ),
                };
            } finally {
                context.leaveRuntimeControlFlow();
            }
        };
        const whenTrue = arm(selection.whenTrue);
        const whenFalse = arm(selection.whenFalse);
        return {
            ...commonResourceValue(whenTrue, [whenTrue, whenFalse]),
            cpp: `(${condition} ? ${whenTrue.cpp} : ${whenFalse.cpp})`,
        };
    };
    const object = context.expectObjectLiteral(argumentAt(call, 0));
    return derivedRecipeSpread(context, object)
        ? compileDerivedShaderMaterialCreation(context, call, object)
        : compile(object);
}

/**
 * A shader material created from programs `compile` reaches: its scene
 * slot, taken before them, the features they declare, and the creation
 * `compile` spells, kept in the slot outside run-time construction.
 */
function shaderMaterialValue(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    compile: (engine: string) => {
        creation: string;
        programs: readonly number[];
        dynamicUniforms?: CompiledShaderMaterialOptions["dynamicUniforms"];
        facts: Pick<
            Value,
            | "shaderVariant"
            | "sceneShaderVariant"
            | "possibleSceneShaderVariants"
            | "shaderCreation"
        >;
    },
): Value {
    const materialSlot = context.sceneManifest.recordSceneMaterialSlot();
    const runtimeProfile = context.isRuntimeResourceConstruction();
    const engine = context.requireDefaultEngine(call);
    const { creation, programs, dynamicUniforms, facts } = compile(engine);
    context.reachFeature("material:shader", call);
    context.reachFeature("renderer:scene", call);
    // A declared slot binds through the pin's checks whether or not
    // anything fills it.
    if (
        programs.some(
            (id) =>
                context.sceneManifest.reachedShaderPrograms[id]!
                    .externalTextures,
        )
    ) {
        context.reachFeature("material:shader-external-texture", call);
    }
    let materialCpp = runtimeProfile
        ? creation
        : `bbl::remember_scene_material(${engine}, ${materialSlot}u, ${creation})`;
    if (dynamicUniforms?.length) {
        const material = context.allocateTemporaryCppName("shader_material");
        context.emit({
            kind: "declaration",
            type: "const auto",
            name: material,
            initializer: materialCpp,
        });
        for (const uniform of dynamicUniforms) {
            // A creation's own numbers stay the material's beside its floats.
            if (uniform.creation)
                context.reachFeature(
                    "material:shader-uniform-creation-lanes",
                    call,
                );
            const [lane, initialize] = uniform.creation
                ? ["double", "initialize_shader_uniform_creation_values"]
                : ["float", "initialize_shader_uniform_values"];
            context.emit({
                kind: "expression",
                code: `([&]() { const std::array<${lane}, ${uniform.components.length}> values{${uniform.components.join(", ")}}; bbl::${initialize}(${engine}, ${material}, ${uniform.offset}u, ${uniform.components.length}u, values.data()); }());`,
            });
        }
        materialCpp = material;
    }
    return {
        kind: "material",
        cpp: materialCpp,
        engineCpp: engine,
        ...facts,
        ...(runtimeProfile ? {} : { sceneMaterialSlot: materialSlot }),
    };
}

function compileShaderMaterialCreation(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    options: ts.ObjectLiteralExpression,
): Value {
    return shaderMaterialValue(context, call, (engine) => {
        const variant =
            context.intrinsicOptions.compileShaderMaterialOptions(options);
        const binding = optionsBinding(context, argumentAt(call, 0));
        const shaderCreation = variant.creation
            ? {
                  options: variant.creation,
                  ...(binding ? { binding } : {}),
                  site: call,
                  sideTables: creationSideTables(context, call),
              }
            : undefined;
        if (shaderCreation)
            context.sceneManifest.shaderDerivations.recordMaterial(
                variant.name,
                shaderCreation,
            );
        if (variant.creation)
            context.sceneManifest.shaderDerivations.recordCreation(
                variant.name,
                variant.creation,
                true,
            );
        const created = `bbl::create_shader_material(${engine}, ${variant.id}u)`;
        return {
            // The pin's `transmissive` option marks the renderables it
            // builds, which a transmission grab then waits for.
            creation: variant.transmissive
                ? `bbl::mark_shader_material_transmissive(${engine}, ${created})`
                : created,
            programs: [variant.id],
            ...(variant.dynamicUniforms
                ? { dynamicUniforms: variant.dynamicUniforms }
                : {}),
            facts: {
                ...shaderVariantFacts([variant.name]),
                ...(shaderCreation
                    ? {
                          shaderCreation,
                      }
                    : {}),
            },
        };
    });
}

/**
 * A material derived from a recipe's options: one program per source
 * variant, the one created selected at run time from the source material's.
 */
function compileDerivedShaderMaterialCreation(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    object: ts.ObjectLiteralExpression,
): Value {
    return shaderMaterialValue(context, call, (engine) => {
        const { variants, variantCpp } = compileDerivedShaderMaterial(
            context,
            object,
        );
        return {
            creation: `bbl::create_shader_material(${engine}, ${variantCpp})`,
            programs: [...variants.values()].map(({ id }) => id),
            facts: shaderVariantFacts(
                [...variants.values()].map(({ name }) => name),
            ),
        };
    });
}

function compileUpdateStorageBuffer(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 4);
    const engine = context.compileValue(argumentAt(call, 0));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    const buffer = context.compileValue(argumentAt(call, 1));
    context.expectKind(buffer, "storage-buffer", argumentAt(call, 1));
    context.expectSameEngine(engine, buffer, call);
    const data = compileStorageBufferData(
        context,
        argumentAt(call, 2),
        "updateStorageBuffer",
    );
    const engineCpp = context.requireEngine(buffer, call);
    const byteOffset = call.arguments[3]
        ? context.compileNumber(argumentAt(call, 3), "float")
        : "0.0f";
    context.reachFeature("material:shader-storage", call);
    return {
        kind: "void",
        cpp:
            `bbl::update_storage_buffer(${engineCpp}, ` +
            `${buffer.cpp}, ${data.cpp}, ${byteOffset})`,
    };
}

function compileDisposeStorageBuffer(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 1);
    const buffer = context.compileValue(argumentAt(call, 0));
    context.expectKind(buffer, "storage-buffer", argumentAt(call, 0));
    context.reachFeature("material:shader-storage", call);
    return {
        kind: "void",
        cpp:
            `bbl::dispose_storage_buffer(` +
            `${context.requireEngine(buffer, call)}, ${buffer.cpp})`,
    };
}

function compileSetShaderStorageBuffer(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const material = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 0)),
        "storage_material",
        call,
    );
    context.expectKind(material, "material", argumentAt(call, 0));
    const name = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 1)),
        "storage_name",
        call,
    );
    if (!isStringValue(name))
        context.fail(
            argumentAt(call, 1),
            "Shader storage-buffer names require a string.",
        );
    const buffer = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 2)),
        "storage_buffer",
        call,
    );
    context.expectKind(buffer, "storage-buffer", argumentAt(call, 2));
    context.expectSameEngine(material, buffer, call);
    // Both setters are defined with the shader-material family, which a
    // material only known by its type has not reached through its creation.
    context.reachFeature("material:shader", call);
    context.reachFeature("material:shader-storage", call);
    const dynamic = !material.shaderVariant || name.staticString === undefined;
    const slot = dynamic
        ? name.cpp
        : `${context.intrinsicOptions.resolveShaderStorageBufferSlot(material, argumentAt(call, 1))}u`;
    return {
        kind: "void",
        cpp:
            `bbl::set_shader_storage_buffer${dynamic ? "_by_name" : ""}(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${slot}, ${buffer.cpp})`,
    };
}

function compileSetShadowCasterMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const caster = context.compileValue(argumentAt(call, 1));
    return {
        kind: "void",
        cpp: shadowCasterMaterialWrite(context, material, caster, call),
    };
}

function compileCreateLinearDepthMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The pin's own `createShaderMaterial` call, folded: two module
    // constants for the stages, the pin's plane defaults, and the
    // fixed-function state read from the properties beside them.
    // What a caller settles is the near/far pair the one custom
    // uniform carries.
    context.sceneManifest.recordSceneMaterialSlot();
    context.expectArgumentCount(call, 0, 1);
    const engine = context.requireDefaultEngine(call);
    const defaults = linearDepthDefaultPlanes();
    const options = call.arguments[0]
        ? context.expectObjectLiteral(argumentAt(call, 0))
        : undefined;
    if (options) {
        // `name` refuses rather than being accepted and dropped:
        // the pin names every one of these materials `linearDepth`
        // and this port's variant identity is the plane pair, so a
        // caller's name could not reach anything.
        validateObjectProperties(
            context,
            options,
            ["near", "far"],
            "Reached linear-depth materials support near and far.",
        );
    }
    const plane = (name: "near" | "far"): number => {
        const expression = options
            ? context.objectProperty(options, name)
            : undefined;
        if (!expression) return defaults[name];
        const value = staticNumberValue(context, expression);
        if (value === undefined) {
            context.fail(
                expression,
                `A linear-depth material's ${name} plane is a ` +
                    "compile-time number: it is the uniform default " +
                    "the composed variant carries.",
            );
        }
        return value;
    };
    const variant = context.intrinsicOptions.reachLinearDepthMaterial(call, {
        near: plane("near"),
        far: plane("far"),
    });
    context.reachFeature("material:shader", call);
    context.reachFeature("renderer:scene", call);
    return {
        kind: "material",
        cpp: `bbl::create_shader_material(${engine}, ` + `${variant.id}u)`,
        engineCpp: engine,
        shaderVariant: variant.name,
    };
}

function compileSetShaderUniform(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const material = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 0)),
        "uniform_material",
        call,
    );
    context.expectKind(material, "material", argumentAt(call, 0));
    const name = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 1)),
        "uniform_name",
        call,
    );
    if (!material.shaderVariant || name.staticString === undefined)
        return compileDynamicShaderUniformWrite(context, call, material, name);
    return compileShaderUniformWrite(
        context,
        material,
        call,
        [1, 2, 3, 4, 16],
        name.staticString,
    );
}

function compileSetShaderTexture(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const material = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 0)),
        "texture_material",
        call,
    );
    context.expectKind(material, "material", argumentAt(call, 0));
    const name = context.bindings.pinValueToTemporary(
        context.compileValue(argumentAt(call, 1)),
        "texture_name",
        call,
    );
    if (!isStringValue(name))
        context.fail(
            argumentAt(call, 1),
            "Shader texture names require a string.",
        );
    const given = context.compileValue(argumentAt(call, 2));
    let texture = context.bindings.pinValueToTemporary(
        texture2DFromRecord(context, given, argumentAt(call, 2)) ?? given,
        "shader_texture",
        call,
    );
    // A texture read where the checker admits `undefined` (an unchecked
    // keyed read) is bound when present; the pin cannot bind an absent one.
    if (
        texture.kind === "data" &&
        texture.dataType?.kind === "optional" &&
        texture.dataType.inner.kind === "handle" &&
        texture.dataType.inner.handle === "texture"
    ) {
        context.emit({
            kind: "expression",
            code: `if (!${texture.cpp}.has_value()) throw std::runtime_error("setShaderTexture requires a texture.");`,
        });
        texture = context.dataLowerer.narrowOptional(
            texture,
            argumentAt(call, 2),
            true,
        );
    }
    const engine = context.requireEngine(material, call);
    const dynamic = !material.shaderVariant || name.staticString === undefined;
    const slot = dynamic
        ? `bbl::shader_texture_slot_by_name(${engine}, ${material.cpp}, ${name.cpp}, ${texture.csmReceiverTexture ? "true" : "false"})`
        : `${context.intrinsicOptions.resolveShaderTextureSlot(material, argumentAt(call, 1))}u`;
    if (texture.kind === "render-texture") {
        context.expectSameEngine(material, texture, call);
        return {
            kind: "void",
            cpp:
                `bbl::set_shader_render_texture(` +
                `${engine}, ` +
                `${material.cpp}, ${slot}, ${texture.cpp})`,
        };
    }
    context.expectKind(texture, "texture", argumentAt(call, 2));
    const storedTexture =
        texture.textureStorage === "stored" ||
        (texture.dataType?.kind === "handle" &&
            texture.dataType.handle === "texture");
    const setter = texture.csmReceiverTexture
        ? "set_shader_csm_texture"
        : storedTexture || texture.textureStorage === "pixels"
          ? "set_shader_pixels_texture"
          : texture.textureFile
            ? "set_shader_texture"
            : undefined;
    if (!setter) {
        context.fail(
            argumentAt(call, 2),
            "Reached shader-material textures come from loadTexture2D, createTexture2DFromPixels, or getCsmReceiverTexture.",
        );
    }
    context.expectSameEngine(material, texture, call);
    return {
        kind: "void",
        cpp:
            `bbl::${setter}(` +
            `${engine}, ` +
            `${material.cpp}, ${slot}, ${texture.cpp})`,
    };
}

function compileSetShaderFloat(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    return compileShaderUniformWrite(context, material, call, [1]);
}

function compileSetShaderVector3(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 3, 3);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    return compileShaderUniformWrite(context, material, call, [3]);
}

function compileSetShaderMatrix(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 3, 3);
    const argument = argumentAt(call, 0);
    const material = context.bindings.pinValueToTemporary(
        context.compileValue(argument),
        "shader_matrix_material",
        argument,
    );
    context.expectKind(material, "material", argument);
    const provenance = shaderMatrixWriteProvenance(sharedPinnedContext());
    const write = compileShaderUniformWrite(context, material, call, [16]);
    return { ...write, cpp: `/* ${provenance} */ ${write.cpp}` };
}

function compileSetPbrEmissive(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-emissive.ts: the linear-RGB emissive
    // color became an opt-in setter over the same material field
    // the glTF emissiveFactor writes. The colour is recorded as
    // well as emitted, because its presence is what the pinned
    // emissive extension's `detect` reads to compose the arm.
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const colorExpression = argumentAt(call, 1);
    const channels = staticColor3Value(context, colorExpression);
    const color = context.captureNativeExpression(() =>
        context.compileColor3(colorExpression),
    );
    const bindings =
        material.materialUboArrayFields ??
        (writable(material).materialUboArrayFields = new EmissionMap());
    bindings.set("emissive_factor", color);
    context.sceneManifest.recordScenePbrEmissive(
        channels,
        scenePbrMaterialAt(context, call, material),
    );
    context.reachFeature("material:emissive", call);
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_emissive(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${color.cpp})`,
    };
}

function compileSetPbrGammaAlbedo(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-gamma-albedo.ts stamps
    // `mat._gammaAlbedo = true` and registers the gamma extension,
    // which contributes the composed decode block. The runtime mark also
    // participates in the group's late-material rebuild decision.
    context.expectArgumentCount(call, 1, 1);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    context.sceneManifest.recordScenePbrGammaAlbedo(
        scenePbrMaterialAt(context, call, material),
    );
    context.reachFeature("material:pbr-gamma-albedo", call);
    return {
        kind: "void",
        cpp: `bbl::set_pbr_gamma_albedo(${context.requireEngine(material, call)}, ${material.cpp})`,
    };
}

function compileSetPbrAlphaCutoff(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-alpha-cutoff.ts stamps `mat._alphaCutOff` and
    // registers the alpha-test extension, whose `detect` turns a positive
    // cutoff into PBR_HAS_ALPHA_TEST. The stamp is read when the scene first
    // builds the material, so the call composes only ahead of registration.
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    if (
        context.engineLifecycle.engineHasStarted() ||
        context.hasRegisteredScene() ||
        context.isRuntimeResourceConstruction()
    )
        context.fail(
            call,
            "setPbrAlphaCutoff composes the alpha-test arm, so it requires unconditional construction before scene registration.",
        );
    const cutoff = compileStaticNumber(
        context,
        argumentAt(call, 1),
        "setPbrAlphaCutoff's cutoff",
    );
    if (!Number.isFinite(cutoff))
        context.fail(
            argumentAt(call, 1),
            "setPbrAlphaCutoff's cutoff must be a finite number.",
        );
    const entry = context.sceneManifest.recordScenePbrAlphaCutoff(
        scenePbrMaterialAt(context, call, material),
        cutoff,
    );
    // The record keeps one authored alpha mode, blend or mask: a blended
    // material that also tests its alpha has no row to compose under.
    if (entry.alphaBlend)
        context.fail(
            call,
            "setPbrAlphaCutoff on an alphaBlend material is not supported: the material record holds one authored alpha mode.",
        );
    context.reachFeature("material:pbr-alpha-cutoff", call);
    return {
        kind: "void",
        cpp: `bbl::set_pbr_alpha_cutoff(${context.requireEngine(material, call)}, ${material.cpp}, ${doubleLiteral(cutoff)})`,
    };
}

function compileSetShadowOnly(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 1, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    if (
        context.engineLifecycle.engineHasStarted() ||
        context.hasRegisteredScene() ||
        context.isRuntimeResourceConstruction()
    )
        context.fail(
            call,
            "Shadow-only composition requires unconditional construction before scene registration.",
        );
    const options = call.arguments[1]
        ? context.expectObjectLiteral(call.arguments[1])
        : undefined;
    if (options)
        validateObjectProperties(
            context,
            options,
            ["color", "opacity", "falloff"],
            "setShadowOnly",
        );
    const colorValue = options && context.objectProperty(options, "color");
    const opacityValue = options && context.objectProperty(options, "opacity");
    const falloffValue = options && context.objectProperty(options, "falloff");
    const color = colorValue
        ? requiredStaticColor3(context, colorValue, "Shadow-only color")
              .channels
        : ([0, 0, 0] as const);
    const opacity = opacityValue
        ? compileStaticNumber(context, opacityValue, "Shadow-only opacity")
        : 1;
    const falloff = falloffValue
        ? compileStaticNumber(context, falloffValue, "Shadow-only falloff")
        : 1;
    context.sceneManifest.recordScenePbrShadowOnly(
        scenePbrMaterialAt(context, call, material),
        {
            color,
            opacity,
            falloff,
        },
    );
    const record = `${recordAt(`${context.requireEngine(material, call)}.materials`, material.cpp)}`;
    return {
        kind: "void",
        cpp: `${record}.shadow_only = true; ${record}.shadow_only_color = {${color.map(floatLiteral).join(", ")}}; ${record}.shadow_only_opacity = ${floatLiteral(opacity)}; ${record}.shadow_only_falloff = ${floatLiteral(falloff)}; ${record}.alpha_mode = bbl::MaterialAlphaMode::blend`,
    };
}

function compileSetPbrUnlit(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-unlit.ts: an opt-in setter that flags the
    // material after creation, registers its fragment extension, and
    // stores the linear-RGB tint that fragment multiplies the base
    // colour by — the pin guarding that store, so an omitted tint
    // leaves whatever the material already carries.
    context.expectArgumentCount(call, 1, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    // The setters are emitted into the PBR material factory's own
    // translation unit, so a scene that only stamps a loaded
    // material — never creating one — still needs that unit.
    context.reachFeature("material:pbr", call);
    const tintExpression = call.arguments[1];
    const tint = tintExpression
        ? requiredStaticColor3(
              context,
              tintExpression,
              "setPbrUnlit's tint must be a static linear RGB colour: it is written into the material UBO the fragment reads.",
          )
        : undefined;
    // A material read off a loaded mesh has no scene-side record to
    // stamp: its unlit arm is composed from the document. The fact
    // is the container's, and `assetWholeMeshList` is the proof that
    // the walk reaching this material reaches every one of them.
    const container = material.assetPbrMaterial
        ? material.assetWholeMeshList?.asset
        : undefined;
    if (container) {
        context.assetRegistry.recordAssetSceneUnlit(
            container,
            tint?.channels,
            call,
        );
    } else {
        context.sceneManifest.recordScenePbrUnlit(
            scenePbrMaterialAt(context, call, material),
        );
    }
    return {
        kind: "void",
        cpp:
            "bbl::set_pbr_unlit(" +
            `${context.requireEngine(material, call)}, ` +
            material.cpp +
            (tint ? `, ${tint.cpp}` : "") +
            ")",
    };
}

function compileSetPbrSkybox(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-skybox.ts: the same shape as
    // `setPbrUnlit` above, taking the material alone.
    context.expectArgumentCount(call, 1, 1);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    context.reachFeature("material:pbr", call);
    // The pin's setter registers the skybox extension alone; the composed
    // variant carries the arm, and no transmission unit is reached.
    context.sceneManifest.recordScenePbrSkybox(
        scenePbrMaterialAt(context, call, material),
    );
    return {
        kind: "void",
        cpp:
            "bbl::set_pbr_skybox(" +
            `${context.requireEngine(material, call)}, ` +
            material.cpp +
            ")",
    };
}

function compileSetPbrMetallicReflectance(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The setter conditionally stamps each supplied option, then
    // registers the reflectance extension even for an empty object.
    // Scene 12 reaches the colour, both linear file-map slots and the
    // alpha-only metallic-map arm; setter-side F0/specular overrides
    // stay outside this bounded slice.
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const reflectance =
        context.intrinsicOptions.compileMetallicReflectanceOptions(
            argumentAt(call, 1),
        );
    for (const texture of [
        reflectance.texture,
        reflectance.reflectanceTexture,
    ]) {
        if (texture) {
            context.expectSameEngine(material, texture, call);
        }
    }
    context.sceneManifest.recordScenePbrMetallicReflectance(
        reflectance.manifest,
        scenePbrMaterialAt(context, call, material),
    );
    context.reachFeature("material:metallic-reflectance", call);
    const engine = context.requireEngine(material, call);
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_metallic_reflectance(` +
            `${engine}, ${material.cpp}, ` +
            `${reflectance.colorCpp ? "true" : "false"}, ` +
            `${reflectance.colorCpp ?? "bbl::Color3{}"}, ` +
            `${reflectance.texture?.cpp ?? "bbl::FileTexture{}"}, ` +
            `${reflectance.reflectanceTexture?.cpp ?? "bbl::FileTexture{}"})`,
    };
}

function compileSetPbrSubsurface(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const subsurface = context.intrinsicOptions.compileSubsurfaceOptions(
        argumentAt(call, 1),
    );
    if (subsurface.thicknessTexture) {
        context.expectSameEngine(material, subsurface.thicknessTexture, call);
    }
    context.sceneManifest.recordScenePbrSubsurface(
        subsurface.manifest,
        scenePbrMaterialAt(context, call, material),
    );
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_subsurface(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${subsurface.intensity}, ` +
            `${subsurface.color}, ${subsurface.diffusionDistance}, ` +
            `${subsurface.minimumThickness}, ` +
            `${subsurface.maximumThickness}, ` +
            `${subsurface.thicknessTexture?.cpp ?? "bbl::FileTexture{}"})`,
    };
}

function compileSetPbrClearCoat(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-clearcoat.ts assigns the props onto the
    // material and registers the clearcoat fragment extension. The
    // registration is unconditional — it does not consult
    // `isEnabled` — so the call reaches the feature and the
    // `isEnabled` guard stays where the pin keeps it, in the UBO
    // writer.
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const clearCoat = context.intrinsicOptions.compileClearCoatOptions(
        argumentAt(call, 1),
    );
    context.sceneManifest.recordScenePbrClearCoat(
        clearCoat.manifest,
        scenePbrMaterialAt(context, call, material),
    );
    context.reachFeature("material:clearcoat", call);
    // `useF0Remap` is not a reached option, so a scene-code coat
    // always takes the pin's default: the remap is composed. Only
    // `gltf-ext-clearcoat.ts` turns it off.
    context.reachFeature("material:clearcoat-f0-remap", call);
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_clearcoat(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${clearCoat.enabled}, ` +
            `${clearCoat.intensity}, ${clearCoat.roughness}, ` +
            `${clearCoat.indexOfRefraction}, ` +
            `${clearCoat.bumpTextureScale})`,
    };
}

function compileSetPbrIridescence(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-iridescence.ts, the same opt-in shape as
    // set-clearcoat.ts and set-sheen.ts beside it: the props land on
    // the material and the fragment extension registers
    // unconditionally, so the call reaches the feature and the
    // `isEnabled` guard stays where the pin keeps it, in the UBO
    // writer.
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const iridescence = context.intrinsicOptions.compileIridescenceOptions(
        argumentAt(call, 1),
    );
    context.sceneManifest.recordScenePbrIridescence(
        iridescence.manifest,
        scenePbrMaterialAt(context, call, material),
    );
    context.reachFeature("material:iridescence", call);
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_iridescence(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${iridescence.enabled}, ` +
            `${iridescence.intensity}, ` +
            `${iridescence.indexOfRefraction}, ` +
            `${iridescence.minimumThickness}, ` +
            `${iridescence.maximumThickness})`,
    };
}

function compileEnablePbrLightmap(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/enable-pbr-lightmap.ts: the opt-in that
    // imports the lightmap fragment and registers its extension.
    // Upstream the always-loaded PBR core scans for no
    // `lightmapTexture` at all, so this call IS the reach — which
    // is why the feature is recorded here and not at
    // `setPbrLightmap`, exactly as `enableMaterialPlugins` records
    // its bridges rather than the `plugins` write.
    //
    // Generation performs the same registration before it composes
    // (`src/pinned-pbr-variants.ts`), so nothing is emitted; what
    // the feature selects natively is the material record's
    // lightmap lanes, its texture slot and the composed arm.
    context.expectArgumentCount(call, 0, 0);
    context.reachFeature("material:pbr", call);
    context.reachFeature("material:lightmap", call);
    context.reachFeature("renderer:scene", call);
    return { kind: "void", cpp: "" };
}

function compileEnableBentNormals(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/fragments/bent-normal-fragment.ts: the global opt-in
    // that installs the bent-normal hooks on the IBL extension. Generation
    // installs them before it composes (`src/pinned-pbr-variants.ts`), and a
    // material composes the arm from its `bentNormalTexture` state, so
    // nothing is emitted. The pin reads the hooks when a material is first
    // built, which composition here settles for the whole program.
    context.expectArgumentCount(call, 0, 0);
    if (
        context.engineLifecycle.engineHasStarted() ||
        context.hasRegisteredScene() ||
        context.isRuntimeResourceConstruction()
    )
        context.fail(
            call,
            "enableBentNormals is lowered as an unconditional call before " +
                "scene registration: a material built before it composes " +
                "without the bent-normal arm.",
        );
    context.reachFeature("material:pbr", call);
    context.reachFeature("material:bent-normal", call);
    return { kind: "void", cpp: "" };
}

function compileSetPbrLightmap(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/enable-pbr-lightmap.ts#setPbrLightmap: the
    // props land on the material and the `_uv2Mask` bit records the
    // TEXCOORD_1 claim. Every one of them is composition input --
    // the extension's own `detect` reads the blend, the UV set, the
    // gamma decode and the texture's `invertY`/`uAng` pair to pick
    // which of the fragment's arms composes -- so they are settled
    // at generation; only the level stays a record lane, because
    // the pin's `writeLightmapUBO` reads it live.
    context.expectArgumentCount(call, 2, 3);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const texture = context.compileValue(argumentAt(call, 1));
    context.expectKind(texture, "texture", argumentAt(call, 1));
    if (texture.textureStorage !== "file") {
        context.fail(
            argumentAt(call, 1),
            "A reached lightmap is a `loadTexture2D` image: the " +
                "extension binds the texture's own view and sampler, " +
                "and its V-flip arm folds the texture-object " +
                "`invertY` this port only records for a loaded one.",
        );
    }
    context.expectSameEngine(material, texture, call);
    if (!context.pbrLightmapEnabled()) {
        context.fail(
            call,
            "setPbrLightmap is reached before `enablePbrLightmap()`. " +
                "Upstream that setter stamps a material no registered " +
                "extension detects, so nothing composes and nothing " +
                "renders; composition is settled where the call sits " +
                "here, so the opt-in has to precede it.",
        );
    }
    const options = call.arguments[2]
        ? context.expectObjectLiteral(call.arguments[2])
        : undefined;
    if (options) {
        validateObjectProperties(
            context,
            options,
            ["level", "coordIndex", "useAsShadowmap", "gamma"],
            "Reached lightmap options support level, coordIndex, useAsShadowmap, and gamma.",
        );
    }
    const coordIndexExpression =
        options && context.objectProperty(options, "coordIndex");
    // The pin's own `options?.coordIndex ?? 1`.
    const coordIndex = coordIndexExpression
        ? compileStaticNumber(
              context,
              coordIndexExpression,
              "A lightmap coordIndex",
          )
        : 1;
    if (coordIndex !== 0 && coordIndex !== 1) {
        context.fail(
            coordIndexExpression ?? call,
            "A lightmap samples TEXCOORD_0 or TEXCOORD_1; the pinned " +
                "extension declares no other UV set.",
        );
    }
    const useAsShadowmap = compileOptionalStaticBoolean(
        context,
        options && context.objectProperty(options, "useAsShadowmap"),
        false,
        "A lightmap's useAsShadowmap",
    );
    const gamma = compileOptionalStaticBoolean(
        context,
        options && context.objectProperty(options, "gamma"),
        false,
        "A lightmap's gamma",
    );
    // `material.lightmapLevel = options?.level ?? 1` — the one
    // runtime lane, so the expression need not settle here.
    const levelExpression = options && context.objectProperty(options, "level");
    const level = levelExpression
        ? context.compileNumber(levelExpression, "float")
        : "1.0f";
    const lightmap: ScenePbrLightmapManifest = {
        coordIndex,
        useAsShadowmap,
        gamma,
        textureInvertY: texture.textureObjectInvertY === true,
        textureUAng: texture.textureUvAng ?? 0,
    };
    context.reachFeature("material:pbr", call);
    // The material record takes a copy of the texture, so a later
    // `uAng`/`invertY` write would move the local where upstream
    // would have moved the bound object — and with it the arm this
    // call just composed.
    context.boundPixelsTextures.add(texture.cpp);
    if (material.assetPbrMaterial) {
        context.sceneManifest.recordAssetSceneLightmap(
            foldedLightmapMeshWalk(context, call),
            lightmap,
            call,
        );
    } else {
        context.sceneManifest.recordScenePbrLightmap(
            lightmap,
            scenePbrMaterialAt(context, call, material),
        );
    }
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_lightmap(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${texture.cpp}, ${level})`,
    };
}

function compileSetPbrAnisotropy(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-anisotropy.ts, the same opt-in shape as
    // its three siblings: the props land on the material and the
    // fragment extension registers unconditionally, so the call
    // reaches the feature and the `isEnabled` guard stays where the
    // pin keeps it, in the UBO writer. The layer carries no
    // capability define because it declares no binding and no
    // texture slot -- its whole arm rides the composed variant --
    // and `KHR_materials_anisotropy` reaches the same extension
    // from an asset, which no corpus asset does today.
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const anisotropy = context.intrinsicOptions.compileAnisotropyOptions(
        argumentAt(call, 1),
    );
    context.sceneManifest.recordScenePbrAnisotropy(
        anisotropy.manifest,
        scenePbrMaterialAt(context, call, material),
    );
    context.reachFeature("material:anisotropy", call);
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_anisotropy(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp}, ${anisotropy.enabled}, ` +
            `${anisotropy.intensity}, ${anisotropy.direction})`,
    };
}

function compileInstallPbrTracking(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/tracking/{pbr,std}-tracking.ts. Every primitive
    // they install is `Object.defineProperty` with a
    // value-preserving getter and a setter whose only effect is
    // `markMaterialUboDirty` -- so installing changes no value, and
    // what it buys is that a *later* write re-uploads the UBO.
    // Generation already knows which properties a scene writes and
    // re-uploads for them, so the run-time observer has nothing
    // left to observe. The call reaches its material to keep the
    // argument on the walk, and emits nothing.
    //
    // `enableMaterialTracking`, the entry point that picks between
    // these two by family, is deliberately absent: it is `async`
    // and reaches its material through `getMaterialSource`, and no
    // corpus scene calls it, so it fails by name rather than being
    // lowered on an unmeasured guess.
    context.expectArgumentCount(call, 1, 1);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    context.reachFeature("material:tracking", call);
    return { kind: "void", cpp: "" };
}

/**
 * `prepareShaderMaterialPipelineForTask(task, material, layout, mesh?)`:
 * its arguments in order, then the native preparation's promise.
 */
function compilePrepareShaderMaterialPipelineForTask(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 3, 4);
    const argument = (index: number): Value =>
        context.bindings.pinValueToTemporary(
            context.compileValue(argumentAt(call, index)),
            "prepared_pipeline_argument",
            argumentAt(call, index),
        );
    const task = argument(0);
    const material = argument(1);
    // The layout and mesh select a vertex layout no native pipeline keys.
    for (const index of call.arguments.length === 4 ? [2, 3] : [2])
        context.emitDiscardedValue(
            context.compileValue(argumentAt(call, index)),
        );
    context.expectKind(task, "task", argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 1));
    context.expectSameEngine(task, material, call);
    const prepare = context.nativeEmission.lowerOnce(
        "prepare_shader_material_pipeline_for_task",
        (name) => lowerShaderPipelinePreparation(sharedPinnedContext(), name),
    );
    return {
        kind: "promise",
        cpp: `${prepare}(${context.requireEngine(task, call)}, ${task.cpp}, ${material.cpp})`,
        promiseType: "bbl::js::PromiseVoid",
        promiseResult: { kind: "void", cpp: "" },
    };
}

/** The pin's async family selection; resolves after its module hop. */
function compileEnableMaterialTracking(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 1, 1);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const tracking = context.nativeEmission.lowerOnce(
        "enable_material_tracking",
        (name) => lowerMaterialTracking(sharedPinnedContext(), name),
    );
    return {
        kind: "promise",
        cpp: `${tracking}(${context.requireEngine(material, call)}, ${material.cpp})`,
        promiseType: "bbl::js::PromiseVoid",
        promiseResult: { kind: "void", cpp: "" },
    };
}

function compileSetPbrSheen(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/pbr/set-sheen.ts, the same opt-in shape as
    // set-clearcoat.ts beside it: the props land on the material and
    // the fragment extension registers unconditionally, so the call
    // reaches the feature and the isEnabled guard stays in the
    // pinned UBO writer.
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    const sheen = context.intrinsicOptions.compileSheenOptions(
        argumentAt(call, 1),
    );
    context.sceneManifest.recordScenePbrSheen(
        sheen.manifest,
        scenePbrMaterialAt(context, call, material),
    );
    const engine = context.requireEngine(material, call);
    context.reachFeature("material:sheen", call);
    if (sheen.albedoScaling) {
        context.reachFeature("material:sheen-albedo-scaling", call);
    }
    if (sheen.texture) {
        const texture = context.compileValue(sheen.texture);
        context.expectKind(texture, "texture", sheen.texture);
        context.emit({
            kind: "expression",
            code:
                `bbl::set_pbr_sheen_texture(` +
                `${engine}, ${material.cpp}, ${texture.cpp});`,
        });
    }
    return {
        kind: "void",
        cpp:
            `bbl::set_pbr_sheen(${engine}, ${material.cpp}, ` +
            `${sheen.enabled}, ${sheen.color}, ` +
            `${sheen.roughness}, ${sheen.intensity})`,
    };
}

function compileSetAlphaToCoverage(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 2);
    const material = context.compileValue(argumentAt(call, 0));
    if (material.kind !== "material") {
        // Another family owns this target; the registry asks each in
        // turn, so yielding is how a shared name reaches it.
        return undefined;
    }
    const enabled = context.compileBoolean(argumentAt(call, 1));
    // src/render/alpha-to-coverage.ts: the pin's target set is a WeakSet the
    // pipeline owners consult when they build; the record's flag is that
    // membership, which the render plan copies onto each draw. The Standard
    // and PBR pipelines read it beside the shader ones.
    if (!material.shaderVariant) {
        if (material.nodeMaterialIndex !== undefined)
            context.fail(
                argumentAt(call, 0),
                "Alpha-to-coverage is not supported for NodeMaterial.",
            );
        if (!material.standardMaterial && !isPbrMaterialValue(material))
            context.fail(
                argumentAt(call, 0),
                "setAlphaToCoverage reaches Standard, PBR and shader materials.",
            );
        return {
            kind: "void",
            cpp: `${recordAt(`${context.requireEngine(material, call)}.materials`, material.cpp)}.alpha_to_coverage = ${enabled}`,
        };
    }
    context.sceneManifest.reachedShaderProgram(
        material.shaderVariant,
        argumentAt(call, 0),
    );
    return {
        kind: "void",
        cpp:
            `bbl::set_alpha_to_coverage(` +
            `${context.requireEngine(material, call)}, ${material.cpp}, ${enabled})`,
    };
}

function compileCreateStandardMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    if (ENGINE_OPERATIONS.createStandardMaterial.materialSlot)
        context.sceneManifest.recordSceneMaterialSlot();
    context.expectArgumentCount(call, 0, 0);
    const engine = context.requireDefaultEngine(call);
    for (const feature of ENGINE_OPERATIONS.createStandardMaterial.features)
        context.reachFeature(feature, call);
    return {
        kind: "material",
        cpp: ENGINE_OPERATIONS.createStandardMaterial.spell(engine, []),
        engineCpp: engine,
        standardMaterial: true,
        standardMaterialInput: {},
    };
}

function compileParseNodeMaterialFromSnippet(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // The pin parses the graph, walks it through one emitter per
    // block class and compiles the module — all of it at page load,
    // from data the source already carries. Generation runs that
    // same compiler over the same graph
    // (`src/pinned-node-material.ts`), so what the call reaches here
    // is the graph's index in the composed table.
    context.sceneManifest.recordSceneMaterialSlot();
    context.expectArgumentCount(call, 2, 3);
    const engine = context.requireEngine(
        context.compileValue(argumentAt(call, 0)),
        call,
    );
    const graph = context.intrinsicOptions.compileNodeMaterialOptions(
        argumentAt(call, 1),
        call.arguments[2],
    );
    context.reachFeature("material:node", call);
    context.reachFeature("renderer:scene", call);
    // The textures travel under the names the call keyed them by,
    // because that is the join the pin performs: a declared binding
    // reads `options.textures?.[tb._name]`, and which pair a name
    // lands on is the composition's answer rather than this call's.
    // Resolving here would need the composed order the compiler does
    // not have yet, and would put the same lookup in a second place.
    const textures = graph.textures
        .map(
            (entry) =>
                `bbl::node_material_texture(` +
                `${context.cppString(entry.name)}, ` +
                `${entry.texture.cpp})`,
        )
        .join(", ");
    return {
        kind: "material",
        cpp:
            `bbl::create_node_material(${engine}, ` +
            `${graph.index}u, {${textures}})`,
        engineCpp: engine,
        nodeMaterialIndex: graph.index,
    };
}

function compileEnableMaterialUvTransform(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/enable-material-uv-transform.ts marks the
    // material and preloads the extension's fragment module. The
    // preload is a bundling concern with no native counterpart --
    // generation composes against the extension either way -- so
    // what reaches the record is the mark, which is exactly what
    // `stdUvTransformExt._meshFeatures` reads back.
    context.expectArgumentCount(call, 1, 1);
    const material = context.compileValue(argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 0));
    context.reachFeature("material:standard", call);
    context.reachFeature("material:standard-uv-transform", call);
    context.reachFeature("renderer:scene", call);
    return {
        kind: "void",
        cpp:
            `bbl::enable_material_uv_transform(` +
            `${context.requireEngine(material, call)}, ` +
            `${material.cpp})`,
    };
}

function compileEnableMaterialPlugins(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    // src/material/plugin/enable-material-plugins.ts registers the
    // two plugin bridges into the global PBR and Standard extension
    // registries, and the pre-existing hook loops then compose the
    // plugin fragment with no shared-code change at all. Generation
    // performs the same registration before it composes
    // (`src/pinned-material-plugins.ts`), so the call reaches the
    // feature and emits nothing -- the same shape
    // `enableStandardVertexColors` takes, and for the same reason.
    //
    // Reaching the feature HERE rather than at the `plugins` write
    // is the pin's own boundary: a scene that attaches plugins and
    // never calls this composes exactly what it composed before,
    // because nothing registered the bridges.
    context.expectArgumentCount(call, 1, 1);
    const scene = context.compileValue(argumentAt(call, 0));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    context.reachFeature("material:plugins", call);
    return { kind: "void", cpp: "" };
}

function compileEnablePbrMaterialPluginVertexData(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 0, 0);
    context.reachFeature("material:plugins", call);
    context.reachFeature("material:pbr-plugin-vertex-data", call);
    return { kind: "void", cpp: "" };
}

function compileEnableStandardSkeleton(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
    importedName:
        | "enableStandardSkeleton"
        | "enableStandardUvOffset"
        | "enableStandardVertexColors",
): Value | undefined {
    // src/material/standard/enable-standard-vertex-colors.ts
    // installs the vertex-colour fragment factory globally, and
    // standard-renderable.ts then composes it for every mesh
    // carrying a colour buffer. Nothing is created at run time,
    // so the call reaches the feature and emits no statement:
    // the generated Standard fragment carries the pinned slot.
    context.expectArgumentCount(call, 0, 0);
    context.reachFeature("material:standard", call);
    context.reachFeature(
        importedName === "enableStandardSkeleton"
            ? "material:standard-skeleton"
            : importedName === "enableStandardUvOffset"
              ? "material:standard-uv-offset"
              : "material:standard-vertex-colors",
        call,
    );
    context.reachFeature("renderer:scene", call);
    return { kind: "void", cpp: "" };
}

function compileRebuildMaterial(
    context: MaterialIntrinsicContext,
    call: ts.CallExpression,
): Value | undefined {
    context.expectArgumentCount(call, 2, 3);
    const scene = context.compileValue(argumentAt(call, 0));
    const material = context.compileValue(argumentAt(call, 1));
    context.expectKind(scene, "scene", argumentAt(call, 0));
    context.expectKind(material, "material", argumentAt(call, 1));
    context.expectSameEngine(scene, material, call);
    const flags = new Map<string, boolean>();
    if (call.arguments[2]) {
        const options = context.expectObjectLiteral(call.arguments[2]);
        validateObjectProperties(
            context,
            options,
            ["rebuildViews", "rebuildFrameGraph"],
            "rebuildMaterial options support rebuildViews and rebuildFrameGraph.",
        );
        for (const name of ["rebuildViews", "rebuildFrameGraph"]) {
            const property = context.objectProperty(options, name);
            if (!property) continue;
            const value = knownCondition(context.compileBoolean(property));
            if (value === undefined) {
                context.fail(property, `${name} must be a static boolean.`);
            }
            flags.set(name, value);
        }
    }
    // Native material records are uploaded when startEngine builds
    // the renderer. A pre-start rebuild therefore observes exactly
    // the final record state without doing any work of its own.
    if (
        !context.engineLifecycle.engineHasStarted() &&
        !context.isRuntimeCallback()
    )
        return { kind: "void", cpp: "" };
    // Anywhere else -- after it, or in a callback it may run after -- the
    // material's draw rows are rebuilt from the record
    // (`material_rebuild.cpp`); before the first upload that is harmless.
    if (flags.get("rebuildFrameGraph") === true)
        context.fail(
            call,
            "rebuildMaterial with rebuildFrameGraph after startEngine rebuilds a live frame graph, which is not lowered.",
        );
    if (!context.hasRegisteredScene())
        context.fail(
            call,
            "rebuildMaterial after startEngine rebuilds a registered scene's renderables; this program registers none.",
        );
    context.reachFeature("material:runtime-rebuild", call);
    return {
        kind: "data",
        dataType: { kind: "optional", inner: { kind: "promise" } },
        cpp: `bbl::rebuild_material(${context.requireEngine(material, call)}, ${scene.cpp}, ${material.cpp}, ${flags.get("rebuildViews") !== false})`,
        impure: true,
    };
}

const materialIntrinsicHandlers = new EmissionMap<
    string,
    (
        context: MaterialIntrinsicContext,
        call: ts.CallExpression,
    ) => Value | undefined
>([
    ["isPbrMaterial", compileIsPbrMaterial],
    [
        "isShaderMaterial",
        (context, call) =>
            compileMaterialPredicate(context, call, "isShaderMaterial"),
    ],
    [
        "isStandardMaterial",
        (context, call) =>
            compileMaterialPredicate(context, call, "isStandardMaterial"),
    ],
    ["createSolidTexture2D", compileCreateSolidTexture2D],
    ["createPbrMaterial", compileCreatePbrMaterial],
    ["enableSceneTransmission", compileEnableSceneTransmission],
    ["createGridMaterial", compileCreateGridMaterial],
    [
        "createStandardNoColorMaterialView",
        (context, call) =>
            compileCreateNoColorMaterialView(
                context,
                call,
                "createStandardNoColorMaterialView",
            ),
    ],
    [
        "createPbrNoColorMaterialView",
        (context, call) =>
            compileCreateNoColorMaterialView(
                context,
                call,
                "createPbrNoColorMaterialView",
            ),
    ],
    [
        "createShaderNoColorMaterialView",
        (context, call) =>
            compileCreateNoColorMaterialView(
                context,
                call,
                "createShaderNoColorMaterialView",
            ),
    ],
    ["setStandardLightmapTexture", compileSetStandardLightmapTexture],
    ["setStandardEmissiveTexture", compileSetStandardEmissiveTexture],
    ["setStandardBumpTexture", compileSetStandardBumpTexture],
    [
        "setStandardParallaxOcclusion",
        (context, call) =>
            compileSetParallaxOcclusion(context, call, "standard"),
    ],
    [
        "setPbrParallaxOcclusion",
        (context, call) => compileSetParallaxOcclusion(context, call, "pbr"),
    ],
    ["markMaterialUboDirty", compileMarkMaterialUboDirty],
    ["releaseMaterialViewGpu", compileReleaseMaterialViewGpu],
    ["createMaterialView", compileCreateMaterialView],
    ["createShaderMaterial", compileCreateShaderMaterial],
    ["createStorageBuffer", compileCreateStorageBuffer],
    ["updateStorageBuffer", compileUpdateStorageBuffer],
    ["disposeStorageBuffer", compileDisposeStorageBuffer],
    ["setShaderStorageBuffer", compileSetShaderStorageBuffer],
    ["setShadowCasterMaterial", compileSetShadowCasterMaterial],
    ["createLinearDepthMaterial", compileCreateLinearDepthMaterial],
    ["setShaderUniform", compileSetShaderUniform],
    ["getShaderUniform", compileGetShaderUniform],
    ["enableShaderUniformRangeUpdates", compileEnableShaderUniformRangeUpdates],
    ["setShaderTexture", compileSetShaderTexture],
    ["createExternalTexture", compileCreateExternalTexture],
    ["isExternalTextureReady", compileIsExternalTextureReady],
    ["setShaderExternalTexture", compileSetShaderExternalTexture],
    ["setShaderFloat", compileSetShaderFloat],
    ["setShaderVector3", compileSetShaderVector3],
    ["setShaderMatrix", compileSetShaderMatrix],
    ["setPbrEmissive", compileSetPbrEmissive],
    ["setPbrGammaAlbedo", compileSetPbrGammaAlbedo],
    ["setPbrAlphaCutoff", compileSetPbrAlphaCutoff],
    ["setShadowOnly", compileSetShadowOnly],
    ["setPbrUnlit", compileSetPbrUnlit],
    ["setPbrSkybox", compileSetPbrSkybox],
    ["setPbrMetallicReflectance", compileSetPbrMetallicReflectance],
    ["setPbrSubsurface", compileSetPbrSubsurface],
    ["setPbrClearCoat", compileSetPbrClearCoat],
    ["setPbrIridescence", compileSetPbrIridescence],
    ["enablePbrLightmap", compileEnablePbrLightmap],
    ["setPbrLightmap", compileSetPbrLightmap],
    ["enableBentNormals", compileEnableBentNormals],
    ["setPbrAnisotropy", compileSetPbrAnisotropy],
    ["installPbrTracking", compileInstallPbrTracking],
    ["installStdTracking", compileInstallPbrTracking],
    ["enableMaterialTracking", compileEnableMaterialTracking],
    [
        "prepareShaderMaterialPipelineForTask",
        compilePrepareShaderMaterialPipelineForTask,
    ],
    ["setPbrSheen", compileSetPbrSheen],
    ["setAlphaToCoverage", compileSetAlphaToCoverage],
    ["createStandardMaterial", compileCreateStandardMaterial],
    [
        "createNodeMaterialBlockLoader",
        (context, call) => {
            const nodeBlockLoader = compileBlockLoader(context, call);
            return {
                kind: "browser",
                cpp: "",
                browserValue: { kind: "object" },
                nodeBlockLoader,
            };
        },
    ],
    ["parseNodeMaterialFromSnippet", compileParseNodeMaterialFromSnippet],
    ["enableMaterialUvTransform", compileEnableMaterialUvTransform],
    ["enableMaterialPlugins", compileEnableMaterialPlugins],
    [
        "enablePbrMaterialPluginVertexData",
        compileEnablePbrMaterialPluginVertexData,
    ],
    [
        "enableStandardSkeleton",
        (context, call) =>
            compileEnableStandardSkeleton(
                context,
                call,
                "enableStandardSkeleton",
            ),
    ],
    [
        "enableStandardUvOffset",
        (context, call) =>
            compileEnableStandardSkeleton(
                context,
                call,
                "enableStandardUvOffset",
            ),
    ],
    [
        "enableStandardVertexColors",
        (context, call) =>
            compileEnableStandardSkeleton(
                context,
                call,
                "enableStandardVertexColors",
            ),
    ],
    ["rebuildMaterial", compileRebuildMaterial],
]);

/** Material effects can be replayed at each statically reached shared call. */
export function isMaterialCallEffectIntrinsic(name: string): boolean {
    return materialIntrinsicHandlers.has(name);
}
