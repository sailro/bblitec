// Prints the lowered `hasTextureTransform` (test/mesh-lod-core.test.ts) of one
// texture per five arguments: its offsets, scales and angle as JavaScript
// spells them, `-` for an absent one. Then whether a material slot takes a
// `createRenderTexture2D` texture, whose transform the pin disables.

#include "texture-transform.hpp"

#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>

namespace {

bbl::js::Nullable<double> member(const std::string& text) {
    if (text == "-")
        return std::nullopt;
    return bbl::js::number_from_string(text);
}

} // namespace

int main(int count, char** arguments) {
    for (int index = 1; index + 4 < count; index += 5) {
        auto texture = std::make_shared<bbl::library::Texture2D>();
        texture->u_offset = member(arguments[index]);
        texture->v_offset = member(arguments[index + 1]);
        texture->u_scale = member(arguments[index + 2]);
        texture->v_scale = member(arguments[index + 3]);
        texture->u_ang = member(arguments[index + 4]);
        std::cout << (bbl::texture_metadata_detail::has_texture_transform(texture) ? "true"
                                                                                   : "false")
                  << "\n";
    }
    try {
        static_cast<void>(bbl::stored_texture_data(bbl::SpriteRenderTexture{}));
        std::cout << "taken\n";
    } catch (const std::runtime_error&) {
        std::cout << "refused\n";
    }
    return 0;
}
