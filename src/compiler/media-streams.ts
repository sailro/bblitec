import ts from "typescript";
import type { DataLowerer } from "./data-lowering.js";
import { CANVAS_CAPTURE_STREAM } from "./dom-lowerings.js";
import { type DataType } from "./data-types.js";
import type { LoweringServices } from "./lowering-services.js";
import { pinCpp } from "./evaluation-order.js";
import { resolvedDomApi } from "./symbols.js";
import type { Value } from "./types.js";
import { undefinedOnly } from "./type-facts.js";

/**
 * MediaStream and MediaStreamTrack objects (`bblite/pal_media_stream.hpp`):
 * construction, track sets, track lifecycle, `canvas.captureStream`, and the
 * MediaRecorder no native encoder backs: `isTypeSupported` is false for
 * every type and construction throws NotSupportedError, so a recorder or a
 * recording event never exists and its members are unreachable.
 */

const STREAM: DataType = { kind: "handle", handle: "media-stream" };

function reachMediaStreams(
    context: Pick<LoweringServices, "reachFeature" | "reachJsData">,
    node: ts.Node,
): void {
    context.reachFeature("platform:media-stream", node);
    context.reachJsData();
}

function mediaStreamValue(cpp: string): Value {
    return { kind: "media-stream", cpp, dataType: STREAM, impure: true };
}

/** `canvas.captureStream(frameRate)` on a retained canvas element. */
export function compileCanvasCaptureStream(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    element: Value,
): Value | undefined {
    const context = lowerer.context;
    if (resolvedDomApi(context.checker, call) !== CANVAS_CAPTURE_STREAM)
        return undefined;
    context.expectArgumentCount(call, 0, 1);
    reachMediaStreams(context, call);
    const canvas = pinCpp(context, element.cpp, "captured_canvas");
    const rate = call.arguments[0]
        ? lowerer.compileForSink(call.arguments[0], {
              kind: "optional",
              inner: { kind: "number" },
          })
        : "bbl::js::Nullable<double>{}";
    return mediaStreamValue(
        `(static_cast<void>(${canvas}), bbl::pal::canvas_capture_stream(${rate}))`,
    );
}

/**
 * A member of a never-constructed recorder or recording event: the receiver
 * is evaluated, and what follows is unreachable by construction.
 */
function uninhabitedMember(
    lowerer: DataLowerer,
    owner: Value,
    member: string,
    result: DataType | undefined,
    node: ts.Node,
): Value {
    const context = lowerer.context;
    const type = owner.dataType;
    const name = type?.kind === "uninhabited-object" ? type.name : "object";
    reachMediaStreams(context, node);
    const receiver = pinCpp(context, owner.cpp, "uninhabited_receiver");
    const label = context.cppString(`${name}.${member}`);
    if (!result)
        return {
            kind: "void",
            cpp: `(static_cast<void>(${receiver}), bbl::pal::uninhabited_member<void>(${label}))`,
        };
    return {
        ...lowerer.leafValue(
            `(static_cast<void>(${receiver}), bbl::pal::uninhabited_member<${context.dataTypes.cppType(result)}>(${label}))`,
            result,
        ),
        impure: true,
    };
}

/** A property of a MediaRecorder or BlobEvent, which no native value holds. */
export function uninhabitedProperty(
    lowerer: DataLowerer,
    owner: Value,
    property: string,
    access: ts.Node | undefined,
): Value | undefined {
    if (owner.dataType?.kind !== "uninhabited-object") return undefined;
    const context = lowerer.context;
    const result =
        access && ts.isExpression(access)
            ? context.dataTypes.fromTsType(
                  context.checker.getTypeAtLocation(access),
                  access,
              )
            : undefined;
    if (!result)
        return context.fail(
            access ?? context.sourceFile,
            `${owner.dataType.name}.${property} has no owned native representation.`,
        );
    return uninhabitedMember(lowerer, owner, property, result, access!);
}

/** A method of a MediaRecorder or BlobEvent: its arguments are never evaluated. */
export function compileUninhabitedMethod(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value | undefined {
    const context = lowerer.context;
    const returned = context.checker.getTypeAtLocation(call);
    const result = undefinedOnly(returned)
        ? undefined
        : context.dataTypes.fromTsType(returned, call);
    if (result === undefined && !undefinedOnly(returned))
        return context.fail(
            call,
            `${method} has no owned native representation of its result.`,
        );
    return uninhabitedMember(lowerer, owner, method, result, call);
}
