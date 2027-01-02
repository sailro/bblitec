/** The banked free camera. */

#include <bblite/runtime.hpp>

namespace bbl {

CameraHandle create_banked_free_camera(
    Engine& engine,
    Vec3d position,
    Vec3d target,
    Vec3d up) {
    const CameraHandle camera = create_free_camera(engine, position, target);
    bbl::handle_at(engine.cameras, camera).up_vector = up;
    return camera;
}

} // namespace bbl
