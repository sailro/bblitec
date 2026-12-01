import { presenceFlagCpp, valueForKind } from "../types.js";
import type { LoweringServices } from "../lowering-services.js";
// Utility layers host display and editing gizmos over a shared camera.
// Explicit pointer-drag registration reaches native axis/plane translation,
// including source-defined canvas proxies; other editing families retain the
// documented display-only adaptation. Camera deferral callbacks remain live.
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import {
    validateObjectProperties,
    type ObjectValidationContext,
} from "../option-helpers.js";
import type { Value } from "../types.js";
import { handleCppType } from "../data-types.js";
import type { IntrinsicCallContext } from "./context.js";
import type { RetainedOptionsContext } from "./retained-options.js";
import { compileOverlayBase, compileOverlayTargets } from "./engine.js";
import {
    compilePointerDragRegistration,
    pointerDispatcherCpp,
} from "../pointer-drag.js";
import {
    CAMERA_DEFERRAL_REFUSAL,
    CAMERA_DEFERRALS,
    pointerPredicateCpp,
} from "../../engine-operations.js";
import {
    BOUNDING_BOX_GIZMO,
    COMPOSITE_GIZMO_CPP,
    COMPOSITE_GIZMOS,
    compositeGizmoFeatures,
    compositeGizmoOptionsRefusal,
    type CompositeGizmoShape,
    EDIT_GIZMOS,
    editGizmoAttachCpp,
    editGizmoCpp,
    editGizmoFeatures,
    type EditGizmoShape,
    type GizmoOption,
    gizmoOptionCpp,
    gizmoPointerStateCpp,
    UTILITY_LAYER_FEATURES,
    utilityLayerCpp,
    utilityLayerRegistrationCpp,
} from "../../gizmo-shapes.js";

/** Camera-owned callbacks querying the gizmo dispatcher. */
export interface CameraDeferralContext
    extends
        ObjectValidationContext,
        Pick<
            LoweringServices,
            | "compileStoredDataFunction"
            | "compileValue"
            | "expectObjectLiteral"
            | "objectProperty"
            | "propertyName"
            | "fail"
        > {}

export interface GizmoIntrinsicContext
    extends
        IntrinsicCallContext,
        CameraDeferralContext,
        RetainedOptionsContext,
        Pick<
            LoweringServices,
            | "emit"
            | "allocateTemporaryCppName"
            | "withRecordScopes"
            | "compileCallbackWithValues"
            | "emitDiscardedValue"
            | "captureManagedClosureLines"
            | "registerNativeBinding"
            | "useNativeValue"
            | "requireEngine"
            | "requireDefaultEngine"
            | "dataValue"
            | "expectSameEngine"
            | "compileVec3"
            | "compileNumber"
        > {}

/**
 * The options bag each factory takes, refused rather than half-supported.
 *
 * Every member of `CameraGizmoOptions` and
 * `LightGizmoOptions` changes what the generated family unit BUILDS -- a
 * colour, a light intensity, whether the body or the frustum exists at all
 * -- and the unit is emitted from the pin's defaults. A scene supplying one
 * therefore refuses by name instead of compiling a widget that ignores it.
 */
function refuseOptions(
    context: GizmoIntrinsicContext,
    call: ts.CallExpression,
    factory: string,
): void {
    const options = call.arguments[2];
    if (options) {
        context.fail(
            options,
            `${factory} options are not supported: the generated gizmo ` +
                "family is built from the pinned factory's own defaults, " +
                "so a supplied colour, light intensity or display flag " +
                "would be accepted and then ignored.",
        );
    }
}

/**
 * One optional member of a gizmo options bag, as the generated factory
 * takes it.
 *
 * Every one of them travels as the pin's own `std::optional`: the
 * `?? [0.5, 0.5, 0.5]`, `?? 1`, `?? 32` and `?? false` behind them stay in
 * the generated body, where the lowerer reads each default out of that
 * coalesce instead of this file restating it.
 */
function compileGizmoOption(
    context: GizmoIntrinsicContext,
    factory: string,
    option: GizmoOption,
    expression: ts.Expression | undefined,
): string {
    if (!expression) return gizmoOptionCpp(option, undefined);
    if (option.name === "color")
        return gizmoOptionCpp(
            option,
            context.compileVec3(expression, "double"),
        );
    if (option.kind === "number")
        return gizmoOptionCpp(
            option,
            context.compileNumber(expression, "double"),
        );
    const value = context.compileValue(expression);
    if (value.kind !== "boolean") {
        context.fail(
            expression,
            `${factory}'s ${option.name} is a boolean, received ` +
                `${value.kind}.`,
        );
    }
    return gizmoOptionCpp(option, value.cpp);
}

/**
 * `create<Widget>Gizmo(engine, layer, options)`.
 *
 * The axis and every member the pinned factory defaults through a `??`
 * that changes what the widget DRAWS are served: the axis is the widget's
 * whole orientation, the colour is a material value, and `thickness`,
 * `tessellation` and `uniformScaling` each select geometry the generated
 * builder emits both arms of. What still refuses by name is the rest --
 * `hoverColor`, `disableColor`, `rotationColor` and `sensitivity` name a
 * material or a strength only a pointer drag installs, and pointer
 * interaction is not reached.
 */
function compileEditGizmo(
    context: GizmoIntrinsicContext,
    shape: EditGizmoShape,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 3, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    const layer = context.compileValue(argumentAt(call, 1));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    context.expectKind(layer, "utility-layer", argumentAt(call, 1));
    context.expectSameEngine(engine, layer, call);
    const options = context.expectObjectLiteral(argumentAt(call, 2));
    validateObjectProperties(
        context,
        options,
        [shape.axis, ...shape.options.map(({ name }) => name)],
        `${shape.factory} options support ${shape.axis} and ` +
            `${shape.options.map(({ name }) => name).join(", ")}. ` +
            "The rest name a material or a strength only a pointer drag " +
            "installs, and pointer interaction is not reached.",
    );
    const axisExpression = context.objectProperty(options, shape.axis);
    if (!axisExpression) {
        context.fail(
            options,
            `${shape.factory} requires ${shape.axis}: the pinned body ` +
                "orients its root onto it, and there is no default.",
        );
    }
    const supplied = shape.options.map((option) =>
        compileGizmoOption(
            context,
            shape.factory,
            option,
            context.objectProperty(options, option.name),
        ),
    );
    for (const feature of editGizmoFeatures(shape))
        context.reachFeature(feature, call);
    return valueForKind(shape.kind, {
        cpp: editGizmoCpp(shape, engine.cpp, layer.cpp, [
            context.compileVec3(axisExpression, "double"),
            ...supplied,
        ]),
        engineCpp: engine.cpp,
    });
}

/** `attachControl`'s deferral callbacks in `CAMERA_DEFERRALS` order, an absent one undefined. */
export function compileCameraDeferralOptions(
    context: CameraDeferralContext,
    expression: ts.Expression,
): (string | undefined)[] {
    const options = context.expectObjectLiteral(expression);
    validateObjectProperties(
        context,
        options,
        CAMERA_DEFERRALS.map(({ name }) => name),
        CAMERA_DEFERRAL_REFUSAL,
    );
    return CAMERA_DEFERRALS.map(({ name, takesEvent }) => {
        const callback = context.objectProperty(options, name);
        if (!callback) return undefined;
        if (
            !ts.isArrowFunction(callback) ||
            callback.parameters.length > (takesEvent ? 1 : 0)
        ) {
            context.fail(
                callback,
                takesEvent
                    ? "Camera deferral requires a predicate callback of the pointer event or none."
                    : "Camera deferral requires a zero-argument predicate callback.",
            );
        }
        const event = {
            kind: "platform-event",
            event: "mouse",
        } as const;
        const predicate = context.compileStoredDataFunction(callback, {
            kind: "function",
            parameters: takesEvent && callback.parameters.length ? [event] : [],
            result: { kind: "boolean" },
        });
        return !takesEvent
            ? predicate
            : callback.parameters.length
              ? `[predicate = ${predicate}](const bbl::PlatformMouseEvent& event) { return static_cast<bool>(predicate(bbl::js::EventRef<const bbl::PlatformMouseEvent>(event))); }`
              : pointerPredicateCpp(predicate);
    });
}

/** `create<Composite>Gizmo(engine, layer, options?)`. */
function compileCompositeGizmo(
    context: GizmoIntrinsicContext,
    shape: CompositeGizmoShape,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    const layer = context.compileValue(argumentAt(call, 1));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    context.expectKind(layer, "utility-layer", argumentAt(call, 1));
    context.expectSameEngine(engine, layer, call);
    const options = call.arguments[2]
        ? context.expectObjectLiteral(call.arguments[2])
        : undefined;
    if (options) {
        validateObjectProperties(
            context,
            options,
            shape.options.map(({ name }) => name),
            compositeGizmoOptionsRefusal(shape),
        );
    }
    const supplied = shape.options.map((option) =>
        compileGizmoOption(
            context,
            shape.factory,
            option,
            options ? context.objectProperty(options, option.name) : undefined,
        ),
    );
    for (const feature of compositeGizmoFeatures(shape))
        context.reachFeature(feature, call);
    return valueForKind(shape.kind, {
        cpp: COMPOSITE_GIZMO_CPP.factory(
            shape,
            engine.cpp,
            layer.cpp,
            supplied,
        ),
        engineCpp: engine.cpp,
    });
}

/** `attach<Composite>GizmoToNode(gizmo, node)`. */
function compileCompositeAttach(
    context: GizmoIntrinsicContext,
    shape: CompositeGizmoShape,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 2);
    const gizmo = context.compileValue(argumentAt(call, 0));
    const node = context.compileValue(argumentAt(call, 1));
    context.expectKind(gizmo, shape.kind, argumentAt(call, 0));
    context.expectKind(node, "mesh", argumentAt(call, 1));
    context.expectSameEngine(gizmo, node, call);
    return {
        kind: "void",
        cpp: COMPOSITE_GIZMO_CPP.attach(
            context.requireEngine(gizmo, call),
            gizmo.cpp,
            attachedNodeCpp(node),
        ),
    };
}

/** `set<Composite>GizmoLocalCoordinates(gizmo, useLocal)`. */
function compileCompositeLocalCoordinates(
    context: GizmoIntrinsicContext,
    shape: CompositeGizmoShape,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 2);
    const gizmo = context.compileValue(argumentAt(call, 0));
    context.expectKind(gizmo, shape.kind, argumentAt(call, 0));
    const useLocal = context.compileValue(argumentAt(call, 1));
    if (useLocal.kind !== "boolean") {
        context.fail(
            argumentAt(call, 1),
            `${shape.setLocal} takes a boolean, received ` +
                `${useLocal.kind}.`,
        );
    }
    return {
        kind: "void",
        cpp: COMPOSITE_GIZMO_CPP.setLocal(
            context.requireEngine(gizmo, call),
            gizmo.cpp,
            useLocal.cpp,
        ),
    };
}

/** `dispose<Composite>Gizmo(gizmo, layer)`. */
function compileCompositeDispose(
    context: GizmoIntrinsicContext,
    shape: CompositeGizmoShape,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 2);
    const gizmo = context.compileValue(argumentAt(call, 0));
    const layer = context.compileValue(argumentAt(call, 1));
    context.expectKind(gizmo, shape.kind, argumentAt(call, 0));
    context.expectKind(layer, "utility-layer", argumentAt(call, 1));
    context.expectSameEngine(gizmo, layer, call);
    return {
        kind: "void",
        cpp: COMPOSITE_GIZMO_CPP.dispose(
            context.requireEngine(gizmo, call),
            gizmo.cpp,
            layer.cpp,
        ),
    };
}

/**
 * The attached node, as a handle that survives an absent one.
 *
 * The pin detaches rather than throwing: `attach<X>GizmoToNode` assigns
 * `gizmo.attachedNode = node` for a null node too, and the follow returns
 * early on it (`gizmo-core.js`). The generated follow already implements
 * that guard as `attached_node.value >= meshes.size()`, and a
 * default-constructed handle carries `invalid_handle`, so passing the
 * empty handle IS the detach. Dereferencing the optional instead throws
 * `std::bad_optional_access` from inside the scene's own pointer
 * callback -- a crash no static capture pose can reach, because the
 * parity run never clicks.
 */
function attachedNodeCpp(node: Value): string {
    const found = presenceFlagCpp(node);
    return found === undefined
        ? node.cpp
        : `(${found} ? ${node.cpp} : ${handleCppType("mesh")}{})`;
}

/** `attach<Widget>GizmoToNode(gizmo, node)`. */
function compileEditGizmoAttach(
    context: GizmoIntrinsicContext,
    shape: EditGizmoShape,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 2);
    const gizmo = context.compileValue(argumentAt(call, 0));
    const node = context.compileValue(argumentAt(call, 1));
    context.expectKind(gizmo, shape.kind, argumentAt(call, 0));
    context.expectKind(node, "mesh", argumentAt(call, 1));
    context.expectSameEngine(gizmo, node, call);
    return {
        kind: "void",
        cpp: editGizmoAttachCpp(
            context.requireEngine(gizmo, call),
            gizmo.cpp,
            attachedNodeCpp(node),
        ),
    };
}

/** `createBoundingBoxGizmo(engine, layer, options?)`. */
function compileBoundingBoxGizmo(
    context: GizmoIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 3);
    const engine = context.compileValue(argumentAt(call, 0));
    const layer = context.compileValue(argumentAt(call, 1));
    context.expectKind(engine, "engine", argumentAt(call, 0));
    context.expectKind(layer, "utility-layer", argumentAt(call, 1));
    context.expectSameEngine(engine, layer, call);
    const options = call.arguments[2]
        ? context.expectObjectLiteral(call.arguments[2])
        : undefined;
    if (options) {
        validateObjectProperties(
            context,
            options,
            BOUNDING_BOX_GIZMO.options.map(({ name }) => name),
            BOUNDING_BOX_GIZMO.optionsRefusal,
        );
    }
    const supplied = BOUNDING_BOX_GIZMO.options.map((option) =>
        compileGizmoOption(
            context,
            BOUNDING_BOX_GIZMO.factory,
            option,
            options ? context.objectProperty(options, option.name) : undefined,
        ),
    );
    for (const feature of BOUNDING_BOX_GIZMO.features)
        context.reachFeature(feature, call);
    return {
        kind: "bounding-box-gizmo",
        cpp: BOUNDING_BOX_GIZMO.cpp(engine.cpp, layer.cpp, supplied),
        engineCpp: engine.cpp,
    };
}

/**
 * `attachBoundingBoxGizmoToNode(gizmo, node)`.
 *
 * The pinned parameter is a `SceneNode`, which upstream is one type over
 * both a mesh and a transform node. This port keeps them in separate
 * tables, and what the attach binds is read back by two things -- the
 * node's world matrix and the parent-chain test that decides which of the
 * main scene's meshes the bounds walk folds in -- so the record carries
 * one identity. A mesh target refuses by name rather than being bound to
 * a handle both readers would misread.
 */
function compileBoundingBoxAttach(
    context: GizmoIntrinsicContext,
    call: ts.CallExpression,
): Value {
    context.expectArgumentCount(call, 2, 2);
    const gizmo = context.compileValue(argumentAt(call, 0));
    const node = context.compileValue(argumentAt(call, 1));
    context.expectKind(gizmo, "bounding-box-gizmo", argumentAt(call, 0));
    if (node.kind !== "transform-node") {
        context.fail(
            argumentAt(call, 1),
            "attachBoundingBoxGizmoToNode binds a transform node here, " +
                `received ${node.kind}. The pinned parameter is a ` +
                "SceneNode, which upstream covers a mesh as well; this " +
                "port keeps the two in separate tables and the bounds " +
                "walk tests each candidate mesh's parent chain against " +
                "the bound handle, so a mesh target would need its own " +
                "identity in the record and its own arm in both readers.",
        );
    }
    context.expectSameEngine(gizmo, node, call);
    return {
        kind: "void",
        cpp: BOUNDING_BOX_GIZMO.attachCpp(
            context.requireEngine(gizmo, call),
            gizmo.cpp,
            node.cpp,
        ),
    };
}

export function compileGizmoIntrinsic(
    context: GizmoIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    for (const shape of EDIT_GIZMOS) {
        if (importedName === shape.factory) {
            return compileEditGizmo(context, shape, call);
        }
        if (importedName === shape.attach) {
            return compileEditGizmoAttach(context, shape, call);
        }
    }
    for (const shape of COMPOSITE_GIZMOS) {
        if (importedName === shape.factory) {
            return compileCompositeGizmo(context, shape, call);
        }
        if (importedName === shape.attach) {
            return compileCompositeAttach(context, shape, call);
        }
        if (importedName === shape.setLocal) {
            return compileCompositeLocalCoordinates(context, shape, call);
        }
        if (importedName === shape.dispose) {
            return compileCompositeDispose(context, shape, call);
        }
    }
    switch (importedName) {
        case "registerPointerDrag": {
            return compilePointerDragRegistration(context, call);
        }

        case "isGizmoDragging":
        case "isGizmoPickPending":
        case "isGizmoInteracting":
            context.expectArgumentCount(call, 1, 1);
            return {
                kind: "boolean",
                cpp: gizmoPointerStateCpp(
                    pointerDispatcherCpp(
                        context,
                        context.compileValue(argumentAt(call, 0)),
                        call,
                    ),
                    importedName,
                ),
            };

        case "createBoundingBoxGizmo":
            return compileBoundingBoxGizmo(context, call);

        case "attachBoundingBoxGizmoToNode":
            return compileBoundingBoxAttach(context, call);

        case "createUtilityLayer": {
            context.expectArgumentCount(call, 2, 2);
            const scene = compileOverlayBase(context, argumentAt(call, 0));
            const targets = compileOverlayTargets(
                context,
                scene,
                argumentAt(call, 1),
            );
            for (const feature of UTILITY_LAYER_FEATURES)
                context.reachFeature(feature, call);
            return {
                kind: "utility-layer",
                cpp: utilityLayerCpp(scene.cpp, targets),
                engineCpp: context.requireEngine(scene, call),
            };
        }

        case "registerUtilityLayer": {
            context.expectArgumentCount(call, 1, 1);
            const layer = context.compileValue(argumentAt(call, 0));
            context.expectKind(layer, "utility-layer", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: utilityLayerRegistrationCpp(
                    context.requireEngine(layer, call),
                    layer.cpp,
                ),
            };
        }

        case "disposeUtilityLayer": {
            context.expectArgumentCount(call, 1, 1);
            const layer = context.compileValue(argumentAt(call, 0));
            context.expectKind(layer, "utility-layer", argumentAt(call, 0));
            return {
                kind: "void",
                cpp:
                    `bbl::dispose_utility_layer(` +
                    `${context.requireEngine(layer, call)}, ${layer.cpp})`,
            };
        }

        case "createCameraGizmo": {
            context.expectArgumentCount(call, 2, 3);
            refuseOptions(context, call, "createCameraGizmo");
            const engine = context.compileValue(argumentAt(call, 0));
            const layer = context.compileValue(argumentAt(call, 1));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            context.expectKind(layer, "utility-layer", argumentAt(call, 1));
            context.expectSameEngine(engine, layer, call);
            context.reachFeature("gizmo:camera", call);
            // What the pinned camera-gizmo body builds: BJS
            // `_CreateCameraMesh` is a box plus three cylinders, and the
            // frustum wireframe is twelve more cylinders. Reached at this
            // factory because that is where the pin reaches them.
            context.reachFeature("mesh:box", call);
            context.reachFeature("mesh:cylinder", call);
            return {
                kind: "camera-gizmo",
                cpp:
                    `bbl::create_camera_gizmo(` +
                    `${engine.cpp}, ${layer.cpp})`,
                engineCpp: engine.cpp,
            };
        }

        case "attachCameraGizmoToCamera": {
            context.expectArgumentCount(call, 2, 2);
            const gizmo = context.compileValue(argumentAt(call, 0));
            const camera = context.compileValue(argumentAt(call, 1));
            context.expectKind(gizmo, "camera-gizmo", argumentAt(call, 0));
            context.expectKind(camera, "camera", argumentAt(call, 1));
            context.expectSameEngine(gizmo, camera, call);
            return {
                kind: "void",
                cpp:
                    `bbl::attach_camera_gizmo_to_camera(` +
                    `${context.requireEngine(gizmo, call)}, ` +
                    `${gizmo.cpp}, ${camera.cpp})`,
            };
        }

        case "createLightGizmo": {
            context.expectArgumentCount(call, 2, 3);
            refuseOptions(context, call, "createLightGizmo");
            const engine = context.compileValue(argumentAt(call, 0));
            const layer = context.compileValue(argumentAt(call, 1));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            context.expectKind(layer, "utility-layer", argumentAt(call, 1));
            context.expectSameEngine(engine, layer, call);
            context.reachFeature("gizmo:light", call);
            // What the pinned light-gizmo body builds: a sphere per type,
            // the cylinder rays of `_CreateLightLines`, and the hemisphere
            // dome it assembles itself through `createMeshFromData`.
            context.reachFeature("mesh:sphere", call);
            context.reachFeature("mesh:cylinder", call);
            context.reachFeature("mesh:from-data", call);
            return {
                kind: "light-gizmo",
                cpp:
                    `bbl::create_light_gizmo(` + `${engine.cpp}, ${layer.cpp})`,
                engineCpp: engine.cpp,
            };
        }

        case "attachLightGizmoToLight": {
            context.expectArgumentCount(call, 2, 2);
            const gizmo = context.compileValue(argumentAt(call, 0));
            const light = context.compileValue(argumentAt(call, 1));
            context.expectKind(gizmo, "light-gizmo", argumentAt(call, 0));
            context.expectKind(light, "light", argumentAt(call, 1));
            context.expectSameEngine(gizmo, light, call);
            // Which geometry the attach builds follows the light's TYPE,
            // and the record carries it -- the same tag the per-frame
            // follow asks for the position and direction arms.
            return {
                kind: "void",
                cpp:
                    `bbl::attach_light_gizmo_to_light(` +
                    `${context.requireEngine(gizmo, call)}, ` +
                    `${gizmo.cpp}, ${light.cpp})`,
            };
        }

        default:
            return undefined;
    }
}
