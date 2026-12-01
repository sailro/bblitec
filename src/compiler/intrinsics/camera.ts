import {
    ENGINE_OPERATIONS,
    GEOSPATIAL_CAMERA,
    ORTHOGRAPHIC_PLANES,
    orthographicBoundsCpp,
} from "../../engine-operations.js";
import { EmissionSet, writable } from "../emission-transaction.js";
import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { argumentAt } from "../syntax.js";
import {
    staticNumberValue,
    staticVec3Value,
    type PositiveIntegerContext,
} from "../option-helpers.js";
import { isAbsentValue, presenceFlagCpp, type Value } from "../types.js";
import type { IntrinsicCallContext } from "./context.js";
import {
    CAMERA_LIMIT_PROPERTIES,
    cameraLimitsCpp,
    cameraLimitsWrite,
} from "../camera-setters.js";
import { recordAt } from "../record-access.js";
import { isNullable } from "../type-facts.js";

/** A camera's position is read from its record where it runs: no composition row is recorded. */
export const runtimeOnlyCameraIntrinsics: ReadonlySet<string> = new EmissionSet(
    ["getCameraPosition"],
);

export interface CameraIntrinsicContext
    extends
        IntrinsicCallContext,
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "dataTypes"
            | "checker"
            | "bindings"
            | "reachJsData"
            | "reachJson"
            | "cppString"
            | "allocateTemporaryCppName"
            | "emit"
            | "dataLowerer"
            | "compileVec3"
            | "compileNumber"
            | "expectObjectLiteral"
            | "objectProperty"
            | "requireEngine"
            | "requireDefaultEngine"
            | "expectSameEngine"
            | "vec3FromRecord"
            | "fail"
        > {}

/**
 * A Vec3 argument a scene COMPUTES.
 *
 * `compileVec3` folds the literal shapes and resolves a record reached
 * through a name, but scene 225 hands the geospatial centre straight out of
 * its own lat/long helper -- a call whose value is the pin's `{ x, y, z }`
 * record. It binds to a temporary first, because reading three lanes off
 * the call expression would evaluate the call three times.
 */
function compileVec3Argument(
    context: CameraIntrinsicContext,
    expression: ts.Expression,
): string {
    if (!ts.isCallExpression(expression)) {
        return context.compileVec3(expression, "double");
    }
    const value = context.compileValue(expression);
    if (value.kind !== "data" || value.dataType?.kind !== "struct") {
        context.fail(expression, "Expected a Vec3 record { x, y, z }.");
    }
    const name = context.allocateTemporaryCppName("vec3");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: name,
        initializer: value.cpp,
    });
    return context.vec3FromRecord(
        { ...value, cpp: name },
        expression,
        "double",
    );
}

/**
 * The camera's construction as static numbers, when every argument is one.
 *
 * Only one consumer reads it -- the node-particle driver, whose flow-map
 * build derives a view-projection from the scene's camera -- and a camera
 * whose arguments are not literals simply carries no program, which that
 * consumer refuses by name.
 */
function arcRotateProgram(
    context: CameraIntrinsicContext,
    call: ts.CallExpression,
): Value["cameraProgram"] | undefined {
    // Folded rather than read as a literal: the corpus writes
    // `-Math.PI / 2`, which is a constant expression. Both halves of the
    // program -- these arguments and the property writes that follow -- go
    // through the same folder, so one cannot accept what the other drops.
    const scalar = (index: number): number | undefined =>
        staticNumberValue(context, argumentAt(call, index));
    const alpha = scalar(0);
    const beta = scalar(1);
    const radius = scalar(2);
    const target = staticVec3Value(context, argumentAt(call, 3));
    if (
        alpha === undefined ||
        beta === undefined ||
        radius === undefined ||
        !target
    ) {
        return undefined;
    }
    return {
        kind: "arc-rotate",
        alpha,
        beta,
        radius,
        target,
        properties: [],
    };
}

function typeMayBeAbsent(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    return isNullable(checker.getTypeAtLocation(expression));
}

/**
 * Record a write to a camera record on that camera's replayable program, or
 * drop the program when the write cannot be replayed.
 *
 * The polarity is deliberate. A recorded program is only worth anything if
 * it describes the camera the scene actually built, and there are several
 * places that write `engine.cameras[...]` -- through the camera handle,
 * through `scene.camera`, and through the vector setters. An unrecognised
 * write therefore has to *invalidate*, so a site that forgets to call this
 * leaves the program stale only if it also forgets the write is a write.
 * Its one consumer -- the node-particle flow-map build, which replays the
 * camera at generation -- then refuses by name instead of baking against a
 * view-projection the scene never had.
 */
export function noteCameraRecordWrite(
    context: PositiveIntegerContext,
    camera: Value | undefined,
    property: string,
    value: ts.Expression | undefined,
    simple: boolean,
): void {
    if (!camera?.cameraProgram) return;
    const written = value ? staticNumberValue(context, value) : undefined;
    if (!simple || written === undefined) {
        delete writable(camera).cameraProgram;
        return;
    }
    writable(camera.cameraProgram.properties).push([property, written]);
}

/** The lanes of the pin's `NormalizedViewport`, in its native order. */
export const CAMERA_VIEWPORT_LANES = ["x", "y", "width", "height"] as const;

/**
 * Why a camera viewport lane refuses; undefined for a fraction generation
 * knows inside [0, 1]. The pinned render task multiplies the raw fraction
 * by the target extent where `resolveCameraViewport` clamps it first, so
 * the two agree only there, and this port emits the clamping one. A lane
 * it cannot prove is inside refuses too (`{ x: t, width: 1 - t }`).
 */
export function cameraViewportLaneRefusal(
    name: string,
    fraction: number | undefined,
): string | undefined {
    return fraction === undefined || fraction < 0 || fraction > 1
        ? `A camera viewport '${name}' must be a generation-known fraction ` +
              "inside [0, 1]: the pinned render task multiplies the raw " +
              "fraction by the target extent where resolveCameraViewport " +
              "clamps it first, so the two agree only there -- and this port " +
              "emits the clamping one."
        : undefined;
}

/**
 * `camera.viewport = { x, y, width, height }` on a camera's record, its
 * lanes doubles (`getEffectiveAspectRatio` divides them as JavaScript
 * numbers before the projection's float32 store).
 */
export function cameraViewportStoreCpp(
    record: string,
    lanes: readonly string[],
): string {
    return `${record}.viewport = bbl::NormalizedViewport{${lanes.join(", ")}};`;
}

export function compileCameraIntrinsic(
    context: CameraIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    switch (importedName) {
        case "createArcRotateCamera": {
            context.expectArgumentCount(call, 4, 4);
            const engine = context.requireDefaultEngine(call);
            for (const feature of ENGINE_OPERATIONS.createArcRotateCamera
                .features)
                context.reachFeature(feature, call);
            const program = arcRotateProgram(context, call);
            return {
                ...(program ? { cameraProgram: program } : {}),
                kind: "camera",
                cpp: ENGINE_OPERATIONS.createArcRotateCamera.spell(engine, [
                    context.compileNumber(argumentAt(call, 0), "double"),
                    context.compileNumber(argumentAt(call, 1), "double"),
                    context.compileNumber(argumentAt(call, 2), "double"),
                    context.compileVec3(argumentAt(call, 3), "double"),
                ]),
                engineCpp: engine,
                cameraKind: "arc-rotate",
            };
        }

        case "createDefaultCamera": {
            context.expectArgumentCount(call, 1, 1);
            const scene = context.compileValue(argumentAt(call, 0));
            context.expectKind(scene, "scene", argumentAt(call, 0));
            const engine = context.requireEngine(scene, call);
            for (const feature of ENGINE_OPERATIONS.createDefaultCamera
                .features)
                context.reachFeature(feature, call);
            return {
                kind: "camera",
                cpp: ENGINE_OPERATIONS.createDefaultCamera.spell(engine, [
                    scene.cpp,
                ]),
                engineCpp: engine,
                cameraKind: "arc-rotate",
            };
        }

        case "createFreeCamera": {
            context.expectArgumentCount(call, 2, 2);
            const engine = context.requireDefaultEngine(call);
            for (const feature of ENGINE_OPERATIONS.createFreeCamera.features)
                context.reachFeature(feature, call);
            return {
                kind: "camera",
                cpp: ENGINE_OPERATIONS.createFreeCamera.spell(engine, [
                    context.compileVec3(argumentAt(call, 0), "double"),
                    context.compileVec3(argumentAt(call, 1), "double"),
                ]),
                engineCpp: engine,
                cameraKind: "free",
            };
        }

        case "createBankedFreeCamera": {
            context.expectArgumentCount(call, 2, 3);
            const engine = context.requireDefaultEngine(call);
            context.reachFeature("camera:free", call);
            return {
                kind: "camera",
                cpp:
                    `bbl::create_banked_free_camera(` +
                    `${engine}, ` +
                    `${context.compileVec3(argumentAt(call, 0), "double")}, ` +
                    `${context.compileVec3(argumentAt(call, 1), "double")}, ` +
                    `${call.arguments[2] ? context.compileVec3(argumentAt(call, 2), "double") : "bbl::Vec3d{0.0, 1.0, 0.0}"})`,
                engineCpp: engine,
                cameraKind: "free",
            };
        }

        // src/camera/geospatial-camera.ts: the factory takes one option,
        // the planet radius, and derives every limit and the resting pose
        // from it. The record it builds is a JavaScript-number record like
        // the other two factories', so the radius stays a double.
        case "createGeospatialCamera": {
            context.expectArgumentCount(call, 1, 1);
            const engine = context.requireDefaultEngine(call);
            const options = context.expectObjectLiteral(argumentAt(call, 0));
            const planetRadius = context.objectProperty(
                options,
                "planetRadius",
            );
            if (!planetRadius) {
                context.fail(
                    argumentAt(call, 0),
                    "createGeospatialCamera requires a planetRadius.",
                );
            }
            context.reachFeature(GEOSPATIAL_CAMERA.feature, call);
            return {
                kind: "camera",
                cpp: GEOSPATIAL_CAMERA.create(
                    engine,
                    context.compileNumber(planetRadius, "double"),
                ),
                engineCpp: engine,
                cameraKind: "geospatial",
            };
        }

        // The pin's own four-field delta (`GEOSPATIAL_CAMERA.orientationDelta`).
        case "setGeospatialOrientation": {
            context.expectArgumentCount(call, 2, 2);
            const camera = context.compileValue(argumentAt(call, 0));
            context.expectKind(camera, "camera", argumentAt(call, 0));
            if (camera.cameraKind !== "geospatial") {
                context.fail(
                    argumentAt(call, 0),
                    "setGeospatialOrientation requires a GeospatialCamera.",
                );
            }
            const orientation = context.expectObjectLiteral(
                argumentAt(call, 1),
            );
            const scalar = (field: "yaw" | "pitch" | "radius") => {
                const value = context.objectProperty(orientation, field);
                return value && context.compileNumber(value, "double");
            };
            const yaw = scalar("yaw");
            const pitch = scalar("pitch");
            const radius = scalar("radius");
            const center = context.objectProperty(orientation, "center");
            context.reachFeature(GEOSPATIAL_CAMERA.feature, call);
            const engine = context.requireEngine(camera, call);
            return {
                kind: "void",
                cpp: GEOSPATIAL_CAMERA.orientation(
                    engine,
                    camera.cpp,
                    GEOSPATIAL_CAMERA.orientationDelta({
                        yaw,
                        pitch,
                        radius,
                        center: center && compileVec3Argument(context, center),
                    }),
                ),
            };
        }

        // src/camera/geospatial-camera-controls.ts. The attach itself is
        // the same one line every camera hook is -- the pinned function
        // installs canvas listeners and one scene._beforeRender hook and
        // makes no camera the scene's -- and the input half lives in the
        // platform layer beside the other two cameras'.
        case "attachGeospatialControls": {
            context.expectArgumentCount(call, 3, 3);
            const camera = context.compileValue(argumentAt(call, 0));
            context.expectKind(camera, "camera", argumentAt(call, 0));
            if (camera.cameraKind !== "geospatial") {
                context.fail(
                    argumentAt(call, 0),
                    "attachGeospatialControls requires a GeospatialCamera.",
                );
            }
            const scene = context.compileValue(argumentAt(call, 2));
            context.expectKind(scene, "scene", argumentAt(call, 2));
            context.expectSameEngine(camera, scene, call);
            context.reachFeature(GEOSPATIAL_CAMERA.feature, call);
            const engine = context.requireEngine(camera, call);
            return {
                kind: "data",
                cpp: GEOSPATIAL_CAMERA.attachControls(
                    engine,
                    camera.cpp,
                    scene.cpp,
                ),
                dataType: { kind: "function", parameters: [] },
            };
        }

        case "enableOrthographicCamera": {
            context.expectArgumentCount(call, 1, 2);
            const camera = context.compileValue(argumentAt(call, 0));
            context.expectKind(camera, "camera", argumentAt(call, 0));
            let halfHeight = "1.0";
            const planes = new Map<string, string>(
                ORTHOGRAPHIC_PLANES.map((name) => [name, "std::nullopt"]),
            );
            const options = call.arguments[1];
            if (options) {
                const object = context.expectObjectLiteral(options);
                for (const plane of planes.keys()) {
                    const value = context.objectProperty(object, plane);
                    if (value)
                        planes.set(
                            plane,
                            `bbl::js::Nullable<double>(${context.dataLowerer.compileForSink(
                                value,
                                {
                                    kind: "optional",
                                    inner: { kind: "number" },
                                },
                            )}).to_optional()`,
                        );
                }
                const value = context.objectProperty(object, "halfHeight");
                if (value) {
                    halfHeight = context.compileNumber(value, "double");
                }
            }
            const operation = ENGINE_OPERATIONS.enableOrthographicCamera;
            for (const feature of operation.features)
                context.reachFeature(feature, call);
            const engine = context.requireEngine(camera, call);
            return {
                kind: "camera-ortho",
                cpp: operation.spell(engine, [
                    camera.cpp,
                    orthographicBoundsCpp(halfHeight, [...planes.values()]),
                ]),
                engineCpp: engine,
            };
        }

        // src/camera/camera.ts: `{ x: w[12], y: w[13], z: w[14] }` off
        // the camera's own world matrix, lowered as `camera_position` in
        // `camera_math.hpp` beside the matrix it reads. What is left here
        // is the record the scene sees.
        case "getCameraPosition": {
            context.expectArgumentCount(call, 1, 1);
            const camera = context.compileValue(argumentAt(call, 0));
            context.expectKind(camera, "camera", argumentAt(call, 0));
            const resultType = context.dataTypes.fromTsType(
                context.checker.getTypeAtLocation(call),
                call,
            );
            // A record type the program also holds as documents (a parsed
            // position shares it) receives a fresh document of the lanes.
            if (resultType?.kind === "json") {
                const engine = context.requireEngine(camera, call);
                context.reachJson();
                const lanes = ["x", "y", "z"]
                    .map(
                        (lane) =>
                            `own.emplace_back(${context.cppString(lane)}, bbl::js::json_value(eye.${lane}));`,
                    )
                    .join(" ");
                return {
                    kind: "data",
                    cpp:
                        `([&]() -> bbl::js::JsonValue { ` +
                        `const bbl::Vec3d eye = bbl::upstream::camera_position(` +
                        `${recordAt(`${engine}.cameras`, camera.cpp)}); ` +
                        `bbl::js::JsonValue::Object own; ${lanes} ` +
                        `return bbl::js::JsonValue::from_object(std::move(own)); }())`,
                    dataType: resultType,
                    engineCpp: engine,
                };
            }
            if (resultType?.kind !== "struct") {
                context.fail(
                    call,
                    "getCameraPosition must return the pin's own " +
                        "{ x, y, z } record.",
                );
            }
            const fields = context.dataTypes.structFields(
                resultType.name,
                call,
            );
            if (
                fields.length !== 3 ||
                !fields.every(
                    (field, index) =>
                        field.name === ["x", "y", "z"][index] &&
                        field.type.kind === "number",
                )
            ) {
                context.fail(
                    call,
                    "getCameraPosition must return the pin's own " +
                        "{ x, y, z } record.",
                );
            }
            const engine = context.requireEngine(camera, call);
            // The lanes come from `camera_position`, which the camera
            // lowerer emits from the pin's own two-line body -- so the
            // matrix is composed once rather than once per component, and
            // the float-store rule is stated where it is ported.
            const position =
                `bbl::upstream::camera_position(` +
                `${recordAt(`${engine}.cameras`, camera.cpp)})`;
            const cppType = context.dataTypes.cppType(resultType);
            // Built through the data lowerer rather than braced here: the
            // reference-vs-value fork is stated in `structAggregate` alone,
            // which is why the hit records route through it too.
            const aggregate = context.dataLowerer.structAggregate(resultType, [
                "eye.x",
                "eye.y",
                "eye.z",
            ]);
            return {
                kind: "data",
                cpp:
                    `([&]() -> ${cppType} { ` +
                    `const bbl::Vec3d eye = ${position}; ` +
                    `return ${aggregate}; }())`,
                dataType: resultType,
                engineCpp: engine,
            };
        }

        case "getEffectiveAspectRatio": {
            context.expectArgumentCount(call, 3, 3);
            // The arguments are read in order before the pin's body runs.
            const cameraExpression = argumentAt(call, 0);
            const camera = context.bindings.pinValueToTemporary(
                context.compileValue(cameraExpression),
                "aspect_camera",
                cameraExpression,
            );
            const [width, height] = [1, 2].map(
                (index) =>
                    context.bindings.pinValueToTemporary(
                        {
                            kind: "number",
                            cpp: context.compileNumber(
                                argumentAt(call, index),
                                "double",
                            ),
                        },
                        "aspect_extent",
                    ).cpp,
            );
            // `camera?.viewport`: no camera scales the target's own ratio.
            const raw = `(${width} / ${height})`;
            if (isAbsentValue(camera))
                return {
                    kind: "number",
                    cpp: raw,
                    dataType: { kind: "number" },
                };
            context.expectKind(camera, "camera", cameraExpression);
            const engine = context.requireEngine(camera, call);
            const ratio = `bbl::upstream::effective_aspect_ratio(${recordAt(`${engine}.cameras`, camera.cpp)}, ${width}, ${height})`;
            const present = presenceFlagCpp(camera);
            return {
                kind: "number",
                cpp:
                    present === undefined
                        ? ratio
                        : `(${present} ? ${ratio} : ${raw})`,
                dataType: { kind: "number" },
            };
        }

        case "getViewMatrix":
        case "getProjectionMatrix":
        case "getViewProjectionMatrix": {
            const hasAspect = importedName !== "getViewMatrix";
            context.expectArgumentCount(
                call,
                hasAspect ? 2 : 1,
                hasAspect ? 2 : 1,
            );
            const cameraExpression = argumentAt(call, 0);
            const camera = context.bindings.pinValueToTemporary(
                context.compileValue(cameraExpression),
                "matrix_camera",
                cameraExpression,
            );
            context.expectKind(camera, "camera", cameraExpression);
            if (
                presenceFlagCpp(camera) !== undefined &&
                typeMayBeAbsent(context.checker, cameraExpression)
            ) {
                context.fail(
                    cameraExpression,
                    `${importedName} camera may be absent; guard it before the call.`,
                );
            }
            const engine = context.requireEngine(camera, call);
            context.reachJsData();
            context.reachFeature("camera:view-projection", call);
            let aspect = "";
            if (hasAspect) {
                const captured = context.bindings.pinValueToTemporary(
                    {
                        kind: "number",
                        cpp: context.compileNumber(
                            argumentAt(call, 1),
                            "double",
                        ),
                    },
                    "camera_aspect",
                );
                aspect = `, ${captured.cpp}`;
            }
            const getter =
                importedName === "getViewMatrix"
                    ? "get_camera_view_matrix"
                    : importedName === "getProjectionMatrix"
                      ? "get_camera_projection_matrix"
                      : "get_camera_view_projection_matrix";
            const result = context.allocateTemporaryCppName("camera_matrix");
            context.emit({
                kind: "declaration",
                type: "bbl::js::F32Array",
                name: result,
                initializer: `bbl::upstream::${getter}(${recordAt(`${engine}.cameras`, camera.cpp)}${aspect})`,
                attributes: "[[maybe_unused]] ",
            });
            return {
                kind: "data",
                cpp: result,
                dataType: { kind: "f32array" },
                engineCpp: engine,
            };
        }

        case "setCameraLimits": {
            context.expectArgumentCount(call, 2, 3);
            const camera = context.compileValue(argumentAt(call, 0));
            context.expectKind(camera, "camera", argumentAt(call, 0));
            if (camera.cameraKind && camera.cameraKind !== "arc-rotate") {
                context.fail(
                    argumentAt(call, 0),
                    "setCameraLimits requires an ArcRotateCamera.",
                );
            }
            const limits = context.expectObjectLiteral(argumentAt(call, 1));
            // A limit written undefined removes that wall.
            const limitsType = context.checker.getNonNullableType(
                context.checker.getTypeAtLocation(argumentAt(call, 1)),
            );
            const values = CAMERA_LIMIT_PROPERTIES.map((field) => {
                const value = context.objectProperty(limits, field);
                if (!value) return undefined;
                const member = context.checker.getPropertyOfType(
                    limitsType,
                    field,
                );
                return member &&
                    isNullable(context.checker.getTypeOfSymbol(member))
                    ? `bbl::js::Nullable<double>{${context.dataLowerer.compileForSink(value, { kind: "optional", inner: { kind: "number" } })}}.to_optional()`
                    : context.compileNumber(value, "double");
            });
            if (call.arguments[2]) {
                const scene = context.compileValue(call.arguments[2]);
                context.expectKind(scene, "scene", call.arguments[2]);
                context.expectSameEngine(camera, scene, call);
            }
            context.reachFeature("camera:arc-rotate", call);
            const engine = context.requireEngine(camera, call);
            return {
                kind: "void",
                cpp: cameraLimitsWrite(
                    engine,
                    camera.cpp,
                    cameraLimitsCpp(values),
                ),
            };
        }

        default:
            return undefined;
    }
}
