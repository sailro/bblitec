// The single authority for which generated native sources a feature set
// reaches.
//
// Two places used to hold this mapping as parallel if-chains: the
// compiler's manifest/CMake projection and the upstream lowerer's
// emission sequence. Every feature that produces a source had to be added
// to both, and forgetting one produced a missing-file configure error at
// best or a source written but never compiled at worst. The table is the
// membership authority; the emitters in `upstream-lower.ts` are checked
// against it in both directions at generation time, so a disagreement is
// a loud failure instead of a silent drift.
//
// Row order is the manifest order (`manifest.generatedSources`, pinned by
// the compiler tests) and, since the emitter loop follows the same table,
// the emission order.
import { lightKindFacts, lightKinds, type Feature } from "./compiler/types.js";
import { shadowGeneratorFeatures } from "./shadow-capabilities.js";

interface GeneratedSourceRule {
    source: string;
    /** Reached when ANY listed feature is present; empty means always. */
    features: readonly Feature[];
}

const generatedSourceRules: readonly GeneratedSourceRule[] = [
    {
        source: "upstream/src/compute_one_shot.cpp",
        features: ["compute:one-shot"],
    },
    {
        source: "upstream/src/frame_post_submit.cpp",
        features: ["engine:frame-post-submit"],
    },
    {
        source: "upstream/src/compute_bindings.cpp",
        features: ["compute:bindings"],
    },
    {
        source: "upstream/src/compute_buffer_binding.cpp",
        features: ["compute:bindings"],
    },
    {
        source: "upstream/src/compute_binding_resolvers.cpp",
        features: ["compute:bindings"],
    },
    { source: "upstream/src/engine.cpp", features: [] },
    { source: "upstream/src/compute_task.cpp", features: ["compute:task"] },
    {
        source: "upstream/src/compute_task_execution.cpp",
        features: ["compute:task-execution"],
    },
    {
        source: "upstream/src/compute_dispatch.cpp",
        features: ["compute:dispatch"],
    },
    {
        source: "upstream/src/compute_frame_graph.cpp",
        features: ["compute:frame-graph"],
    },
    {
        source: "upstream/src/storage_readback.cpp",
        features: ["compute:storage-readback"],
    },
    { source: "upstream/src/compute_shader.cpp", features: ["compute:shader"] },
    {
        source: "upstream/src/compute_binding_decl.cpp",
        features: ["compute:binding-decl"],
    },
    {
        source: "upstream/src/compute_uniform_writer.cpp",
        features: ["compute:uniform-writer"],
    },
    {
        source: "upstream/src/compute_uniform_arena.cpp",
        features: ["compute:uniform-arena"],
    },
    {
        source: "upstream/src/storage_buffer.cpp",
        features: ["compute:storage-buffer"],
    },
    {
        source: "upstream/src/compute_texture.cpp",
        features: ["compute:storage-texture"],
    },
    {
        source: "upstream/src/compute_texture_mipmaps.cpp",
        features: ["compute:texture-mipmaps"],
    },
    {
        source: "upstream/src/procedural_sky_atmosphere.cpp",
        features: ["environment:sky-atmosphere"],
    },
    {
        source: "upstream/src/procedural_sky_loader.cpp",
        features: ["environment:procedural-sky"],
    },
    {
        source: "upstream/src/procedural_sky_update.cpp",
        features: ["environment:procedural-sky"],
    },
    {
        source: "upstream/src/managed_resources.cpp",
        features: ["compute:storage-texture", "compute:uniform-buffer"],
    },
    {
        source: "upstream/src/uniform_buffer.cpp",
        features: ["compute:uniform-buffer"],
    },
    {
        source: "upstream/src/camera_configurable_free.cpp",
        features: ["camera:configurable-free"],
    },
    {
        source: "upstream/src/gpu_retirement.cpp",
        features: ["engine:gpu-retirement"],
    },
    {
        source: "upstream/src/thin_instance_sync.cpp",
        features: ["mesh:thin-instances"],
    },
    {
        source: "upstream/src/thin_instance_api.cpp",
        features: ["mesh:thin-instances", "mesh:parenting", "loader:gltf"],
    },
    {
        source: "upstream/src/gpu_task_timing.cpp",
        features: ["engine:gpu-task-timing"],
    },
    {
        source: "upstream/src/screenshot_readback.cpp",
        features: ["engine:screenshot"],
    },
    {
        source: "upstream/src/device_recovery.cpp",
        features: ["engine:device-recovery"],
    },
    { source: "upstream/src/engine_dispose.cpp", features: ["engine:dispose"] },
    { source: "upstream/src/scene_core.cpp", features: [] },
    { source: "upstream/src/mesh_opacity.cpp", features: ["mesh:opacity"] },
    {
        source: "upstream/src/parallax_occlusion.cpp",
        features: ["material:parallax-occlusion"],
    },
    {
        source: "upstream/src/material_rebuild.cpp",
        features: ["material:runtime-rebuild"],
    },
    { source: "upstream/src/variant_data.cpp", features: [] },
    { source: "upstream/src/text_data.cpp", features: ["text:data"] },
    {
        source: "upstream/src/frame_graph_resources.cpp",
        features: ["frame-graph:resources"],
    },
    {
        source: "upstream/src/frame_graph_context.cpp",
        features: ["renderer:frame-graph"],
    },
    {
        source: "upstream/src/animation_property.cpp",
        features: ["animation:property"],
    },
    {
        source: "upstream/src/animation_group.cpp",
        features: ["animation:gltf-groups"],
    },
    {
        source: "upstream/src/vat.cpp",
        features: ["mesh:vat"],
    },
    {
        source: "upstream/src/skeleton.cpp",
        features: ["mesh:skeleton"],
    },
    {
        source: "upstream/src/camera_math.cpp",
        features: [
            "renderer:scene",
            "camera:arc-rotate",
            "camera:default",
            "camera:free",
            "camera:geospatial",
            "camera:view-projection",
        ],
    },
    {
        source: "upstream/src/camera_arc_rotate.cpp",
        features: ["camera:arc-rotate", "camera:default"],
    },
    {
        source: "upstream/src/camera_controls.cpp",
        features: [
            "renderer:scene",
            "camera:arc-rotate",
            "camera:default",
            "camera:free",
            "camera:geospatial",
        ],
    },
    {
        source: "upstream/src/camera_free.cpp",
        features: ["camera:free"],
    },
    {
        source: "upstream/src/camera_default.cpp",
        features: ["camera:default"],
    },
    {
        source: "upstream/src/camera_orthographic.cpp",
        features: ["camera:orthographic"],
    },
    {
        source: "upstream/src/camera_geospatial.cpp",
        features: ["camera:geospatial"],
    },
    {
        source: "upstream/src/geospatial_controls.cpp",
        features: ["camera:geospatial-controls", "camera:geospatial-fly"],
    },
    {
        source: "upstream/src/env_parse.cpp",
        features: ["environment:env"],
    },
    {
        // Both entry points into the pinned background builders:
        // `loadEnvironment`'s deferred builder and
        // `addDdsEnvironmentBackground`, which reaches them without it.
        source: "upstream/src/environment.cpp",
        features: ["environment:env", "background:dds-environment"],
    },
    {
        source: "upstream/src/environment_hdr.cpp",
        features: ["environment:hdr"],
    },
    {
        source: "upstream/src/environment_dds.cpp",
        features: ["environment:dds"],
    },
    {
        source: "upstream/src/light_matrix.cpp",
        features: [
            "light:hemispheric",
            "light:directional",
            "light:spot",
            "light:point",
            "light:rect-area",
            "renderer:volumetric-fog",
        ],
    },
    {
        // The rectangular factory and setters, and the scene's opt-in:
        // either reaches the pin's rect-area-light.ts and
        // enable-rect-area-lights.ts pair.
        source: "upstream/src/light_rect_area.cpp",
        features: ["light:rect-area", "light:rect-area-lighting"],
    },
    {
        // buildScene's per-light `_validateLighting`, for the kinds whose
        // factory installs it.
        source: "upstream/src/light_validation.cpp",
        features: lightKinds
            .filter((kind) => lightKindFacts[kind].validatesLighting)
            .map((kind) => lightKindFacts[kind].feature),
    },
    {
        source: "upstream/src/light_hierarchy.cpp",
        features: ["light:hierarchy"],
    },
    {
        source: "upstream/src/light_hemispheric.cpp",
        features: ["light:hemispheric"],
    },
    {
        source: "upstream/src/light_directional.cpp",
        features: ["light:directional"],
    },
    {
        source: "upstream/src/light_point.cpp",
        features: ["light:point", "loader:babylon"],
    },
    {
        source: "upstream/src/light_spot.cpp",
        features: ["light:spot"],
    },
    {
        source: "upstream/src/clustered_light.cpp",
        features: ["light:clustered"],
    },
    {
        source: "upstream/src/light_cookie.cpp",
        features: ["light:cookie"],
    },
    {
        source: "upstream/src/image_skybox.cpp",
        features: ["background:image-skybox"],
    },
    {
        source: "upstream/src/gltf_glb_parser.cpp",
        features: ["loader:gltf", "loader:gltf-runtime"],
    },
    {
        source: "upstream/src/gltf_loader.cpp",
        features: ["loader:gltf"],
    },
    {
        source: "upstream/src/gltf_runtime_loader.cpp",
        features: ["loader:gltf-runtime"],
    },
    {
        source: "upstream/src/export_gltf.cpp",
        features: ["export:gltf"],
    },
    {
        source: "upstream/src/babylon_loader.cpp",
        features: ["loader:babylon"],
    },
    {
        source: "upstream/src/sprite_2d.cpp",
        features: ["sprite:2d"],
    },
    {
        source: "upstream/src/billboard_system.cpp",
        features: ["sprite:billboard"],
    },
    {
        source: "upstream/src/sprite_animation.cpp",
        features: ["sprite:animation"],
    },
    {
        source: "upstream/src/node_particles.cpp",
        features: ["particle:node"],
    },
    {
        source: "upstream/src/renderer_plan.cpp",
        features: ["renderer:scene", "camera:view-projection"],
    },
    {
        source: "upstream/src/frame_graph_geometry.cpp",
        features: ["renderer:geometry-output"],
    },
    {
        source: "upstream/src/frame_graph_post_process.cpp",
        features: ["renderer:post-process"],
    },
    {
        source: "upstream/src/frame_graph_screen_space.cpp",
        features: ["renderer:screen-space"],
    },
    {
        source: "upstream/src/frame_graph_ssao.cpp",
        features: ["renderer:ssao"],
    },
    {
        source: "upstream/src/flow_graph.cpp",
        features: ["flow-graph:interactivity"],
    },
    {
        source: "upstream/src/material_pbr.cpp",
        features: ["material:pbr"],
    },
    {
        source: "upstream/src/local_cubemap.cpp",
        features: ["material:local-cubemap"],
    },
    {
        source: "upstream/src/material_views.cpp",
        features: [
            "material:no-color-view",
            "material:ubo-dirty",
            "material:view-gpu-release",
            "material:shader-view",
            ...shadowGeneratorFeatures,
        ],
    },
    {
        source: "upstream/src/splat_geometry.cpp",
        features: ["loader:splat"],
    },
    {
        source: "upstream/src/splat_sort.cpp",
        features: ["loader:splat"],
    },
    {
        source: "upstream/src/splat_loader.cpp",
        features: ["loader:splat"],
    },
    {
        source: "upstream/src/splat_bake.cpp",
        features: ["loader:splat-bake"],
    },
    {
        source: "upstream/src/splat_harmonics.cpp",
        features: ["loader:splat-sh"],
    },
    {
        source: "upstream/src/material_texture_setters.cpp",
        features: [
            "material:standard-diffuse-render-texture",
            "material:standard-emissive-render-texture",
            "material:standard-diffuse-pixels-texture",
            "material:standard-diffuse-solid-texture",
            "material:standard-diffuse-file-texture",
            "material:standard-emissive-file-texture",
            "material:standard-lightmap",
            "material:standard-bump",
            "material:standard-uv-transform",
            "material:plugin-index",
            "material:plugin-textures",
        ],
    },
    {
        source: "upstream/src/compressed_texture.cpp",
        features: ["texture:compressed"],
    },
    {
        source: "upstream/src/texture_file.cpp",
        features: ["texture:file", "loader:babylon"],
    },
    {
        source: "upstream/src/texture_pixels.cpp",
        features: [
            "texture:pixels",
            "texture:pixels-writes",
            "texture:pixels-3d",
        ],
    },
    {
        source: "upstream/src/material_shader.cpp",
        features: ["material:shader"],
    },
    {
        source: "upstream/src/material_shader_external.cpp",
        features: ["material:shader-external-texture"],
    },
    {
        source: "upstream/src/effect_renderer.cpp",
        features: ["effect:wrapper"],
    },
    {
        source: "upstream/src/material_node.cpp",
        features: ["material:node"],
    },
    {
        source: "upstream/src/material_standard.cpp",
        features: ["material:standard"],
    },
    {
        source: "upstream/src/mesh_factories.cpp",
        features: [
            // loadSkybox builds its cube with createBoxData.
            "background:image-skybox",
            "mesh:box",
            "mesh:capsule",
            "mesh:cylinder",
            "mesh:disc",
            "mesh:polyhedron",
            "mesh:ribbon",
            "mesh:extrude",
            "mesh:tube",
            "mesh:from-data",
            "mesh:update-attributes",
            "mesh:update-geometry",
            "mesh:resize-geometry",
            "mesh:render-bundle-invalidation",
            "mesh:ground",
            "mesh:ground-heightmap",
            "mesh:morph-targets",
            "mesh:plane",
            "mesh:sphere",
            "mesh:torus",
            "mesh:torus-knot",
        ],
    },
    {
        source: "upstream/src/mesh_lines.cpp",
        features: ["mesh:lines"],
    },
    {
        source: "upstream/src/physics.cpp",
        features: ["physics:world"],
    },
    {
        source: "upstream/src/physics_debug_geometry.cpp",
        features: ["physics:viewer"],
    },
    {
        source: "upstream/src/mesh_tube.cpp",
        features: ["mesh:tube", "mesh:extrude"],
    },
    {
        source: "upstream/src/navigation.cpp",
        features: ["navigation:recast"],
    },
    {
        source: "upstream/src/picking.cpp",
        features: ["picking:gpu"],
    },
    {
        // One unit for the display-gizmo family: the utility layer plus
        // both gizmo builders, which the layer's own feature gates.
        source: "upstream/src/gizmo.cpp",
        features: ["gizmo:utility-layer"],
    },
    {
        source: "upstream/src/shadow.cpp",
        // Spread rather than spelled: the row and `reachesShadowGenerator`
        // are the same predicate, and a filter added to one list has to
        // reach the other or the table declares a source the emitter does
        // not write.
        features: [...shadowGeneratorFeatures],
    },
];

export function reachedGeneratedSources(features: readonly string[]): string[] {
    return generatedSourceRules
        .filter(
            (rule) =>
                rule.features.length === 0 ||
                rule.features.some((feature) => features.includes(feature)),
        )
        .map((rule) => rule.source);
}

/**
 * The shared sprite-atlas header, which is the sprite module's but is
 * included by every generated source that resolves a frame through it:
 * `sprite_2d.cpp`, `billboard_system.cpp` and `node_particles.cpp`.
 *
 * Stated here rather than at the two places that act on it, because it is
 * the same question the table above answers for sources — which features
 * bring a generated file into existence — and a header whose reach drifts
 * from its includers fails in the native build with nothing pointing back.
 */
const sharedSpriteAtlasHeaderFeatures = [
    "sprite:2d",
    "sprite:billboard",
] as const;

export function reachesSharedSpriteAtlasHeader(
    features: readonly string[],
): boolean {
    return sharedSpriteAtlasHeaderFeatures.some((feature) =>
        features.includes(feature),
    );
}

/**
 * The transparent bucket's comparator and sort distance
 * (`transparent_order.hpp`), which `pal_transparent_order.hpp` reads
 * wherever a billboard or an external renderable can join a transparent mesh.
 */
const transparentOrderHeaderFeatures = [
    "sprite:billboard",
    "renderer:external-renderables",
] as const;

export function reachesTransparentOrderHeader(
    features: readonly string[],
): boolean {
    return transparentOrderHeaderFeatures.some((feature) =>
        features.includes(feature),
    );
}
