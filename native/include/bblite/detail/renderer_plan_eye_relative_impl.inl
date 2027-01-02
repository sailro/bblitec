/** One mesh's world relative to the camera, for a floating-origin engine. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <array>

namespace bbl::upstream {

// The eye-relative world of one mesh, declared above.
//
// packMat4IntoF32WithOffset over the double composition: the offset is the
// active camera's world translation, taken off the same matrix the view
// transpose reads, and large - large = small runs at full double width
// before the single float store rounds the small remainder.
std::array<float, 16> mesh_world_eye_relative(
    const Engine& engine,
    const MeshRecord& mesh,
    Vec3d eye) {
    std::array<double, 16> world = mesh_world_matrix_f64(engine, mesh);
    world[12] -= eye.x;
    world[13] -= eye.y;
    world[14] -= eye.z;
    return narrow_mat4(world);
}

} // namespace bbl::upstream
