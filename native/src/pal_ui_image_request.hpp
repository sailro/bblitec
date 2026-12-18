#pragma once

#include <bblite/runtime.hpp>

namespace bbl {
struct UiImageRequest {
    std::string source;
    bool complete = false;
    bool invalidated = false;
    bool decoded = false;
    int width = 0;
    int height = 0;
    // Premultiplied pixels retained by a Blob image or a Canvas2D draw.
    std::shared_ptr<const UiElementRecord::CanvasBitmap> bitmap;
};
} // namespace bbl
