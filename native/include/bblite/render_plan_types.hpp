#pragma once
// The render plan's records that no program changes: what
// `upstream/renderer_plan.hpp` builds its plan and variant table from.

#include <array>
#include <compare>
#include <cstddef>
#include <cstdint>
#include <vector>

namespace bbl::upstream {

enum class RenderMaterialKind {
    pbr,
    standard,
    shader,
    node,
};

enum class RenderBucket {
    opaque,
    alpha_mask,
    alpha_blend,
};

enum class RenderCullMode {
    back,
    none,
};

// The fixed-function arm a draw's pipeline is built at: the family, the
// blend state, the cull mode and, for the pin's glTF primitive modes, the
// topology. The winding is the pipeline kind's other axis.
enum class RenderPipelineArm {
    pbr_opaque_back,
    pbr_opaque_none,
    pbr_transparent_back,
    pbr_transparent_none,
    // The pin's own primitive state for a non-triangle mode: cull none for
    // every one of them (points and lines have no faces to cull), so the
    // blend state is the only other axis.
    pbr_opaque_points,
    pbr_opaque_lines,
    pbr_opaque_line_strip,
    pbr_transparent_points,
    pbr_transparent_lines,
    pbr_transparent_line_strip,
    standard_opaque_back,
    standard_opaque_none,
    standard_transparent_back,
    standard_transparent_none,
    shader,
    shader_a2c,
    node_opaque_back,
    node_opaque_none,
    node_transparent_back,
    node_transparent_none,
};

/**
 * How many arms the enum above names.
 *
 * A backend keys its pipeline cache by variant, kind and a handful of
 * per-pass flags, and the multiplier that separates the variant from the
 * kind has to be at least this. Emitted beside the enum so an arm added
 * here widens every key rather than silently colliding with one.
 */
inline constexpr std::size_t render_pipeline_arm_count =
    static_cast<std::size_t>(RenderPipelineArm::node_transparent_none) + 1;

/** A draw's pipeline: its fixed-function arm and its front face, two independent axes. */
struct RenderPipelineKind {
    RenderPipelineArm arm = RenderPipelineArm::pbr_opaque_back;
    bool clockwise_front_face = false;
    friend constexpr auto operator<=>(const RenderPipelineKind&,
                                      const RenderPipelineKind&) = default;
};

enum class RenderStage {
    skybox,
    opaque,
    transparent,
    ground,
};

struct RenderFeatures {
    bool standard_material = false;
    bool no_color_material = false;
    bool shader_material = false;
    bool node_material = false;
    // Reached depth-target uses, independent of a variant's uniform blocks.
    std::vector<bool> shader_shadow_variants;
};

// The pin's own material._topology, defaulted to "triangle-list": a
// material states the primitive its pipeline is built at, and the line
// family is the one reached material that names a second one.
enum class ShaderTopology : std::uint8_t {
    triangle_list,
    line_list,
};

enum class ShaderSamplerSampleType : std::uint8_t {
    float_sample,
    unfilterable_float,
    depth,
};

enum class ShaderSamplerViewDimension : std::uint8_t {
    texture_2d,
    texture_2d_array,
};

struct ShaderSamplerShape {
    ShaderSamplerSampleType sample_type = ShaderSamplerSampleType::float_sample;
    ShaderSamplerViewDimension view_dimension = ShaderSamplerViewDimension::texture_2d;
    bool comparison = false;
    const char* sample_type_name = "float";
    const char* view_dimension_name = "2d";
};

struct ShaderStorageBufferInfo {
    const char* name = "";
    const char* type = "";
    bool vertex = false;
    bool fragment = false;
};

struct ShaderUniformInfo {
    const char* name;
    const char* type;
    std::uint32_t offset;
    std::uint32_t count;
    std::vector<float> defaults;
};

enum class NoDiscardGuardOp : std::uint8_t {
    gt = 0,
    ge = 1,
    lt = 2,
    le = 3,
    ne = 4,
    eq = 5,
};

enum class NoDiscardGuardSource : std::uint8_t {
    uniform = 0,
    storage_scalar = 1,
    storage_all = 2,
};

struct NoDiscardGuard {
    std::uint16_t byte_offset = 0;
    std::uint8_t op = 0;
    std::uint8_t clause = 0;
    float value = 0.0f;
    std::uint8_t source = 0;
    std::uint8_t storage_slot = 0;
};

// A thin-instance variant whose vertex stage splits (shader-instance-stage.ts):
// the instance cull pass also evaluates, once per instance, what the vertex
// stage derives from the instance alone, drops an instance that stage would
// collapse to a point, and writes the values per-vertex work reads as payload
// records; <name>.staged.vert reads them back as instance-rate attributes.
struct ShaderInstanceStageInfo {
    // How many vec4 records one instance carries; zero for a variant that
    // keeps its one vertex stage.
    std::uint8_t payload_count = 0;
    // Whether <name>.inst.comp copies the instances' colour records.
    bool colors = false;
    // The locations <name>.staged.vert declares: the variant's own, then
    // one per payload record.
    std::uint8_t attribute_count = 0;
    std::array<std::uint8_t, 16> attribute_locations{};
    // Where the instance stage's own resources sit in <name>.inst.comp:
    // the vertex stage's uniform block, the payload records, then declared
    // sampler n's texture at first_sampler_binding + 2n with its sampler one
    // after, and declared storage buffer m at first_storage_binding + m.
    std::uint32_t resource_group = 0;
    std::uint32_t uniform_binding = 0;
    std::uint32_t records_binding = 0;
    std::uint32_t first_sampler_binding = 0;
    std::uint32_t first_storage_binding = 0;
    const char* compute_entry = "";
};

} // namespace bbl::upstream
