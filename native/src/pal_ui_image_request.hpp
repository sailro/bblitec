#pragma once

#include <bblite/js_promise.hpp>
#include <bblite/runtime.hpp>

#include <future>
#include <utility>
#include <vector>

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
    /**
     * The decoded size, or the decode's failure, that a native worker publishes for the
     * request; valid from the start of that decode until its job completes on the realm.
     */
    std::shared_future<std::pair<int, int>> pending_size;
    /** `decode()` promises that settle as the worker's decode completes the request. */
    std::vector<js::Promise<js::PromiseVoid>> pending_decodes;
};
} // namespace bbl
