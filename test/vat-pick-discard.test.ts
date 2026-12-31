import { readFileSync } from "node:fs";
import test from "node:test";
import {
    composePickDiscardShaders,
    composeVatPickingShaders,
    pickDiscardHeader,
    vatPickingHeader,
} from "../src/pinned-picking-shaders.js";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    writeFixtureHeaders,
} from "./native-fixture.js";

test("PAL selects live and default VAT pick programs per candidate", async (t) => {
    const tools = optionalNativeFixtureTools(false);
    if (!tools) return t.skip("Native fixture compiler unavailable.");
    const vat = await composeVatPickingShaders({
        regular: true,
        thinTexture: true,
        thinStorage: true,
        detailed: true,
    });
    const wgsl =
        "fn shouldDiscardPick(input: PickDiscardInput) -> bool { return mask[0] == input.pickId; }";
    const rules = await composePickDiscardShaders(
        [
            {
                key: "mask",
                wgsl,
                vertexData: "uv",
                storage: [{ name: "mask", type: "array<u32>", vertex: false }],
            },
        ],
        { thin: true, detailed: true, vat },
    );
    const fixture = "vat-pick-discard";
    writeFixtureHeaders(fixture, {
        "discard.hpp": pickDiscardHeader(rules),
        "vat.hpp": vatPickingHeader(vat),
    });
    const picking = readFileSync("native/src/pal_gpu_picking.hpp", "utf8");
    const shared = readFileSync("native/src/pal_gpu_shared.cpp", "utf8");
    runGeneratedProgram(
        tools,
        fixture,
        `#include <bblite/runtime.hpp>
#include <bblite/byte_hash.hpp>
#include <cassert>
#include <unordered_map>
#include "discard.hpp"
#include "vat.hpp"
#define BBLITE_PICK_DISCARD 1
#define BBLITE_DEFORM_PICKING 1
#define BBLITE_VAT_PICKING 1
#define BBLITE_GPU_INSTANCING 1
namespace bbl::upstream {
struct RenderItem { MeshHandle mesh; };
struct RenderPlan { std::vector<RenderItem> items; };
}
namespace bbl::pal {
struct PickMeshUniforms {};
${cppRecord(picking, "struct PickRange {")}
${cppRecord(picking, "struct PickMeshCandidate {")}
${cppRecord(picking, "struct PickDiscardDraw {")}
${cppRecord(picking, "template <typename Buffer> struct PickDiscardBuffers {")}
${cppFunction(picking, "inline bool pick_candidate_thin(")}
${cppFunction(shared, "int pick_vat_projection(")}
${cppFunction(shared, "bool pick_vertex_data_present(")}
${cppFunction(shared, "std::vector<PickDiscardDraw> prepare_pick_discard(")}
}
int main() {
    using namespace bbl;
    using namespace bbl::pal;
    Engine engine;
    upstream::RenderPlan plan;
    Engine::PickOptions options;
    auto& rule = options.discard.emplace();
    rule.key = "mask";
    rule.wgsl = ${JSON.stringify(wgsl)};
    rule.vertex_data = "uv";
    using Bytes = std::vector<std::uint8_t>;
    std::vector<std::uint32_t> calls;
    rule.storage.push_back({"mask", "array<u32>", false, [&](MeshHandle mesh) -> std::optional<Bytes> {
        calls.push_back(mesh.value);
        if (mesh.value == 4) return std::nullopt;
        return Bytes{1};
    }});
    std::vector<PickMeshCandidate> candidates(6);
    std::vector<PickRange> ranges(6);
    for (std::uint32_t i = 0; i < candidates.size(); ++i) {
        auto& mesh = engine.meshes.emplace_back();
        mesh.geometry = i;
        engine.geometries.emplace_back().has_uvs = i != 1;
        mesh.vat = std::make_shared<VatData>();
        if (i == 2) mesh.vat->instance_texels = 1;
        if (i == 3) mesh.vat->instance_storage = StorageBufferHandle{};
        plan.items.push_back({MeshHandle{i}});
        auto& candidate = candidates[i];
        candidate.item_index = i;
        candidate.thin = i == 2 || i == 3 || i == 5;
        candidate.vat = pick_vat_projection(mesh, candidate.thin);
        ranges[i].world_adjusted = candidate.vat >= 0;
    }
    const auto prepare = [&](bool detailed) {
        return prepare_pick_discard(engine, plan, candidates, ranges, &options, detailed);
    };
    for (bool detailed : {false, true}) {
        calls.clear();
        auto draws = prepare(detailed);
        assert(calls == std::vector<std::uint32_t>({0, 1, 2, 3, 4, 5}));
        assert(draws.size() == candidates.size());
        for (std::size_t i = 0; i < draws.size(); ++i) {
            const auto& draw = draws[i];
            assert(ranges[i].world_adjusted == (i != 5));
            if (i == 4) {
                assert(draw.variant == -1 && draw.storage.empty());
                continue;
            }
            assert(draw.variant == 0 && draw.storage.at(0) == Bytes({1, 0, 0, 0}));
            const auto& arm = upstream::pick_discard_variants[0].pipelines.at(draw.pipeline);
            assert(arm.stem && arm.detailed == detailed && arm.thin == candidates[i].thin);
            assert(arm.vertex_data == (i == 0));
            assert(arm.vat == (i == 5 ? -1 : i == 3 ? 2 : i == 2 ? 1 : 0));
        }
        // Equal bindings share storage even across stages and meshes. Changed trailing bytes
        // and longer buffers (observable through arrayLength) must remain distinct.
        draws[1].storage.push_back({1, 0, 0, 2});
        draws[2].storage.push_back({1, 0, 0, 0, 0, 0, 0, 0});
        draws[3].storage.push_back({1, 0, 0, 2});
        int uploads = 0;
        const PickDiscardBuffers<std::unique_ptr<Bytes>> pass(draws, [&](const Bytes& bytes) {
            ++uploads;
            return std::make_unique<Bytes>(bytes);
        });
        assert(uploads == 3 && pass.bindings.size() == draws.size());
        for (std::size_t i = 0; i < draws.size(); ++i) {
            assert(pass.bindings[i].size() == draws[i].storage.size());
            for (std::size_t j = 0; j < draws[i].storage.size(); ++j)
                assert(*pass.bindings[i][j] == draws[i].storage[j]);
        }
        assert(pass.bindings[0][0] == pass.bindings[5][0]);
        assert(pass.bindings[1][1] == pass.bindings[3][1]);
    }
    const auto refuses = [&] {
        try { prepare(false); } catch (const std::runtime_error&) { return true; }
        return false;
    };
    candidates[0].vat = 99;
    assert(refuses());
    candidates[0].vat = -1;
    candidates[0].deform = 0;
    assert(refuses());
    candidates[0].deform = -1;
    rule.storage[0].vertex = true;
    assert(refuses());
}
`,
        { expectedOutput: "" },
    );
});
