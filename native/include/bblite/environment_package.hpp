#pragma once
// The compiled environment package the DDS and HDR packagers write: an
// eight-byte magic, the width and the mip count, nine spherical-harmonics
// colours, then six rgba16f faces per mip.

#include <bblite/little_endian.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl {

/** Fills the irradiance and the specular cube; `label` names the source in a refusal. */
inline void read_environment_package(const std::vector<std::uint8_t>& bytes,
                                     const std::string& label, EnvironmentState& environment) {
    static constexpr std::array<std::uint8_t, 8> magic{0x42, 0x42, 0x4c, 0x48,
                                                       0x44, 0x52, 0x31, 0x00};
    constexpr std::size_t coefficients = 16;
    constexpr std::size_t pixels = coefficients + 9 * 3 * sizeof(float);
    if (bytes.size() < pixels || !std::equal(magic.begin(), magic.end(), bytes.begin()))
        throw std::runtime_error("Invalid compiled " + label + " environment package.");
    const LittleEndianWords words{bytes, "Compiled environment package is truncated."};
    const std::uint32_t width = words.u32(8);
    const std::uint32_t mip_count = words.u32(12);
    if (width == 0 || mip_count == 0)
        throw std::runtime_error("Compiled " + label + " environment has invalid dimensions.");
    environment.has_irradiance = true;
    for (std::size_t index = 0; index < 9; ++index) {
        const std::size_t at = coefficients + index * 3 * sizeof(float);
        environment.spherical_harmonics[index] =
            Color3{words.f32(at), words.f32(at + 4), words.f32(at + 8)};
    }
    environment.specular_width = width;
    environment.specular_mip_count = mip_count;
    environment.specular_rgba16f = true;
    environment.specular_faces.clear();
    std::size_t offset = pixels;
    for (std::uint32_t mip = 0; mip < mip_count; ++mip) {
        const std::size_t size = std::max(mip < 32 ? width >> mip : 0u, 1u);
        const std::size_t byte_size = size * size * 8;
        for (std::uint32_t face = 0; face < 6; ++face) {
            if (byte_size > bytes.size() - offset)
                throw std::runtime_error("Compiled " + label +
                                         " environment pixel data is truncated.");
            const auto first = bytes.begin() + static_cast<std::ptrdiff_t>(offset);
            TextureData data;
            data.bytes.assign(first, first + static_cast<std::ptrdiff_t>(byte_size));
            environment.specular_faces.push_back(std::move(data));
            offset += byte_size;
        }
    }
    if (offset != bytes.size())
        throw std::runtime_error("Compiled " + label + " environment has trailing pixel data.");
}

} // namespace bbl
