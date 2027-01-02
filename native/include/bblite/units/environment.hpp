#pragma once

/** The background a scene's bounds size. */

#include <array>

namespace bbl {
namespace {

/** What `computeSceneSize` returns. */
struct SceneSize {
    double ground_size;
    double skybox_size;
    std::array<double, 3> root_position;
};

} // namespace
} // namespace bbl
