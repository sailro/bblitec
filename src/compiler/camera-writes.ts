import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";
import { isPinnedType } from "./data-types.js";
import { cameraRecordField } from "./properties.js";
import type { Value } from "./types.js";
import { recordAt } from "./record-access.js";
import {
    cameraScalarWrite,
    cameraVectorComponentWrite,
} from "./camera-setters.js";

interface CameraWriteContext extends Pick<
    LoweringServices,
    | "checker"
    | "unwrap"
    | "compileValue"
    | "resolveRecordValue"
    | "resolveRecordMember"
    | "probeEmission"
    | "bindings"
    | "requireEngine"
    | "allocateTemporaryCppName"
    | "emit"
> {}

export function isCameraExpression(
    context: Pick<
        CameraWriteContext,
        "checker" | "bindings" | "resolveRecordMember" | "probeEmission"
    >,
    expression: ts.Expression,
): boolean {
    // Classification does not evaluate a receiver; the selected writer does.
    const value = ts.isIdentifier(expression)
        ? context.bindings.lookupOptional(expression)
        : ts.isPropertyAccessExpression(expression)
          ? context.probeEmission(
                () => context.resolveRecordMember(expression),
                () => false,
            )
          : undefined;
    return (
        value?.kind === "camera" ||
        isPinnedType(
            context.checker.getNonNullableType(
                context.checker.getTypeAtLocation(expression),
            ),
            [
                "Camera",
                "ArcRotateCamera",
                "FreeCamera",
                "BankedFreeCamera",
                "GeospatialCamera",
            ],
        )
    );
}

/** The camera scalars a write versions the camera through (`cameraScalarWrite`). */
export const CAMERA_SCALAR_WRITES: readonly string[] = [
    "alpha",
    "beta",
    "radius",
    "_yaw",
    "_pitch",
];

/** Resolve only an actual camera or its retained observable object. The
 * owner's handle is evaluated before the RHS, including a rebinding RHS. */
export function cameraNumberWrite(
    context: CameraWriteContext,
    expression: ts.Expression,
):
    | {
          camera: Value;
          property: string;
          current: string;
          write(value: string): string;
      }
    | undefined {
    const left = context.unwrap(expression);
    if (!ts.isPropertyAccessExpression(left)) return undefined;
    const ownerExpression = context.unwrap(left.expression);
    let camera: Value | undefined;
    let vector: Value["cameraVector"];
    let field: string | undefined;
    if (isCameraExpression(context, ownerExpression)) {
        if (!CAMERA_SCALAR_WRITES.includes(left.name.text)) return undefined;
        field = cameraRecordField(left.name.text);
        if (!field) return undefined;
        camera = context.compileValue(ownerExpression);
    } else if (["x", "y", "z"].includes(left.name.text)) {
        vector = context.probeEmission(
            () => context.resolveRecordValue(ownerExpression)?.cameraVector,
        );
        if (
            !vector &&
            ts.isPropertyAccessExpression(ownerExpression) &&
            ["target", "position", "upVector"].includes(
                ownerExpression.name.text,
            ) &&
            isCameraExpression(context, ownerExpression.expression)
        ) {
            vector = context.compileValue(ownerExpression).cameraVector;
        }
        camera = vector?.owner;
    }
    if (camera?.kind !== "camera") return undefined;
    const engine = context.requireEngine(camera, left);
    const handle = context.allocateTemporaryCppName("camera_write_owner");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: handle,
        initializer: camera.cpp,
    });
    const record = `${recordAt(`${engine}.cameras`, handle)}`;
    return vector
        ? {
              camera,
              property: vector.field,
              current: `${record}.${vector.field}.${left.name.text}`,
              write: (value) =>
                  `${cameraVectorComponentWrite(record, vector.field, left.name.text, value, true)};`,
          }
        : {
              camera,
              property: left.name.text,
              current: `${record}.${field!}`,
              write: (value) =>
                  `${cameraScalarWrite(record, field!, value, true)};`,
          };
}
