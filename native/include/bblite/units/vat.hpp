#pragma once

/** The bones and clips a baked animation reads. */

#include <bblite/byte_hash.hpp>
#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iterator>
#include <span>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl {

/** `mesh.skeleton`: the live palette the mesh renders from. */
struct VatSkeletonView {
    double bone_count = 0.0;
};

struct VatGroupView {
    Engine* engine = nullptr;
    AnimationGroupHandle group{};
    [[nodiscard]] const AnimationGroupRecord& record() const {
        return handle_at(engine->animation_groups, group);
    }
    [[nodiscard]] const AssetRecord* asset() const {
        const std::uint32_t index = record().asset;
        return index < engine->assets.size() ? &engine->assets[index] : nullptr;
    }
    /** `goToFrameCpu`: seeks without publishing the live palette. */
    void go_to_frame_cpu(double frame) const {
        asset()->animation_cpu_go_to_frame(record().clip, frame);
    }
};

/** The skeleton binding a group drives a mesh through: its CPU palette. */
struct VatBindingView {
    const AssetRecord* asset = nullptr;
    MeshHandle mesh{};
    double bone_count = 0.0;
    [[nodiscard]] js::F32Array bone_matrices() const {
        const std::vector<std::array<float, 16>> palette = asset->animation_bone_palette(mesh);
        js::F32Array lanes(palette.size() * 16u);
        for (std::size_t bone = 0; bone < palette.size(); ++bone)
            std::copy(palette[bone].begin(), palette[bone].end(), lanes.data() + bone * 16u);
        return lanes;
    }
    [[nodiscard]] js::F32Array inverse_bind_matrices() const {
        throw std::runtime_error("bakeVat captureBoneOrigins is not supported.");
    }
};

/** A mesh a clip is baked for. */
struct VatMeshView {
    Engine* engine = nullptr;
    MeshHandle mesh{};
    [[nodiscard]] const MeshRecord& record() const { return handle_at(engine->meshes, mesh); }
    [[nodiscard]] js::Nullable<VatSkeletonView> skeleton() const {
        const MeshRecord& target = record();
        if (!target.skinned || target.vat)
            return {};
        return VatSkeletonView{static_cast<double>(target.bone_matrices.size())};
    }
};

/** The binding of the skeleton `group` drives `target` through, none without one. */
inline js::Nullable<VatBindingView> vat_binding_of(const VatGroupView& group,
                                                   const VatMeshView& target) {
    const AssetRecord* const asset = group.asset();
    if (!target.skeleton() || !asset || !asset->animation_has_skeleton ||
        !asset->animation_has_skeleton(target.mesh))
        return {};
    if (!asset->animation_cpu_go_to_frame || !asset->animation_bone_palette)
        throw std::runtime_error(
            "CPU-only animation evaluation is unavailable for this animation controller");
    return VatBindingView{asset, target.mesh,
                          static_cast<double>(asset->animation_bone_palette(target.mesh).size())};
}

} // namespace bbl

namespace bbl::vat_detail {
namespace {

[[maybe_unused]] VatData& vat_data(const VatHandle& handle) {
    if (!handle.vat) {
        throw std::runtime_error("VatHandle names no VAT.");
    }
    return *handle.vat;
}

[[maybe_unused]] MeshRecord& vat_mesh(Engine& engine, MeshHandle mesh) {
    return bbl::handle_at(engine.meshes, mesh);
}

[[maybe_unused]] const VatClipRow* vat_clip(const VatBakeRecord& bake, const std::string& name) {
    for (const VatClipRow& clip : bake.clips) {
        if (clip.name == name)
            return &clip;
    }
    return nullptr;
}

// A new bake's handle is its slot in the engine's list.
[[maybe_unused]] VatBake vat_store_bake(Engine& engine, VatBakeRecord bake) {
    engine.vat_bakes.push_back(std::move(bake));
    return VatBake{static_cast<std::uint32_t>(engine.vat_bakes.size() - 1)};
}

// A payload's floats read from its bytes: a view of a fetched bundle holds
// bytes and no float objects, so each element is loaded by value. Random
// access lets the texel vector allocate once and fill without a zero pass.
struct VatFloatBits {
    using iterator_category = std::random_access_iterator_tag;
    using value_type = float;
    using difference_type = std::ptrdiff_t;
    using pointer = const float*;
    using reference = float;
    static constexpr difference_type stride = sizeof(float);
    const std::uint8_t* at = nullptr;
    float operator*() const {
        float value;
        std::memcpy(&value, at, sizeof(value));
        return value;
    }
    VatFloatBits& operator+=(difference_type count) {
        at += count * stride;
        return *this;
    }
    VatFloatBits& operator++() { return *this += 1; }
    VatFloatBits operator++(int) {
        const VatFloatBits before = *this;
        ++*this;
        return before;
    }
    VatFloatBits& operator-=(difference_type count) { return *this += -count; }
    VatFloatBits& operator--() { return *this -= 1; }
    VatFloatBits operator--(int) {
        const VatFloatBits before = *this;
        --*this;
        return before;
    }
    VatFloatBits operator+(difference_type count) const {
        VatFloatBits moved = *this;
        return moved += count;
    }
    [[maybe_unused]] friend VatFloatBits operator+(difference_type count,
                                                   const VatFloatBits& from) {
        return from + count;
    }
    VatFloatBits operator-(difference_type count) const {
        VatFloatBits moved = *this;
        return moved -= count;
    }
    difference_type operator-(const VatFloatBits& other) const { return (at - other.at) / stride; }
    float operator[](difference_type index) const { return *(*this + index); }
    // Orders by address, and declares the matching equality.
    auto operator<=>(const VatFloatBits&) const = default;
};

// Where sharing looks for a payload's equal: its width and length, then a
// bounded sample of its bytes (both ends and evenly spaced interior words),
// so the cost does not grow with the payload. Equal payloads always agree;
// the caller settles the rest by comparing bytes.
[[maybe_unused]] std::uint64_t vat_payload_key(std::uint32_t width,
                                               std::span<const std::uint8_t> bytes) {
    constexpr std::size_t edge = 256u;
    constexpr std::size_t samples = 64u;
    const std::array<std::uint64_t, 2> shape{width, bytes.size()};
    const std::uint64_t seed = hash_bytes(shape.data(), sizeof(shape));
    if (bytes.size() <= edge * 2u + samples * sizeof(std::uint64_t))
        return hash_bytes(bytes.data(), bytes.size(), seed);
    std::array<std::uint64_t, samples> interior{};
    const std::size_t step = (bytes.size() - edge * 2u - sizeof(std::uint64_t)) / samples;
    for (std::size_t sample = 0; sample < samples; ++sample) {
        std::memcpy(&interior[sample], bytes.data() + edge + sample * step, sizeof(std::uint64_t));
    }
    return hash_bytes(
        bytes.data() + bytes.size() - edge, edge,
        hash_bytes(interior.data(), sizeof(interior), hash_bytes(bytes.data(), edge, seed)));
}

} // namespace
} // namespace bbl::vat_detail
