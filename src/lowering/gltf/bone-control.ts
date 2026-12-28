import type { LoweringContext } from "../context.js";
import { lowerGltfBoneVisibility } from "./bone-visibility.js";
import { lowerGltfBoneWorldPose } from "./bone-world-pose.js";
import { recordAt } from "../../compiler/record-access.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";

const module = "src/skeleton/bone-control.ts";

interface LoweredBoneControl {
    /** The skeleton build, the override table and the eager bake. */
    loading: string;
    /** `getBoneByName`, `setBoneVisible` and the deferred pose, as free functions. */
    entryPoints: string;
}

/** Bone handles adapt source skeleton identity; pose and visibility bodies derive from source. */
export function lowerBoneControl(context: LoweringContext): LoweredBoneControl {
    return {
        loading: loadingCpp(context),
        entryPoints:
            lowerGltfBoneVisibility(context) +
            lowerGltfBoneWorldPose(context) +
            boneByNameCpp(context) +
            entryPointsCpp(),
    };
}

/**
 * The skeleton build, the asset-wide override table and the eager bake, as
 * they are emitted inside the loader's animated block.
 */
function loadingCpp(context: LoweringContext): string {
    return `
        // ${context.provenance(module, "buildSkeletons")}
        // Packaging ran it: the plan holds each skeleton's bones and name lookup.
        const std::uint32_t asset_index =
            static_cast<std::uint32_t>(engine.assets.size());
        if (const auto planned_skeletons = optional(mesh_plan, "skeletons")) {
            planned_skeletons->for_each_element([&](const ts::JsonValue& planned) {
                SkeletonRecord skeleton;
                skeleton.asset = asset_index;
                required(planned, "bones").for_each_element([&](const ts::JsonValue& source) {
                    skeleton.bones.push_back(BoneHandle{
                        static_cast<std::uint32_t>(engine.bones.size())});
                    engine.bones.push_back(BoneRecord{
                        std::string(required(source, "name").as_string_view()),
                        static_cast<std::uint32_t>(unsigned_value(required(source, "node")))});
                });
                required(planned, "names").for_each_element([&](const ts::JsonValue& source) {
                    skeleton.bones_by_name.emplace(
                        std::string(required(source, "name").as_string_view()),
                        skeleton.bones.at(unsigned_value(required(source, "bone"))));
                });
                asset.skeletons.push_back(SkeletonHandle{
                    static_cast<std::uint32_t>(engine.skeletons.size())});
                engine.skeletons.push_back(std::move(skeleton));
            });
        }
        // Each bake uses private rest/world scratch and shared source palette resources.
        if (!animation_runtime->source_skeletons.entries.empty()) {
            asset.bone_overrides.assign(animation_runtime->source_nodes.size(), BoneOverride{});
            auto bone_pose = std::make_shared<GltfAnimationPoseState>();
            bone_pose->nodes = animation_runtime->source_nodes;
            bone_pose->skeletons = animation_runtime->source_skeletons;
            gltf_initialize_skeleton_pose(*bone_pose);
            asset.bake_skeletons = [animation_runtime, bone_pose, &engine, asset_index]() {
                const auto overrides = gltf_animation_override_rows(engine, asset_index);
                const auto apply_overrides = [&](auto& trs, double count, bool hidden) {
                    gltf_apply_animation_bone_overrides(overrides, trs, count, hidden);
                };
                gltf_bake_skeleton_pose(*bone_pose, static_cast<double>(overrides.size()),
                    [&](double node) -> const GltfAnimationFloats* {
                        const auto& worlds = engine.assets.at(asset_index).bone_world_overrides;
                        const auto found = worlds.find(static_cast<std::size_t>(node));
                        return found == worlds.end() ? nullptr : &found->second;
                    },
                    apply_overrides, gltf_animation_compose, gltf_animation_multiply,
                    animation_runtime->upload_bones);
                animation_runtime->publish_pose();
            };
        }`;
}

/** `getBoneByName` over the skeleton's own name lookup; a miss is the invalid handle. */
function boneByNameCpp(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        module,
        "getBoneByName",
    );
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings: new Map(),
        calls: new Map(),
        expression: (node) =>
            context.expressionMatchesShape(node, "skeleton._byName.get(name)")
                ? "gltf_bone_named(bones, name)"
                : undefined,
        returnValue: (expression, lowerer) => lowerer.expression(expression!),
    });
    return `
static BoneHandle gltf_bone_named(
    const std::unordered_map<std::string, BoneHandle>& bones,
    const std::string& name) {
    const auto found = bones.find(name);
    return found == bones.end() ? BoneHandle{} : found->second;
}

// ${context.provenance(module, "getBoneByName")}
BoneHandle get_bone_by_name(
    Engine& engine,
    SkeletonHandle skeleton,
    const std::string& name) {
    if (skeleton.value >= engine.skeletons.size()) return BoneHandle{};
    const auto& bones = ${recordAt("engine.skeletons", "skeleton")}.bones_by_name;
${body}
}
`;
}

/** `setBoneVisible` and the deferred pose, as the loader's own free functions. */
function entryPointsCpp(): string {
    return `
// src/skeleton/bone-control.ts#setBoneVisible. Hiding ensures the override
// and sets the hidden bit; showing clears it, drops an override the clear
// emptied, and re-bakes only when there was one to clear. Visibility is not
// a transform override animation can overwrite -- the bake applies it after
// channel evaluation -- which is what makes it survive a rig that bakes a
// constant scale track onto every bone.
void set_bone_visible(
    Engine& engine,
    SkeletonHandle skeleton,
    BoneHandle bone,
    bool visible) {
    if (
        skeleton.value >= engine.skeletons.size() ||
        bone.value >= engine.bones.size()) {
        return;
    }
    const std::uint32_t asset =
        ${recordAt("engine.skeletons", "skeleton")}.asset;
    if (asset >= engine.assets.size()) return;
    AssetRecord& owner = engine.assets[asset];
    const std::uint32_t node = ${recordAt("engine.bones", "bone")}.node_index;
    if (node >= owner.bone_overrides.size()) return;
    gltf_set_bone_visibility(owner.bone_overrides, node, visible, [&] {
        if (owner.bake_skeletons) owner.bake_skeletons();
    });
}

void set_bone_world_pose_deferred(Engine& engine, SkeletonHandle skeleton, BoneHandle bone,
    double px, double py, double pz, double rx, double ry, double rz, double rw) {
    auto& asset = engine.assets.at(${recordAt("engine.skeletons", "skeleton")}.asset);
    const auto node = ${recordAt("engine.bones", "bone")}.node_index;
    gltf_set_bone_world_pose(asset.bone_world_overrides, node, px, py, pz, rx, ry, rz, rw, gltf_animation_compose);
}

void bake_skeleton(Engine& engine, SkeletonHandle skeleton) {
    auto& asset = engine.assets.at(${recordAt("engine.skeletons", "skeleton")}.asset);
    gltf_bake_controlled_skeleton(asset.bake_skeletons);
}
`;
}
