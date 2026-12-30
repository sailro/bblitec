#include <bblite/upstream/node_particles.hpp>
#include <bblite/pal_image.hpp>
#include <cstdio>
#include <cstdlib>

namespace bbl {
std::string asset_path(const std::string& path) { return path; }
PixelsTexture create_texture_2d_from_pixels(Engine&, const std::string&, double width,
                                            double height, PixelsTextureOptions) {
    PixelsTexture texture;
    texture.width = static_cast<std::uint32_t>(width);
    texture.height = static_cast<std::uint32_t>(height);
    return texture;
}
namespace pal {
std::vector<std::uint8_t> read_binary_file(const std::string&) { return {}; }
DecodedImage decode_image(std::span<const std::uint8_t>) { return {128, 128, {}}; }
} // namespace pal
} // namespace bbl

// Moves both bridges' origins, then prints every layer of the binding, each
// frame: its count, then its instances.
int main(int argc, char** argv) {
    using namespace bbl;
    using namespace bbl::upstream;
    if (argc != 4)
        return 1;
    Engine engine;
#if CONTINUED
    write_node_particle_column(1, 0, "posX", 0, std::atof(argv[2]));
    write_node_particle_column(1, 0, "posY", 0, std::atof(argv[3]));
    for (const auto& [name, value] : {std::pair{"size", 256.0},
                                      {"scaleX", 1.0},
                                      {"scaleY", 1.0},
                                      {"angle", 0.0},
                                      {"colorR", 0.3},
                                      {"colorG", 0.8},
                                      {"colorB", 0.45},
                                      {"colorA", 1.0}})
        write_node_particle_column(1, 0, name, 0, value);
#endif
    const auto renderer = create_sprite_renderer(engine, {});
    register_node_particle_set_2d(engine, renderer, 0);
    auto& record = engine.sprite_renderers[renderer.value];
    for (int frame = 0; frame < std::atoi(argv[1]); ++frame) {
        for (int bridge = 0; bridge < 2; ++bridge)
            set_node_particle_2d_origin(0, bridge, bridge, frame);
        for (const auto& hook : record.before_update)
            hook(1000.0 / 60.0);
        const char* separator = "";
        for (const auto& handle : record.layers) {
            const auto& layer = engine.sprite_layers[handle.value];
            std::printf("%s%u", separator, layer.count);
            for (std::size_t lane = 0; lane < layer.count * 13u; ++lane)
                std::printf(" %.17g", static_cast<double>(layer.instance_data[lane]));
            separator = " | ";
        }
        std::printf("\n");
    }
}
