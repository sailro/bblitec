#pragma once
// Included within namespace bbl by runtime.hpp.

// The stable-id tables of `addSprite2D` and `addBillboardSprite`, and the
// hooks an index removal and a clear keep them current through: the pin's
// own records, which the generated handle modules define.
struct Sprite2DHandleState;
struct Sprite2DIndexHandleHooks;
struct BillboardHandleState;
struct BillboardIndexHandleHooks;

/**
 * `_version = value`: the pin counts in 32 bits and wraps, while an upload
 * compares native stamps by order, so the counter keeps the carry.
 */
inline void advance_sprite_version(std::uint64_t& version, double value) {
    version += static_cast<std::uint32_t>(static_cast<std::int32_t>(value)) -
               static_cast<std::uint32_t>(version);
}

struct Sprite2DLayerRecord {
    SpriteAtlasHandle atlas{};
    SpriteBlendDescriptor blend{};
    float opacity = 1.0f;
    bool visible = true;
    float order = 0.0f;
    Sprite2DDepthMode depth_mode = Sprite2DDepthMode::none;
    double layer_z = 0.5;
    Sprite2DView view{};
    Vec2d pivot{0.5, 0.5};
    std::uint32_t count = 0;
    std::uint32_t capacity = 0;
    // 13 for pure 2D, 14 when the layer carries the depth slot.
    std::uint32_t instance_floats_per_sprite = 13;
    std::vector<float> instance_data;
    // The CPU-only shadow holding each sprite's true size regardless of
    // visibility, which is what makes hiding a free degenerate quad.
    std::vector<float> saved_size;
    // sprite-2d-uvscroll.ts: the first setSprite2DUvOffset widens the layout
    // by two floats per sprite and stashes the attribute the pipeline pushes.
    // A layer that never scrolls keeps the narrow layout and ships none of it.
    bool uv_scroll = false;
    // Null until a scene asks the layer for a handle.
    std::shared_ptr<Sprite2DHandleState> handle_state;
    std::shared_ptr<Sprite2DIndexHandleHooks> handle_hooks;
    // sprite-custom-shader.ts: a layer built with a descriptor draws the
    // composed program and binds the fx block beside its layer block. The
    // pin reaches both through a hook that is null until a descriptor
    // exists, so the flag is the same "is there one" question.
    std::uint32_t custom_shader = 0;
    // custom-shader-core.ts: the descriptor's extra textures, in the order
    // they bind after the atlas. Empty unless a custom shader named any.
    std::vector<PixelsTexture> custom_textures;
    // Shader identifiers for custom_textures, in the same order. SDL's
    // compacted shader sidecar uses these to bind only the resources kept.
    std::vector<std::string> custom_texture_names;
    // The `fx.params` vec4, zero until setSprite2DShaderParams writes it.
    Vec4 shader_params{};
    // render/alpha-to-coverage.ts: enabled only on a multisampled,
    // depth-writing scene-hosted pipeline.
    bool alpha_to_coverage = false;
    // Instance mutations accumulate one half-open dirty sprite range. The
    // active backend clears it after the matching version reaches the GPU;
    // a buffer replacement widens it back to the full active range.
    std::uint32_t dirty_sprite_begin = invalid_handle;
    std::uint32_t dirty_sprite_end = 0;
    std::uint64_t version = 0;
    // Version of the range most recently consumed by a PAL pass. A second
    // pass whose upload stamp predates it must refresh the active prefix;
    // a later count-only version bump needs no instance transfer.
    std::uint64_t dirty_sprite_reset_version = 0;
    // Fixed pipeline state moves independently from instance bytes. Runtime
    // UV-scroll widening and alpha-to-coverage changes bump this stamp so an
    // already-created PAL pass can rebuild/reselect the compatible pipeline.
    std::uint64_t pipeline_version = 0;
    // sprite-2d-y-sort.ts `layer._ySortState`: the optional GPU-order
    // permutation and its packed staging buffer. Null until a scene calls
    // `enableSprite2DYSort`, and deliberately OPAQUE here -- upstream keeps
    // the state's fields private to its own optional module and lets the
    // always-loaded mutation, upload and picker paths know only the hook
    // contract below, so the layout lives in the generated Y-sort module
    // and nothing that never enables it links a line of it.
    std::shared_ptr<void> y_sort;
};

/**
 * Stamp the layer's shared dirty range consumed: `layer._dirtyMin = 0;
 * layer._dirtyMax = 0` at this port's sentinel, recording the version a later
 * copy compares its own stamp against.
 */
inline void mark_sprite_dirty_range_consumed(Sprite2DLayerRecord& layer) {
    layer.dirty_sprite_reset_version = layer.version;
    layer.dirty_sprite_begin = invalid_handle;
    layer.dirty_sprite_end = 0u;
}

/**
 * One instance upload, as the pin's own `device.queue.writeBuffer(buffer,
 * bufferOffset, data, dataOffset, size)` spells it: `source` is the base of
 * the array the copy reads -- the layer's canonical instance floats, or the
 * Y-sort module's packed staging array -- and the three byte counts are that
 * call's own, so the two backends' writes differ only in the API they call.
 */
struct SpriteInstanceUpload {
    const std::uint8_t* source = nullptr;
    std::size_t source_offset = 0;
    std::size_t destination_offset = 0;
    std::size_t size = 0;
};

/**
 * sprite-2d-y-sort-hook.ts: the one lazily-registered null hook the optional
 * Y-sort module installs the first time a layer enables it.
 *
 * Upstream's mutation, upload and picking modules reach the extension only
 * through this record, which is why enabling is the opt-in trigger rather
 * than any second detector: an engine whose scene never called
 * `enableSprite2DYSort` finds every field empty and takes the canonical
 * logical-order path, exactly as the pin's `_getSprite2DYSortHook()?.` does.
 */
struct Sprite2DYSortHook {
    /**
     * `uploadSorted`: the packed rows this copy transfers, or null for a
     * layer the extension does not sort. The second argument is the copy's
     * own `uploadedVersion`, `-1` for a buffer holding none of the rows.
     */
    std::function<std::optional<SpriteInstanceUpload>(Sprite2DLayerRecord&, double)> upload;
    /** `getDrawOrder`: draw slot -> logical slot, or null when disabled. */
    std::function<const std::uint32_t*(const Sprite2DLayerRecord&)> draw_order;
};

/**
 * A world-space billboard system: an atlas, a packed instance buffer, and
 * the per-system uniforms. Unlike a 2D layer it carries no view of its own —
 * it draws inside the scene's pass against the scene camera and depth
 * buffer, which is what makes it occlude and be occluded by geometry.
 */
enum class BillboardOrientation {
    facing,
    axis_locked,
};

struct BillboardSystemRecord {
    SpriteAtlasHandle atlas{};
    BillboardOrientation orientation = BillboardOrientation::facing;
    BillboardDepthMode depth_mode = BillboardDepthMode::transparent;
    // setAlphaToCoverage: immutable pipeline state, so it is read when the
    // pass is built rather than per frame.
    bool alpha_to_coverage = false;
    SpriteBlendDescriptor blend{};
    float opacity = 1.0f;
    bool visible = true;
    double order = 0;
    std::array<double, 3> world_center{};
    double center_version = -1;
    bool has_drawable = false;
    // billboard-sprite.ts `_sortDistance`: fixed transparent sort depth;
    // absent on plain systems, which compute `_worldCenter` per frame.
    std::optional<double> sort_distance{};
    // billboard-sprite.ts `_depthCompare`: depth test override, absent on plain systems.
    std::optional<DepthCompare> depth_compare{};
    // particle-billboard.ts `attachParticleShader`: draws the particle programs.
    bool is_particle_shader = false;
    // particle-shader.ts: texture mask and translation pivot for the particle shader UBO.
    // Set when the system is created and never written after.
    Color4 texture_mask{1.0f, 1.0f, 1.0f, 1.0f};
    Vec2 translation_pivot{0.0f, 0.0f};
    // Zero for a facing system: the facing basis reads the camera instead.
    Vec3 axis{};
    float alpha_cutoff = 0.0f;
    std::uint32_t count = 0;
    // Incremented whenever the active packed instance rows change. Count is
    // not a sufficient upload stamp: a dynamic system may clear and refill
    // the same number of sprites with different positions or atlas frames.
    std::uint64_t instance_version = 0;
    std::uint32_t capacity = 0;
    std::uint32_t instance_floats_per_sprite = 16;
    std::vector<float> instance_data;
    std::vector<float> saved_size;
    // The pin's F64 `_anchor`, three per sprite: each position at the width
    // it was written, which the floating-origin upload makes eye-relative
    // before its single float store.
    std::vector<double> anchor;
    // Null until a scene asks the system for a handle.
    std::shared_ptr<BillboardHandleState> handle_state;
    std::shared_ptr<BillboardIndexHandleHooks> handle_hooks;
    // The mode-4 second pass's blend; see BillboardSystemOptions.
    SpriteBlendDescriptor add_pass_blend;
    // billboard-custom-shader.ts: the same opt-in the 2D layer carries --
    // a system built with a descriptor draws the composed program and
    // binds the fx block beside its system block.
    std::uint32_t custom_shader = 0;
    // custom-shader-core.ts: the descriptor's extra textures, in the order
    // they bind after the atlas. Empty unless a custom shader named any.
    std::vector<PixelsTexture> custom_textures;
    std::vector<std::string> custom_texture_names;
    // The `fx.params` vec4, zero until setBillboardShaderParams writes it.
    Vec4 shader_params{};
};

struct SpriteRendererRecord {
    std::vector<Sprite2DLayerHandle> layers;
    Color4 clear_value{0.0f, 0.0f, 0.0f, 1.0f};
    js::Callback<Color4()> clear_value_reader{};
    bool clear = true;
    // `disposeSpriteRenderer` is idempotent upstream and every entry point
    // it owns checks this first, so the flag is the pin's own state rather
    // than a native lifetime device.
    bool disposed = false;
    // Bumped whenever the layer list itself changes (add / remove / dispose).
    // Each backend builds one `SpriteLayerGpu` per layer, indexed positionally
    // against this vector, so a changed list has to rebuild that pass -- the
    // same version-compare shape `render_topology_version` already gives a
    // scene whose mesh set moved.
    std::uint64_t layers_version = 0;
    bool has_target = false;
    SpriteRenderTextureHandle target{};
    // sprite-renderer.ts `_beforeUpdate`: the hooks `spriteRendererUpdate`
    // runs, with the frame's delta, before it asserts its layers and
    // uploads them. Both the pure-2D node-particle bridges and application
    // code push onto this list, so it is the renderer's own per-frame step
    // rather than the scene's. The delta is the browser's double: the
    // particle bridge divides it by the pin's frame period.
    std::vector<std::function<void(double)>> before_update;
    // The list the frame is iterating. A hook may push another, and
    // upstream iterates the array it entered with, so the run reads a copy
    // -- kept here rather than made fresh each frame, which reuses the
    // capacity after the first one.
    std::vector<std::function<void(double)>> before_update_running;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(clear_value_reader); }
};

/** The source renderer reads its retained clearColor when recording a pass. */
inline Color4 sprite_renderer_clear_value(const SpriteRendererRecord& renderer) {
    return renderer.clear_value_reader ? renderer.clear_value_reader() : renderer.clear_value;
}

/**
 * A texture an effect samples, under the binding name it was set by.
 *
 * `setEffectTexture` stores the handle on the slot the name owns
 * (`effect-renderer.ts` `findTextureSlot`), so the name travels here for the
 * same reason it does for a node material: which binding a name lands on is
 * the descriptor's answer, and the two are joined where the pin joins them.
 * The reached slice binds a `createSolidTexture2D` 1x1 texel, which is why
 * the slot holds a colour rather than image bytes.
 */
