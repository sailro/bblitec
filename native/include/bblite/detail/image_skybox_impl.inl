/** The image skybox's load. */

#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>

#include <array>
#include <cstddef>
#include <memory>
#include <string>

namespace bbl {

void load_image_skybox(
    Scene& scene,
    std::array<std::string, 6> face_paths,
    double size) {
    auto background = std::make_shared<SceneBackground>();
    for (std::size_t face = 0; face < face_paths.size(); ++face) {
        background->image_skybox_faces[face].bytes =
            pal::read_binary_file(face_paths[face]);
    }
    background->image_skybox_size = size;
    background->has_image_skybox = true;
    push_image_skybox(scene, background);
}

} // namespace bbl
