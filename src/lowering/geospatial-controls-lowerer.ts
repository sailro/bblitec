/**
 * `attachGeospatialControls`, lowered whole from
 * `src/camera/geospatial-camera-controls.ts` with the fly-to its double click
 * starts and the pure movement and zoom helpers it calls.
 *
 * The camera is its native record, the vectors the pin shares by identity
 * the record's own `Vec3d`s, and the pin's listener table the runtime's DOM
 * listeners (`bblite/geospatial_controls.hpp`): the platform dispatches the
 * pointer, wheel, touch and key events a browser would, in its order.
 */
import type { LoweringContext, LoweredSource } from "./context.js";
import { pinnedHeader } from "./pinned-header.js";
import {
    type CallAdapter,
    type MemberSpec,
    PinnedRecordModel,
    type RecordSpec,
} from "./pinned-record-lowerer.js";
import {
    arrayOf as array,
    descriptor,
    field,
    functionOf as fn,
    matrixValues,
    members,
    nativeObject,
    optionalOf as optional,
    reads,
    recordOf as record,
    recordScalars,
    type RecordShape,
    spelled,
    tupleOf,
} from "./record-shapes.js";

const CONTROLS = "src/camera/geospatial-camera-controls.ts";
const FLY = "src/camera/geospatial-camera-fly.ts";
const LIMITS = "src/camera/geospatial-limits.ts";
const CAMERA = "src/camera/geospatial-camera.ts";
const MODULES = [
    CONTROLS,
    FLY,
    LIMITS,
    CAMERA,
    "src/camera/geospatial-movement.ts",
] as const;

const { number, boolean, string, void: none } = recordScalars;
/** The native glue's namespace, `bblite/geospatial_controls.hpp`. */
const GLUE = "geospatial";

/** An event class and its members, over the native event the runtime dispatches. */
function eventRecord(
    pinned: readonly string[],
    cpp: string,
    entries: readonly (readonly [string, MemberSpec])[] = [],
): RecordSpec {
    return {
        pinned,
        cpp,
        reference: false,
        native: true,
        members: members([
            [
                "preventDefault",
                spelled(fn([], none), (owner) => `${owner}.prevent_default()`),
            ],
            ...entries,
        ]),
    };
}

/** The camera's own vector, shared by identity as the pin's object is. */
const cameraVector = (member: string): MemberSpec =>
    reads(
        record("Vec3"),
        (owner) => `${owner}.vector(&CameraRecord::${member})`,
    );
const cameraScalar = (member: string): MemberSpec =>
    reads(number, (owner) => `${owner}.record().${member}`);

/** A native ray's vector as the pin's tuple. */
function rayLanes(member: string): MemberSpec {
    return reads(
        tupleOf([number, number, number]),
        (owner) => `js::Tuple<3>(${owner}.${member})`,
    );
}

/** A handler of one of the event classes the table's targets dispatch. */
const listener: RecordShape = { kind: "native", cpp: `${GLUE}::Listener` };
const beforeRender: RecordShape = fn([number], none);

const RECORDS: readonly RecordSpec[] = [
    {
        pinned: ["Vec3"],
        cpp: "Vec3d",
        reference: true,
        native: true,
        structural: true,
        members: members([
            ["x", field(number)],
            ["y", field(number)],
            ["z", field(number)],
        ]),
    },
    descriptor("GeospatialLimits", "GeospatialLimits", [
        ["planetRadius", field(number, "planet_radius")],
        ["radiusMin", field(number, "radius_min")],
        ["radiusMax", field(number, "radius_max")],
    ]),
    {
        pinned: ["GeospatialCamera"],
        cpp: `${GLUE}::Camera`,
        reference: false,
        native: true,
        members: members([
            ["center", cameraVector("center")],
            ["position", cameraVector("position")],
            ["_lookAt", cameraVector("look_at")],
            ["yaw", cameraScalar("yaw")],
            ["pitch", cameraScalar("pitch")],
            ["radius", cameraScalar("radius")],
            [
                "limits",
                reads(
                    record("GeospatialLimits"),
                    (owner) => `${owner}.record().limits`,
                ),
            ],
            [
                "_setOrientation",
                spelled(
                    fn([number, number, number, record("Vec3")], none),
                    (owner, [yaw, pitch, radius, center]) =>
                        `upstream::geospatial_apply_orientation(${owner}.record(), ${yaw}, ${pitch}, ${radius}, *${center})`,
                ),
            ],
            [
                "_cancelFly",
                reads(
                    optional(fn([], none)),
                    (owner) => `${owner}.record().cancel_fly`,
                ),
            ],
        ]),
    },
    nativeObject(["SceneContext"], `${GLUE}::Scene`, [
        [
            "_beforeRender",
            reads(record("GeospatialBeforeRender"), (owner) => owner),
        ],
    ]),
    nativeObject(["GeospatialBeforeRender"], `${GLUE}::Scene`, [
        [
            "push",
            spelled(
                fn([beforeRender], none),
                (owner, [callback]) =>
                    `${GLUE}::before_render_push(${owner}, ${callback})`,
            ),
        ],
        [
            "indexOf",
            spelled(
                fn([beforeRender], number),
                (owner, [callback]) =>
                    `${GLUE}::before_render_index(${owner}, ${callback})`,
            ),
        ],
        [
            "splice",
            spelled(
                fn([number, number], none),
                (owner, [index, count]) =>
                    `${GLUE}::before_render_splice(${owner}, ${index}, ${count})`,
            ),
        ],
    ]),
    {
        pinned: ["EventTarget", "HTMLCanvasElement", "Window"],
        cpp: "DomEventTargetValue",
        reference: false,
        native: true,
        members: members([
            [
                "getBoundingClientRect",
                spelled(
                    fn([], record("DOMRect")),
                    (owner) => `${GLUE}::client_rect(${owner})`,
                ),
            ],
            [
                "width",
                reads(number, (owner) => `${GLUE}::canvas_width(${owner})`),
            ],
            [
                "height",
                reads(number, (owner) => `${GLUE}::canvas_height(${owner})`),
            ],
            [
                "setPointerCapture",
                spelled(
                    fn([number], none),
                    (owner, [id]) => `dom_set_pointer_capture(${owner}, ${id})`,
                ),
            ],
            [
                "releasePointerCapture",
                spelled(
                    fn([number], none),
                    (owner, [id]) =>
                        `dom_release_pointer_capture(${owner}, ${id})`,
                ),
            ],
            [
                "addEventListener",
                spelled(
                    fn(
                        [
                            string,
                            listener,
                            optional(record("AddEventListenerOptions")),
                        ],
                        none,
                    ),
                    (owner, args) =>
                        `${GLUE}::add_listener(${[owner, ...args].join(", ")})`,
                ),
            ],
            [
                "removeEventListener",
                spelled(
                    fn([string, listener], none),
                    (owner, args) =>
                        `${GLUE}::remove_listener(${[owner, ...args].join(", ")})`,
                ),
            ],
        ]),
    },
    descriptor("AddEventListenerOptions", `${GLUE}::ListenerOptions`, [
        ["passive", field(optional(boolean))],
    ]),
    descriptor("DOMRect", "UiClientRect", [
        ["left", field(number)],
        ["top", field(number)],
        ["width", field(number, "bounding_width")],
        ["height", field(number, "bounding_height")],
    ]),
    eventRecord(
        ["Event", "PointerEvent", "WheelEvent", "MouseEvent"],
        "PlatformMouseEvent",
        [
            ["clientX", field(number, "client_x")],
            ["clientY", field(number, "client_y")],
            ["deltaY", field(number, "delta_y")],
            ["button", field(number)],
            ["buttons", field(number)],
            ["pointerId", field(number, "pointer_id")],
        ],
    ),
    eventRecord(["KeyboardEvent"], "PlatformKeyboardEvent", [
        ["code", field(string)],
    ]),
    eventRecord(["TouchEvent"], "PlatformTouchEvent", [
        [
            "changedTouches",
            reads(
                array(record("Touch")),
                (owner) =>
                    `dom_touch_list(${owner}, DomTouchListKind::ChangedTouches)`,
            ),
        ],
    ]),
    descriptor("Touch", "DomTouch", [
        ["identifier", field(number)],
        ["clientX", field(number, "client_x")],
        ["clientY", field(number, "client_y")],
    ]),
    { pinned: ["PickResult"], cpp: "GeospatialPickResult", reference: false },
    {
        pinned: ["GeospatialControlOptions"],
        cpp: "GeospatialControlOptions",
        reference: false,
    },
    {
        pinned: ["GeospatialFlyOptions"],
        cpp: "GeospatialFlyOptions",
        reference: false,
    },
    descriptor("Ray", "PickRay", [
        ["origin", rayLanes("origin")],
        ["direction", rayLanes("direction")],
    ]),
];

const ADAPTERS: ReadonlyMap<string, CallAdapter> = new Map<string, CallAdapter>(
    [
        [
            "src/camera/camera.ts#getViewProjectionMatrix",
            {
                cpp: (argument) =>
                    `upstream::get_camera_view_projection_matrix(${argument(0)}.record(), ${argument(1)})`,
                parameters: [record("GeospatialCamera")],
            },
        ],
        [
            "src/picking/ray.ts#createPickingRay",
            {
                cpp: (argument) =>
                    `${GLUE}::picking_ray(upstream::picking_ray::create_picking_ray_array(${[0, 1, 2, 3, 4].map(argument).join(", ")}))`,
            },
        ],
        [
            "src/math/invert-mat4.ts#invertMat4",
            {
                cpp: (argument) =>
                    `upstream::invert_mat4(js::NumericArrayView(${argument(0)}))`,
            },
        ],
        [
            `${CAMERA}#computeLocalBasis`,
            {
                cpp: (argument) =>
                    `upstream::geospatial_local_basis(${[0, 1, 2, 3].map((index) => `*${argument(index)}`).join(", ")})`,
            },
        ],
        [
            `${CAMERA}#normalizeRadians`,
            {
                cpp: (argument) =>
                    `upstream::geospatial_normalize_radians(${argument(0)})`,
            },
        ],
    ],
);

/** The options the application passes, a record of the header. */
const OPTIONS = "GeospatialControlOptions";

export function lowerGeospatialControls(
    context: LoweringContext,
): LoweredSource {
    const symbolName = "attachGeospatialControls";
    const model = new PinnedRecordModel(
        context,
        context.store.program.modules([...MODULES]),
        {
            records: RECORDS,
            values: new Map([...matrixValues, ["EventListener", listener]]),
            adapters: ADAPTERS,
            globalValues: new Map([
                [
                    "window",
                    {
                        shape: record("EventTarget"),
                        cpp: `${GLUE}::window_target()`,
                    },
                ],
            ]),
            exported: new Set([`${CONTROLS}#${symbolName}`]),
        },
    );
    const { declarations, definitions } = model.lower([
        model.functionDeclaration(CONTROLS, symbolName),
    ]);
    const records = [
        "PickResult",
        "GeospatialFlyOptions",
        ...model.literalRecords(),
    ].filter(
        (name, index, names) =>
            names.indexOf(name) === index && !model.record(name).spec.native,
    );
    const attach = `js::Callback<void()> attach_geospatial_controls(
    Engine& engine, CameraHandle camera, DomEventTargetValue canvas, const Scene& scene,
    js::Nullable<GeospatialControlOptions> options)`;
    return {
        modulePath: CONTROLS,
        symbolName,
        header: pinnedHeader(
            ["<bblite/js_data.hpp>", "<bblite/runtime.hpp>"],
            `${model.structs([OPTIONS])}
// ${context.provenance(CONTROLS, symbolName)}
${attach};`,
            { namespace: "bbl" },
        ),
        source: `// ${context.provenance(CONTROLS, symbolName, `${FLY}#flyGeospatialCameraToAsync`)}
#include <bblite/upstream/geospatial_controls.hpp>
${[
    "bblite/geospatial_controls.hpp",
    "bblite/pinned_records.hpp",
    "bblite/upstream/camera_geospatial.hpp",
    "bblite/upstream/picking_ray.hpp",
    "bblite/upstream/pinned_mat4_create.hpp",
    "bblite/upstream/renderer_plan.hpp",
    ...model.includes,
]
    .map((header) => `#include <${header}>`)
    .join("\n")}
#include <cmath>
#include <string>
#include <utility>

namespace bbl {
namespace {
${model.structs(records)}
${declarations}
${definitions}
} // namespace

${attach} {
    const ${GLUE}::AttachingDocument document(dom_target_owner(canvas));
    return attach_geospatial_controls(${GLUE}::Camera{&engine, camera}, std::move(canvas),
                                      ${GLUE}::Scene{scene.state}, std::move(options));
}

} // namespace bbl
`,
    };
}
