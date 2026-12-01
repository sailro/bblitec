import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    pinnedEulerProxy,
    pinnedQuaternionMath,
} from "./pinned-euler-proxy.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";
import { SCENE_NODE_TRANSFORMS } from "../scene-node-transform-descriptor.js";
import { recordAt } from "../compiler/record-access.js";
import { sameSource } from "../compiler/syntax.js";
import { pinnedRootScaling } from "./gltf/shared.js";

/**
 * Public synthetic-root TRS: the outer transform of the loader's flattened,
 * mirrored mesh worlds, or, for an import carrying its node hierarchy
 * (`nodeHierarchy`), the TRS of the root node itself.
 */
export function assetRootTransformSource(
    context: LoweringContext,
    nodeHierarchy = false,
    /** `light:hierarchy`: lights registered under the root follow its edits. */
    lightChildren = false,
): string {
    const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
    // The glTF root the build folds, which a root edit starts as.
    const rootScaling = pinnedRootScaling(
        context.sourceFile("src/loader-gltf/gltf-parser.ts"),
    );
    let observables = "";
    for (const descriptor of SCENE_NODE_TRANSFORMS.filter(
        (d) => d.nativeField !== "rotation",
    )) {
        const quaternion = descriptor.nativeField === "rotation_quaternion";
        const className = quaternion ? "ObservableQuat" : "ObservableVec3";
        const { file, declaration: owner } = context.classDeclaration(
            `src/math/${quaternion ? "observable-quat" : "observable-vec3"}.ts`,
            className,
        );
        const bindings = new Map<string, PinnedBinding>([
            ["v", scalar("value")],
            ["this._version", scalar("root.root_quaternion_version")],
            ...descriptor.components.map((lane): [string, PinnedBinding] => [
                `this._${lane}`,
                scalar(`root.root_${descriptor.nativeField}.${lane}`),
            ]),
            ...descriptor.components.map((lane): [string, PinnedBinding] => [
                lane,
                scalar(lane),
            ]),
        ]);
        const scope = {
            bindings,
            calls: new Map([
                [
                    "this._onDirty",
                    () => "publish_asset_root_transform(engine, root)",
                ],
            ]),
        };
        const set = owner.members.find(
            (node): node is ts.MethodDeclaration =>
                ts.isMethodDeclaration(node) && sameSource(node.name, "set"),
        );
        if (!set?.body)
            context.contractError(owner, "Expected observable bulk setter.");
        observables += `void set_asset_root_${descriptor.nativeField}(Engine& engine, AssetHandle asset, ${quaternion ? "Vec4d" : "Vec3d"} value) {
    auto& root = asset_record(engine, asset.value);
${descriptor.components.map((lane) => `    const double ${lane} = value.${lane};`).join("\n")}
${new PinnedNumericLowerer(file, scope).statements(set.body.statements, "    ").join("\n")}
}
void set_asset_root_${descriptor.nativeField}_component(Engine& engine, AssetHandle asset, std::size_t component, double value) {
    auto& root = asset_record(engine, asset.value);
    switch (component) {
${descriptor.components
    .map((lane, index) => {
        const setter = owner.members.find(
            (node): node is ts.SetAccessorDeclaration =>
                ts.isSetAccessorDeclaration(node) &&
                sameSource(node.name, lane),
        );
        if (!setter?.body)
            context.contractError(
                owner,
                "Expected observable component setter.",
            );
        return `    case ${index}: {\n${new PinnedNumericLowerer(file, scope).statements(setter.body.statements, "        ").join("\n")}\n        return;\n    }`;
    })
    .join("\n")}
    default: throw std::out_of_range("Imported root transform component");
    }
}
`;
    }
    return `
namespace asset_root_detail {
${pinnedQuaternionMath(context)}
}

void publish_asset_root_transform(Engine& engine, const AssetRecord& root) {${
        lightChildren
            ? "\n    mark_parented_lights_dirty(engine, root.parented_lights);"
            : ""
    }${
        nodeHierarchy
            ? `
    if (root.root_node.value != invalid_handle) {
        // The pin's __root__ is this node: the edit is its own TRS, and
        // every primitive composes under it through the node chain.
        set_transform_node_position(engine, root.root_node, root.root_position);
        set_transform_node_rotation_quaternion(engine, root.root_node, Vec4{
            static_cast<float>(root.root_rotation_quaternion.x),
            static_cast<float>(root.root_rotation_quaternion.y),
            static_cast<float>(root.root_rotation_quaternion.z),
            static_cast<float>(root.root_rotation_quaternion.w)});
        set_transform_node_scaling(engine, root.root_node, Vec3{
            static_cast<float>(root.root_scaling.x),
            static_cast<float>(root.root_scaling.y),
            static_cast<float>(root.root_scaling.z)});
        return;
    }`
            : ""
    }
    for (const auto mesh : root.meshes) {
        auto& record = ${recordAt("engine.meshes", "mesh")};
        record.outer_position = root.root_position;
        record.outer_rotation = root.root_rotation;
        // Native imported worlds already contain the initial root (${rootScaling.join(",")}).
        // The outer transform replaces that root: newRoot * inverse(initialRoot).
        record.outer_scaling = {${(["x", "y", "z"] as const).map((lane, index) => `${rootScaling[index] === -1 ? "-" : ""}root.root_scaling.${lane}`).join(", ")}};
        record.outer_rotation_quaternion = root.root_rotation_quaternion;
        record.outer_has_rotation_quaternion = true;
        mark_mesh_dirty(engine, mesh);
    }
}

${observables}
${pinnedEulerProxy(context, {
    parameters:
        "[[maybe_unused]] Engine& engine, [[maybe_unused]] AssetHandle asset, AssetRecord& root",
    arguments: "engine, asset, root",
    prefix: "asset_root_euler",
    rotation: "root.root_rotation",
    quaternion: "root.root_rotation_quaternion",
    version: "root.root_quaternion_version",
    syncedVersion: "root.root_synced_quaternion_version",
    mathNamespace: "asset_root_detail",
    setQuaternion: (args) =>
        `set_asset_root_rotation_quaternion(engine, asset, Vec4d{${args.join(", ")}})`,
})}
Vec3d asset_root_rotation(Engine& engine, AssetHandle asset) {
    auto& root = asset_record(engine, asset.value);
    asset_root_euler_sync(engine, asset, root);
    return root.root_rotation;
}
void set_asset_root_rotation(Engine& engine, AssetHandle asset, Vec3d value) {
    auto& root = asset_record(engine, asset.value);
    asset_root_euler_set(engine, asset, root, value.x, value.y, value.z);
}
void set_asset_root_rotation_component(Engine& engine, AssetHandle asset, std::size_t component, double value) {
    auto& root = asset_record(engine, asset.value);
    asset_root_euler_write(engine, asset, root, component, value);
}
std::array<float, 16> asset_root_world_matrix(Engine& engine, AssetHandle asset) {
    const auto& root = asset_record(engine, asset.value);
    return upstream::trs_matrix(upstream::TrsLanes64{
        .rotation = root.root_rotation,
        .scaling = root.root_scaling,
        .position = root.root_position,
        .has_rotation_quaternion = true,
        .rotation_quaternion = root.root_rotation_quaternion});
}
`;
}
