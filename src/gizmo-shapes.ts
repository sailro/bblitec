// The editing gizmos both pipelines lower: each widget's shape and the
// native calls it spells, one owner (the entry compiler's
// `compileEditGizmo`, the IR's engine operation rows).
import {
    handleCppType,
    type ResourceKind,
} from "./compiler/data-types/handles.js";
import { recordAt } from "./compiler/record-access.js";
import type { Feature } from "./compiler/types.js";

/**
 * One editing widget, as the factory and its attach call need to see it.
 *
 * The four differ in three things and share everything else: the options
 * member naming the widget's axis, the mesh factories the pinned body
 * calls, and the value kind that keeps one widget's attach call from
 * accepting another's handle.
 */
export interface EditGizmoShape {
    /** The pinned factory, for the refusal wording. */
    readonly factory: string;
    /** The pinned attach call this widget's handle belongs to. */
    readonly attach: string;
    readonly kind: ResourceKind;
    /** The generated native factory. */
    readonly cppFactory: string;
    /** `dragAxis`, `dragPlaneNormal` or `planeNormal`. */
    readonly axis: string;
    /**
     * The options past the axis the pinned factory defaults through a
     * `??`, in the order the generated factory takes them. Each travels
     * as the pin's own optional, so the default it falls back to stays in
     * the generated body where the pin writes it -- `color` is the first
     * of them for all four.
     */
    readonly options: readonly GizmoOption[];
    readonly feature: Feature;
    /** What the pinned body's own mesh factories build. */
    readonly meshFeatures: readonly Feature[];
}

/** One optional member of a gizmo options bag. */
export interface GizmoOption {
    readonly name: string;
    readonly kind: "number" | "boolean";
}

export const EDIT_GIZMOS: readonly EditGizmoShape[] = [
    {
        factory: "createAxisDragGizmo",
        attach: "attachAxisDragGizmoToNode",
        kind: "axis-drag-gizmo",
        cppFactory: "bbl::create_axis_drag_gizmo",
        axis: "dragAxis",
        options: [
            { name: "color", kind: "number" },
            { name: "thickness", kind: "number" },
        ],
        feature: "gizmo:axis-drag",
        meshFeatures: ["mesh:cylinder"],
    },
    {
        factory: "createAxisScaleGizmo",
        attach: "attachAxisScaleGizmoToNode",
        kind: "axis-scale-gizmo",
        cppFactory: "bbl::create_axis_scale_gizmo",
        axis: "dragAxis",
        options: [
            { name: "color", kind: "number" },
            { name: "thickness", kind: "number" },
            { name: "uniformScaling", kind: "boolean" },
        ],
        feature: "gizmo:axis-scale",
        // Three, because the pinned module imports three: the arrow arm's
        // box and cylinder, and the `centered` arm's octahedron, which
        // `uniformScaling` selects at run time inside `buildScaleArrow`.
        // Reached here because that is where the pin reaches them.
        meshFeatures: ["mesh:box", "mesh:cylinder", "mesh:polyhedron"],
    },
    {
        factory: "createPlaneDragGizmo",
        attach: "attachPlaneDragGizmoToNode",
        kind: "plane-drag-gizmo",
        cppFactory: "bbl::create_plane_drag_gizmo",
        axis: "dragPlaneNormal",
        options: [{ name: "color", kind: "number" }],
        feature: "gizmo:plane-drag",
        meshFeatures: ["mesh:plane"],
    },
    {
        factory: "createPlaneRotationGizmo",
        attach: "attachPlaneRotationGizmoToNode",
        kind: "plane-rotation-gizmo",
        cppFactory: "bbl::create_plane_rotation_gizmo",
        axis: "planeNormal",
        options: [
            { name: "color", kind: "number" },
            { name: "tessellation", kind: "number" },
            { name: "thickness", kind: "number" },
        ],
        feature: "gizmo:plane-rotation",
        meshFeatures: ["mesh:torus"],
    },
];

/**
 * One composite gizmo, as its three entry points need to see it.
 *
 * The pin declares all three in one module and builds each from the four
 * editing widgets (`EDIT_GIZMOS`), so what differs between them is the option bag the
 * factory takes, which widgets its body reaches, and the value kind that
 * keeps one composite's setter from accepting another's handle.
 */
export interface CompositeGizmoShape {
    readonly factory: string;
    readonly attach: string;
    readonly dispose: string;
    /** The pinned coordinate-mode fan-out, where the pin declares one. */
    readonly setLocal: string;
    readonly kind: ResourceKind;
    readonly cppFactory: string;
    readonly feature: Feature;
    /**
     * The options the pinned factory defaults through a `??`, in the
     * order the generated factory takes them. Each travels as the pin's
     * own optional so the default stays in the generated body.
     */
    readonly options: readonly GizmoOption[];
    /** Every feature the pinned body's own factory calls reach. */
    readonly reached: readonly Feature[];
}

export const COMPOSITE_GIZMOS: readonly CompositeGizmoShape[] = [
    {
        factory: "createPositionGizmo",
        attach: "attachPositionGizmoToNode",
        dispose: "disposePositionGizmo",
        setLocal: "setPositionGizmoLocalCoordinates",
        kind: "position-gizmo",
        cppFactory: "bbl::create_position_gizmo",
        feature: "gizmo:position",
        options: [
            { name: "planarEnabled", kind: "boolean" },
            { name: "thickness", kind: "number" },
        ],
        // The pinned body imports and calls both widget factories
        // unconditionally -- `planarEnabled` is a run-time ternary inside
        // it, not an import guard -- so both are reached where the pin
        // reaches them.
        reached: [
            "gizmo:axis-drag",
            "gizmo:plane-drag",
            "mesh:cylinder",
            "mesh:plane",
        ],
    },
    {
        factory: "createRotationGizmo",
        attach: "attachRotationGizmoToNode",
        dispose: "disposeRotationGizmo",
        setLocal: "setRotationGizmoLocalCoordinates",
        kind: "rotation-gizmo",
        cppFactory: "bbl::create_rotation_gizmo",
        feature: "gizmo:rotation",
        options: [
            { name: "tessellation", kind: "number" },
            { name: "thickness", kind: "number" },
        ],
        reached: ["gizmo:plane-rotation", "mesh:torus"],
    },
    {
        factory: "createScaleGizmo",
        attach: "attachScaleGizmoToNode",
        dispose: "disposeScaleGizmo",
        setLocal: "setScaleGizmoLocalCoordinates",
        kind: "scale-gizmo",
        cppFactory: "bbl::create_scale_gizmo",
        feature: "gizmo:scale",
        options: [{ name: "thickness", kind: "number" }],
        // The central uniform handle is `buildScaleArrow`'s `centered`
        // arm, whose octahedron is a `createPolyhedron` -- so a scale
        // composite reaches one mesh family the single widget does not.
        reached: [
            "gizmo:axis-scale",
            "mesh:box",
            "mesh:cylinder",
            "mesh:polyhedron",
        ],
    },
];

/**
 * Every feature a composite's factory reaches: its own, what its widgets'
 * factories reach, the rotation composite's pointer drag and picking, and
 * the transform nodes every sub-widget hangs off.
 */
export function compositeGizmoFeatures(
    shape: CompositeGizmoShape,
): readonly Feature[] {
    return [
        shape.feature,
        ...shape.reached,
        ...(shape.feature === "gizmo:rotation"
            ? (["gizmo:pointer-drag", "picking:gpu"] as const)
            : []),
        "mesh:transform-node",
        "mesh:parenting",
    ];
}

/** A composite's options bag naming another member refuses with this. */
export function compositeGizmoOptionsRefusal(
    shape: CompositeGizmoShape,
): string {
    return `${shape.factory} options support ${shape.options.map(({ name }) => name).join(" and ")}: those are the members the pinned factory declares.`;
}

/** A composite's native calls: its factory (its arguments past the layer each option, `gizmoOptionCpp`), its attach, coordinate mode and disposal. */
export const COMPOSITE_GIZMO_CPP = {
    factory: (
        shape: CompositeGizmoShape,
        engine: string,
        layer: string,
        options: readonly string[],
    ): string =>
        `${shape.cppFactory}(${[engine, layer, ...options].join(", ")})`,
    attach: (engine: string, gizmo: string, node: string): string =>
        `bbl::attach_composite_gizmo_to_node(${engine}, ${gizmo}, ${node})`,
    setLocal: (engine: string, gizmo: string, useLocal: string): string =>
        `bbl::set_composite_gizmo_local_coordinates(${engine}, ${gizmo}, ${useLocal})`,
    dispose: (engine: string, gizmo: string, layer: string): string =>
        `bbl::dispose_composite_gizmo(${engine}, ${gizmo}, ${layer})`,
} as const;

/**
 * Every feature an editing widget's factory reaches: its own, the plane
 * rotation's pointer drag and picking, the transform node every widget
 * hangs off (parented under nothing, carrying the meshes below it), and
 * what the pinned body's own mesh factories build.
 */
export function editGizmoFeatures(shape: EditGizmoShape): readonly Feature[] {
    return [
        shape.feature,
        ...(shape.feature === "gizmo:plane-rotation"
            ? (["gizmo:pointer-drag", "picking:gpu"] as const)
            : []),
        "mesh:transform-node",
        "mesh:parenting",
        ...shape.meshFeatures,
    ];
}

/**
 * One optional member of a gizmo options bag as the generated factory takes
 * it, the pin's own `std::optional` (its `??` default stays in the
 * generated body): a colour's three lanes, a number, a boolean; none where
 * the program supplies none.
 */
export function gizmoOptionCpp(
    option: GizmoOption,
    value: string | undefined,
): string {
    const type =
        option.name === "color"
            ? "bbl::Vec3d"
            : option.kind === "number"
              ? "double"
              : "bool";
    return `std::optional<${type}>{${value ?? ""}}`;
}

/**
 * `create<Widget>Gizmo(engine, layer, options)` as its native factory, its
 * arguments past the layer the axis and then each optional member.
 */
export function editGizmoCpp(
    shape: EditGizmoShape,
    engine: string,
    layer: string,
    args: readonly string[],
): string {
    return `${shape.cppFactory}(${[engine, layer, ...args].join(", ")})`;
}

/** `attach<Widget>GizmoToNode(gizmo, node)`: the node's handle, the empty one detaching. */
export function editGizmoAttachCpp(
    engine: string,
    gizmo: string,
    node: string,
): string {
    return `bbl::attach_gizmo_to_node(${engine}, ${gizmo}, ${node})`;
}

/**
 * The bounding-box gizmo: `createBoundingBoxGizmo(engine, layer, options?)`
 * and `attachBoundingBoxGizmoToNode(gizmo, node)`.
 */
export const BOUNDING_BOX_GIZMO = {
    factory: "createBoundingBoxGizmo",
    attach: "attachBoundingBoxGizmoToNode",
    /**
     * The options in the order the generated factory takes them. All four
     * are members the pinned factory defaults through a `??` and all four
     * change what the cage draws: the material colour, the wireframe tube
     * diameter, the corner arm size (which the pin also multiplies into the
     * arm length) and the rotation bar length (which sets its thickness).
     */
    options: [
        { name: "color", kind: "number" },
        { name: "edgeThickness", kind: "number" },
        { name: "scaleBoxSize", kind: "number" },
        { name: "rotationAnchorSize", kind: "number" },
    ] as const satisfies readonly GizmoOption[],
    /** An option bag naming another member refuses with this. */
    optionsRefusal:
        "createBoundingBoxGizmo options support color, edgeThickness, scaleBoxSize, rotationAnchorSize: those are the members the pinned BoundingBoxGizmoOptions declares.",
    /**
     * Its own feature, then what the pinned body's own factory calls
     * build: the wireframe edges are cylinders, and every handle (corner
     * arms, rotation bars, face cubes, the invisible body) is a box; and
     * the cage's own root, which stands in for the pin's invisible
     * zero-extent cylinder the way every other widget's root does.
     */
    features: [
        "gizmo:bounding-box",
        "mesh:box",
        "mesh:cylinder",
        "mesh:transform-node",
    ] as const satisfies readonly Feature[],
    /** The factory, its arguments past the layer each option (`gizmoOptionCpp`). */
    cpp: (engine: string, layer: string, options: readonly string[]): string =>
        `bbl::create_bounding_box_gizmo(${[engine, layer, ...options].join(", ")})`,
    /** The attach, its node a transform node's handle. */
    attachCpp: (engine: string, gizmo: string, node: string): string =>
        `bbl::attach_bounding_box_gizmo_to_node(${engine}, ${gizmo}, ${node})`,
} as const;

/**
 * The display gizmos: `create<Camera|Light>Gizmo(engine, layer)` and its
 * attach to what it shows. Each factory's features are its own, then what
 * the pinned body builds: BJS `_CreateCameraMesh` is a box plus three
 * cylinders and the frustum wireframe twelve more; a light's is a sphere
 * per type, the cylinder rays of `_CreateLightLines` and the hemisphere
 * dome it assembles through `createMeshFromData`. A light gizmo's attach
 * builds the geometry of the light's type, which its record carries.
 */
export const DISPLAY_GIZMOS = [
    {
        factory: "createCameraGizmo",
        attach: "attachCameraGizmoToCamera",
        kind: "camera-gizmo",
        target: "camera",
        native: "camera",
        features: ["gizmo:camera", "mesh:box", "mesh:cylinder"],
    },
    {
        factory: "createLightGizmo",
        attach: "attachLightGizmoToLight",
        kind: "light-gizmo",
        target: "light",
        native: "light",
        features: [
            "gizmo:light",
            "mesh:sphere",
            "mesh:cylinder",
            "mesh:from-data",
        ],
    },
] as const satisfies readonly {
    readonly factory: string;
    readonly attach: string;
    readonly kind: ResourceKind;
    readonly target: "camera" | "light";
    readonly native: string;
    readonly features: readonly Feature[];
}[];

export type DisplayGizmoShape = (typeof DISPLAY_GIZMOS)[number];

/**
 * A display gizmo's options change what the generated family unit builds,
 * which is emitted from the pin's defaults: a supplied one refuses by name
 * rather than compile a widget that ignores it.
 */
export const DISPLAY_GIZMO_OPTIONS_REFUSAL =
    "options are not supported: the generated gizmo family is built from the pinned factory's own defaults, so a supplied colour, light intensity or display flag would be accepted and then ignored.";

/** A display gizmo's factory and attach calls. */
export const DISPLAY_GIZMO_CPP = {
    factory: (
        shape: DisplayGizmoShape,
        engine: string,
        layer: string,
    ): string => `bbl::create_${shape.native}_gizmo(${engine}, ${layer})`,
    attach: (
        shape: DisplayGizmoShape,
        engine: string,
        gizmo: string,
        target: string,
    ): string =>
        `bbl::attach_${shape.native}_gizmo_to_${shape.native}(${engine}, ${gizmo}, ${target})`,
} as const;

/** The pointer-drag dispatcher of the engine's own canvas. */
/**
 * A position gizmo's parts (`gizmo.xGizmo`): each one's index in its
 * composite record's `parts` and its kind. A plane part is there where
 * the gizmo built one (`compositeGizmoPartFoundCpp`).
 */
export const POSITION_GIZMO_PARTS: ReadonlyMap<
    string,
    {
        readonly index: number;
        readonly kind: "axis-drag-gizmo" | "plane-drag-gizmo";
    }
> = new Map([
    ["xGizmo", { index: 0, kind: "axis-drag-gizmo" }],
    ["yGizmo", { index: 1, kind: "axis-drag-gizmo" }],
    ["zGizmo", { index: 2, kind: "axis-drag-gizmo" }],
    ["xPlaneGizmo", { index: 3, kind: "plane-drag-gizmo" }],
    ["yPlaneGizmo", { index: 4, kind: "plane-drag-gizmo" }],
    ["zPlaneGizmo", { index: 5, kind: "plane-drag-gizmo" }],
]);

/** A composite gizmo's part at `index` (`POSITION_GIZMO_PARTS`). */
export function compositeGizmoPartCpp(gizmo: string, index: number): string {
    return `${gizmo}.parts[${index}]`;
}

/** Whether a composite gizmo built its part at `index`. */
export function compositeGizmoPartFoundCpp(
    gizmo: string,
    index: number,
): string {
    return `${gizmo}.part_count > ${index}u`;
}

/** An edit gizmo part's `drag`: the pointer drag its record holds. */
export function editGizmoDragCpp(part: string): string {
    return `${handleCppType("pointer-drag")}{${part}.value}`;
}

/** An edit gizmo part's `_disposePointer`: its record's `std::function`. */
export function editGizmoDisposePointerCpp(
    engine: string,
    part: string,
): string {
    return `${recordAt(`${engine}.edit_gizmos`, part)}.dispose_pointer`;
}

/** A utility layer's `scene`. */
export function utilityLayerSceneCpp(engine: string, layer: string): string {
    return `bbl::utility_layer_scene(${engine}, ${layer})`;
}

/** A pointer drag's flags, each its record's boolean; the program writes `enabled` and `hovering`. */
export const POINTER_DRAG_FLAGS: ReadonlyMap<
    string,
    { readonly writable: boolean }
> = new Map([
    ["enabled", { writable: true }],
    ["dragging", { writable: false }],
    ["hovering", { writable: true }],
]);

/** A pointer drag's flag (`POINTER_DRAG_FLAGS`). */
export function pointerDragFlagCpp(
    engine: string,
    drag: string,
    flag: string,
): string {
    return `${recordAt(`${engine}.edit_gizmos`, drag)}.${flag}`;
}

/** `drag._colliders.includes(mesh)`. */
export function pointerDragHasColliderCpp(
    engine: string,
    drag: string,
    mesh: string,
): string {
    return `bbl::pointer_drag_has_collider(${engine}, ${drag}, ${mesh})`;
}

/** `drag.onHoverStart.notify()` (`start`) or `drag.onHoverEnd.notify()`. */
export function pointerDragHoverCpp(
    engine: string,
    drag: string,
    start: boolean,
): string {
    return `bbl::pointer_drag_hover(${engine}, ${drag}, ${start})`;
}

export function canvasPointerDispatcherCpp(engine: string): string {
    return `${engine}.canvas_pointer_dispatcher.lock()`;
}

/** `isGizmoDragging`, `isGizmoPickPending` and `isGizmoInteracting(canvas)`, by the dispatcher state each reads. */
export const GIZMO_POINTER_QUERIES = [
    "isGizmoDragging",
    "isGizmoPickPending",
    "isGizmoInteracting",
] as const;

/** One of `GIZMO_POINTER_QUERIES` read off a pointer-drag dispatcher, a `bool`. */
export function gizmoPointerStateCpp(
    dispatcher: string,
    query: (typeof GIZMO_POINTER_QUERIES)[number],
): string {
    return `bbl::pointer_drag_state(${dispatcher}, ${GIZMO_POINTER_QUERIES.indexOf(query)}u)`;
}

/** `createUtilityLayer(scene, targets)`'s own features past an overlay's. */
export const UTILITY_LAYER_FEATURES = [
    "gizmo:utility-layer",
    // The pin's own default light, created by this factory.
    "light:hemispheric",
    // Every gizmo the layer hosts hangs off transform nodes, and the layer
    // is where the family's node parenting starts.
    "mesh:transform-node",
    "mesh:parenting",
] as const satisfies readonly Feature[];

/** `createUtilityLayer(scene, targets)`, its targets an overlay's (`overlayTargetsCpp`). */
export function utilityLayerCpp(scene: string, targets: string): string {
    return `bbl::create_utility_layer(${scene}, ${targets})`;
}

/** `registerUtilityLayer(layer)`. */
export function utilityLayerRegistrationCpp(
    engine: string,
    layer: string,
): string {
    return `bbl::register_utility_layer(${engine}, ${layer})`;
}
