#pragma once

/** The frames a tube is swept along. */

#include <bblite/runtime.hpp>

#include <vector>

namespace bbl {
namespace {

/** What `computePath3D` returns. */
struct TubePath3D {
    std::vector<Vec3d> tangents;
    std::vector<Vec3d> normals;
    std::vector<Vec3d> binormals;
    std::vector<double> distances;
};

} // namespace
} // namespace bbl
