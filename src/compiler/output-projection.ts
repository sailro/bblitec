import { EmissionMap } from "./emission-transaction.js";
import { cppTokens } from "./cpp-identifiers.js";
import type { NativeDeclaration } from "./native-declarations.js";
import type { Feature } from "./types.js";
import { reachesShadowGenerator } from "../shadow-capabilities.js";
import { reachedGeneratedSources } from "../generated-sources.js";
import {
    renderSourceUnits,
    sceneDeclarations,
    type UnitDeclaration,
    type ApplicationCpp,
    type NativeDefinition,
    type NativeFunctionDefinition,
    type DataPreamble,
} from "./source-units.js";

/**
 * The output projection: the feature→sources authority and the renders
 * that turn a finished compilation into application C++ and
 * `features.cmake`. Everything here is a pure function of
 * the values the entry orchestrator hands over — the walk itself lives
 * in `compiler.ts`.
 */

export const featureSources: Record<Feature, string[]> = {
    "text:data": [],
    "text:layout": ["src/pal_text_layout.cpp"],
    "text:weight": [],
    "text:renderable": [],
    "renderer:text": ["src/pal_sdl_gpu_sprite.cpp"],
    "renderer:external-renderables": [],
    "animation:gltf-groups": [],
    "animation:property": [],
    "animation:property-blending": [],
    "animation:weight-fades": [],
    "animation:managed-groups": [],
    "animation:gltf-blending": [],
    "animation:gltf-additive": [],
    "animation:gltf-group-time": [],
    "animation:gltf-group-speed": [],
    "animation:gltf-group-mask": [],
    core: ["src/pal.cpp"],
    "platform:workers": [],
    "platform:http": ["src/pal_http.cpp"],
    "platform:packaged-fetch": [],
    "platform:web-objects": [],
    "platform:compression": ["src/pal_compression.cpp"],
    "platform:meshopt": ["src/pal_meshopt.cpp"],
    "platform:web-platform": ["src/pal_web_platform.cpp"],
    "platform:idle-callbacks": [],
    "platform:media-stream": [],
    "image:runtime-decode": [],
    "image:packaged-bytes": [],
    "image:canvas-encode": ["src/pal_image.cpp"],
    "platform:window": ["src/pal_window_realm.cpp", "src/pal_media_query.cpp"],
    "backend:sdl": ["src/pal_sdl.cpp", "src/pal_image.cpp"],
    "engine:device-recovery": [],
    "engine:dispose": [],
    "engine:gpu-retirement": [],
    // Each backend binds the device at createEngine; CMake derives the Dawn twin.
    "engine:webgpu-device": ["src/pal_sdl_gpu_webgpu_device.cpp"],
    "engine:gpu-task-timing": [],
    "engine:screenshot": [],
    "profile:source": ["src/pal_source_profile.cpp"],
    "compute:storage-texture": [],
    "compute:texture-mipmaps": [],
    "compute:storage-buffer": [],
    "compute:storage-readback": [],
    "compute:task": [],
    "compute:task-execution": [],
    "compute:frame-graph": [],
    "compute:shader": [],
    "compute:dispatch": [],
    "compute:bindings": [],
    "compute:one-shot": [],
    "engine:frame-post-submit": [],
    "compute:binding-decl": [],
    "compute:uniform-buffer": [],
    "compute:uniform-layout": [],
    "compute:uniform-writer": [],
    "compute:uniform-arena": [],
    // Browser Gamepads map to SDL's standard gamepad API and events in the
    // platform translation unit already selected by backend:sdl.
    "input:gamepad": [],
    "input:dom": [],
    "camera:arc-rotate": [],
    "camera:default": [],
    "camera:free": [],
    "camera:configurable-free": [],
    "camera:geospatial": [],
    "camera:orthographic": [],
    "camera:world-matrix-version": [],
    "camera:view-projection": [],
    "environment:ibl": [],
    "environment:env": [],
    "environment:hdr": [],
    "environment:dds": [],
    "environment:sky-atmosphere": [],
    "light:parameters": [],
    "environment:procedural-sky": [],
    "background:ground": [],
    "background:dds-environment": [],
    "background:skybox": [],
    "background:image-skybox": [],
    "background:solid-skybox": [],
    "light:hemispheric": [],
    "light:directional": [],
    "light:point": [],
    "light:spot": [],
    "light:included-meshes": [],
    "light:clustered": [],
    "light:rect-area": [],
    "light:rect-area-lighting": [],
    "light:hierarchy": [],
    "light:rect-area-emission": [],
    "loader:babylon": [],
    "loader:gltf": [],
    "loader:gltf-variants": [],
    "loader:gltf-cameras": [],
    "loader:gltf-cpu-tangents": [],
    "loader:gltf-bone-control": [],
    "loader:splat": [],
    "loader:splat-bake": [],
    "loader:splat-data": [],
    "loader:splat-sh": [],
    "loader:splat-sog": [],
    "loader:splat-spz": [],
    // The pin's splat-stream library, lowered whole; its renderable draws
    // through renderer:external-renderables, its fetch, decode and timers
    // through the web platform seam.
    "loader:splat-stream": [],
    // The pin's MeshLoD library, lowered whole; its range reads go through
    // the web platform seam, its material textures and scene environment
    // through each backend's own uploads onto the engine's WebGPU device.
    "loader:mesh-lod": [
        "src/pal_library_textures.cpp",
        "src/pal_sdl_gpu_library_textures.cpp",
    ],
    "material:pbr": [],
    "material:source-texture-read": [],
    "material:clearcoat": [],
    "material:sheen": [],
    "material:sheen-albedo-scaling": [],
    "material:clearcoat-f0-remap": [],
    "material:pbr-gamma-albedo": [],
    "material:pbr-alpha-cutoff": [],
    "material:iridescence": [],
    "material:lightmap": [],
    "material:bent-normal": [],
    "material:local-cubemap": [],
    "renderer:surface": [],
    "material:anisotropy": [],
    "material:metallic-reflectance": [],
    "material:tracking": [],
    "material:emissive": [],
    "material:no-color-view": [],
    "material:node": [],
    "material:node-inputs": [],
    "material:shader": [],
    "material:shader-uniform-ranges": [],
    "material:shader-declaration-lists": [],
    "material:shader-uniform-creation-lanes": [],
    "material:shader-slot-maps": [],
    // Storage buffers are owned by the common runtime record and uploaded by
    // whichever already-reached scene renderer is selected.
    "material:shader-storage": [],
    "material:shader-external-texture": [],
    "material:standard": [],
    "material:standard-diffuse-render-texture": [],
    "material:standard-diffuse-pixels-texture": [],
    "material:standard-diffuse-solid-texture": [],
    "material:standard-diffuse-file-texture": [],
    "material:standard-uv-transform": [],
    "material:plugins": [],
    "material:pbr-plugin-vertex-data": [],
    "material:plugin-index": [],
    "material:plugin-textures": [],
    "material:standard-emissive-render-texture": [],
    "material:standard-emissive-file-texture": [],
    "material:standard-lightmap": [],
    "material:standard-bump": [],
    "material:parallax-occlusion": [],
    "material:runtime-rebuild": [],
    "material:ubo-dirty": [],
    "material:view-gpu-release": [],
    "material:shader-view": [],
    "material:standard-vertex-colors": [],
    "material:standard-skeleton": [],
    "material:standard-uv-offset": [],
    "mesh:vertex-alpha": [],
    "mesh:box": [],
    "mesh:csg": [],
    "mesh:csg2": [],
    "mesh:from-data": [],
    "mesh:update-attributes": [],
    "mesh:dispose-gpu": [],
    "mesh:update-geometry": [],
    "mesh:resize-geometry": [],
    "mesh:render-bundle-invalidation": [],
    "mesh:ground": [],
    "mesh:ground-heightmap": [],
    "mesh:lines": [],
    "mesh:morph-targets": [],
    "mesh:visible": [],
    "mesh:opacity": [],
    "mesh:pickable": [],
    "mesh:vat": [],
    "mesh:vat-instances": [],
    "mesh:vat-time": [],
    "mesh:deformed-position": [],
    "mesh:vat-instance-storage": [],
    "mesh:vat-prepared": [],
    "mesh:skeleton": [],
    "mesh:transform-node": [],
    "mesh:mirrored": [],
    "mesh:world-matrix-provider": [],
    "mesh:plane": [],
    "mesh:sphere": [],
    "mesh:thin-instances": [],
    "mesh:thin-instance-colors": [],
    "mesh:thin-instances-dynamic": [],
    "mesh:thin-instance-gpu-culling": [],
    "mesh:cylinder": [],
    "mesh:capsule": [],
    "mesh:disc": [],
    "mesh:extrude": [],
    "mesh:polyhedron": [],
    "mesh:ribbon": [],
    "mesh:torus": [],
    "mesh:torus-knot": [],
    "mesh:tube": [],
    "mesh:parenting": [],
    "mesh:clone": [],
    "mesh:geometry-access": [],
    "math:normalize-vec3": [],
    "math:quaternion": [],
    "math:mat4-create": [],
    "math:mat4-invert": [],
    "math:look-direction": [],
    "picking:ray": [],
    "picking:gpu": [],
    "picking:detailed": [],
    "picking:billboard": [],
    "gizmo:utility-layer": [],
    "gizmo:camera": [],
    "gizmo:light": [],
    "gizmo:axis-drag": [],
    "gizmo:axis-scale": [],
    "gizmo:plane-drag": [],
    "gizmo:plane-rotation": [],
    "gizmo:position": [],
    "gizmo:pointer-drag": [],
    "gizmo:rotation": [],
    "gizmo:scale": [],
    "gizmo:bounding-box": [],
    "scene:remove": [],
    "scene:node-transforms": [],
    "scene:node-hierarchy": [],
    "scene:overlay": [],
    "shadow:esm": [],
    "shadow:pcf": [],
    "shadow:pcf-directional": [],
    "shadow:csm": [],
    "shadow:csm-static-cache": [],
    "shadow:task": [],
    "shadow:morph-bounds": [],
    "shadow:skeleton-bounds": [],
    "sprite:2d": [],
    "sprite:2d-depth-host": [],
    "sprite:2d-y-sort": [],
    "sprite:uv-scroll": [],
    "sprite:custom-shader": [],
    "texture:file": [],
    "texture:compressed": [],
    "texture:ktx2": [],
    "texture:pixels": [],
    "texture:pixels-writes": [],
    "texture:pixels-3d": [],
    "sprite:billboard": [],
    // A frozen node-particle system draws through the billboard family; the
    // simulation itself is baked at generation, so nothing of the pin's own
    // particle runtime compiles.
    "particle:node": [],
    // The rigid-body solver. `havok.ts` itself is Babylon behaviour and is
    // generated like every other pinned module; what this translation unit
    // carries is the `HP_*` surface the pin calls on the `hknp` module it
    // is handed -- a third-party library behind a fixed entry-point list,
    // which is the same role SDL plays and so the same boundary.
    "physics:world": ["src/pal_physics_bullet.cpp"],
    "physics:aggregate": [],
    "physics:queries": [],
    "physics:character-controller": [],
    "physics:container": [],
    "physics:viewer": ["src/pal_physics_debug.cpp"],
    "physics:constraints": [],
    "physics:heightfield": [],
    // The trigger drain rides in the same generated physics module the
    // world already brings, and in the same PAL translation unit; what
    // the feature records is which pinned module a scene reached.
    "physics:trigger": [],
    // Multi-region floating origin. Like the trigger drain it rides in the
    // physics module the world already brings and in the same PAL
    // translation unit; what the feature records is that a scene opted the
    // world into region-local simulation.
    "physics:floating-origin": [],
    "physics:thin-instances": [],
    // The Detour/Recast surface the pin calls on the module
    // createNavigationPluginAsync loads -- the same third-party-
    // library-behind-a-fixed-entry-point boundary the physics PAL
    // draws.
    "navigation:recast": ["src/pal_navigation_recast.cpp"],
    // The tile-cache arm lives in the same translation unit the recast
    // feature already brings; what the feature adds is the library behind
    // it and the half of that file the guard compiles.
    "navigation:tile-cache": [],
    "navigation:arm-dispatch": [],
    "navigation:crowd": [],
    // The stepper is generated rather than a PAL source, so like every
    // other lowered family it brings no file of its own here.
    "sprite:animation": [],
    // The Web Audio surface the pinned `src/audio/*.ts` calls on the
    // browser -- `AudioContext`, `GainNode`, `AudioParam` and their
    // siblings. Same boundary as the two above: a third-party engine
    // (LabSound, itself a fork of WebKit's WebAudio) behind a fixed
    // entry-point list, with SDL3 as its platform stream. Everything
    // Babylon does with those nodes stays generated.
    "audio:engine": ["src/pal_audio_labsound.cpp"],
    "audio:buffer-source": [],
    "audio:decoded-buffer": [],
    "audio:decode-wav": [],
    "audio:decode-wv": [],
    "audio:decode-mpc": [],
    "audio:decode-flac": [],
    "audio:decode-mp3": [],
    "audio:decode-opus": [],
    "audio:decode-ogg": [],
    "audio:oscillator": [],
    "audio:biquad-filter": [],
    "audio:stereo-panner": [],
    "audio:analyser": [],
    "audio:panner": [],
    "audio:media-stream": [],
    // The pin's audio engine, lowered into the generated library header.
    "audio:pinned-engine": [],
    // The pin's static-sound family, lowered whole; it fetches its sources
    // through the web platform seam.
    "audio:static-sound": [],
    "audio:spatial-sound": [],
    "audio:streaming-sound": [],
    "audio:engine-media-stream": [],
    // HTMLAudioElement playback lives in the engine PAL's unit.
    "audio:media-element": [],
    "sprite:billboard-axis-locked": [],
    "sprite:billboard-cutout": [],
    "sprite:billboard-custom-shader": [],
    "renderer:sprite": ["src/pal_sdl_gpu_sprite.cpp"],
    "renderer:canvas": ["src/pal_sdl_gpu_sprite.cpp"],
    // The scene-less fullscreen-effect path: an EffectRenderer is its own
    // rendering context on the engine, exactly as a SpriteRenderer is, so a
    // scene registering one and no SceneContext compiles no scene renderer
    // and draws from this translation unit instead.
    "renderer:effect": ["src/pal_sdl_gpu_effect.cpp"],
    // Render-target allocation is shared by scene and scene-less task graphs;
    // the implementation is generated and therefore adds no PAL source.
    "frame-graph:resources": [],
    "frame-graph:surface-target": [],
    "frame-graph:target-disposal": [],
    "frame-graph:color-view-state": [],
    "frame-graph:task-mesh-removal": [],
    "frame-graph:task-mesh-refresh": [],
    "frame-graph:render-task-transmission": [],
    "frame-graph:multisampled-task-transmission": [],
    "frame-graph:depth-resolve": [],
    "frame-graph:color-texture-identity": [],
    "frame-graph:task-material-override": [],
    "frame-graph:task-build": [],
    "frame-graph:task-disposal": [],
    "frame-graph:task-method-slots": [],
    "frame-graph:live-task-add": [],
    "frame-graph:task-removal": [],
    // A standalone FrameGraphContext has its own task-only driver. It does
    // not pull the scene renderer, camera math, mesh upload, or image loader.
    "renderer:frame-graph": ["src/pal_sdl_gpu_frame_graph.cpp"],
    "effect:wrapper": [],
    "effect:wrapper-disposal": [],
    "effect:task": [],
    "effect:task-scissor": [],
    "renderer:scene": ["src/pal_sdl_gpu.cpp"],
    "renderer:transmission": [],
    "material:pbr-linear-image-processing": [],
    "renderer:fog": [],
    "renderer:clip-plane": [],
    "renderer:geometry-output": [],
    "renderer:post-process": [],
    "renderer:screen-space": [],
    "renderer:ssao": [],
    "renderer:geometry-velocity": [],
    "flow-graph:interactivity": [],
    "renderer:high-precision-matrix": [],
    "renderer:floating-origin": [],
    // Dialogs, selected-path reads, and atomic downloads are isolated in
    // their own PAL unit. Blob/object-URL values stay header-only.
    "browser:file": ["src/pal_file.cpp"],
    // The generated scene talks only to bblite's retained UI IR. RmlUi and
    // its SDL_GPU adapter remain an optional PAL implementation detail.
    "ui:rml": ["src/pal_ui_rml.cpp", "src/pal_image.cpp"],
    // Selects the SVG-enabled pinned RmlUi artifact; rendering remains in the
    // same UI PAL translation unit.
    "ui:inline-svg": [],
    // The UI PAL inlines packaged SVG <image> rasters (BBLITE_UI_SVG_IMAGES).
    "ui:svg-image": [],
    // The JSON bridge is header-only: the writer, the dynamic parsed value
    // and the codecs generated beside the records they serialize. What the
    // feature brings is the parser library CMake links behind it.
    "data:json": [],
    // The IR runtime's toJSON step is header-only (BBLITE_JSON_TO_JSON).
    "data:json-to-json": [],
    "data:locale": ["src/pal_locale.cpp"],
    // Header-only value families: a scene includes each header only when
    // its lowering reaches the family.
    "data:bigint": [],
    "data:symbol": [],
    "data:crypto": [],
    "data:tagged-template": [],
    // Web Storage's platform half. `localStorage` has no Babylon
    // declaration behind it, so like the frame conductor's timers it is a
    // PAL service -- and its own translation unit, so every other
    // executable carries neither the filesystem code nor the preference
    // directory it would create.
    "storage:local": ["src/pal_storage.cpp"],
    // Session storage is process memory: header-only.
    "storage:session": [],
    // IndexedDB's platform half: SQLite, linked only where it is reached.
    "storage:indexeddb": ["src/pal_indexed_db.cpp"],
};

export const featureOrder = Object.keys(featureSources) as Feature[];

/** A manifest feature name as the `Feature` it must be, refusing any other. */
export function asFeatures(names: readonly string[]): Feature[] {
    return names.map((name) => {
        const feature = featureOrder.find((candidate) => candidate === name);
        if (feature === undefined)
            throw new Error(`Unknown runtime feature '${name}'.`);
        return feature;
    });
}

/**
 * The features a reached feature brings with it, listed once for both
 * places a feature enters the set: the compiler's reach and the asset join.
 * Each implied feature is reached before the one that implies it, with the
 * same site, and its own implications follow in turn.
 */
const featureImplications: Partial<Record<Feature, readonly Feature[]>> = {
    "frame-graph:task-method-slots": [
        "effect:wrapper",
        "frame-graph:task-disposal",
        "frame-graph:target-disposal",
    ],
    // The seam's fetch runs over the native HTTP transport.
    "platform:web-platform": ["platform:http"],
    "mesh:thin-instances": ["engine:gpu-retirement"],
    // The stream fetches its sources, decodes WebP images, retires GPU
    // generations behind the queue, parses JSON and collates source URLs.
    "loader:splat-stream": [
        "engine:gpu-retirement",
        "platform:web-platform",
        "image:runtime-decode",
        "data:json",
        "data:locale",
        // The library reads the pass camera's view and projection matrices.
        "camera:view-projection",
        // Its renderable binds and draws in the scene's own pass.
        "renderer:external-renderables",
    ],
    // MeshLoD streams `.mlod` ranges over HTTP (packaged files first),
    // decodes meshopt pages, uploads them to an arena on the engine's
    // WebGPU device and retires GPU resources behind the queue; its
    // selection reads the pass camera's view and projection matrices, and
    // its batch renderables draw in the scene's own pass.
    "loader:mesh-lod": [
        "engine:webgpu-device",
        "engine:gpu-retirement",
        "mesh:render-bundle-invalidation",
        "engine:frame-post-submit",
        "platform:web-platform",
        "platform:meshopt",
        "data:json",
        "camera:view-projection",
        "renderer:external-renderables",
    ],
    // A static sound plays decoded buffers through buffer sources on the
    // pinned engine, and fetches its URLs (packaged ones first) over HTTP.
    "audio:static-sound": [
        "audio:pinned-engine",
        "audio:buffer-source",
        "audio:decoded-buffer",
        "platform:web-platform",
    ],
    // A streaming sound plays packaged media elements through the engine.
    "audio:streaming-sound": ["audio:pinned-engine", "audio:media-element"],
    // Spatial audio is a static sound's panner sub-node.
    "audio:spatial-sound": ["audio:static-sound", "audio:panner"],
    // The engine's tap lowers with the family, into a stream destination.
    "audio:engine-media-stream": [
        "audio:static-sound",
        "audio:media-stream",
        "platform:media-stream",
    ],
    // An element decodes its packaged source and plays it through a
    // sampled node.
    "audio:media-element": ["audio:buffer-source", "audio:decoded-buffer"],
    // Bindings build pipelines on the engine's WebGPU device; replaced
    // update batches retire behind the GPU.
    "renderer:external-renderables": [
        "engine:webgpu-device",
        "engine:gpu-retirement",
    ],
    "mesh:thin-instance-colors": ["mesh:thin-instances"],
    "mesh:thin-instances-dynamic": ["mesh:thin-instances"],
    "mesh:thin-instance-gpu-culling": ["mesh:thin-instances"],
    "camera:view-projection": ["camera:world-matrix-version"],
    "mesh:update-geometry": ["mesh:resize-geometry"],
    "compute:task-execution": [
        "compute:task",
        "compute:dispatch",
        "compute:shader",
        "compute:bindings",
    ],
    "environment:procedural-sky": [
        "environment:sky-atmosphere",
        "environment:ibl",
        "compute:texture-mipmaps",
        "platform:packaged-fetch",
    ],
    "compute:texture-mipmaps": [
        "compute:storage-texture",
        "compute:task",
        "compute:frame-graph",
    ],
    "compute:frame-graph": ["compute:task-execution"],
    "compute:storage-readback": ["compute:storage-buffer"],
    "compute:bindings": [
        "compute:binding-decl",
        "compute:shader",
        "compute:storage-texture",
        "compute:uniform-buffer",
    ],
    "compute:one-shot": ["compute:task", "engine:frame-post-submit"],
    // A scene that writes SceneNode transforms, or reads a loaded node
    // hierarchy, loads each glTF asset with its node hierarchy, which the
    // transform-node records carry.
    "scene:node-transforms": ["mesh:transform-node"],
    "scene:node-hierarchy": ["mesh:transform-node"],
};

export function impliedFeatures(feature: Feature): readonly Feature[] {
    return [
        // Every raw Web Audio node and asset feature is implemented by the
        // one engine PAL and is reachable only through one of its contexts,
        // even when the creating call lives in a deferred platform callback
        // lowered after another audio callback first reached a node family.
        ...(feature.startsWith("audio:") && feature !== "audio:engine"
            ? (["audio:engine"] as const)
            : []),
        ...(featureImplications[feature] ?? []),
    ];
}

/**
 * What a feature list asks of each glTF load's node hierarchy: SceneNode
 * transforms the scene writes (`scene:node-transforms`), or a loaded
 * hierarchy it only reads (`scene:node-hierarchy`); either retains it.
 */
export function nodeHierarchyFeatures(features: readonly string[]): {
    nodeTransforms: boolean;
    nodeHierarchy: boolean;
    retained: boolean;
} {
    const nodeTransforms = features.includes("scene:node-transforms");
    const nodeHierarchy = features.includes("scene:node-hierarchy");
    return {
        nodeTransforms,
        nodeHierarchy,
        retained: nodeTransforms || nodeHierarchy,
    };
}

/**
 * Everything a feature list selects in the native build, from the feature
 * tables: the PAL translation units (two features can name the same unit,
 * and CMake must list it once), the generated sources, and the
 * `features.cmake` that lists both beside the application units. Whoever
 * finishes a feature list -- the compiler, the asset join -- projects it
 * through here, so a feature is declared the same way wherever it entered.
 */
export function projectFeatures(
    features: readonly Feature[],
    applicationSources: readonly string[],
    generatedSources = reachedGeneratedSources(features),
): { runtimeSources: string[]; generatedSources: string[]; cmake: string } {
    const runtimeSources = [
        ...new Set(features.flatMap((feature) => featureSources[feature])),
    ];
    return {
        runtimeSources,
        generatedSources,
        cmake: renderFeaturesCmake(
            features,
            runtimeSources,
            generatedSources,
            applicationSources,
        ),
    };
}

/**
 * The features.cmake render, a pure function of the three lists so a caller
 * that augments the manifest's features after compilation (the CLI joins the
 * assets' own KHR_lights_punctual kinds there) re-renders the same authority
 * instead of patching the string.
 */
function renderFeaturesCmake(
    features: readonly Feature[],
    runtimeSources: readonly string[],
    generatedSources: readonly string[],
    applicationSources: readonly string[] = ["main.cpp"],
): string {
    const sourceLines = runtimeSources
        .map((source) => `    "\${BBLITE_NATIVE_ROOT}/${source}"`)
        .join("\n");
    const generatedSourceLines = generatedSources
        .map((source) => `    "\${BBLITE_GENERATED_DIR}/${source}"`)
        .join("\n");
    const featureLines = features
        .map((feature) => `    "${feature}"`)
        .join("\n");
    return `# Generated by bblitec. Included by native/CMakeLists.txt.
set(BBLITE_RUNTIME_FEATURES
${featureLines}
)

set(BBLITE_RUNTIME_SOURCES
${sourceLines}
)

set(BBLITE_GENERATED_SOURCES
${generatedSourceLines}
)

set(BBLITE_APPLICATION_SOURCES
${applicationSources.map((source) => `    "\${BBLITE_GENERATED_DIR}/${source}"`).join("\n")}
)
`;
}

function nativeIdentifierCounts(body: readonly string[]): Map<string, number> {
    const counts = new EmissionMap<string, number>();
    for (const token of cppTokens(body.join("\n"))) {
        if (token.kind === "identifier")
            counts.set(token.text, (counts.get(token.text) ?? 0) + 1);
    }
    return counts;
}

interface NativeDeclarationSpan {
    readonly start: number;
    readonly end: number;
    readonly lineStart: number;
    readonly declaration: NativeDeclaration;
}

interface NativeDeclarationPattern {
    readonly code: string;
    readonly declaration: NativeDeclaration;
    readonly tokens: readonly {
        readonly kind: string;
        readonly text: string;
    }[];
    readonly nameToken: number;
}

/** How to find each native declaration in emitted code, by declared name. */
export type NativeDeclarationPatterns = ReadonlyMap<
    string,
    readonly NativeDeclarationPattern[]
>;

/**
 * The patterns of `declarations`, tokenized once: a projection reads them
 * for its body and for every native function it renders.
 */
export function nativeDeclarationPatterns(
    declarations: ReadonlyMap<string, NativeDeclaration> | undefined,
): NativeDeclarationPatterns {
    const patterns = new Map<string, NativeDeclarationPattern[]>();
    for (const [code, declaration] of declarations ?? []) {
        const tokens = [...cppTokens(code)];
        const nameToken = tokens.findIndex(
            (token) =>
                token.kind === "identifier" && token.text === declaration.name,
        );
        if (nameToken < 0) continue;
        const pattern = {
            code,
            declaration,
            tokens,
            nameToken,
        };
        const candidates = patterns.get(declaration.name) ?? [];
        candidates.push(pattern);
        patterns.set(declaration.name, candidates);
    }
    return patterns;
}

function declarationSpans(
    block: string,
    patterns: NativeDeclarationPatterns,
): NativeDeclarationSpan[] {
    const tokens = [...cppTokens(block)];
    const spans: NativeDeclarationSpan[] = [];
    const matches = (
        pattern: NativeDeclarationPattern,
        nameIndex: number,
    ): boolean => {
        const start = nameIndex - pattern.nameToken;
        if (start < 0 || start + pattern.tokens.length > tokens.length)
            return false;
        const tokenStart = tokens[start]!;
        const lineStart = block.lastIndexOf("\n", tokenStart.start - 1) + 1;
        const prefix = block.slice(lineStart, tokenStart.start);
        if (prefix.trim() !== "" && prefix.trim() !== "[[maybe_unused]]")
            return false;
        if (block.startsWith(pattern.code, tokenStart.start)) return true;
        for (const [offset, token] of pattern.tokens.entries()) {
            const actual = tokens[start + offset]!;
            if (actual.kind !== token.kind || actual.text !== token.text)
                return false;
        }
        return true;
    };
    for (const [nameIndex, token] of tokens.entries()) {
        if (token.kind !== "identifier") continue;
        for (const pattern of patterns.get(token.text) ?? []) {
            if (!matches(pattern, nameIndex)) continue;
            const start = nameIndex - pattern.nameToken;
            const first = tokens[start]!;
            const last = tokens[start + pattern.tokens.length - 1]!;
            spans.push({
                start: first.start,
                end: last.end,
                lineStart: block.lastIndexOf("\n", first.start - 1) + 1,
                declaration: pattern.declaration,
            });
        }
    }
    return spans
        .sort((left, right) => left.start - right.start)
        .filter(
            (span, index, all) =>
                index === 0 || span.start !== all[index - 1]!.start,
        );
}

function projectNativeDeclarations(
    body: string[],
    patterns: NativeDeclarationPatterns,
    project: (block: string, span: NativeDeclarationSpan) => string,
): void {
    if (patterns.size === 0) return;
    for (const [index, block] of body.entries()) {
        const spans = declarationSpans(block, patterns);
        for (let spanIndex = spans.length - 1; spanIndex >= 0; spanIndex--)
            body[index] = project(body[index]!, spans[spanIndex]!);
    }
}

/** Instrumentation erasure can leave a pure, unread performance.now initializer.
 * A live clock read remains in the entry and the PAL stage guard rejects it. */
export function constructorEntryBody(
    body: readonly string[],
    patterns: NativeDeclarationPatterns,
): string[] {
    const result = [...body];
    const counts = nativeIdentifierCounts(body);
    projectNativeDeclarations(result, patterns, (current, span) =>
        span.declaration.discardIfUnused &&
        counts.get(span.declaration.name) === 1
            ? current.slice(0, span.lineStart) + current.slice(span.end)
            : current,
    );
    return result;
}

export function markUnreferencedLocals(
    body: string[],
    patterns: NativeDeclarationPatterns,
): void {
    // Initialized locals, and the empty `std::optional<...>` storage a
    // materialized module predeclares for a nullable resource: a browser-only
    // element whose writers the bake erased is declared and never read.
    //
    // `static` is part of the declaration because a local the entry body
    // binds AFTER `startEngine` is hoisted to static storage for the
    // deferred continuation that reads it — and a binding whose only later
    // reader is a barrier (`await splat.firstSortReady`) is exactly the
    // shape this pass exists for. Attributes precede the specifier, so the
    // insertion point is the same one.
    const counts = nativeIdentifierCounts(body);
    projectNativeDeclarations(body, patterns, (block, span) => {
        if (counts.get(span.declaration.name) !== 1) return block;
        if (span.declaration.discardIfUnused)
            return block.slice(0, span.lineStart) + block.slice(span.end);
        if (
            span.declaration.attributes?.includes("[[maybe_unused]]") ||
            block.slice(span.lineStart, span.start).includes("[[maybe_unused]]")
        )
            return block;
        return (
            block.slice(0, span.start) +
            "[[maybe_unused]] " +
            block.slice(span.start)
        );
    });
}

/**
 * The web platform headers a program includes, once each: those its reached
 * features call into, then those its stored kinds name (`stored`, in table
 * order). A header both name keeps its stored position.
 */
function webPlatformHeaders(
    features: readonly Feature[],
    stored: readonly string[],
): string[] {
    const headers = [
        ...(features.includes("platform:media-stream")
            ? ["pal_media_stream"]
            : []),
        ...(features.includes("platform:idle-callbacks")
            ? ["pal_idle_callbacks"]
            : []),
        ...stored,
    ];
    return headers.filter(
        (header, index) => headers.lastIndexOf(header) === index,
    );
}

/**
 * What the main.cpp render reads off the finished walk. The two function
 * members keep their calls at the exact point in the render where the
 * orchestrator used to make them: the data-type preamble renders after
 * the include decisions, and the local marking runs only once the body
 * is complete.
 */
interface MainCppProjection {
    source: string;
    workers?: {
        namespace: string | undefined;
        declarations: string;
        windowOptions?: string;
        hasEngine?: boolean;
        waitForCanvasReady?: boolean;
    };
    features: readonly Feature[];
    jsDataReached: boolean;
    deferredCapabilitiesReached?: boolean;
    windowStorageReached?: boolean;
    responseStorageReached?: boolean;
    /** Header-only web platform storage the program reaches (`bblite/<name>.hpp`). */
    webPlatformHeaders?: readonly string[];
    /** Whether the entry body itself decodes an image (drawn-atlas records). */
    imageDecodeReached: boolean;
    runtimeMeshProfiles?: boolean;
    jsRandomReached: boolean;
    audioSessionReached?: boolean;
    continuationStorageReached?: boolean;
    /** A reached constructed promise can end a synchronous activation at its await. */
    pendingActivations?: boolean;
    throwReached: boolean;
    postProcessCompositeCount: number;
    screenSpaceTaskCount: number;
    renderDataPreamble: () => DataPreamble;
    /**
     * The PBR plugin list algebra and the derived shader variants, over the
     * signatures and recipes the whole program reaches.
     */
    renderMaterialFunctions?: () => string;
    nativeFunctions: readonly NativeFunctionDefinition[];
    staticNativeDeclarations: readonly string[];
    /** The emitted entry-body lines; the render marks unused locals in place. */
    body: string[];
    /** The admitted entry statements before the sole top-level startEngine. */
    physicsDebugConstructionBody?: readonly string[];
    nativeDeclarations?: ReadonlyMap<string, NativeDeclaration>;
}

/** What main.cpp's includes depend on. */
export type MainIncludeProjection = Pick<
    MainCppProjection,
    | "features"
    | "workers"
    | "jsDataReached"
    | "deferredCapabilitiesReached"
    | "windowStorageReached"
    | "responseStorageReached"
    | "webPlatformHeaders"
    | "imageDecodeReached"
    | "runtimeMeshProfiles"
    | "jsRandomReached"
    | "continuationStorageReached"
    | "pendingActivations"
    | "throwReached"
    | "postProcessCompositeCount"
    | "screenSpaceTaskCount"
>;

/**
 * The runtime mesh profiles' begin without a renderer, where no draw reads
 * composition profiles: it does nothing. Empty where the renderer's plan
 * header declares it, or where nothing begins one.
 */
export function meshProfileFallbackCpp(
    projection: Pick<MainCppProjection, "features" | "runtimeMeshProfiles">,
): string {
    return projection.runtimeMeshProfiles &&
        !projection.features.includes("renderer:scene")
        ? `namespace bbl::upstream {
inline void begin_scene_mesh_profile(Engine&, std::uint32_t) {}
}`
        : "";
}

/** main.cpp's includes: the runtime, the PAL, and the headers its features and reached storage need. */
export function renderMainIncludes(projection: MainIncludeProjection): string {
    const {
        features,
        jsDataReached,
        imageDecodeReached,
        jsRandomReached,
        throwReached,
        postProcessCompositeCount,
        screenSpaceTaskCount,
    } = projection;
    // Scene code names a blend descriptor and a layer at the call
    // site, so the factories the sprite lowerer emits have to be visible
    // to main.cpp.
    const spriteInclude = features.includes("sprite:2d")
        ? "#include <bblite/upstream/sprite_layer.hpp>\n"
        : "";
    const textInclude =
        features.includes("text:data") || features.includes("text:renderable")
            ? "#include <bblite/upstream_text.hpp>\n#include <bblite/upstream/text_data.hpp>\n" +
              (features.includes("text:renderable")
                  ? "#include <bblite/upstream_text_renderable.hpp>\n"
                  : "") +
              (features.includes("text:layout")
                  ? "#include <bblite/upstream_text_update.hpp>\n"
                  : "") +
              (features.includes("text:weight")
                  ? "#include <bblite/upstream_text_weight.hpp>\n"
                  : "") +
              (features.includes("renderer:text")
                  ? "#include <bblite/upstream_text_renderer.hpp>\n"
                  : "")
            : "";
    const billboardInclude = features.includes("sprite:billboard")
        ? "#include <bblite/upstream/billboard_system.hpp>\n"
        : "";
    // The frame stepper: scene code creates a manager, plays
    // animations on it and steps it, all by name.
    const spriteAnimationInclude = features.includes("sprite:animation")
        ? "#include <bblite/upstream/sprite_animation.hpp>\n"
        : "";
    // The frozen node-particle bridge: main.cpp calls the two folded
    // pinned functions by name.
    const nodeParticleInclude = features.includes("particle:node")
        ? "#include <bblite/upstream/node_particles.hpp>\n"
        : "";
    // The rigid-body family: main.cpp calls the generated world and
    // aggregate factories by name.
    const physicsInclude = features.includes("physics:world")
        ? "#include <bblite/upstream/physics.hpp>\n" +
          (features.includes("physics:character-controller")
              ? "#include <bblite/upstream/character_controller.hpp>\n"
              : "")
        : "";
    // The navigation family: main.cpp reaches the generated plugin,
    // navmesh build, debug geometry and raycast by name.
    const navigationInclude = features.includes("navigation:recast")
        ? "#include <bblite/upstream/navigation.hpp>\n"
        : "";
    // The Web Audio surface: a program's own graph calls `bbl::pal::audio_*`
    // directly; the pin's engine and sounds are the generated library's.
    const audioInclude = features.includes("audio:engine")
        ? "#include <bblite/pal_audio.hpp>\n" +
          (projection.workers ? "#include <bblite/pal_audio_async.hpp>\n" : "")
        : "";
    // Keyed on this translation unit's own decode emission, not on
    // `texture:file`: the texture loaders decode inside their own generated
    // TUs, so only a drawn-atlas record reads a texture's texels here.
    const imageInclude = imageDecodeReached
        ? "#include <bblite/features/has_image_decoder.hpp>\n#include <bblite/pal_texture_texels.hpp>\n"
        : "";
    const bakedMeshInclude =
        features.includes("mesh:csg") || features.includes("mesh:csg2")
            ? "#include <bblite/baked_mesh.hpp>\n"
            : "";
    const uiInclude = features.includes("ui:rml")
        ? "#include <bblite/pal_ui.hpp>\n"
        : "";
    // The shadow family: main.cpp names the pinned generator defaults its
    // factory call resolves an omitted option to.
    const shadowInclude = reachesShadowGenerator(features)
        ? "#include <bblite/upstream/pinned_shadow.hpp>\n"
        : "";
    const cameraMathInclude = features.some((feature) =>
        feature.startsWith("camera:"),
    )
        ? "#include <bblite/upstream/camera_math.hpp>\n"
        : "";
    // The geospatial factory, its orientation setter and the pinned
    // recompute both reach live in their own generated translation unit.
    const cameraGeospatialInclude = features.includes("camera:geospatial")
        ? "#include <bblite/upstream/camera_geospatial.hpp>\n"
        : "";
    const cameraProjectionInclude =
        (projection.runtimeMeshProfiles &&
            features.includes("renderer:scene")) ||
        features.includes("camera:view-projection")
            ? "#include <bblite/upstream/renderer_plan.hpp>\n"
            : "";
    // The clustered light field's four entry points are declared by its
    // own generated header, because the container it hands back is a
    // generated record.
    const clusteredInclude = features.includes("light:clustered")
        ? "#include <bblite/upstream/clustered_light.hpp>\n"
        : "";
    // The pin's tuple normalization, which scene code calls by name.
    const normalizeVec3Include = features.includes("math:normalize-vec3")
        ? "#include <bblite/upstream/pinned_normalize_vec3.hpp>\n"
        : "";
    const lookDirectionInclude = features.includes("math:look-direction")
        ? "#include <bblite/upstream/pinned_look_direction.hpp>\n"
        : "";
    const mat4InvertInclude = features.includes("math:mat4-invert")
        ? "#include <bblite/upstream/pinned_mat4_invert.hpp>\n"
        : "";
    const jsDataInclude =
        (features.includes("picking:ray")
            ? "#include <bblite/upstream/picking_ray.hpp>\n"
            : "") +
        (features.includes("math:quaternion")
            ? "#include <bblite/upstream/pinned_quaternion.hpp>\n"
            : "") +
        (features.includes("math:mat4-create")
            ? "#include <bblite/upstream/pinned_mat4_create.hpp>\n"
            : "") +
        (jsDataReached || jsRandomReached
            ? "#include <bblite/js_data.hpp>\n"
            : "") +
        (features.includes("material:node-inputs")
            ? "#include <bblite/node_material.hpp>\n"
            : "") +
        (features.includes("material:shader")
            ? "#include <bblite/shader_uniforms.hpp>\n"
            : "") +
        (features.includes("data:json")
            ? "#include <bblite/js_json.hpp>\n"
            : "") +
        (features.includes("data:bigint")
            ? "#include <bblite/js_bigint.hpp>\n"
            : "") +
        (features.includes("data:symbol")
            ? "#include <bblite/js_symbol.hpp>\n"
            : "") +
        (features.includes("data:crypto")
            ? "#include <bblite/js_crypto.hpp>\n"
            : "") +
        (features.includes("data:tagged-template")
            ? "#include <bblite/js_template.hpp>\n"
            : "") +
        (features.includes("data:json") && features.includes("input:dom")
            ? "#include <bblite/pal_custom_events.hpp>\n#include <bblite/pal_synthetic_events.hpp>\n"
            : "") +
        (features.includes("data:locale")
            ? "#include <bblite/pal_locale.hpp>\n"
            : "") +
        (features.includes("loader:splat-stream")
            ? "#include <bblite/upstream_splat_stream.hpp>\n"
            : "") +
        (features.includes("loader:mesh-lod")
            ? "#include <bblite/upstream_mesh_lod.hpp>\n"
            : "") +
        (features.includes("audio:media-element")
            ? "#include <bblite/pal_audio_element.hpp>\n#include <bblite/pal_packaged_responses.hpp>\n"
            : "") +
        (features.includes("audio:pinned-engine")
            ? "#include <bblite/upstream_static_sound.hpp>\n"
            : "") +
        // A fetch reads what the program packaged before HTTP (`fetch_deployed`).
        (features.includes("platform:http")
            ? "#include <bblite/pal_http.hpp>\n#include <bblite/pal_packaged_responses.hpp>\n"
            : projection.responseStorageReached &&
                !features.includes("platform:packaged-fetch")
              ? "#include <bblite/pal_fetch_response.hpp>\n"
              : "") +
        (features.includes("platform:packaged-fetch")
            ? "#include <bblite/pal_packaged_fetch.hpp>\n"
            : "") +
        (features.includes("platform:compression")
            ? "#include <bblite/pal_compression.hpp>\n"
            : "") +
        webPlatformHeaders(features, projection.webPlatformHeaders ?? [])
            .map((header) => `#include <bblite/${header}.hpp>\n`)
            .join("") +
        (features.includes("storage:local") ||
        features.includes("storage:session")
            ? "#include <bblite/js_storage.hpp>\n"
            : "") +
        (features.includes("storage:indexeddb")
            ? "#include <bblite/js_indexed_db.hpp>\n"
            : "") +
        (features.includes("browser:file")
            ? "#include <bblite/js_file.hpp>\n"
            : "") +
        (projection.windowStorageReached
            ? "#include <bblite/pal_window_objects.hpp>\n"
            : "") +
        (features.includes("profile:source")
            ? "#include <bblite/source_profile.hpp>\n"
            : "");
    // A composite's factory is generated, so the scene calls it by a name
    // only its own generated header declares; a screen-space task's is the
    // same shape under its own header.
    const postProcessInclude =
        (postProcessCompositeCount > 0
            ? "#include <bblite/upstream/frame_graph_post_process.hpp>\n"
            : "") +
        (screenSpaceTaskCount > 0
            ? "#include <bblite/upstream/frame_graph_screen_space.hpp>\n"
            : "") +
        (features.includes("renderer:ssao")
            ? "#include <bblite/upstream/frame_graph_ssao.hpp>\n"
            : "") +
        (features.includes("renderer:geometry-velocity")
            ? "#include <bblite/upstream/geometry_velocity.hpp>\n"
            : "");
    const workerInclude = projection.workers
        ? "#include <bblite/pal_worker.hpp>\n#include <bblite/js_promise_all.hpp>\n#include <bblite/pal_canvas.hpp>\n" +
          (features.includes("platform:window")
              ? "#include <bblite/pal_window_realm.hpp>\n"
              : "") +
          (features.includes("input:gamepad") && features.includes("input:dom")
              ? "#include <bblite/pal_dom_gamepads.hpp>\n"
              : "") +
          (projection.workers.hasEngine || features.includes("backend:sdl")
              ? "#include <bblite/pal_async_engine.hpp>\n"
              : "")
        : "";
    return `// Generated by bblitec. Do not edit.
#include <bblite/runtime.hpp>
${(
    [
        ["compute:storage-texture", "pal_compute_storage_texture"],
        ["engine:gpu-task-timing", "pal_gpu_task_timing"],
        ["engine:screenshot", "pal_screenshot"],
        ["compute:texture-mipmaps", "pal_compute_texture_mipmaps"],
        ["environment:procedural-sky", "pal_procedural_sky_environment"],
        ["environment:sky-atmosphere", "upstream/procedural_sky_atmosphere"],
        ["light:parameters", "upstream/light_parameters"],
        ["material:runtime-rebuild", "material_rebuild"],
        ["compute:storage-buffer", "pal_gpu_storage_buffer"],
        ["compute:storage-readback", "pal_gpu_storage_readback"],
        ["compute:binding-decl", "pal_compute_binding"],
        ["compute:shader", "pal_compute_shader"],
        ["compute:dispatch", "pal_compute_dispatch"],
        ["compute:bindings", "pal_compute_bindings"],
        ["compute:one-shot", "pal_compute_one_shot"],
        ["compute:task", "pal_compute_task"],
        ["compute:task-execution", "pal_compute_task_execution"],
        ["compute:frame-graph", "pal_compute_frame_graph"],
        ["compute:uniform-arena", "pal_compute_uniform_arena"],
        ["compute:uniform-writer", "pal_compute_uniform_writer"],
        ["compute:uniform-layout", "pal_compute_uniform"],
        ["compute:uniform-buffer", "pal_uniform_buffer"],
    ] satisfies [Feature, string][]
)
    .filter(([feature]) => features.includes(feature))
    .map(([, header]) => `#include <bblite/${header}.hpp>\n`)
    .join("")}\
${projection.continuationStorageReached ? "#include <bblite/continuation_storage.hpp>\n" : ""}${projection.pendingActivations ? "#include <bblite/js_synchronous_promise.hpp>\n" : ""}#include <bblite/pal.hpp>
${features.includes("input:dom") ? "#include <bblite/pal_dom_events.hpp>\n" : ""}${workerInclude}${textInclude}${jsDataInclude}${cameraMathInclude}${cameraGeospatialInclude}${cameraProjectionInclude}${clusteredInclude}${normalizeVec3Include}${lookDirectionInclude}${mat4InvertInclude}${spriteInclude}${billboardInclude}${spriteAnimationInclude}${nodeParticleInclude}${physicsInclude}${navigationInclude}${audioInclude}${imageInclude}${bakedMeshInclude}${uiInclude}${shadowInclude}${postProcessInclude}
${projection.deferredCapabilitiesReached ? "#include <bblite/deferred_capability.hpp>\n" : ""}#include <bblite/uncaught_error.hpp>
#include <cmath>
#include <exception>
#include <iostream>${throwReached ? "\n#include <stdexcept>" : ""}
`;
}

/**
 * A standalone entry's native `main()`: `body` (its statements, each line
 * indented and ended) in the uncaught-error frame, which collects managed
 * cycles on exit; `extraction` adds the physics constructor-input mode.
 */
export function standaloneMainCpp(options: {
    readonly body: string;
    readonly extraction?: boolean;
    readonly pendingActivations?: boolean;
}): string {
    return `
int main(${options.extraction ? "int argc, char** argv" : ""}) {
    const bbl::js::CollectOnExit collect_on_exit;
    try {
${
    options.extraction
        ? `        if (argc == 3 && std::string_view(argv[1]) == "--physics-constructor-inputs") {
            extract_physics_constructor_inputs(argv[2]);
            return 0;
        }\n`
        : ""
}\
${options.body}
        return 0;
    }${options.pendingActivations ? ' catch (const bbl::js::PendingActivation&) {\n        std::cerr << "Babylon Lite native error: the entry awaited a constructed promise still pending, which the synchronous lowering cannot resume.\\n";\n        return 1;\n    }' : ""} catch (...) {
        return bbl::report_uncaught_error(std::current_exception());
    }
}
`;
}

/**
 * A window realm application's `main()`: `body` (its statements, each line
 * indented and ended) is the realm's initialization, in the window
 * `windowOptions` opens; with `waitForCanvasReady`, capture waits for the
 * canvas.
 */
export function windowApplicationMainCpp(options: {
    readonly body: string;
    readonly windowOptions: string;
    readonly waitForCanvasReady?: boolean | undefined;
}): string {
    return `int main() {\n    return bbl::pal::run_window_application([]([[maybe_unused]] bbl::pal::WorkerRealm& realm) {\n${options.waitForCanvasReady ? "        bbl::pal::window_defer_capture_until_canvas_ready();\n" : ""}${options.body}\n    }, ${options.windowOptions});\n}\n`;
}

/** The seed of the JS generator a program drawing from it starts with (`jsRandomReached`). */
export const JS_RANDOM_SEED_CPP = "bbl::js::seed_random(1u);";

export function renderMainCpp(projection: MainCppProjection): ApplicationCpp {
    const { jsRandomReached, renderDataPreamble, staticNativeDeclarations } =
        projection;
    // The body is finished, so a local nothing referenced is now
    // decidable — mark those, and only those.
    const patterns = nativeDeclarationPatterns(projection.nativeDeclarations);
    markUnreferencedLocals(projection.body, patterns);
    const body = projection.body;
    const nativeFunctions: readonly NativeFunctionDefinition[] =
        projection.nativeFunctions.map((fn) => {
            const lines = [...fn.lines];
            markUnreferencedLocals(lines, patterns);
            return { ...fn, lines };
        });
    const nativeFunctionPrototypes = nativeFunctions.flatMap((fn) =>
        fn.prototype === undefined ? [] : [fn.prototype],
    );
    const nativeFunctionDefinitions = nativeFunctions.flatMap(({ lines }) => [
        ...lines,
        "",
    ]);
    const preambleSections: string[] = [];
    if (staticNativeDeclarations.length > 0) {
        preambleSections.push(staticNativeDeclarations.join("\n"));
    }
    const dataPreamble = renderDataPreamble();
    const meshProfileFallback = meshProfileFallbackCpp(projection);
    if (meshProfileFallback) preambleSections.push(meshProfileFallback);
    if (dataPreamble.standalone.length > 0) {
        preambleSections.push(dataPreamble.standalone);
    }
    const materialFunctions = projection.renderMaterialFunctions?.() ?? "";
    if (materialFunctions.length > 0) preambleSections.push(materialFunctions);
    if (
        nativeFunctionPrototypes.length > 0 ||
        nativeFunctionDefinitions.length > 0
    ) {
        preambleSections.push(
            [
                "namespace bblscene {",
                "",
                ...nativeFunctionPrototypes,
                ...(nativeFunctionPrototypes.length > 0 ? [""] : []),
                ...nativeFunctionDefinitions,
                "}  // namespace bblscene",
            ].join("\n"),
        );
    }
    const preamble =
        preambleSections.length > 0
            ? `\n${preambleSections.join("\n\n")}\n`
            : "";
    const seedRandom = jsRandomReached
        ? `        ${JS_RANDOM_SEED_CPP}\n`
        : "";
    const workerNamespace = projection.workers?.namespace;
    // A module's initialization returns before timers and native completions.
    // Its direct audio contexts live until the owning realm is torn down.
    const audioSession = projection.audioSessionReached
        ? "        auto bbl_audio_session = std::make_shared<bbl::pal::AudioSession>();\n" +
          (projection.workers
              ? "        bbl::pal::EventLoop::current().defer_cleanup([bbl_audio_session] { static_cast<void>(bbl_audio_session); });\n"
              : "")
        : "";
    const entryBody = `${audioSession}${seedRandom}${body.join("\n")}`;
    const workerEntry = workerNamespace
        ? `void initialize([[maybe_unused]] bbl::pal::WorkerRealm& realm) {\n${entryBody}\n}\n`
        : projection.workers?.windowOptions
          ? windowApplicationMainCpp({
                body: entryBody,
                windowOptions: projection.workers.windowOptions,
                waitForCanvasReady: projection.workers.waitForCanvasReady,
            })
          : projection.workers
            ? `int main() {\n    try {\n        const bbl::js::RealmScope state;\n        bbl::pal::EventLoop loop;\n        bbl::pal::WorkerRealm realm(loop);\n        loop.run([&] {\n${entryBody}\n        });\n        return 0;\n    } catch (...) {\n        return bbl::report_uncaught_error(std::current_exception());\n    }\n}\n`
            : undefined;
    const includes = renderMainIncludes(projection);
    const finish = (entry: string): ApplicationCpp => {
        const declarations = projection.workers?.declarations ?? "";
        const standaloneBody = `${preamble}${entry}`;
        const cpp =
            includes +
            declarations +
            (workerNamespace
                ? `\nnamespace ${workerNamespace} {\n${standaloneBody}\n}\n`
                : standaloneBody);
        const definitions: NativeDefinition[] = [...dataPreamble.definitions];
        for (const fn of nativeFunctions) {
            if (fn.kind === "function")
                definitions.push({
                    source: fn.source,
                    definition: fn.lines.join("\n"),
                });
        }
        const shared: UnitDeclaration[] = [
            ...staticNativeDeclarations.map((declaration) => ({
                scene: false,
                text: `inline ${declaration}`,
            })),
            ...(meshProfileFallback
                ? [{ scene: false, text: meshProfileFallback }]
                : []),
            ...sceneDeclarations(dataPreamble.shared),
            ...sceneDeclarations(materialFunctions),
            ...nativeFunctionPrototypes.map((prototype) => ({
                scene: true,
                text: prototype,
            })),
        ];
        return renderSourceUnits({
            source: projection.source,
            realm: workerNamespace,
            includes: includes + declarations + "\n",
            declarations: shared,
            definitions,
            templates: nativeFunctions.flatMap((fn) =>
                fn.kind === "template"
                    ? [{ name: fn.name, definition: fn.lines.join("\n") }]
                    : [],
            ),
            entry,
            cpp,
        });
    };
    if (workerEntry) return finish(`\n${workerEntry}`);
    let extraction = "";
    if (projection.physicsDebugConstructionBody) {
        const construction = constructorEntryBody(
            projection.physicsDebugConstructionBody,
            patterns,
        );
        markUnreferencedLocals(construction, patterns);
        extraction = `\n#include <bblite/pal_physics_debug.hpp>\n#include <string_view>\n
static void extract_physics_constructor_inputs(const char* output_path) {
    bbl::pal::PhysicsDebugExtractionScope extraction;
    {
${seedRandom}${construction.join("\n")}
    }
    extraction.write(output_path);
}\n`;
    }
    return finish(
        `${extraction}${standaloneMainCpp({
            extraction: extraction !== "",
            pendingActivations: projection.pendingActivations === true,
            body: `${projection.audioSessionReached ? "        auto bbl_audio_session = std::make_shared<bbl::pal::AudioSession>();\n" : ""}${seedRandom}${body.join("\n")}`,
        })}`,
    );
}
