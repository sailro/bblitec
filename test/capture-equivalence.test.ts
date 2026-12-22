// The behavior guard behind giving the capture and draw paths one
// shader-matrix record.
//
// The render capture is only evidence while it derives a shader draw's
// matrices exactly as the draw itself does — same world fold, same
// product, same float32 store boundary. These anchors pin that the
// derivation exists once, in the shared header, and that the capture
// writer and both backends consume that one derivation rather than
// composing their own.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { findRepositoryRoot } from "../src/upstream-source.js";
import { LoweringContext } from "../src/lowering/context.js";
import { pinnedMatrixHeader } from "../src/lowering/pinned-matrix.js";
import { sceneBackendSource, sharedGpuSource } from "./native-fixture.js";

function nativeSource(name: string): string {
    return readFileSync(
        join(findRepositoryRoot(), "native", "src", name),
        "utf8",
    );
}

const shared = () => sharedGpuSource();
const consumers = () => ({
    "pal_dawn.cpp": sceneBackendSource("dawn"),
    "pal_sdl_gpu.cpp": sceneBackendSource("sdl"),
    "pal_render_capture.hpp": nativeSource("pal_render_capture.hpp"),
});

/**
 * The shared record each pass a consumer publishes takes its lanes from:
 * every `shader_packet_published_matrices` call patches through the `apply`
 * of a `ShaderDrawMatrices`, a named local or an optional the SDL_GPU
 * no-discard guard and draw encoder fill only for a draw that needs its own
 * lanes. Returns the records, one per publishing site.
 */
function publishedShaderMatrixRecords(name: string, source: string): string[] {
    const locals = new Set(
        [...source.matchAll(/ShaderDrawMatrices (\w+)\(/g)].map(
            (match) => match[1]!,
        ),
    );
    const optionals = new Set(
        [
            ...source.matchAll(
                /std::optional<ShaderDrawMatrices>&? (\w+)[,;]/g,
            ),
        ].map((match) => match[1]!),
    );
    const published = [
        ...source.matchAll(
            /shader_packet_published_matrices\(\s*[\w.]+,\s*(\w+)(?:\.|->)apply\(pass_matrices\)\)/g,
        ),
    ].map((match) => match[1]!);
    assert.equal(
        published.length,
        (source.match(/shader_packet_published_matrices\(/g) ?? []).length,
        `${name} patches its pass matrices outside the shared record`,
    );
    for (const record of published) {
        assert.ok(
            locals.has(record) ||
                (optionals.has(record) &&
                    source.includes(
                        `${record}.emplace(scene, engine, handle_at(engine.meshes,`,
                    )),
            `${name} no longer derives its shader matrices through the shared record`,
        );
    }
    return published;
}

test("defines the shader-matrix product once, double-accumulated", () => {
    const header = shared();
    const generated = pinnedMatrixHeader(new LoweringContext());
    assert.doesNotMatch(header, /(?:shader|draw)_matrix_product\(/);
    assert.match(header, /#include <bblite\/upstream\/pinned_matrix.hpp>/);
    assert.match(generated, /const double a0 = static_cast<double>/);
    assert.match(generated, /dst\[[^\n]+static_cast<float>\(/);
    for (const [name, source] of Object.entries(consumers())) {
        assert.ok(
            !source.includes("shader_matrix_product("),
            `${name} re-derives the shader-matrix product locally`,
        );
    }
});

test("capture and draw paths take their matrices from one record", () => {
    const header = shared();

    // The shared derivation: one record owning the mesh world fold and
    // both products, defined once beside the pass matrices it patches.
    assert.equal(
        (header.match(/struct ShaderDrawMatrices \{/g) ?? []).length,
        1,
    );
    assert.match(header, /world = mesh_block_world\(scene, engine, mesh\);/);
    assert.match(
        header,
        /world_view_projection = upstream::matrix_product\(pass\.view_projection, world\);/,
    );
    assert.match(
        header,
        /world_view = shader_world_view\(pass\.view, world\);/,
    );
    for (const [name, source] of Object.entries(consumers())) {
        // Every consumer of a shader draw's matrices — the two backend
        // draw loops and the capture writer — constructs the one record
        // and patches through `apply`; none folds a world or a product
        // of its own.
        assert.ok(
            publishedShaderMatrixRecords(name, source).length > 0,
            `${name} no longer derives its shader matrices through the shared record`,
        );
        assert.ok(
            !source.includes("std::array<float, 16> mesh_block_world("),
            `${name} defines a local shader-world fold`,
        );
        assert.ok(
            !source.includes("shader_world_view_projection("),
            `${name} composes a product beside the shared record`,
        );
    }
    // The SDL_GPU draw loops share one encoder, which constructs it beside
    // the no-discard guard and the thin-instance cull stage; the count also
    // catches a site quietly reverting to hand-patched matrices.
    assert.deepEqual(
        publishedShaderMatrixRecords(
            "pal_sdl_gpu.cpp",
            consumers()["pal_sdl_gpu.cpp"],
        ),
        ["draw_matrices_out", "local_matrices", "draw_matrices"],
    );
});

test("PBR capture uses the resolved draw world including late root transforms", () => {
    const capture = consumers()["pal_render_capture.hpp"];
    const blocks = capture.slice(
        capture.indexOf('json.key("pinnedMeshBlocks")'),
    );
    assert.match(blocks, /pinned_variant_for_draw\(scene, engine, draw\)/);
    assert.match(blocks, /if \(variant == npos\)\s+continue;/);
    const builder = shared().slice(
        shared().indexOf("upstream::MeshUniforms pinned_mesh_block("),
    );
    // One world for every variant: the mesh's worldMatrix. A palette or a
    // VAT row composes on top of it inside the vertex stage.
    assert.match(
        builder,
        /block\.world = mesh_block_world\(scene, engine, handle_at\(engine\.meshes, mesh\)\);/,
    );
    assert.match(
        blocks,
        /pinned_mesh_block\(scene, engine, draw\.item\.mesh\)/,
    );
    for (const [name, source] of Object.entries(consumers())) {
        assert.ok(
            source.includes("pinned_mesh_block("),
            `${name} bypasses the shared PBR draw block`,
        );
        assert.doesNotMatch(
            source,
            /mesh_world_matrix\(|mesh_world_eye_relative\(/,
            `${name} reconstructs the PBR draw world`,
        );
    }
    assert.match(blocks, /"worldSource", "effective-draw"/);
});
