import { readFileSync } from "node:fs";
import test from "node:test";
import {
    cppFunction,
    cppRecord,
    optionalNativeFixtureTools,
    runGeneratedProgram,
    sceneBackendSource,
} from "./native-fixture.js";

const native = optionalNativeFixtureTools(false);
const unit = (name: string): string =>
    readFileSync(`native/src/${name}`, "utf8");

/** Each backend's `ensure_local_cubemap` over counted stand-ins of its uploads. */
const localCubemaps = {
    sdl: `struct GpuState {
    int device = 0;
    struct LocalCubemap : Counted {
        int device = 0;
        std::shared_ptr<const LocalCubemapRecord> source;
        int texture = 0, environment = 0, uniform = 0, grid = 0;
        int environment_gpu = 0;
    };
    std::vector<std::unique_ptr<LocalCubemap>> local_cubemaps;
};
constexpr int SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ = 0;
template <class... Rest> int upload_environment(int, const EnvironmentState&, Rest&&...) { return ++uploads; }
int upload_buffer(int, int, const void*, std::size_t) { return 1; }`,
    dawn: `struct DawnState {
    struct LocalCubemap : Counted {
        std::shared_ptr<const LocalCubemapRecord> source;
        int texture = 0, array_view = 0, cube_view = 0, uniform = 0, grid = 0;
    };
    std::vector<std::unique_ptr<LocalCubemap>> local_cubemaps;
};
struct WGPUTextureViewDescriptor { int dimension = 0; std::uint32_t arrayLayerCount = 0; };
constexpr WGPUTextureViewDescriptor WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT{};
constexpr int WGPUTextureViewDimension_CubeArray = 1, WGPUTextureViewDimension_Cube = 2;
constexpr int WGPUBufferUsage_Uniform = 1, WGPUBufferUsage_Storage = 2;
[[noreturn]] void dawn_error(const char* message) { throw std::runtime_error(message); }
int create_environment_texture(DawnState&, const EnvironmentState&, std::uint32_t) { return ++uploads; }
int create_dawn_texture_view(int, const WGPUTextureViewDescriptor*) { return 1; }
int create_buffer(DawnState&, int, const void*, std::size_t) { return 1; }`,
};

for (const [backend, declarations] of Object.entries(localCubemaps))
    test(
        `${backend} releases a local cubemap no material holds and uploads a shared one once`,
        { skip: !native },
        () => {
            const state = backend === "sdl" ? "GpuState" : "DawnState";
            const textures = unit("pal_gpu_textures.hpp");
            runGeneratedProgram(
                native!,
                `gpu-shared-local-cubemap-${backend}`,
                `#include <bblite/runtime.hpp>
#include <cassert>
namespace bbl::pal {
int uploads = 0, live = 0;
struct Counted {
    Counted() { ++live; }
    Counted(const Counted&) = delete;
    ~Counted() { --live; }
};
EnvironmentState local_cubemap_texture(const LocalCubemapRecord&) { return {}; }
${declarations}
template <typename Entry, typename Release>
${cppFunction(textures, "inline void prune_unshared_sources(")}
template <typename Entry, typename Source, typename Upload, typename Release>
${cppFunction(textures, "inline Entry& cached_source_upload(")}
${cppFunction(sceneBackendSource(backend as "sdl" | "dawn"), `${state}::LocalCubemap* ensure_local_cubemap(`)}
}
int main() {
    using namespace bbl;
    using namespace bbl::pal;
    ${state} state;
    MaterialRecord first, second;
    assert(!ensure_local_cubemap(state, nullptr) && !ensure_local_cubemap(state, &first));
    for (int round = 1; round <= 100; ++round) {
        first.local_environment = second.local_environment = std::make_shared<LocalCubemapRecord>();
        auto* const uploaded = ensure_local_cubemap(state, &first);
        assert(uploaded->source == first.local_environment);
        assert(ensure_local_cubemap(state, &second) == uploaded);
        assert(uploads == round && live == 1);
    }
    return 0;
}
`,
                { expectedOutput: "" },
            );
        },
    );

test(
    "a shared upload is made once, counted per user and left out when it throws",
    { skip: !native },
    () => {
        const vertex = unit("pal_gpu_vertex.hpp");
        runGeneratedProgram(
            native!,
            "gpu-shared-retained-user",
            `#include <algorithm>
#include <cassert>
#include <memory>
#include <stdexcept>
#include <vector>
template <typename Shared, typename Matches, typename Create>
${cppFunction(vertex, "inline Shared* retain_shared_user(")}
struct Shared { int key = 0; std::size_t users = 0; };
int main() {
    std::vector<std::unique_ptr<Shared>> cache;
    int uploads = 0;
    const auto retain = [&](int key, bool fail = false) {
        return retain_shared_user(cache, [&](const Shared& shared) { return shared.key == key; }, [&] {
            if (fail) throw std::runtime_error("upload");
            ++uploads;
            return std::make_unique<Shared>(Shared{key, 0});
        });
    };
    Shared* const one = retain(1);
    assert(retain(1) == one && one->users == 2 && uploads == 1);
    bool threw = false;
    try { (void)retain(2, true); } catch (const std::runtime_error&) { threw = true; }
    assert(threw && cache.size() == 1);
    assert(retain(2) != one && uploads == 2 && cache.size() == 2);
    return 0;
}
`,
            { expectedOutput: "" },
        );
    },
);

test(
    "the diagnostic passes draw culled items first and number every item by its place in the plan",
    { skip: !native },
    () => {
        const pipeline = unit("pal_gpu_pipeline.hpp");
        const shared = unit("pal_gpu_shared.cpp");
        runGeneratedProgram(
            native!,
            "gpu-shared-diagnostic-draws",
            `#include <bblite/runtime.hpp>
#include <bit>
#include <cassert>
#include <cstdio>
namespace bbl::upstream {
enum class RenderCullMode { none, back };
enum class RenderMaterialKind { pbr };
struct RenderItem { MaterialHandle material{}; RenderMaterialKind material_kind{}; RenderCullMode cull_mode = RenderCullMode::back; bool reverse_winding = false; };
bool render_pipeline_clockwise(RenderMaterialKind, bool reverse) { return reverse; }
}
namespace bbl::pal {
enum class DiagnosticPipeline : std::uint8_t { back_counter_clockwise, back_clockwise, double_sided };
${cppRecord(pipeline, "struct ClusterRange {")}
${cppFunction(shared, "ClusterRange advance_cluster_range(")}
std::array<float, 4> diagnostic_alpha_options(const upstream::RenderItem&, const MaterialRecord*) { return {0, 0, 0, 1}; }
${cppFunction(pipeline, "inline DiagnosticPipeline diagnostic_pipeline(")}
${cppRecord(pipeline, "struct DiagnosticIdUniforms {")}
${cppRecord(pipeline, "struct DiagnosticClusterUniforms {")}
${cppFunction(shared, "DiagnosticIdUniforms diagnostic_id_uniforms(")}
${cppFunction(shared, "DiagnosticClusterUniforms diagnostic_cluster_uniforms(")}
${cppRecord(pipeline, "struct DiagnosticDraw {")}
template <class Meshes, class Draw>
${cppFunction(pipeline, "void for_each_diagnostic_draw(")}
}
int main() {
    using namespace bbl;
    using namespace bbl::pal;
    struct Mesh { std::uint32_t index_count; };
    const std::vector<Mesh> meshes{{384 * 2}, {3}, {384}, {3}};
    std::vector<upstream::RenderItem> plan(4);
    plan[0].cull_mode = upstream::RenderCullMode::none;
    plan[2].reverse_winding = true;
    const Engine engine;
    for (const bool clusters : {false, true})
        for_each_diagnostic_draw(engine, meshes, plan, clusters, [&](const DiagnosticDraw& draw) {
            const unsigned number = clusters
                ? std::bit_cast<DiagnosticClusterUniforms>(draw.uniforms).cluster_options[0]
                : static_cast<unsigned>(std::bit_cast<DiagnosticIdUniforms>(draw.uniforms).id_color[0] * 255.0f + 0.5f);
            assert(&draw.item == &plan[draw.mesh_index]);
            std::printf("%zu:%u:%d ", draw.mesh_index, number, draw.bind ? static_cast<int>(*draw.bind) : -1);
        });
    return 0;
}
`,
            {
                expectedOutput:
                    "1:2:0 2:3:1 3:4:0 0:1:2 1:3:0 2:4:1 3:5:0 0:1:2 ",
            },
        );
    },
);
