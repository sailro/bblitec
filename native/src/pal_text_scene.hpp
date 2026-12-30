#pragma once

#include <bblite/features/has_sprites.hpp>

#include <bblite/upstream_text.hpp>
#include <bblite/upstream_text_gpu.hpp>
#include <bblite/upstream/camera_change_key.hpp>

#include <array>
#include <cstdint>
#include <optional>
#include <vector>

#include "pal_pass_camera.hpp"
#include "pal_text_pipeline.hpp"

namespace bbl::pal {

/** Validate the scene that actually owns the retained text bindings. */
inline void validate_text_scene(const Scene& scene) {
    if (scene.state->text_renderables.empty())
        return;
    if (!scene.engine || scene.camera.value >= scene.engine->cameras.size()) {
        throw std::runtime_error("Text scene bindings require an explicit camera.");
    }
    if (!scene.meshes.empty() || !scene.splat_meshes.empty() ||
#if BBLITE_HAS_SPRITES
        !scene.billboard_systems.empty() || !scene.depth_hosted_sprite_layers.empty() ||
#endif
        scene.environment.has_skybox || scene.environment.has_image_skybox ||
        scene.environment.has_solid_skybox || scene.environment.has_ground) {
        throw std::runtime_error(
            "Text scene bindings require merged ordering for the attached non-text renderables.");
    }
    const auto& camera = handle_at(scene.engine->cameras, scene.camera);
    if (camera.kind == CameraKind::geospatial || camera.orthographic) {
        throw std::runtime_error(
            "Text scene bindings require a perspective FreeCamera or ArcRotate camera.");
    }
#if BBLITE_FLOATING_ORIGIN
    throw std::runtime_error("Text scene bindings require eye-relative matrix transport.");
#endif
}

/**
 * The text one pass of a scene draws, its only transparent bindings: each
 * renderable's `DrawBinding`, from the pin's own `bind`, whose `update` and
 * `draw` the render pass task calls.
 */
struct TextScenePass {
    std::vector<TextDrawBindingHandle> bindings;
    /** The target the pass bound for, and the scene `renderable_version` it bound. */
    TextTargetSignature target_signature;
    std::optional<std::uint64_t> renderable_version;

    /**
     * render-task-base.ts `prepareRenderTaskPass`: a pass binds the scene's
     * renderables on its first execution, and again only when its target or
     * the scene's `_renderableVersion` moved -- a registration that published
     * more text; otherwise it does no binding work. Each rebind is the pin's
     * own `bind`, which keeps an already bound renderable's GPU state for the
     * same target (`ensureGpu`).
     */
    void follow(const Scene& scene, const TextSurfaceHandle& surface,
                const TextTargetSignature& target) {
        if (renderable_version == scene.state->renderable_version &&
            target_signature.color_format == target.color_format &&
            target_signature.depth_format == target.depth_format &&
            target_signature.depth_compare == target.depth_compare &&
            target_signature.sample_count == target.sample_count)
            return;
        validate_text_scene(scene);
        std::vector<TextDrawBindingHandle> rebound;
        rebound.reserve(scene.state->text_renderables.size());
        for (const auto& renderable : scene.state->text_renderables)
            rebound.push_back(renderable->bind(surface, target));
        bindings = std::move(rebound);
        target_signature = target;
        renderable_version = scene.state->renderable_version;
    }

    void update(TextCameraInputPointer camera, double width, double height) const {
        for (const auto& binding : bindings)
            if (binding->update)
                binding->update(TextDrawUpdateContext{camera, width, height});
    }

    /**
     * The scene pass's update: the text renderables read the pass camera
     * (`context._camera ?? null`) as its live product, change key and aspect.
     * Its own lowered dirty gate decides whether to publish those bytes;
     * a camera-less pass hands it none.
     */
    void update_for_pass(CameraRecord* camera, const std::array<float, 16>& view_projection,
                         double aspect, double width, double height,
                         std::function<js::TypedArray<float>()> read_view_projection = {}) const {
        const bbl::js::Nullable<TextCameraInput> input =
            camera
                ? bbl::js::Nullable<TextCameraInput>{TextCameraInput{
                      read_view_projection ? std::nullopt
                                           : std::optional{js::TypedArray<float>(
                                                 view_projection.begin(), view_projection.end())},
                      upstream::scene_camera_change_key(*camera), aspect,
                      std::move(read_view_projection)}}
                : std::nullopt;
        update(input ? &*input : nullptr, width, height);
    }

    double draw(const GpuEncoderHandle& pass, const TextSurfaceHandle& surface) const {
        double count = 0;
        for (const auto& binding : bindings) {
            // The render pass task binds the binding's declared pipeline before
            // the pin's text draw switches per atlas group.
            pass->set_pipeline(binding->pipeline);
            count += binding->draw(pass, surface);
        }
        return count;
    }
};

/** Every pass's text: a scene's own pass, and each render task mirroring its scene. */
using TextScenePasses = PassBlocks<TextScenePass>;

} // namespace bbl::pal
