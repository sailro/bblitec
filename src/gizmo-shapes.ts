// The editing gizmos both pipelines lower: each widget's shape and the
// native calls it spells, one owner (the entry compiler's
// `compileEditGizmo`, the IR's engine operation rows).
import type { ResourceKind } from "./compiler/data-types/handles.js";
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
