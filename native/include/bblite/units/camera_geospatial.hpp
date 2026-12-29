#pragma once

/** A geospatial camera's orientation. */

#include <bblite/runtime.hpp>

#include <cstdint>

namespace bbl::upstream {

// The pinned orientation recompute (createGeospatialCamera's
// applyOrientation), driven by the factory, the orientation setter and the
// control surface alike -- the pin's own single entry point for every
// change to yaw, pitch, radius or centre.
void geospatial_apply_orientation(CameraRecord& camera, double yaw, double pitch, double radius,
                                  const Vec3d& newCenter);

} // namespace bbl::upstream

namespace bbl {

CameraHandle create_geospatial_camera(Engine& engine, double planetRadius);

void set_geospatial_orientation(Engine& engine, CameraHandle handle, std::uint32_t present_mask,
                                double yaw, double pitch, double radius, const Vec3d& center);

} // namespace bbl
