/** The render targets. */

#include <bblite/runtime.hpp>

#include <cmath>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <utility>

namespace bbl {

std::uint32_t render_target_dimension(double value) {
    if (!std::isfinite(value) || value < 1 || std::floor(value) != value ||
        value > static_cast<double>(std::numeric_limits<std::uint32_t>::max()))
        throw std::runtime_error("Render target dimension must be a positive uint32 integer.");
    return static_cast<std::uint32_t>(value);
}

RenderTargetHandle create_render_target(
    Engine& engine,
    RenderTargetOptions options) {
    if (!options.has_color && !options.has_depth) {
        throw std::runtime_error(
            "Render target requires a color or depth attachment.");
    }
    if ((options.width == 0) != (options.height == 0)) {
        throw std::runtime_error(
            "Render target fixed dimensions must both be non-zero.");
    }
    if (options.scale_source.value == invalid_handle && options.resolve_surface_size) {
        if (options.width != 0 || options.height != 0) {
            throw std::runtime_error(
                "Scaled surface render targets cannot carry fixed dimensions.");
        }
        static_cast<void>(options.resolve_surface_size(1.0, 1.0, options.width_ratio));
    }
    if (
        options.scale_source.value != invalid_handle &&
        (!handle_names_record(engine.render_targets, options.scale_source) ||
            bbl::handle_at(engine.render_targets, options.scale_source).retired)) {
        throw std::runtime_error(
            "Render target scales from a target that does not exist yet.");
    }
    RenderTargetRecord record{
        options.samples == 4 ? 4u : 1u,
        options.has_color,
        options.has_depth,
        options.sampled_depth,
        false,
        options.width,
        options.height,
        options.scale_source,
        options.width_ratio,
        options.height_ratio,
        options.format,
        options.has_format,
        options.shadow_map,
        // One, unless a cascaded shadow generator asked for one depth layer
        // per cascade.
        options.depth_layers == 0 ? 1u : options.depth_layers,
        options.scale_rounding,
        {},
        options.resolve_surface_size,
        {},
        options.depth_format,
        options.depth_compare,
    };
    record.mipmapped = options.mipmapped;
    return store_render_target_record(engine, std::move(record));
}

RenderTargetHandle swapchain_render_target(Engine& engine) {
    if (engine.swapchain_target.value == invalid_handle) {
        RenderTargetRecord target;
        target.samples = 1u;
        target.has_color = true;
        target.swapchain = true;
        engine.swapchain_target =
            store_render_target_record(engine, std::move(target));
    }
    return engine.swapchain_target;
}

RenderTextureRef render_target_texture(RenderTargetHandle target) {
    RenderTextureRef result;
    result.source = RenderTextureSource::render_target;
    result.target = target;
    return result;
}

} // namespace bbl
