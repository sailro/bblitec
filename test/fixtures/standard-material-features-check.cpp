// The lowered Standard derivations over material records, against the values
// the pin's own functions return for the same authored materials.
#include "standard_material_features.hpp"

#include <cstdio>
#include <cstdlib>

using namespace bbl;

namespace {
int checked = 0;

void image(TextureData& texture) { texture.bytes = SharedTextureBytes::Storage{0}; }

void check(const MaterialRecord& record, std::uint32_t word, bool inverted, double level) {
    const auto features = upstream::standard_material_features(record);
    if (features != word || upstream::standard_uv_inverted(features, record) != inverted ||
        upstream::standard_texture_level(features) != level) {
        std::printf("case %d: word %u (pin %u), inverted %d (pin %d), level %g (pin %g)\n", checked,
                    features, word, upstream::standard_uv_inverted(features, record), inverted,
                    upstream::standard_texture_level(features), level);
        std::exit(1);
    }
    ++checked;
}
} // namespace

int main() {
#include "cases.inc"
    std::printf("standard-material-features-check: %d ok\n", checked);
}
