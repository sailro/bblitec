import { recordAt } from "./compiler/record-access.js";

/**
 * One public SceneNode transform lane and all native spellings derived from it.
 *
 * Reads, component writes, `.set(...)`, and the generated variant bridge all
 * consume this table. Keeping the source/native name pair beside the vector
 * width and entry points prevents `rotationQuaternion` from becoming four
 * subtly different special cases across those paths.
 */
export interface SceneNodeTransformDescriptor {
    sourceProperty: "position" | "rotation" | "rotationQuaternion" | "scaling";
    nativeField: "position" | "rotation" | "rotation_quaternion" | "scaling";
    components: readonly ("x" | "y" | "z" | "w")[];
    cppType: "bbl::Vec3d" | "bbl::Vec3" | "bbl::Vec4";
    precision: "double" | "float";
    transformNodeSetter:
        | "set_transform_node_position"
        | "set_transform_node_rotation"
        | "set_transform_node_rotation_quaternion"
        | "set_transform_node_scaling";
    sceneNodeSetter:
        | "set_scene_node_position"
        | "set_scene_node_rotation"
        | "set_scene_node_rotation_quaternion"
        | "set_scene_node_scaling";
    sceneNodeComponentSetter:
        | "set_scene_node_position_component"
        | "set_scene_node_rotation_component"
        | "set_scene_node_rotation_quaternion_component"
        | "set_scene_node_scaling_component";
    meshSetter?: "set_mesh_rotation_quaternion";
    /**
     * A light's write of the lane (`createLightBase` gives every light the
     * SceneNode TRS, which `light_world_matrix` composes); a lane without one
     * is not writable on a light.
     */
    lightSetter?: "set_light_rotation_quaternion";
    assetSetter: `set_asset_root_${SceneNodeTransformDescriptor["nativeField"]}`;
    assetComponentSetter: `set_asset_root_${SceneNodeTransformDescriptor["nativeField"]}_component`;
}

export const SCENE_NODE_TRANSFORMS = [
    {
        sourceProperty: "position",
        nativeField: "position",
        components: ["x", "y", "z"],
        cppType: "bbl::Vec3d",
        precision: "double",
        transformNodeSetter: "set_transform_node_position",
        sceneNodeSetter: "set_scene_node_position",
        sceneNodeComponentSetter: "set_scene_node_position_component",
        assetSetter: "set_asset_root_position",
        assetComponentSetter: "set_asset_root_position_component",
    },
    {
        sourceProperty: "rotation",
        nativeField: "rotation",
        components: ["x", "y", "z"],
        cppType: "bbl::Vec3",
        precision: "float",
        transformNodeSetter: "set_transform_node_rotation",
        sceneNodeSetter: "set_scene_node_rotation",
        sceneNodeComponentSetter: "set_scene_node_rotation_component",
        assetSetter: "set_asset_root_rotation",
        assetComponentSetter: "set_asset_root_rotation_component",
    },
    {
        sourceProperty: "rotationQuaternion",
        nativeField: "rotation_quaternion",
        components: ["x", "y", "z", "w"],
        cppType: "bbl::Vec4",
        precision: "float",
        transformNodeSetter: "set_transform_node_rotation_quaternion",
        sceneNodeSetter: "set_scene_node_rotation_quaternion",
        sceneNodeComponentSetter:
            "set_scene_node_rotation_quaternion_component",
        meshSetter: "set_mesh_rotation_quaternion",
        lightSetter: "set_light_rotation_quaternion",
        assetSetter: "set_asset_root_rotation_quaternion",
        assetComponentSetter: "set_asset_root_rotation_quaternion_component",
    },
    {
        sourceProperty: "scaling",
        nativeField: "scaling",
        components: ["x", "y", "z"],
        cppType: "bbl::Vec3",
        precision: "float",
        transformNodeSetter: "set_transform_node_scaling",
        sceneNodeSetter: "set_scene_node_scaling",
        sceneNodeComponentSetter: "set_scene_node_scaling_component",
        assetSetter: "set_asset_root_scaling",
        assetComponentSetter: "set_asset_root_scaling_component",
    },
] as const satisfies readonly SceneNodeTransformDescriptor[];

export function sceneNodeTransformDescriptor(
    sourceProperty: string,
): SceneNodeTransformDescriptor | undefined {
    return SCENE_NODE_TRANSFORMS.find(
        (descriptor) => descriptor.sourceProperty === sourceProperty,
    );
}

/**
 * The native place of a scene node's lane (`node.position`), for an owner
 * of `kind` (`mesh`, `transform-node`, `splat-mesh`, `scene-node`,
 * `asset-root`) held as `owner` in the engine `engine`: its components
 * are read off it.
 */
export function sceneNodeVectorCpp(
    kind: string,
    owner: string,
    engine: string,
    transform: SceneNodeTransformDescriptor,
): string {
    return kind === "asset-root"
        ? transform.nativeField === "rotation"
            ? `bbl::asset_root_rotation(${engine}, ${owner})`
            : `${recordAt(`${engine}.assets`, owner)}.root_${transform.nativeField}`
        : kind === "scene-node"
          ? `bbl::scene_node_${transform.nativeField}(${engine}, ${owner})`
          : `${recordAt(`${engine}.${kind === "mesh" ? "meshes" : kind === "splat-mesh" ? "splat_meshes" : kind === "fog-volume" ? "fog_volumes" : "transform_nodes"}`, owner)}.${transform.nativeField}`;
}

/**
 * `"thinInstances" in node` on a scene node (`scene:node-transforms`):
 * whether the node is a mesh `setThinInstances` gave a pool.
 */
export function sceneNodeThinInstancesInCpp(
    engine: string,
    node: string,
): string {
    return `bbl::scene_node_has_thin_instance_property(${engine}, ${node})`;
}

/**
 * A scene node's lane read whole (`const q = node.rotationQuaternion`,
 * `scene:node-transforms`): the program's object whose components read and
 * write the node's own lane, live, as the pin hands it out
 * (`bbl::ir::scene_node_known_lane`).
 */
export function sceneNodeLaneCpp(
    transform: SceneNodeTransformDescriptor,
    engine: string,
    node: string,
): string {
    return `bbl::ir::scene_node_known_lane(${engine}, ${node}, ${JSON.stringify(transform.sourceProperty)})`;
}

/**
 * A scene node's `<lane>.<component> = value` (`scene:node-transforms`):
 * its generated component setter over the axis and the value at the
 * lane's precision.
 */
export function sceneNodeComponentCpp(
    transform: SceneNodeTransformDescriptor,
    engine: string,
    node: string,
    axis: number,
    value: string,
): string {
    return `bbl::${transform.sceneNodeComponentSetter}(${engine}, ${node}, ${axis}u, ${value});`;
}

/**
 * `node.<lane>.set(...)` on a transform node, or a scene node held at run
 * time: the node's generated setter over the lane's vector, which moves
 * the field and marks its local matrix dirty (upstream a TransformNode is
 * a SceneNode, its lanes the observables a mesh's are). A light's lane
 * with a light setter is the same write (`createLightBase` gives every
 * light the SceneNode TRS, which `light_world_matrix` composes); undefined
 * for a light's lane without one.
 */
export function nodeTransformSetCpp(
    transform: SceneNodeTransformDescriptor,
    kind: "transform-node" | "scene-node" | "light" | "fog-volume",
    engine: string,
    node: string,
    components: readonly string[],
): string | undefined {
    if (kind === "fog-volume") {
        return `bbl::set_fog_volume_${transform.nativeField}(${engine}, ${node}, ${transform.cppType}{${components.join(", ")}});`;
    }
    const setter =
        kind === "light"
            ? transform.lightSetter
            : kind === "scene-node"
              ? transform.sceneNodeSetter
              : transform.transformNodeSetter;
    return (
        setter &&
        `bbl::${setter}(${engine}, ${node}, ${transform.cppType}{${components.join(", ")}});`
    );
}

/**
 * `mesh.<lane>.set(...)`: the native statements writing a mesh's lane,
 * its components spelled at the lane's precision. A lane with a mesh
 * setter goes through it; another is a record store and the world-matrix
 * state's `markLocalDirty`, pushed through the subtree the parent setter
 * registered.
 */
export function meshTransformSetCpp(
    transform: SceneNodeTransformDescriptor,
    engine: string,
    mesh: string,
    components: readonly string[],
): string[] {
    const vector = `${transform.cppType}{${components.join(", ")}}`;
    if (transform.meshSetter)
        return [`bbl::${transform.meshSetter}(${engine}, ${mesh}, ${vector});`];
    return [
        `${recordAt(`${engine}.meshes`, mesh)}.${transform.nativeField} = ${vector};`,
        `bbl::mark_mesh_dirty(${engine}, ${mesh});`,
    ];
}

/**
 * `mesh.<lane>.<component> op= value`: the statements writing one
 * component (`axis`) of a mesh's lane. A lane with a mesh setter is
 * written whole through it, the component's new value from its current
 * place (`replacement`) and the others kept; another is a store at its
 * place in the mesh record (`store`) and the world-matrix state's
 * `markLocalDirty`. Undefined for an axis the lane has not.
 */
export function meshTransformComponentCpp(
    transform: SceneNodeTransformDescriptor,
    engine: string,
    mesh: string,
    axis: number,
    value: {
        readonly replacement: (current: string) => string;
        readonly store: (place: string) => string;
    },
): string[] | undefined {
    const component = transform.components[axis];
    if (!component) return undefined;
    const lane = `${recordAt(`${engine}.meshes`, mesh)}.${transform.nativeField}`;
    if (transform.meshSetter)
        return [
            `bbl::${transform.meshSetter}(${engine}, ${mesh}, ${transform.cppType}{` +
                transform.components
                    .map((each) =>
                        each === component
                            ? value.replacement(`${lane}.${each}`)
                            : `${lane}.${each}`,
                    )
                    .join(", ") +
                `}, false);`,
        ];
    return [
        `${value.store(`${lane}.${component}`)};`,
        `bbl::mark_mesh_dirty(${engine}, ${mesh});`,
    ];
}

/** The lanes of a splat cloud a store writes: the ones `build_splat_world` composes. */
export const SPLAT_TRANSFORM_LANES: readonly string[] = [
    "position",
    "rotation",
    "scaling",
];
