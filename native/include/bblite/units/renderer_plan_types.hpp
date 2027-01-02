#pragma once

/** The camera, node-world and light queries of the render plan. */

#include <bblite/js_data.hpp>
#include <bblite/render_plan_types.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/camera_math.hpp>

#include <array>
#include <cstdint>
#include <string_view>

namespace bbl::upstream {

struct RenderDrawList;
struct RenderDrawLists;
struct RenderItem;
struct RenderPlan;

/** The composition row the next stored mesh reads (`store_next_mesh_with_profile`). */
void begin_scene_mesh_profile(Engine& engine, std::uint32_t profile);

RenderFeatures build_render_features(const Scene& scene, const Engine& engine);

RenderPlan build_render_plan(const Scene& scene, const Engine& engine);

RenderDrawLists build_render_draw_lists(std::span<const RenderItem> items, const Engine& engine);

RenderDrawLists build_render_task_draw_lists(const RenderPlan& plan, const Engine& engine,
                                             const FrameTaskRecord& task);

/** The transparent list's per-frame refresh: its visible candidates, sorted
 *  back to front under the pass camera (`sortTransparentBindings`), which
 *  a camera-less pass skips as the pin's own early return does. */
void sort_transparent_draws(RenderDrawList& transparent, const Engine& engine,
                            const CameraRecord* camera);

RenderItem bind_render_item(RenderItem item, const Engine& engine, MaterialHandle material);

RenderPipelineKind render_pipeline_kind(const RenderItem& item);

// The aspect ratio is a JavaScript number in
// src/camera/camera.ts getEffectiveAspectRatio, and the pinned
// projection writer divides by it before its single float32 store.
/** The render-target ratio a camera's viewport scales, which is the ratio
 *  every projection below is built at. A camera with no viewport takes the
 *  pin's own literal 1 and reads exactly as it did. */
double effective_aspect_ratio(const CameraRecord& camera, double target_width,
                              double target_height);

/** The pixel rectangle a scene pass sets its viewport and scissor to. */
PixelViewport resolve_camera_viewport(const CameraRecord& camera, double target_width,
                                      double target_height);

/** The perspective projection alone, which the splat stage reads beside the
 *  view and the skybox builds its own view-projection from. */
std::array<float, 16> build_projection(const CameraRecord& camera, double aspect);

/** The projection the scene's own view-projection is built from -- the same
 *  arm, so a shader material declaring the projection system uniform reads
 *  the factor of that product rather than a second answer to it. */
std::array<float, 16> build_scene_projection(const CameraRecord& camera, double aspect);

std::array<float, 16> build_view_projection(const CameraRecord& camera, double aspect);

// The pin's scene.view, from the camera's own world matrix. Declared because
// the pinned PBR variants read it out of the scene block a PAL fills, where the
// transcribed fragment never needed it.
std::array<float, 16> build_view_matrix(const std::array<CameraMatrixScalar, 16>& camera_world);

std::array<float, 16> build_camera_view_matrix(const CameraRecord& camera);

js::F32Array get_camera_projection_matrix(const CameraRecord& camera, double aspectRatio);

js::F32Array get_camera_view_projection_matrix(const CameraRecord& camera, double aspectRatio);

// One mesh's local matrix: the raw matrix setParent kept, else the pin's
// own composeTrsLocalMatrix, both read by pinned_world_transform.hpp's
// mesh_node_local. A plain function so a fixture can stand in for it.
std::array<float, 16> mesh_local_matrix(const MeshRecord& mesh);

// One mesh's `worldMatrix`: its own composition under its parent chain.
//
// world-matrix-state.ts resolves a node's world as parent.worldMatrix
// times local, recursively. A mesh's parent is a mesh, a transform node or
// the node world its loader recorded (`parent_world`, the imported root's
// live edit on its left); a factory mesh with none is its own local matrix.
std::array<float, 16> mesh_world_matrix(const Engine& engine, const MeshRecord& mesh);

// The same world at the composition's own double width, for a consumer
// that subtracts an eye before narrowing.
std::array<double, 16> mesh_world_matrix_f64(const Engine& engine, const MeshRecord& mesh);

// The corresponding world matrix for the parent kind setParent accepts.
std::array<float, 16> transform_node_world(const Engine& engine, TransformNodeHandle node);

// scene-node.ts visible: undefined or true draws, false skips. One
// definition, because the draw-list seam and both backends' depth-only task
// path ask it -- that path consumes no draw list, so it cannot inherit the
// seam's answer. The seam re-runs on the visibility epoch (setMeshVisible's
// bump), which is what makes an epoch write land the same frame while a
// bare field write waits for the next rebuild.
bool mesh_draws(const MeshRecord& mesh);

/** Whether a draw's captured material is still the one its mesh carries. */
bool render_item_material_draws(const RenderItem& item, const Engine& engine);

/** Whether a draw list replays the draw this frame. */
bool render_item_draws_now(const RenderItem& item, const Engine& engine);

// src/render/mesh-light-selection.ts lightAffectsMesh: a light applies to the meshes its
// includedOnlyMeshIds names, or to every mesh its excludedMeshIds does
// not. One definition, because both the Standard slot writer and the pinned
// per-draw mesh block need the same per-mesh light set.
bool light_affects_mesh(const LightRecord& light, const MeshRecord& mesh);

// src/render/mesh-light-selection.ts writeMeshLightSelection's walk: how many
// of the scene's lights affect a mesh, and the pin's type of the last one --
// the single light when only one does. The PBR variant key and the group
// widening's light paths walk it alike.
struct MeshLightSelection {
    std::uint32_t count = 0;
    std::string_view single_type;
};

MeshLightSelection mesh_light_selection(const Engine& engine, const Scene& scene, MeshHandle mesh);

// The mirrored-mesh watcher, run once per frame on an opted-in scene.
//
// std-mirrored-support.ts compares each mesh's live world determinant
// against the sign its renderable was built at and enqueues a material
// swap when the sign flips, because frontFace is baked into the pipeline
// object. Returns whether any mesh flipped, which is this port's
// equivalent of that queue: the caller rebuilds the render plan, which is
// where a pipeline is chosen.
bool refresh_mirrored_meshes(Scene& scene, Engine& engine);

// A mesh's world matrix, eye-relative: the camera's world translation is
// subtracted from the double composition before the single float store,
// the precision-recovery trick of pack-mat4-with-offset.ts.
std::array<float, 16> mesh_world_eye_relative(const Engine& engine, const MeshRecord& mesh,
                                              Vec3d eye);

// src/picking/gpu-picker.ts: the picker walks the scene's meshes and
// takes the ones whose pickable flag is not false. One definition, because
// both backends' pick passes ask it, and because the pin's own predicate has
// arms this port has not reached yet -- a supplied pickFilter, and
// picking-ignore.ts's PickIgnore set -- which belong beside this one rather
// than in two hand-written guards.
//
// It reads the RECORD, not the render item: upstream re-walks scene.meshes on
// every pickAsync, so a flag written after the last membership change still
// reaches the next pick. A copy taken when the plan was built would freeze it.
bool pick_candidate(const MeshRecord& mesh);

// src/shader/fragments/thin-instance-fragment.ts#createThinInstanceFragment
//
// The pin declares each instance-stepped attribute's buffer group, stride
// and offset; the composed WGSL carries only its location and name, so this
// is where the layout half comes from. Which slot a group binds at is the
// backend's own answer -- the pin assigns none.
struct PinnedInstanceAttribute {
    std::string_view name;
    std::string_view buffer_group;
    std::uint32_t array_stride;
    std::uint32_t offset;
};

} // namespace bbl::upstream
