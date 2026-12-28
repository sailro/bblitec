#define BBLITE_SPLAT_SH 0
#include <bblite/runtime.hpp>
#include <bblite/upstream/splat_geometry.hpp>
#include <bblite/upstream/splat_sort.hpp>
#include <cstring>
#include <iostream>
#include <memory>
#include <numeric>
#include <string>
#include <span>

static void require(bool condition, const char* message) {
    if (!condition)
        throw std::runtime_error(message);
}

struct Texture {
    std::vector<std::uint8_t> bytes;
    std::size_t slot;
};
struct Buffer {
    std::string name;
    std::vector<float> floats{};
};
struct Recorder {
    std::vector<std::string> events;
    std::size_t fail_slot = 99;
    void texture(Texture* texture, const void* bytes, std::size_t size, std::uint32_t width,
                 std::uint32_t height) {
        require(width == 4 && height == 1 && size == 64, "texture upload layout changed");
        if (texture->slot == fail_slot)
            throw std::runtime_error("upload failed");
        events.push_back("texture" + std::to_string(texture->slot));
        const auto* data = static_cast<const std::uint8_t*>(bytes);
        texture->bytes.assign(data, data + size);
    }
};
using SDL_GPUDevice = Recorder;
using WGPUQueue = Recorder*;
using WGPUTexture = Texture*;
struct WGPUTexelCopyTextureInfo {
    Texture* texture;
    std::uint32_t mipLevel = 0;
};
#define WGPU_TEXEL_COPY_TEXTURE_INFO_INIT                                                          \
    {                                                                                              \
    }
struct WGPUTexelCopyBufferLayout {
    std::uint64_t offset = 0;
    std::uint32_t bytesPerRow = 0, rowsPerImage = 0;
};
struct WGPUExtent3D {
    std::uint32_t width, height, depthOrArrayLayers;
};
/** The SDL frame's upload batch: each staged write reaches the recorder in its order. */
struct GpuBufferUploadBatch {
    Recorder* recorder;
    void update_texture_2d(Texture* texture, const void* bytes, std::size_t size,
                           std::uint32_t width, std::uint32_t height, bool cycle) {
        require(cycle, "splat texture write stopped cycling");
        recorder->texture(texture, bytes, size, width, height);
    }
    void update(Buffer* buffer, const void*, std::size_t) {
        recorder->events.push_back(buffer->name);
    }
};
static void wgpuQueueWriteTexture(Recorder* recorder, const WGPUTexelCopyTextureInfo* texture,
                                  const void* bytes, std::size_t size,
                                  const WGPUTexelCopyBufferLayout* layout,
                                  const WGPUExtent3D* extent) {
    require(layout->bytesPerRow == extent->width * 16 && layout->rowsPerImage == extent->height,
            "Dawn texture row pitch changed");
    require(layout->offset == 0 && texture->mipLevel == 0, "Dawn texture level write changed");
    require(extent->depthOrArrayLayers == 1, "Dawn texture depth changed");
    recorder->texture(texture->texture, bytes, size, extent->width, extent->height);
}
static void wgpuQueueWriteBuffer(Recorder* recorder, Buffer* buffer, std::uint64_t,
                                 const void* bytes, std::size_t size) {
    recorder->events.push_back(buffer->name);
    const auto* floats = static_cast<const float*>(bytes);
    buffer->floats.assign(floats, floats + size / sizeof(float));
}

// The camera arithmetic the generated renderer owns: a view that slides the
// world by the camera's radius, and a projection that keeps the aspect.
namespace bbl::upstream {
static std::array<float, 16> build_camera_view_matrix(const CameraRecord& camera) {
    return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, static_cast<float>(camera.radius), 0, 0, 1};
}
static std::array<float, 16> build_scene_projection(const CameraRecord&, double aspect) {
    return {static_cast<float>(aspect), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
}
} // namespace bbl::upstream

namespace bbl::pal {
static CameraRecord* scene_camera(Engine& engine, const Scene& scene) {
    return handle_find(engine.cameras, scene.camera);
}
#include "pal_update.hpp"
} // namespace bbl::pal

template <typename Pass, typename MakeWriter> static void check(MakeWriter make_writer) {
    bbl::Engine engine;
    bbl::Scene scene;
    engine.cameras.emplace_back();
    engine.splat_meshes.emplace_back();
    auto& record = engine.splat_meshes.front();
    record.vertex_count = 3;
    record.texture_width = 4;
    record.texture_height = 1;
    record.positions = {0, 0, 3, 0, 0, 1, 0, 0, 2};
    record.centers_rgba.assign(16, 1.0f);
    record.cov_a_rgba.assign(16, 2.0f);
    record.cov_b_rgba.assign(16, 3.0f);
    record.colors_rgba.assign(16, 4.0f);
    Buffer order{"order"}, uniforms{"uniforms"}, pick{"pick"}, pick_color{"pick color"};
    Pass pass;
    static_cast<bbl::pal::SplatPassState&>(pass) =
        bbl::pal::create_splat_pass_state(record, bbl::SplatMeshHandle{0});
    require(pass.order_floats == std::vector<float>({0, 1, 2}),
            "the order does not start as the identity");
    pass.order = &order;
    if constexpr (std::is_same_v<Pass, bbl::pal::DawnSplatPass>) {
        pass.draw.buffer = &uniforms;
        pass.pick.buffer = &pick;
        pass.pick_color.buffer = &pick_color;
    }
    std::array<Texture, 7> textures{};
    for (std::size_t slot = 0; slot < textures.size(); ++slot) {
        textures[slot].slot = slot;
        textures[slot].bytes.assign(64, 0x7d);
        if constexpr (std::is_same_v<Pass, bbl::pal::SplatPass>)
            pass.textures[slot].texture = &textures[slot];
        else
            pass.textures[slot] = &textures[slot];
    }
    const auto frame = [&](Recorder& recorder) {
        bbl::pal::update_splat_pass(scene, engine, pass, 1280, 720, make_writer(recorder));
    };
    const auto sync = [&](Recorder& recorder) {
        bbl::pal::sync_splat_data(record, pass, make_writer(recorder));
    };
    Recorder recorder;
    // A scene without a camera leaves the cloud untouched: the renderable's
    // update returns on its own test before any upload or sort.
    frame(recorder);
    require(recorder.events.empty() && pass.data_version == 0 &&
                pass.cpu_order == std::vector<std::uint32_t>(3, 0u),
            "camera-less frame updated the cloud");
    scene.camera = bbl::CameraHandle{0};
    frame(recorder);
    require(pass.cpu_order == std::vector<std::uint32_t>({0, 2, 1}), "initial order");
    recorder.events.clear();
    frame(recorder);
    require(std::count(recorder.events.begin(), recorder.events.end(), "order") == 0,
            "stationary frame sorted again");

    // CPU mutation alone must not publish a new texture or sort order.
    record.positions = {0, 0, 0, 0, 0, 4, 0, 0, 2};
    record.centers_rgba[0] = 17;
    recorder.events.clear();
    sync(recorder);
    require(recorder.events.empty(), "uncommitted data uploaded");
    ++record.data_version;
    sync(recorder);
    require(recorder.events ==
                std::vector<std::string>({"texture0", "texture1", "texture2", "texture3"}),
            "payload order/count");
    require(pass.data_version == record.data_version &&
                pass.depth_transform == std::array<float, 4>{},
            "update invalidation");
    require(pass.cpu_order == std::vector<std::uint32_t>({0, 2, 1}),
            "same-turn pick sorted before frame");
    const auto payloads = bbl::upstream::splat_texture_payloads(record);
    for (std::size_t slot = 0; slot < payloads.size(); ++slot) {
        require(std::memcmp(textures[slot].bytes.data(), payloads[slot]->data(), 64) == 0,
                "payload bytes");
    }
    for (std::size_t slot = 4; slot < textures.size(); ++slot) {
        require(textures[slot].bytes == std::vector<std::uint8_t>(64, 0x7d), "SH changed");
    }
    recorder.events.clear();
    frame(recorder);
    require(pass.cpu_order == std::vector<std::uint32_t>({1, 2, 0}),
            "updated positions not sorted");
    require(std::count(recorder.events.begin(), recorder.events.end(), "order") == 1,
            "new version did not re-sort");
    require(std::none_of(recorder.events.begin(), recorder.events.end(),
                         [](const auto& event) { return event.starts_with("texture"); }),
            "pick refresh repeated at frame");

    // A failed transport must leave its old version and sort snapshot retryable.
    const auto before = pass.depth_transform;
    ++record.data_version;
    recorder.fail_slot = 2;
    bool failed = false;
    try {
        sync(recorder);
    } catch (const std::runtime_error&) {
        failed = true;
    }
    require(failed && pass.data_version + 1 == record.data_version &&
                pass.depth_transform == before,
            "failed upload consumed version");
    recorder.fail_slot = 99;
    recorder.events.clear();
    frame(recorder);
    require(recorder.events.size() >= 5 && recorder.events[0] == "texture0" &&
                recorder.events[3] == "texture3" && recorder.events[4] == "order",
            "frame upload precedes order");
    const auto depth = pass.depth_transform;
    recorder.events.clear();
    sync(recorder);
    require(recorder.events.empty() && pass.depth_transform == depth,
            "idle refresh invalidated sort");
    // Keep the pin's zero-kernel/epsilon decision, even after a data update.
    record.scaling = bbl::Vec3{0, 0, 0};
    ++record.data_version;
    recorder.events.clear();
    frame(recorder);
    require(std::count(recorder.events.begin(), recorder.events.end(), "order") == 0,
            "data version bypassed the pinned zero-kernel gate");

    // A pick writes the matrices of its own turn and leaves the frame's block.
    if constexpr (std::is_same_v<Pass, bbl::pal::DawnSplatPass>) {
        const auto drawn = uniforms.floats;
        engine.cameras.front().radius = 5;
        recorder.events.clear();
        make_writer(recorder).write_pick(
            pass, bbl::pal::splat_uniforms(scene, engine, engine.cameras.front(), record, 640, 320),
            {0.25f, 0.5f, 0.75f, 0.0f});
        require(recorder.events == std::vector<std::string>({"pick", "pick color"}),
                "a pick wrote another block");
        // The view follows the world, and its translation the camera.
        require(pick.floats[16 + 12] == 5.0f && pick.floats[32] == 2.0f, "a pick's matrices");
        require(uniforms.floats == drawn && drawn[16 + 12] == 0.0f, "a pick moved the draw");
    }
}

/** A late cloud has a pass at once, and is drawn once the scene publishes its renderables. */
static void check_scene_clouds() {
    bbl::Scene scene;
    std::vector<std::uint32_t> built;
    const auto create = [&](bbl::SplatMeshHandle handle) {
        built.push_back(handle.value);
        bbl::pal::SplatPassState pass;
        pass.mesh = handle;
        return pass;
    };
    bbl::pal::SceneSplats<bbl::pal::SplatPassState> clouds;
    scene.splat_meshes.push_back(bbl::SplatMeshHandle{3});
    require(clouds.bind(scene, create).size() == 1, "the first frame's cloud");
    scene.splat_meshes.push_back(bbl::SplatMeshHandle{5});
    require(clouds.attached(scene, create).size() == 2, "a pick's clouds");
    require(clouds.bind(scene, create).size() == 1, "a cloud drawn before it was published");
    ++scene.state->renderable_version;
    require(clouds.bind(scene, create).size() == 2, "a published cloud");
    // A removed mesh binds the scene's renderables again too.
    scene.splat_meshes.push_back(bbl::SplatMeshHandle{7});
    require(clouds.bind(scene, create).size() == 2, "a second late cloud before a rebind");
    ++scene.state->render_topology_version;
    require(clouds.bind(scene, create).size() == 3, "a cloud after a mesh change");
    require(built == std::vector<std::uint32_t>({3, 5, 7}), "each cloud's pass is built once");
}

int main() try {
    // The SDL frame stages into its upload batch, the Dawn one writes its queue.
    std::vector<std::unique_ptr<GpuBufferUploadBatch>> batches;
    check<bbl::pal::SplatPass>([&](Recorder& recorder) {
        batches.push_back(std::make_unique<GpuBufferUploadBatch>(GpuBufferUploadBatch{&recorder}));
        return bbl::pal::SdlSplatWriter{*batches.back()};
    });
    check<bbl::pal::DawnSplatPass>(
        [](Recorder& recorder) { return bbl::pal::DawnSplatWriter{&recorder}; });
    check_scene_clouds();
    std::cout << "splat-pal-update: ok\n";
} catch (const std::exception& error) {
    std::cerr << error.what() << "\n";
    return 1;
}
