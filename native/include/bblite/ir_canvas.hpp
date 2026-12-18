#pragma once

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_image_bitmap.hpp>
#include <bblite/features/web_objects.hpp>
#include <bblite/features/workers.hpp>
#if BBLITE_WORKERS
#include <bblite/pal_worker.hpp>
#endif
#if BBLITE_WEB_OBJECTS
#include <bblite/ir_web_streams.hpp>
#endif

namespace bbl::ir {

// Keep the canvas in the exact representation CloneCodec<Value> transfers.
// A context has its own identity and cannot be transferred as its canvas.
using Offscreen = std::shared_ptr<pal::OffscreenCanvas>;
struct Offscreen2D {
    Offscreen canvas;
    bool operator==(const Offscreen2D&) const = default;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(canvas); }
};

inline Value make_offscreen_canvas(double width, double height) {
    std::shared_ptr<pal::HostServices> services;
#if BBLITE_WORKERS
    if (const auto* realm = pal::WorkerRealm::current_if_any())
        services = realm->host_services();
#endif
    try {
        return box_engine(pal::create_offscreen_canvas(width, height, services));
    } catch (const pal::CanvasRangeError& error) {
        throw js::NamedError("TypeError", error.what());
    }
}

inline Offscreen offscreen_canvas(const Value& value) {
    return unbox_engine<Offscreen>(value, "an OffscreenCanvas");
}

inline Offscreen offscreen_context(const Value& value) {
    return unbox_engine<Offscreen2D>(value, "an OffscreenCanvasRenderingContext2D").canvas;
}

inline pal::ImageBitmap image_bitmap(const Value& value) {
    return unbox_engine<pal::ImageBitmap>(value, "an ImageBitmap");
}

inline void set_offscreen_dimension(const Offscreen& target, bool width, double size) {
    try {
        if (width)
            target->set_width(size);
        else
            target->set_height(size);
    } catch (const pal::CanvasRangeError& error) {
        throw js::NamedError("TypeError", error.what());
    } catch (const pal::InvalidCanvasState& error) {
        throw js::make_dom_exception(error.what(), "InvalidStateError");
    }
}

namespace detail {
struct CanvasOptions {
    const Value& value;
    Value member(const char* key) const { return is_nullish(value) ? Value() : get(value, key); }
    js::Nullable<std::string> text(const char* key) const {
        const auto v = member(key);
        if (v.is<Undefined>())
            return std::nullopt;
        return to_string(v);
    }
    js::Nullable<double> number(const char* key) const {
        const auto v = member(key);
        if (v.is<Undefined>())
            return std::nullopt;
        return to_number(v);
    }
    pal::ImageBitmapOptionsInit transforms() const {
        pal::ImageBitmapOptionsInit init;
        init.color_space_conversion = text("colorSpaceConversion");
        init.image_orientation = text("imageOrientation");
        init.premultiply_alpha = text("premultiplyAlpha");
        return init;
    }
    pal::ImageBitmapResizeInit resize() const {
        pal::ImageBitmapResizeInit init;
        init.height = number("resizeHeight");
        init.quality = text("resizeQuality");
        init.width = number("resizeWidth");
        return init;
    }
};
} // namespace detail

inline Value offscreen_context_2d(const Value& canvas, const Value& settings) {
    const detail::CanvasOptions options{settings};
    const auto alpha = options.member("alpha");
    if ((!alpha.is<Undefined>() && !truthy(alpha)) ||
        options.text("colorSpace").value_or("srgb") != "srgb" ||
        options.text("colorType").value_or("unorm8") != "unorm8" ||
        truthy(options.member("desynchronized")))
        throw Unsupported("Offscreen 2D requires synchronized sRGB RGBA8 with alpha.");
    // willReadFrequently is a storage hint; these pixels are already CPU-backed.
    static_cast<void>(options.member("willReadFrequently"));
    const auto context = pal::offscreen_canvas_context_2d(offscreen_canvas(canvas));
    return context ? box_engine(Offscreen2D{*context}) : Value(js::Null{});
}

inline UiElementRecord::CanvasState& offscreen_state(const Value& context) {
    return *offscreen_context(context)->context_2d();
}

inline void offscreen_fill_rect(const Value& context, double x, double y, double w, double h) {
    auto& canvas = offscreen_state(context);
    const auto color = pal::parse_canvas_rgba(canvas.drawing.fill_style);
    if (!color)
        throw Unsupported("Offscreen 2D fillStyle requires #rgb, #rrggbb, rgba() or transparent.");
    if (color->alpha != 0)
        pal::retain_canvas_fill_rect(canvas, x, y, w, h, color->alpha == 255);
}

inline Value image_data_record(Value data, double width, double height) {
    static const Shape& shape = Shape::literal({"width", "height", "data"});
    return make_object(shape, {Value(width), Value(height), std::move(data)});
}

inline Value make_image_data(const Value& first, double second, const Value& third) {
    if (const auto* size = first.get_if<double>()) {
        if (!third.is<Undefined>())
            throw Unsupported("ImageData settings are not supported.");
        const auto width = js::to_uint32(*size), height = js::to_uint32(second);
        const auto count = static_cast<std::uint64_t>(width) * height;
        if (!count)
            throw js::make_dom_exception("ImageData needs nonzero dimensions.", "IndexSizeError");
        if (count > pal::image_bitmap_detail::maximum_pixels)
            throw js::NamedError("RangeError", "ImageData is too large.");
        return image_data_record(typed_value(js::u8c_array_sized(static_cast<double>(count * 4))),
                                 width, height);
    }
    const auto width = js::to_uint32(second);
    const auto data = typed_array_of<js::ClampedByte, std::uint8_t>(first, "ImageData");
    const auto bytes = std::visit([](const auto& pixels) { return pixels.size(); }, data);
    const auto height = pal::image_data_height(
        bytes, width, third.is<Undefined>() ? std::nullopt : std::optional(to_number(third)));
    return image_data_record(first, width, static_cast<double>(height));
}

inline Value offscreen_image_data(const Value& context, double x, double y, double w, double h) {
    const auto img =
        pal::compose_canvas_image_data(offscreen_state(context), pal::no_canvas_source, x, y, w, h);
    return image_data_record(typed_value(js::U8CArray(img.data.buffer())), img.width, img.height);
}

inline void offscreen_put_image_data(const Value& context, const Value& image, double x, double y) {
    auto& canvas = offscreen_state(context);
    const auto data = typed_array<js::ClampedByte>(get(image, "data"), "putImageData");
    const double width = to_number(get(image, "width")), height = to_number(get(image, "height"));
    if (canvas.width == 0 || canvas.height == 0)
        return;
    pal::OffscreenCanvas::rendering_dimension(static_cast<std::uint64_t>(canvas.width));
    pal::OffscreenCanvas::rendering_dimension(static_cast<std::uint64_t>(canvas.height));
    // Draws overlay the backing store; discard what the incoming pixels replace.
    if (!canvas.draws.empty())
        pal::retain_canvas_clear_rect(canvas, js::to_int32(x), js::to_int32(y), width, height);
    pal::put_canvas_image_data(canvas, js::typed_array_bytes(data), width, height, x, y);
}

inline Value bitmap_from_data(const Value& image, std::optional<pal::ImageBitmapSourceRect> crop,
                              const Value& settings) {
    const detail::CanvasOptions options{settings};
    const auto transforms = options.transforms();
    const auto resize = options.resize();
    const auto data =
        typed_array_of<js::ClampedByte, std::uint8_t>(get(image, "data"), "ImageData");
    const double width = to_number(get(image, "width")), height = to_number(get(image, "height"));
    return std::visit(
        [&](const auto& pixels) {
            return promise_boxed(pal::create_image_bitmap(js::typed_array_bytes(pixels), width,
                                                          height, crop, transforms, resize));
        },
        data);
}

#if BBLITE_WEB_OBJECTS
inline Value bitmap_from_blob(const Value& source, const Value& settings) {
    try {
        const detail::CanvasOptions options{settings};
        const auto transforms = options.transforms();
        const auto resize = options.resize();
        if (resize.width || resize.height || resize.quality)
            throw js::make_dom_exception("Resizing an encoded Blob is not supported.",
                                         "NotSupportedError");
        const auto& blob = detail::host_of<js::Blob>(source, "createImageBitmap");
        return promise_boxed(pal::create_image_bitmap(blob, pal::image_bitmap_options(transforms)));
    } catch (const js::NamedError&) {
        return promise_object(js::Promise<Value>::rejected(std::current_exception()));
    }
}

inline Value offscreen_blob(const Value& canvas, const Value& settings) {
    const detail::CanvasOptions options{settings};
    const auto quality = options.number("quality");
    return promise_value(pal::offscreen_canvas_convert_to_blob(offscreen_canvas(canvas),
                                                               options.text("type").to_optional(),
                                                               quality.to_optional()),
                         [](const js::Blob& blob) { return blob_value(blob); });
}
#endif

} // namespace bbl::ir
