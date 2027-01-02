import { inlineCpp } from "./generated-cpp.js";
import { cppFunction, sceneBackendSource } from "./native-fixture.js";
/**
 * The node-material composition path: a Babylon NME graph compiled by the
 * pin's own emitter and pipeline builder, never re-derived here.
 *
 * The assertions look for the pin's own output — its entry-point names, the
 * mesh block `buildMeshStruct` writes, the uniform block its named inputs
 * produce — so a pin that changes any of them is a change to see rather than
 * a plausible neighbour composed in its place. The refusals are the other
 * half: an arm this port does not serve has to fail at generation, because a
 * composed module carrying one no PAL binds renders as a plausible-but-wrong
 * image rather than as an error.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isRecord } from "../src/json-fields.js";
import {
    composeNodeMaterial,
    type ComposedNodeMaterial,
} from "../src/pinned-node-material.js";
import {
    nodeVariantsUseMorphStorage,
    nodeVariantStageStems,
    pinnedNodeVariantsHeader,
} from "../src/pinned-node-material-cpp.js";
import { executeModuleGraph } from "../src/executed-module-graph.js";
import {
    emitUpstreamGenerated,
    type UpstreamEmitOptions,
} from "../src/upstream-lower.js";

/**
 * One corpus graph. Read by running its module, which is what generation does
 * for a module that builds its graph — and works equally for one that exports
 * it, since which route a call takes is the compiler's decision rather than
 * composition's.
 */
const corpusGraph = (scene: number): Promise<Record<string, unknown>> =>
    executeModuleGraph({
        modulePath: `corpus/babylon-lite/lab/lite/src/shared/scene${scene}-nme.ts`,
        exportName: `SCENE${scene}_NME_JSON`,
    });

test("compiles the minimal graph through the pin's own emitter", async () => {
    const composed = await composeNodeMaterial(
        await corpusGraph(60),
        "scene60",
    );
    // Both entry points, from the one module the pin builds.
    assert.match(composed.wgsl, /@vertex fn vs_main/);
    assert.match(composed.wgsl, /@fragment fn fs_main/);
    // The pin's own per-pass scene block and its node mesh block.
    assert.match(composed.wgsl, /@group\(0\) @binding\(0\) var<uniform> scene/);
    assert.match(composed.wgsl, /struct MeshU\{/);
    // Scene 60's graph is one vec4 colour input feeding the fragment output.
    assert.equal(composed.uboBytes, 16);
    assert.equal(composed.uboBinding, 1);
    assert.deepEqual(
        composed.uboFloats.map((value) => Math.round(value * 100) / 100),
        [0.85, 0.2, 0.2, 1],
    );
    assert.deepEqual(composed.attributes, [{ location: 0, name: "position" }]);
    assert.equal(composed.backFaceCulling, true);
    assert.equal(composed.alphaBlending, false);
});

test("carries the vertex inputs the graph declares, in the pin's order", async () => {
    // The pin numbers locations by emission order rather than by a fixed
    // convention, which is why a PAL resolves them by name.
    const composed = await composeNodeMaterial(
        await corpusGraph(61),
        "scene61",
    );
    assert.deepEqual(
        composed.attributes.map((attribute) => attribute.name).sort(),
        ["normal", "position"],
    );
    for (const [index, attribute] of composed.attributes.entries()) {
        assert.equal(attribute.location, index);
    }
});

test("node instance graphs retain the pin's matrix columns and mesh world transform", async () => {
    const graph: unknown = JSON.parse(
        readFileSync(
            "corpus/babylon-lite/lab/public/playroom/shaders/domino.json",
            "utf8",
        ),
    );
    assert(isRecord(graph));
    const [plain, instanced] = await Promise.all([
        composeNodeMaterial(graph, "plain-domino"),
        composeNodeMaterial(graph, "instanced-domino", { hasInstances: true }),
    ]);
    assert(!plain.attributes.some(({ name }) => name.startsWith("world")));
    assert.deepEqual(
        instanced.attributes
            .filter(({ name }) => name.startsWith("world"))
            .map(({ name }) => name),
        ["world0", "world1", "world2", "world3"],
    );
    assert(instanced.usesInstanceIndex);
    assert.match(
        instanced.wgsl.replace(/\s/g, ""),
        /meshU.world\*mat4x4<f32>\(in.world0,in.world1,in.world2,in.world3\)/,
    );
});

test("transcribes MorphTargetsBlock storage bindings structurally", async () => {
    const composed = await composeNodeMaterial(
        await corpusGraph(64),
        "scene64",
    );
    // The colour block takes binding 1; the pin then allocates the two
    // read-only storage buffers. These numbers are compiler output, not PAL
    // constants, and the vertex index is the pin's own indexed-draw input.
    assert.deepEqual(composed.morphBindings, { deltas: 2, weights: 3 });
    assert.match(
        composed.wgsl,
        /@group\(1\)@binding\(2\)var<storage,read>morphDeltas/,
    );
    assert.match(
        composed.wgsl,
        /@group\(1\)@binding\(3\)var<storage,read>morph/,
    );
    assert.match(composed.wgsl, /@builtin\(vertex_index\)vertexIndex:u32/);

    const variant = {
        index: 0,
        ...nodeVariantStageStems(0),
        composed,
    };
    const header = inlineCpp(pinnedNodeVariantsHeader("test", [variant], []));
    assert.equal(nodeVariantsUseMorphStorage([variant]), true);
    assert.match(header, /struct NodeVariantMorphBindings \{/);
    assert.match(header, /NodeVariantMorphBindings morph;/);
    assert.match(header, /std::uint32_t deltas_binding;/);
    assert.match(header, /std::uint32_t weights_binding;/);
    assert.match(header, /\{true, 2, 3\}/);

    // No asset/source morph flag: the graph metadata alone must activate
    // the native buffers that supply the pin's empty fallback.
    const output = mkdtempSync(join(tmpdir(), "bblite-node-morph-"));
    const options: UpstreamEmitOptions = {
        idDiagnostics: false,
        shaderPrograms: [],
        geometryOutputTasks: [],
        postProcessTasks: [],
        postProcessShaders: [],
        postProcessComposites: [],
        gpuDeformation: false,
        morphStorage: false,
        nonTrianglePrimitives: false,
        gaussianSplats: false,
        compressedImages: false,
        nodeVisibility: false,
        gltfNodeVisibility: false,
        spriteCustomShaders: [],
        effects: [],
        pureSpriteVertex: true,
        plainSpriteLayer: false,
        plainBillboardSystem: false,
        animationPointer: false,
        animationPointerMaterials: false,
        transmission: false,
        standardLightLists: false,
        gpuInstancing: false,
        punctualLights: false,
        nodeVariants: [variant],
    };
    try {
        emitUpstreamGenerated(
            output,
            ["core", "backend:sdl", "material:node", "renderer:scene"],
            options,
        );
        const capabilities = readFileSync(
            join(
                output,
                "upstream/include/bblite/upstream/render_capabilities.hpp",
            ),
            "utf8",
        );
        assert.match(capabilities, /#define BBLITE_GPU_MORPH_STORAGE 1/);
    } finally {
        rmSync(output, { recursive: true, force: true });
    }
});

test("both native node paths bind per-mesh morph storage and its fallback", () => {
    const sdl = sceneBackendSource("sdl");
    const drawNode = cppFunction(sdl, "void draw_node_variant(");
    const resolverStart = drawNode.indexOf("const auto resolve_storage");
    const resolverEnd = drawNode.indexOf("bind_stage_storage(", resolverStart);
    assert.ok(resolverStart >= 0 && resolverEnd > resolverStart);
    const resolver = drawNode.slice(resolverStart, resolverEnd);
    assert.match(resolver, /morph_storage_buffer_for\(mesh, name\)/);
    // The pin's two storage names resolve to a slot once, and the slot to
    // the mesh's own buffer.
    assert.match(
        sdl,
        /if \(name == "morphDeltas"\)\s+return MorphStorageSlot::deltas;/,
    );
    assert.match(
        sdl,
        /if \(name == "morph"\)\s+return MorphStorageSlot::weights;/,
    );
    const morphBuffer = cppFunction(
        sdl,
        "SDL_GPUBuffer* morph_storage_buffer_for(const GpuMesh& mesh, const std::string& name) {",
    );
    assert.match(morphBuffer, /switch \(morph_storage_slot_for\(name\)\)/);
    assert.match(
        morphBuffer,
        /case MorphStorageSlot::deltas:\s+return mesh\.morph_deltas;/,
    );
    assert.match(
        morphBuffer,
        /case MorphStorageSlot::weights:\s+return mesh\.morph_weights;/,
    );
    assert.match(sdl, /gpu_mesh\.morph_deltas = state\.empty_morph_deltas;/);
    assert.match(sdl, /gpu_mesh\.morph_weights = state\.empty_morph_weights;/);

    const dawn = sceneBackendSource("dawn");
    assert.match(
        dawn,
        /storage_layout_entry\(view\.morph\.deltas_binding, WGPUShaderStage_Vertex\)/,
    );
    assert.match(
        dawn,
        /storage_layout_entry\(view\.morph\.weights_binding, WGPUShaderStage_Vertex\)/,
    );
    assert.match(dawn, /deltas\.buffer = mesh\.morph_deltas;/);
    assert.match(dawn, /weights\.buffer = mesh\.morph_weights;/);
    assert.match(dawn, /mesh\.morph_deltas = state\.empty_morph_deltas;/);
    assert.match(dawn, /mesh\.morph_weights = state\.empty_morph_weights;/);
});

test("runs a module that builds its graph rather than exporting one", async () => {
    // Scene 78's module assembles its blocks at load through an id counter
    // and `push`, which is the route the compiler cannot fold.
    const graph = await corpusGraph(78);
    assert.ok(Array.isArray(graph["blocks"]));
    const composed = await composeNodeMaterial(graph, "scene78");
    assert.match(composed.wgsl, /@fragment fn fs_main/);
    assert.ok(composed.uboBytes > 0);
});

test("carries the pin's alpha-combine state into the node variant", async () => {
    // `forceAlphaBlending` is the graph's own JSON-level override, and the
    // pin's parser turns it into `needsAlphaBlending`. Scene 60 already
    // declares BJS alpha mode 2, whose src-over factors are the transparent
    // blend shared by both native backends.
    const graph = { ...(await corpusGraph(60)), forceAlphaBlending: true };
    const composed = await composeNodeMaterial(graph, "blended");
    assert.equal(composed.alphaBlending, true);
    const header = inlineCpp(
        pinnedNodeVariantsHeader(
            "test",
            [{ index: 0, ...nodeVariantStageStems(0), composed }],
            [],
        ),
    );
    assert.match(header, /bool alpha_blending;/);
});

test("refuses a node alpha mode whose fixed-function state is not lowered", async () => {
    const graph = {
        ...(await corpusGraph(60)),
        forceAlphaBlending: true,
        alphaMode: 1,
    };
    await assert.rejects(
        () => composeNodeMaterial(graph, "additive"),
        /alpha mode 1; only BJS alpha-combine mode 2 is lowered/,
    );
});

test("both node backends apply alpha-combine blending without depth writes", () => {
    // A geometry view joins the same expression rather than forking it: the
    // pin compiles that view at alpha mode 0 whatever the graph declares, so
    // it is one more reason a node draw is opaque, not a second predicate.
    const sdl = sceneBackendSource("sdl");
    const transparent = /traits\.transparent && !composed\.opaque_view;/;
    assert.match(
        readFileSync("native/src/pal_gpu_materials.hpp", "utf8"),
        /composed\.opaque_view = shadow_pass \|\| caster_kind != NodeCasterKind::none \|\| geometry_view;/,
    );
    assert.match(sdl, /set_node_variant_outputs\(/);
    assert.match(sdl, transparent);
    assert.match(
        sdl,
        /color_target\.blend_state = blend_state_from\(transparent_blend\);/,
    );
    assert.match(
        sdl,
        /enable_depth_write =\s*\(composed\.no_color_output \|\| !transparent\) &&/,
    );

    const dawn = sceneBackendSource("dawn");
    assert.match(dawn, /set_node_variant_outputs\(/);
    assert.match(dawn, transparent);
    assert.match(dawn, /blend = blend_state_from\(transparent_blend\);/);
    assert.match(
        dawn,
        /!composed\.no_color_output && transparent \? WGPUOptionalBool_False/,
    );
});

test("emits the variant table and the pin's own mesh block", async () => {
    const composed = await composeNodeMaterial(
        await corpusGraph(60),
        "scene60",
    );
    const header = inlineCpp(
        pinnedNodeVariantsHeader(
            "test",
            [{ index: 0, ...nodeVariantStageStems(0), composed }],
            [],
        ),
    );
    assert.match(header, /node_variants_data\{\{/);
    assert.match(header, /"node-0\.vert", "node-0\.frag"/);
    // This unlit graph omits the optional light-selection fields.
    assert.match(header, /struct NodeMeshUniforms \{/);
    assert.doesNotMatch(header, /offsetof\(NodeMeshUniforms, li\)/);
    assert.match(header, /sizeof\(NodeMeshUniforms\) == 80/);
    // The block's bytes, folded from the graph's own defaults.
    assert.match(header, /0\.8500000238418579f/);
});

test("refuses two graphs whose mesh blocks disagree", async () => {
    const composed = await composeNodeMaterial(
        await corpusGraph(60),
        "scene60",
    );
    const widened: ComposedNodeMaterial = {
        ...composed,
        wgsl: composed.wgsl.replace(
            "struct MeshU{",
            "struct MeshU{extra:vec4<f32>,",
        ),
    };
    assert.throws(
        () =>
            inlineCpp(
                pinnedNodeVariantsHeader(
                    "test",
                    [
                        { index: 0, ...nodeVariantStageStems(0), composed },
                        {
                            index: 1,
                            ...nodeVariantStageStems(1),
                            composed: widened,
                        },
                    ],
                    [],
                ),
            ),
        /mesh block/,
    );
});
