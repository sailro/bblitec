#pragma once

/** A mesh's opacity uniforms. */

#include <bblite/runtime.hpp>

namespace bbl::upstream {

// src/mesh/opacity/mesh-opacity.ts#_bindMeshOpacity (_initialValue)
struct MeshOpacityUniforms {
    float value = 1.0f;
    float policy = 0.0f;
    float padding[2]{};
    bool operator==(const MeshOpacityUniforms&) const = default;
};

inline MeshOpacityUniforms mesh_opacity_uniforms(const MeshRecord& mesh, double policy) {
    MeshOpacityUniforms block;
    block.value = static_cast<float>(mesh.opacity);
    block.policy = static_cast<float>(policy);
    return block;
}

} // namespace bbl::upstream
