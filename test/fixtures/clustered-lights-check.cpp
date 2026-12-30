// A clustered container's refresh over the generated `clustered_light.cpp`: the
// payload holds each light's vectors, whether the light keeps its own lanes or
// an array the program shares and writes later.
#include <bblite/upstream/clustered_light.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <array>
#include <cstdlib>
#include <iostream>
#include <memory>
#include <span>

namespace {
void require(bool condition, const char* message) {
    if (condition)
        return;
    std::cerr << "clustered-lights-check: " << message << '\n';
    std::exit(1);
}

struct SharedNumbers final : bbl::ProgramNumbers {
    explicit SharedNumbers(std::array<double, 3> values) : lanes(values) {}
    [[nodiscard]] double read(std::size_t lane) const override { return lanes[lane]; }
    void write(std::size_t lane, double value) override { lanes[lane] = value; }
    std::array<double, 3> lanes;
};

/** One light's `position, range, diffuse, intensity` in the payload, at its place of `stride` texels. */
bool packed(const bbl::ClusteredLightContainer& container, std::size_t index, std::size_t stride,
            std::array<float, 8> expected) {
    return std::ranges::equal(std::span(container.light_data).subspan(index * stride * 4, 8),
                              expected);
}
} // namespace

int main() {
    bbl::Engine engine;
    bbl::Scene scene;
    scene.camera = bbl::create_arc_rotate_camera(engine, 0.0, 1.0, 10.0, bbl::Vec3d{});
    const auto handle = bbl::create_clustered_light_container(engine, {});
    const auto shared = std::make_shared<SharedNumbers>(std::array{0.1, 0.2, 0.3});
    static_cast<void>(bbl::create_clustered_point_light(engine, handle,
                                                        {.position = bbl::ClusteredVector(shared),
                                                         .diffuse = {1.0, 0.5, 0.25},
                                                         .range = 2.0,
                                                         .intensity = 3.0}));
    bbl::add_clustered_light_container(engine, scene, handle);
    auto& container = bbl::handle_at(engine.clustered_light_containers, handle);
    require(packed(container, 0, 2, {0.1f, 0.2f, 0.3f, 2.0f, 1.0f, 0.5f, 0.25f, 3.0f}),
            "the light's first payload");
    const auto refresh = [&] {
        bbl::upstream::refresh_clustered_lights(engine, container, *container.refresh, scene.camera,
                                                1280.0, 720.0);
    };

    // The program's write shows at the refresh `markClusteredLightContainerDirty` asks for.
    shared->lanes[0] = -0.7;
    refresh();
    const auto version = container.light_write.version;
    refresh();
    require(container.light_write.version == version, "a clean container uploads nothing");
    bbl::mark_clustered_light_container_dirty(engine, handle);
    refresh();
    require(container.light_write.version == version + 1, "a dirty container uploads its lights");
    require(packed(container, 0, 2, {-0.7f, 0.2f, 0.3f, 2.0f, 1.0f, 0.5f, 0.25f, 3.0f}),
            "the shared array's new lane");
    std::cout << "clustered-lights-check: ok\n";
}
