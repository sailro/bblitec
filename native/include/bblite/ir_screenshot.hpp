#pragma once

// The pin's `captureScreenshot` as an IR promise resolving to `{ width, height, data }`.

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_screenshot.hpp>

#include <memory>

namespace bbl::ir {

/**
 * `captureScreenshot(surface)`: resolves on the next rendered frame with
 * `{ width, height, data: Uint8ClampedArray }`.
 */
[[nodiscard]] inline Value capture_screenshot(Engine& engine) {
    return promise_value(
        pal::capture_screenshot(engine), [](const std::shared_ptr<pal::Screenshot>& shot) {
            return pal::project_screenshot<Value>(shot, [](const pal::Screenshot& s) {
                static const Shape& shape = Shape::literal({"width", "height", "data"});
                return make_object(shape, {Value(s.width), Value(s.height), typed_value(s.data)});
            });
        });
}

} // namespace bbl::ir
