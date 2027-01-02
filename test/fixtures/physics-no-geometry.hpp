#pragma once
#include <cstdlib>

// Included after physics.cpp by a fixture whose bodies take no matrix of a
// mesh or a transform node: a call aborts instead of linking the renderer.
namespace bbl::upstream {
std::array<float, 16> mesh_local_matrix(const MeshRecord&) { std::abort(); }
std::array<float, 16> mesh_world_matrix(const Engine&, const MeshRecord&) { std::abort(); }
std::array<float, 16> transform_node_world(const Engine&, TransformNodeHandle) { std::abort(); }
} // namespace bbl::upstream
