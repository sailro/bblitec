// The material families' shared selection: the material texture slots,
// the variant pipeline keys, each family's variant key and blocks, their
// shadow rows, the node graph slots, and the bone and VAT palettes.
#pragma once
#include "pal_gpu_common.hpp"
#include "pal_gpu_vertex.hpp"
#include <bblite/features/geometry_velocity.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_standard_uv_transform.hpp>
#include <bblite/features/late_fog.hpp>
#include <bblite/features/mesh_opacity.hpp>
#include <bblite/features/tone_mapping_curves.hpp>

#include <bblite/runtime.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <array>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>
#include <stdexcept>
#include "pal_gpu_variants.hpp"
#if BBLITE_NODE_VARIANTS > 0
#include <bblite/node_material.hpp>
#endif
#if BBLITE_HAS_PBR_RENDERER
#include <bblite/upstream/renderer_plan.hpp>
#include <bblite/upstream/material_texture_slots.hpp>
#endif
#if BBLITE_MESH_OPACITY
#include <bblite/upstream/mesh_opacity.hpp>
#endif

namespace bbl::pal {

/** A drawn material's plugins are ones its variant composes. */
inline void require_composed_plugins(const MaterialRecord& material) {
    if (material.uncomposed_plugins)
        throw std::runtime_error("Material '" + material.name +
                                 "' is drawn with a plugin list stored through a value, whose WGSL "
                                 "was not composed at generation.");
}

#if BBLITE_MESH_OPACITY
/** The composed blocks' name for mesh opacity's binding. */
inline constexpr std::string_view mesh_opacity_block_name = "meshOpacity";

/**
 * The `meshOpacity` block one draw of `item` binds: the mesh's opacity and
 * its binding's policy -- `meshOpacityPbrExt.bind`'s over the drawn PBR
 * material, the default 0 Standard's binding passes.
 */
upstream::MeshOpacityUniforms mesh_opacity_block(const Engine& engine,
                                                 const upstream::RenderItem& item);

/** Whether `block` differs from what a buffer last received, which it then records. */
inline bool mesh_opacity_moved(std::optional<upstream::MeshOpacityUniforms>& written,
                               const upstream::MeshOpacityUniforms& block) {
    if (written == block)
        return false;
    written = block;
    return true;
}
#endif

#if BBLITE_MATERIAL_STANDARD_PARALLAX
/** `stdParallaxOcclusionExt`'s own block, by the pin's binding name. */
inline constexpr std::string_view standard_parallax_block_name = "parallaxParams";

/**
 * The block `stdParallaxOcclusionExt._bind` writes when the pin binds a
 * material for a variant composed under `features`: each backend takes it
 * once per draw row, where the pin creates its buffer.
 */
std::array<float, 16> standard_parallax_block(const MaterialRecord& material,
                                              std::uint32_t features);
#endif

/**
 * The resource a composed binding a material feature owns requests, by the
 * pin's binding name: one table for the names both backends realize --
 * mesh opacity's block and the velocity arm's block and previous pose.
 */
#if BBLITE_GEOMETRY_VELOCITY
/** The composed velocity arm's bindings: the PBR renderable's block and the deformation's previous pose. */
inline constexpr std::string_view velocity_block_name = "gm";
inline constexpr std::string_view previous_morph_name = "previousMorph";
inline constexpr std::string_view previous_bones_name = "previousBoneSampler";
#endif

enum class FeatureBinding : std::uint8_t {
    none,
    mesh_opacity,
    velocity_block,
    previous_morph,
    previous_bones,
};

inline FeatureBinding feature_binding([[maybe_unused]] std::string_view name) {
#if BBLITE_MESH_OPACITY
    if (name == mesh_opacity_block_name)
        return FeatureBinding::mesh_opacity;
#endif
#if BBLITE_GEOMETRY_VELOCITY
    if (name == velocity_block_name)
        return FeatureBinding::velocity_block;
    if (name == previous_morph_name)
        return FeatureBinding::previous_morph;
    if (name == previous_bones_name)
        return FeatureBinding::previous_bones;
#endif
    return FeatureBinding::none;
}

#if BBLITE_NODE_VARIANTS > 0
/** The composed graph's declared streams decide which pool a draw binds. */
inline bool node_variant_instanced(const upstream::NodeVariantEntry& view) {
    if (view.uses_instance_index)
        return true;
    for (std::size_t index = 0; index < view.attribute_count; ++index) {
        const auto& attribute = upstream::node_variant_attributes[view.first_attribute + index];
        if (pinned_vertex_input(attribute.name).stream == VertexInputStream::instance_matrix)
            return true;
    }
    return false;
}

inline std::span<const float> node_uniform_values(const upstream::NodeVariantEntry& view,
                                                  const MaterialRecord* material,
                                                  bool geometry_view = false) {
    if (!geometry_view && material && material->node_inputs && material->node_inputs->uniforms)
        return material->node_inputs->uniforms->values;
    return std::span<const float>{upstream::node_variant_uniform_floats}.subspan(
        view.first_uniform_float, view.ubo_bytes / sizeof(float));
}
#endif

#if BBLITE_HAS_PBR_RENDERER
/**
 * A pipeline cache key over a variant, its pipeline kind and the per-pass
 * flags that change fixed-function state.
 *
 * The multiplier separating the variant from the kind is the enum's own
 * size, so a kind added upstream widens every key instead of colliding with
 * one -- which the hand-rolled multipliers could not promise: the tightest
 * of them left five spare kinds, and nothing would have failed at the
 * sixth.
 */
std::size_t variant_pipeline_key(std::size_t variant, upstream::RenderPipelineKind kind,
                                 std::initializer_list<bool> flags);

/**
 * The variant an ESM caster pipeline is keyed by.
 *
 * A caster's colour format is its own generator's recorded row, so two
 * generators whose factories returned different formats must not share a
 * pipeline. Folding the generator's ESM ordinal into the VARIANT rather
 * than into the key is what keeps that fold independent of how many flags
 * `variant_pipeline_key` happens to pack.
 */
inline std::size_t esm_keyed_variant(std::size_t variant, std::size_t variant_count,
                                     std::uint32_t esm_shadow_index) {
    return esm_shadow_index == invalid_handle ? variant
                                              : variant + (esm_shadow_index + 1) * variant_count;
}
#endif

// The generated `material_texture_slots` table's enums, translated against
// the record once for both backends. Everything a slot *means* — which
// field, which fallback texel, which pinned names — is table data; the
// encoding is the texture's own; what stays per backend is upload mechanics
// and the enum→API residue.

/** The record field one slot reads, or nullptr when the family has none. */
#if BBLITE_HAS_PBR_RENDERER
const TextureData* material_slot_texture(const MaterialRecord& material,
                                         upstream::MaterialTextureSource source,
                                         bool standard_material);

/**
 * Whether one slot uploads through an sRGB view: its image's own format
 * (TextureData::srgb), or for an image-less slot its fallback texel's.
 */
bool material_slot_srgb(const TextureData* texture, upstream::MaterialTextureFallback fallback,
                        const MaterialRecord* material, bool standard_material);

/** The 1x1 texel an image-less slot uploads, per the table's rule. */
std::array<std::uint8_t, 4> material_slot_fallback(upstream::MaterialTextureFallback rule,
                                                   const MaterialRecord* material,
                                                   bool standard_material);

/** What one generated texture slot of a composed PBR or Standard material uploads. */
struct ComposedMaterialTexture {
    const upstream::MaterialTextureSlot& row;
    /** The material's texture, or null for a slot it leaves to the fallback texel. */
    const TextureData* texture = nullptr;
    bool srgb = false;
    std::array<std::uint8_t, 4> fallback{};

    /** The texture's image, empty for the fallback texel. */
    [[nodiscard]] const TextureData& image() const {
        static const TextureData empty{};
        return texture ? *texture : empty;
    }
};

/** Visits each generated texture slot of `material`, which may be null, in table order. */
template <class Visit>
void for_each_material_texture(const MaterialRecord* material, bool standard_material,
                               Visit&& visit) {
    for (const upstream::MaterialTextureSlot& row : upstream::material_texture_slots) {
        if (row.slot == upstream::material_texture_no_slot)
            continue;
        const TextureData* const texture =
            material ? material_slot_texture(*material, row.source, standard_material) : nullptr;
        visit(ComposedMaterialTexture{
            row, texture, material_slot_srgb(texture, row.fallback, material, standard_material),
            material_slot_fallback(row.fallback, material, standard_material)});
    }
}

/**
 * The composed texture set of `item`'s material as it was built, with one more
 * user: `make()` creates it and `fill(set, texture)` uploads each slot on its
 * first use. Meshes that share a material share its set.
 */
template <class Shared, class Make, class Fill>
Shared* retain_composed_material_textures(std::vector<std::unique_ptr<Shared>>& cache,
                                          const upstream::RenderItem& item,
                                          const MaterialRecord* material, bool standard_material,
                                          Make&& make, Fill&& fill) {
    return retain_shared_user(
        cache,
        [&](const Shared& shared) {
            return shared.material == item.material &&
                   shared.material_build == item.material_build &&
                   shared.standard_material == standard_material;
        },
        [&] {
            std::unique_ptr<Shared> created = make();
            created->material = item.material;
            created->material_build = item.material_build;
            created->standard_material = standard_material;
            for_each_material_texture(
                material, standard_material,
                [&](const ComposedMaterialTexture& texture) { fill(*created, texture); });
            return created;
        });
}

/**
 * `handle`'s buffer in a backend's `stored` records, or null when it has none
 * yet. A handle whose allocation a device loss dropped, or whose slot holds a
 * later buffer, reports the pin's `_getStorageBufferHandle` error.
 */
template <class Stored>
[[nodiscard]] auto bound_storage_buffer(const Engine& engine, const std::vector<Stored>& stored,
                                        const StorageBufferHandle& handle)
    -> decltype(Stored::buffer) {
    if (handle.value >= stored.size())
        return nullptr;
    const Stored& entry = stored[handle.value];
    const bool live = handle_find(engine.storage_buffers, handle) != nullptr;
    if ((entry.lost || !live) && engine.assert_storage_buffer_handle)
        engine.assert_storage_buffer_handle(engine, handle);
    if (!live)
        throw std::runtime_error("Cannot bind a disposed storage buffer.");
    return entry.buffer;
}

/**
 * The table row serving one of the pin's own binding names, or nullptr.
 *
 * The names are Babylon's, the rows are generated, and this is where the
 * two meet for both backends' pinned bind paths. A variant that declares a
 * resource the table does not know fails by name rather than sampling
 * whatever sat at that index.
 */
const upstream::MaterialTextureSlot* material_slot_for_binding(std::string_view name);

/**
 * The table row serving one slot source, or nullptr.
 *
 * The Standard family's generated `standard_binding_resources` rows carry
 * the pin's own std binding names (`dT`, `oT`, `rT`, ...) while the slot
 * table's names are the PBR pinned bindings, so a Standard row cannot be
 * resolved by name -- its declared `source` is the join key (the row
 * comment in pinned-standard-variants.ts says exactly that: a
 * "material_texture_slots row source").
 */
const upstream::MaterialTextureSlot*
material_slot_for_source(upstream::MaterialTextureSource source);

#endif

/**
 * Whether a task's draw lists contain a draw the pinned path owns — a PBR
 * draw, a Standard one now that both families run Babylon's own composed
 * stages, or a node one in a build that composed geometry views. A geometry
 * task with none writes no pinned blocks at all. It lives here rather than in
 * the backend that asks: SDL_GPU stopped needing it when the depth convention
 * collapsed and the matrix seam went with it, and the question is the
 * backends' shared one whenever either asks it again.
 *
 * The node arm matters for the FRAME PROLOGUE rather than for any block this
 * predicate's callers write: the task's scene block and its gpUniforms are
 * written by whichever family writer runs first, so a task whose list is all
 * node draws still has to reach one of them — which is also why this sits
 * outside the two material families' guard rather than inside it.
 */
#if BBLITE_PINNED_MATERIALS
bool pinned_lists_have_pinned_draws(const upstream::RenderDrawLists& lists);

#endif

#if BBLITE_STANDARD_SHADOWS
/**
 * The composed group-2 rows one variant declares.
 *
 * `createShadowFragment` emits three per shadow-casting light and the
 * generated table stores them contiguously, so the slice is the variant's
 * own half-open range -- spelled here rather than at each backend's every
 * lookup. Both material families wrap that one core, so their rows are one
 * shape and a backend builds either family's group 2 from one walk.
 */
std::span<const upstream::PinnedShadowBinding> standard_shadow_rows(std::size_t variant);

/** Whether a composed Standard variant carries the pin's shadow fragment. */
inline bool standard_variant_receives_shadows(std::size_t variant) {
    return upstream::standard_variants[variant].shadow_binding_count != 0;
}
#else
inline bool standard_variant_receives_shadows(std::size_t) { return false; }
#endif

#if BBLITE_PBR_SHADOWS
/** The same slice over the PBR family's own composed rows. */
std::span<const upstream::PinnedShadowBinding> pbr_shadow_rows(std::size_t variant);

/** Whether a composed PBR variant carries the pin's shadow fragment. */
inline bool pbr_variant_receives_shadows(std::size_t variant) {
    return upstream::pbr_variants[variant].shadow_binding_count != 0;
}
#else
inline bool pbr_variant_receives_shadows(std::size_t) { return false; }
#endif

#if BBLITE_NODE_SHADOWS
/**
 * One node graph's receiver rows, the third family in the shared shape.
 *
 * `emitShadow` appends them to the GRAPH's own group 1 rather than opening
 * a group of its own, so they are bound beside the graph's textures rather
 * than as their own group -- but each row is the same reflected shape the
 * two composed families' are, and resolves through the same builders.
 */
std::span<const upstream::PinnedShadowBinding>
node_shadow_rows(const upstream::NodeVariantEntry& entry);
#endif

/** Which compiled view of a node graph a draw selects. */
enum class NodeCasterKind : std::uint8_t {
    none = 0,
    pcf = 1,
    esm = 2,
};

#if BBLITE_NODE_VARIANTS > 0
inline NodeCasterKind node_caster_kind([[maybe_unused]] const MaterialRecord* material) {
#if BBLITE_NODE_SHADOWS
    if (material) {
        if (material->esm_shadow)
            return NodeCasterKind::esm;
        if (material->no_color)
            return NodeCasterKind::pcf;
    }
#endif
    return NodeCasterKind::none;
}

/**
 * A node graph's compiled views (colour, PCF caster, ESM caster), as one index.
 *
 * `buildNodeRenderables` compiles the receiver and, for a graph that casts,
 * PCF and/or ESM casters from the same bodies. Each backend keeps a resource
 * per view rather than per graph, and both agree on which slot is which here.
 */
#if BBLITE_NODE_SHADOWS
inline constexpr std::size_t node_variant_slot(std::size_t variant, NodeCasterKind caster) {
    return variant * 3 + static_cast<std::size_t>(caster);
}

inline std::size_t node_view_slots() { return upstream::node_variants.size() * 3; }

/** The graph one slot names, and which of its views. */
inline constexpr std::size_t node_slot_variant(std::size_t slot) { return slot / 3; }

inline constexpr NodeCasterKind node_slot_caster(std::size_t slot) {
    return static_cast<NodeCasterKind>(slot % 3);
}
#else
// A build composing no node caster has one view per graph, so the slot IS
// the variant and every backend's per-slot table keeps its old size.
inline constexpr std::size_t node_variant_slot(std::size_t variant,
                                               [[maybe_unused]] NodeCasterKind caster) {
    return variant;
}

inline std::size_t node_view_slots() { return upstream::node_variants.size(); }

inline constexpr std::size_t node_slot_variant(std::size_t slot) { return slot; }

inline constexpr NodeCasterKind node_slot_caster(std::size_t) { return NodeCasterKind::none; }
#endif

/** No geometry view: what both PALs pass for a colour or caster draw, and
 *  what the generated lookup returns for a pair it composed none for. Stated
 *  outside the guard because every node draw site names it, and checked
 *  against the generated spelling where that exists. */
inline constexpr std::size_t no_node_geometry_variant = npos;

#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
static_assert(no_node_geometry_variant == upstream::node_no_geometry_variant,
              "The PAL sentinel must be the generated table's own.");

/**
 * A graph's geometry-output views, continuing the same slot run.
 *
 * They are not a third view of the pair above: one graph composes ONE
 * geometry module per task it is drawn in, so a geometry view is a
 * `node_variants` row of its own after every graph's, and its slot is that
 * row's -- with the caster half of the pair unused, because a geometry view
 * never casts. Each backend's per-slot module, layout and `.slots` tables
 * then serve all three kinds unchanged.
 */
inline std::size_t node_geometry_slot(std::size_t geometry_variant) {
    return node_variant_slot(upstream::node_geometry_entry(geometry_variant), NodeCasterKind::none);
}

/**
 * The view one graph composed for one task, or a refusal naming both.
 *
 * A geometry task draws every mesh the scene admits and composition walks
 * every task the scene registered, so a node draw reaching a task with no
 * composed view is a generation gap rather than a scene mistake -- and it is
 * the same gap on either backend, so the message is stated once here beside
 * `require_geometry_target_count`.
 */
std::size_t require_node_geometry_variant(std::size_t variant, std::size_t geometry_task);
#endif

/**
 * How many `node_variants` rows are graphs.
 *
 * The render plan's `shader_variant` names a GRAPH, so this rather than
 * `node_variants.size()` is what an out-of-range plan item is refused
 * against: the geometry views a scene composed continue the same table
 * after every graph.
 */
std::size_t node_graph_count();

/**
 * The slot one node draw's resources live in.
 *
 * A geometry view is keyed by the composed view rather than by the graph --
 * one graph drawn in two tasks composed two modules -- so the callers that
 * know which view a draw is agree here rather than each spelling it out.
 */
std::size_t node_draw_slot(std::size_t variant, NodeCasterKind caster,
                           [[maybe_unused]] std::size_t geometry_variant);

/** Every per-slot table both backends size: the colour and caster views of
 *  every row `node_variants` carries, graphs and geometry views alike. */
inline std::size_t node_variant_slots() { return node_view_slots(); }

/**
 * The compiled view one slot names.
 *
 * A graph's three modules are separate emits — the geometry one walks the
 * graph again from its own terminal — so their vertex inputs, texture pairs
 * and uniform blocks are separate ranges into the same tables, carried by
 * separate rows of the one table. Both backends bind a draw from the row
 * its slot names rather than from a per-view branch at every use.
 */
inline const upstream::NodeVariantEntry& node_slot_view(std::size_t slot) {
    return upstream::node_variants[node_slot_variant(slot)];
}

/** What the view of a node draw writes, in either backend's composed stages. */
template <class Stages>
void set_node_variant_outputs(Stages& composed, bool shadow_pass, NodeCasterKind caster_kind,
                              std::size_t geometry_variant) {
    const bool geometry_view = geometry_variant != no_node_geometry_variant;
    composed.no_color_output = caster_kind == NodeCasterKind::pcf;
    // Shadow views force the pin's alpha mode 0, and `ensureGeometryCompile` passes it.
    composed.opaque_view = shadow_pass || caster_kind != NodeCasterKind::none || geometry_view;
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
    if (geometry_view)
        composed.color_target_count =
            upstream::node_geometry_variants[geometry_variant].color_target_count;
#endif
}

/**
 * The two stems one slot's modules deploy under.
 *
 * Which of a graph's compiled views a slot names decides both, so the pair
 * travels together rather than as a ternary per load site.
 */
upstream::NodeVariantStems node_variant_stems(std::size_t slot);
#endif

#if BBLITE_PBR_VARIANTS > 0

/**
 * The variant a draw composes, or `npos` when this scene cannot resolve one.
 *
 * The key is the pin's own: the material, the mesh's attributes, the light mode
 * with its single-light kind, and whether tone mapping is on. Two halves come
 * from generation because a PAL cannot recover them — the glTF material index,
 * which is a MaterialHandle only while every material comes from the composed
 * asset, and the attribute set, because our geometry record does not carry uv2
 * or vertex-colour presence. Both are checked rather than assumed: an
 * unresolved draw returns `npos` and takes the transcribed path.
 */
/** Whether a variant's vertex stage samples the bone palette. */
inline bool pinned_variant_skeleton(std::size_t variant) {
    return upstream::pbr_variants[variant].key.find("skeleton") != std::string_view::npos;
}

/**
 * Whether a variant deforms from a BAKED vertex-animation texture.
 *
 * The key carries the composed fragment ids, so this reads the same way
 * the skeleton test above does. The two are mutually exclusive by
 * construction: `_computeMeshFeatures` writes MSH_VAT where it would have
 * written MSH_HAS_SKELETON, never both. A baked draw reads the VAT rows --
 * the palettes the live path uploads, copied by the bake -- and neither arm
 * changes the world the mesh block carries.
 */
inline bool pinned_variant_vat(std::size_t variant) {
    return upstream::pbr_variants[variant].key.find("vat") != std::string_view::npos;
}

/**
 * The key one PBR draw composes under.
 *
 * Split from the lookup for the reason the Standard family's own key is: a
 * miss reports what it asked for, and recomputing the key at the error site
 * would print something subtly different -- the pin's own
 * `lightCount === 1 && !receiveShadows ? 1 : 2` fold and the mesh row's
 * feature-source redirect both happen here, after the raw reads.
 */
struct PinnedVariantKey {
    std::uint32_t material_index = 0;
    std::uint32_t material_view = 0;
    std::size_t mesh_features = 0;
    std::uint32_t light_mode = 0;
    std::string_view single_light_type;
    bool tone_mapping = false;
#if BBLITE_TONE_MAPPING_CURVES
    /** `pbr_tone_curve` of the curve the scene's PBR group was built with, 0 without tone mapping. */
    std::uint32_t tone_curve = 0;
#endif
    bool has_environment = false;
    /** Active receiver shadow-filter signature across `scene.lights` (0 when non-receiving). */
    std::uint32_t shadow_filter = 0;
#if BBLITE_RECT_AREA_LIGHTS
    /** `scene_rect_area_lighting`: the area arm the scene draws under. */
    std::uint32_t area_lighting = 0;
#endif
#if BBLITE_LATE_FOG
    /** The fog the scene's PBR group was built with. */
    bool fog = false;
#endif
    /** Why the key is unusable, when it is; empty once `resolved`. */
    std::string refusal;
    bool resolved = false;
};

PinnedVariantKey pinned_variant_key(const Scene& scene, const Engine& engine,
                                    const upstream::RenderDrawCommand& draw);

/**
 * What a failed PBR variant lookup was asked for.
 *
 * The same diagnostic the Standard family carries, built from the key the
 * lookup actually used rather than from a second derivation: a miss means
 * the runtime derivation and the composed selector table disagree, and a key
 * that differed from the one that missed would name the wrong half.
 */
std::string pinned_variant_request(const PinnedVariantKey& key, std::size_t geometry_task = npos);

std::size_t
pinned_variant_for_draw(const Scene& scene, const Engine& engine,
                        const upstream::RenderDrawCommand& draw,
                        // The geometry-output task the draw belongs to, npos for the colour
                        // passes: the selector table keys on it, so a geometry draw resolves
                        // its own MRT arm and never a colour variant.
                        std::size_t geometry_task = npos,
                        // Filled with the key the lookup used, so a miss reports that key
                        // rather than a second derivation of it.
                        PinnedVariantKey* key_out = nullptr);

/** Scene-level variant inputs hoisted once per scene per frame. */
struct PinnedSceneVariantContext {
    bool scene_has_shadows = false;
    std::uint32_t shadow_filter = 0;
    bool tone_mapping = false;
#if BBLITE_TONE_MAPPING_CURVES
    /** `pbr_tone_curve` of the curve the scene's PBR group was built with, 0 without tone mapping. */
    std::uint32_t tone_curve = 0;
#endif
    bool has_environment = false;
#if BBLITE_RECT_AREA_LIGHTS
    std::uint32_t area_lighting = 0;
#endif
};

/** Per-frame cache of resolved PBR variants across passes (shadow cascades + main/task passes). */
struct PinnedVariantCache {
    struct Key {
        const Scene* scene = nullptr;
        std::size_t geometry_task = 0;
        std::uint32_t mesh = 0;
        std::uint32_t material = 0;
        std::size_t mesh_feature_extra = 0;
        bool operator==(const Key&) const = default;
    };
    struct KeyHash {
        std::size_t operator()(const Key& k) const noexcept {
            std::uint64_t h =
                static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(k.scene)) *
                0x9e3779b97f4a7c15ULL;
            hash_combine(h, static_cast<std::uint64_t>(k.geometry_task));
            hash_combine(h, (static_cast<std::uint64_t>(k.mesh) << 32) | k.material);
            hash_combine(h, static_cast<std::uint64_t>(k.mesh_feature_extra));
            return static_cast<std::size_t>(h);
        }
    };
    std::unordered_map<const Scene*, PinnedSceneVariantContext> scenes;
    std::unordered_map<Key, std::size_t, KeyHash> entries;

    void clear() {
        scenes.clear();
        entries.clear();
    }
};

/**
 * Cached counterpart of `pinned_variant_for_draw` for repeated lookups within one frame.
 * `key_out` is populated on a cache miss (including every `npos` return); cache hits only
 * cache resolved non-`npos` variants and leave `key_out` untouched.
 */
std::size_t pinned_variant_for_draw_cached(PinnedVariantCache& cache, const Scene& scene,
                                           const Engine& engine,
                                           const upstream::RenderDrawCommand& draw,
                                           std::size_t geometry_task = npos,
                                           PinnedVariantKey* key_out = nullptr);

/**
 * The baked texture's shape: the bone palette's own row, `frame_count`
 * rows tall. Both backends size and fill from this; only the upload
 * mechanics stay per API.
 */
struct VatTextureLayout {
    std::uint32_t width;
    std::uint32_t height;
    std::uint32_t row_bytes;
    std::uint32_t bytes;
};

inline VatTextureLayout vat_texture_layout(std::uint32_t bones, std::uint32_t frames) {
    const std::uint32_t width = bones * 4u;
    return VatTextureLayout{width, frames, width * 16u, width * 16u * frames};
}

template <class Mesh, class Bake, class Settings, class Instances, class UploadInstances>
void sync_pinned_vat(Mesh& mesh, const MeshRecord& record, const Engine& engine, Bake&& upload_bake,
                     Settings&& upload_settings, [[maybe_unused]] Instances&& recreate_instances,
                     [[maybe_unused]] UploadInstances&& upload_instances) {
    if (!record.has_vat || record.vat.bake >= engine.vat_bakes.size())
        return;
    const auto& bake = engine.vat_bakes[record.vat.bake];
    if (bake.bone_count == 0 || bake.frame_count == 0)
        return;
    if (mesh.pinned_vat_bones != bake.bone_count || mesh.pinned_vat_frames != bake.frame_count) {
        upload_bake(bake, vat_texture_layout(bake.bone_count, bake.frame_count));
        mesh.pinned_vat_bones = bake.bone_count;
        mesh.pinned_vat_frames = bake.frame_count;
    }
    upload_settings(record.vat);
#if BBLITE_VAT_INSTANCES
    const auto& vat = record.vat;
    if (vat.instance_texels == 0)
        return;
    if (mesh.pinned_vat_instance_texels != vat.instance_texels) {
        recreate_instances(vat);
        mesh.pinned_vat_instance_texels = vat.instance_texels;
        mesh.pinned_vat_instance_version = 0;
    }
    if (mesh.pinned_vat_instance_version != vat.instance_version) {
        upload_instances(vat, VatTextureLayout{vat.instance_texels, 1u, vat.instance_texels * 16u,
                                               vat.instance_texels * 16u});
        mesh.pinned_vat_instance_version = vat.instance_version;
    }
#endif
}
#endif

#if BBLITE_PBR_VARIANTS > 0 || BBLITE_STANDARD_SKELETON
/**
 * The pin's bone-palette texture shape: `skeleton-updater.ts` writes
 * `invMeshWorld * jointWorld * IBM` per bone into one rgba32float row,
 * four 16-byte texels per bone. Both backends size and fill their
 * palette texture from this; only the upload mechanics stay per API.
 */
struct BonePaletteLayout {
    std::uint32_t width;
    std::uint32_t height;
    // The whole palette, which for the single row is also the row pitch.
    std::uint32_t bytes;
};

inline BonePaletteLayout bone_palette_layout(std::uint32_t bones) {
    const std::uint32_t width = bones * 4u;
    return BonePaletteLayout{width, 1u, width * 16u};
}

/** A palette texture whose bytes no record version has been streamed to yet. */
inline constexpr std::uint64_t unsynced_bone_palette = ~std::uint64_t{0};

/**
 * One mesh's pinned bone palette, brought in step with its record: the
 * texture is rebuilt when the bone count moved and rewritten when the
 * palette's version did. `MeshRecord::bone_matrices` already holds the
 * pin's `invMeshWorld * jointWorld * IBM` product, so the bytes travel
 * unchanged. The backend supplies its texture creation
 * (`recreate(layout)`, releasing the previous texture) and its upload
 * (`upload(floats, layout)`).
 */
template <typename GpuMesh, typename Recreate, typename Upload>
inline void sync_pinned_bone_palette(GpuMesh& mesh, const MeshRecord& record, Recreate&& recreate,
                                     Upload&& upload) {
    const auto bones = static_cast<std::uint32_t>(record.bone_matrices.size());
    if (bones == 0)
        return;
    const BonePaletteLayout palette = bone_palette_layout(bones);
    if (mesh.pinned_bone_count != bones) {
        recreate(palette);
        mesh.pinned_bone_count = bones;
        mesh.pinned_bone_version = unsynced_bone_palette;
    }
    if (mesh.pinned_bone_version == record.bone_matrices_version)
        return;
    upload(record.bone_matrices.data()->data(), palette);
    mesh.pinned_bone_version = record.bone_matrices_version;
}
#endif

#if BBLITE_HAS_PBR_RENDERER
/**
 * A shader material carrying fewer textures than its stage samples.
 *
 * Both backends raise it through their own error function, so the message
 * is composed once here the way `standard_variant_request` already is. It
 * describes a generation bug -- the record is filled by the compiled
 * `setShaderTexture` calls -- rather than a draw to skip.
 */
std::string shader_sampler_shortfall(const upstream::ShaderVariantInfo& info, std::size_t carried);

/** A compiled stage keeping a register the material never declared. */
inline std::string shader_sampler_unmapped(const upstream::ShaderVariantInfo& info,
                                           const std::string& texture_name) {
    return "shader variant '" + std::string(info.name) + "' binds texture '" + texture_name +
           "', which its samplers option never declared.";
}
#endif

#if BBLITE_STANDARD_VARIANTS > 0
/** The pair `standard_variant_for` looks a draw up by, or none. */
struct StandardVariantKey {
    std::uint32_t features = 0;
    std::uint32_t plugin_index = 0;
    std::size_t mesh_features = 0;
    bool soft_transparent_shadow = false;
#if BBLITE_LATE_FOG
    /** The fog the scene's Standard group was built with. */
    bool fog = false;
#endif
    bool resolved = false;
};

/**
 * The key a draw composes under.
 *
 * Split from the lookup so a miss can report what it asked for: the two
 * numbers are the whole diagnosis, and recomputing them at the error site
 * would print something subtly different -- the no-color pass bit and the
 * thin-instance and morph mesh bits are ORed on here, after the raw reads.
 */
StandardVariantKey standard_variant_key(const Scene& scene, const Engine& engine,
                                        const upstream::RenderDrawCommand& draw);

/**
 * What a failed Standard variant lookup was asked for.
 *
 * A miss means the runtime derivation and the composed selector table
 * disagree, which is what an upstream feature-derivation change looks like
 * from here.
 */
std::string standard_variant_request(const Scene& scene, const Engine& engine,
                                     const upstream::RenderDrawCommand& draw);

/**
 * The Standard variant a draw composes, or `npos` when none was emitted.
 *
 * The key is the pin's own feature word, derived from the record by the
 * generated `standard_material_features` — the same pinned
 * `_computeStandardMaterialFeatures` generation executed to compose — plus
 * the mesh bits: the static per-handle table with the pool and deformation
 * bits ORed on at draw time, because thin instances attach and morph
 * weights arrive after mesh creation. A no-color view's record ORs the
 * pass bit the composition keyed its depth-only rows on.
 */
std::size_t
standard_variant_for_draw(const Scene& scene, const Engine& engine,
                          const upstream::RenderDrawCommand& draw, std::size_t geometry_task = npos,
                          // Filled with the derived key when the caller passes one, so the draw
                          // can consume `key.features` instead of re-deriving it.
                          StandardVariantKey* key_out = nullptr);

/**
 * The Standard material block for one draw: the pin's own writer over the
 * record-filled props. A material-less item keeps the pin's defaults, the
 * way `createStandardMaterial` seeds them.
 */
upstream::StandardMaterialUniforms standard_material_block(const MaterialRecord* material,
                                                           std::uint32_t features);

/** The vertex-stage UV block for one draw, by the pin's own writer. */
upstream::StandardUvTransformUniforms standard_uv_block(const MaterialRecord* material,
                                                        std::uint32_t features);

#if BBLITE_HAS_STANDARD_UV_TRANSFORM
/**
 * `stdUvTransformExt`'s own block, by the pin's own per-channel writer.
 *
 * The extension replaces the base `up` block's assignment in the vertex
 * stage rather than removing it, so both blocks bind on a marked material
 * and this one is what the varyings actually read.
 */
upstream::StandardUvTxUniforms standard_uv_transform_block(const MaterialRecord* material);
#endif
#endif

} // namespace bbl::pal
