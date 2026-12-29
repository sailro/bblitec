/** The image skybox's load. */

#include <bblite/pal.hpp>

#include <array>
#include <cstddef>
#include <string>

namespace bbl {

void load_image_skybox(
    Scene& scene,
    std::array<std::string, 6> face_paths,
    double size) {
    for (std::size_t face = 0; face < face_paths.size(); ++face) {
        scene.environment.image_skybox_faces[face].bytes =
            pal::read_binary_file(face_paths[face]);
    }
    scene.environment.image_skybox_size = size;
    scene.environment.has_image_skybox = true;
    scene.environment.background_enabled_by_default = true;
}

} // namespace bbl
