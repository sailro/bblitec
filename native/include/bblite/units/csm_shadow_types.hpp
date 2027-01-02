#pragma once

/** A cascaded shadow's configuration and columns. */

#include <bblite/runtime.hpp>

#include <array>
#include <cstddef>
#include <optional>
#include <span>
#include <stdexcept>
#include <vector>

namespace bbl::upstream {

struct CsmConfig {
    double _numCascades = 0.0;
    double _lambda = 0.0;
    double _cascadeBlendPercentage = 0.0;
    bool _stabilizeCascades = false;
    std::optional<double> _shadowMaxZ;
    double _bias = 0.0;
    std::optional<double> _worldSpaceBias;
    double _darkness = 0.0;
    double _frustumEdgeFalloff = 0.0;
    double _mapSize = 0.0;
    bool _forceRefreshEveryFrame = false;
};

struct CsmCascades {
    std::span<std::array<float, 16>> _transforms;
    std::span<std::array<float, 16>> _views;
    std::span<double> _near;
    std::span<double> _far;
    std::span<double> _viewFrustumZ;
    std::span<double> _frustumLengths;
};

struct CsmCascadeScratch {
    std::array<std::array<float, 16>, csm_max_cascades> transforms{}, views{};
    std::array<double, csm_max_cascades> near_planes{}, far_planes{}, split_z{}, lengths{};
    CsmCascades _cascades{};
    std::array<float, 16> _view{}, _invViewProj{};
    std::array<std::array<double, 3>, 8> _corners{};
    std::array<double, 6> _aabb{};
    explicit CsmCascadeScratch(std::size_t count) {
        if (count > csm_max_cascades)
            throw std::runtime_error("CSM cascade storage exceeded.");
        _cascades = {{transforms.data(), count},  {views.data(), count},
                     {near_planes.data(), count}, {far_planes.data(), count},
                     {split_z.data(), count},     {lengths.data(), count}};
    }
    CsmCascadeScratch(const CsmCascadeScratch&) = delete;
    CsmCascadeScratch& operator=(const CsmCascadeScratch&) = delete;
};

/** The source options accepted by the native generator's public factory. */
inline CsmConfig csm_config(const ShadowGeneratorRecord& generator) {
    return {
        static_cast<double>(generator.csm_num_cascades),
        generator.csm_lambda,
        generator.csm_cascade_blend_percentage,
        generator.csm_stabilize_cascades,
        generator.csm_shadow_max_z,
        generator.bias,
        generator.csm_world_space_bias,
        generator.darkness,
        generator.frustum_edge_falloff,
        static_cast<double>(generator.map_size),
        generator.force_refresh_every_frame,
    };
}

template <auto Member> struct CsmCascadeColumn {
    const std::vector<ShadowCascade>& cascades;
    std::size_t size() const { return cascades.size(); }
    decltype(auto) operator[](std::size_t index) const { return (cascades[index].*Member); }
};

struct CsmReceiverColumns {
    CsmCascadeColumn<&ShadowCascade::transform> _transforms;
    CsmCascadeColumn<&ShadowCascade::view_frustum_z> _viewFrustumZ;
    CsmCascadeColumn<&ShadowCascade::frustum_length> _frustumLengths;
};

} // namespace bbl::upstream
