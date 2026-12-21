#include <bblite/features/has_image_decoder.hpp>

#include <bblite/pal.hpp>
#include <bblite/pal_image.hpp>
#include <SDL3/SDL.h>
#if BBLITE_HAS_IMAGE_DECODER
#include <SDL3_image/SDL_image.h>
#endif

#include <bblite/js_search_params.hpp>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cmath>
#include <cstring>
#include <limits>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>
#if defined(_WIN32) && BBLITE_HAS_IMAGE_DECODER
#include <bblite/pal_native_workers.hpp>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <wincodec.h>
#if defined(_MSC_VER)
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "windowscodecs.lib")
#endif
#endif

namespace bbl::pal {
#if defined(_WIN32) && BBLITE_HAS_IMAGE_DECODER
namespace {

template <typename T> struct ComPtr {
    T* ptr = nullptr;
    ComPtr() = default;
    ~ComPtr() { reset(); }
    ComPtr(const ComPtr&) = delete;
    ComPtr& operator=(const ComPtr&) = delete;
    void reset() noexcept {
        if (ptr) {
            ptr->Release();
            ptr = nullptr;
        }
    }
    T* operator->() const noexcept { return ptr; }
    T* get() const noexcept { return ptr; }
    T** put() noexcept {
        reset();
        return &ptr;
    }
    explicit operator bool() const noexcept { return ptr != nullptr; }
};

struct WicThreadContext {
    bool com_initialized = false;
    IWICImagingFactory* factory = nullptr;

    WicThreadContext() noexcept {
        const HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        if (hr == S_OK || hr == S_FALSE) {
            com_initialized = true;
        } else if (hr != RPC_E_CHANGED_MODE) {
            return;
        }
        if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                    IID_PPV_ARGS(&factory)))) {
            factory = nullptr;
        }
    }

    ~WicThreadContext() noexcept {
        // Release the WIC factory synchronously before tearing down this thread's COM init.
        if (factory) {
            factory->Release();
            factory = nullptr;
        }
        if (com_initialized)
            CoUninitialize();
    }

    WicThreadContext(const WicThreadContext&) = delete;
    WicThreadContext& operator=(const WicThreadContext&) = delete;
};

bool is_png_or_jpeg(std::span<const std::uint8_t> bytes) noexcept {
    static constexpr std::uint8_t png_magic[8] = {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};
    if (bytes.size() >= sizeof(png_magic) &&
        std::memcmp(bytes.data(), png_magic, sizeof(png_magic)) == 0) {
        return true;
    }
    return bytes.size() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF;
}

std::optional<DecodedImage> decode_image_wic(std::span<const std::uint8_t> bytes) {
    if (bytes.empty() ||
        bytes.size() > static_cast<std::size_t>((std::numeric_limits<DWORD>::max)())) {
        return std::nullopt;
    }
    // Reuse a thread-local WIC context only on NativeWorkers threads (joined before process
    // teardown). On other threads (e.g. main/SDL STA), keep it call-scoped so factory->Release()
    // and CoUninitialize() never run during process-exit TLS teardown or after SDL_Quit().
    std::optional<WicThreadContext> scoped_wic;
    IWICImagingFactory* factory = nullptr;
    if (detail::on_native_worker) {
        thread_local WicThreadContext worker_wic;
        factory = worker_wic.factory;
    } else {
        scoped_wic.emplace();
        factory = scoped_wic->factory;
    }
    if (!factory)
        return std::nullopt;

    ComPtr<IWICStream> stream;
    if (FAILED(factory->CreateStream(stream.put())))
        return std::nullopt;
    if (FAILED(stream->InitializeFromMemory(
            const_cast<BYTE*>(reinterpret_cast<const BYTE*>(bytes.data())),
            static_cast<DWORD>(bytes.size())))) {
        return std::nullopt;
    }

    ComPtr<IWICBitmapDecoder> decoder;
    if (FAILED(factory->CreateDecoderFromStream(stream.get(), nullptr,
                                                WICDecodeMetadataCacheOnDemand,
                                                decoder.put()))) {
        return std::nullopt;
    }

    ComPtr<IWICBitmapFrameDecode> frame;
    if (FAILED(decoder->GetFrame(0, frame.put())))
        return std::nullopt;

    UINT width = 0;
    UINT height = 0;
    if (FAILED(frame->GetSize(&width, &height)) || width == 0 || height == 0)
        return std::nullopt;
    if (width > static_cast<UINT>((std::numeric_limits<int>::max)()) ||
        height > static_cast<UINT>((std::numeric_limits<int>::max)())) {
        return std::nullopt;
    }
    const std::uint64_t stride = static_cast<std::uint64_t>(width) * 4u;
    const std::uint64_t total_bytes = stride * static_cast<std::uint64_t>(height);
    if (stride > (std::numeric_limits<UINT>::max)() ||
        total_bytes > (std::numeric_limits<UINT>::max)()) {
        return std::nullopt;
    }

    WICPixelFormatGUID pixel_format{};
    const bool already_rgba32 =
        SUCCEEDED(frame->GetPixelFormat(&pixel_format)) &&
        IsEqualGUID(pixel_format, GUID_WICPixelFormat32bppRGBA);

    ComPtr<IWICFormatConverter> converter;
    IWICBitmapSource* source = frame.get();
    if (!already_rgba32) {
        if (FAILED(factory->CreateFormatConverter(converter.put())))
            return std::nullopt;
        if (FAILED(converter->Initialize(frame.get(), GUID_WICPixelFormat32bppRGBA,
                                         WICBitmapDitherTypeNone, nullptr, 0.0,
                                         WICBitmapPaletteTypeMedianCut))) {
            return std::nullopt;
        }
        source = converter.get();
    }

    DecodedImage result;
    result.width = static_cast<int>(width);
    result.height = static_cast<int>(height);
    result.rgba.resize(static_cast<std::size_t>(total_bytes));
    if (FAILED(source->CopyPixels(nullptr, static_cast<UINT>(stride),
                                  static_cast<UINT>(total_bytes),
                                  reinterpret_cast<BYTE*>(result.rgba.data())))) {
        return std::nullopt;
    }
    return result;
}

} // namespace
#endif

// The greyscale ramp SDL_image synthesises for a palette-less PNG is
// corrected in the vendored overlay port (`native/vcpkg-overlay-ports/
// sdl3-image`, png-grey-ramp-last-index.patch), not here: the dependency
// decodes right rather than the PAL rebuilding its palette afterwards.
DecodedImage decode_image(std::span<const std::uint8_t> bytes) {
#if BBLITE_HAS_IMAGE_DECODER
    auto& boot = boot_profile();
    const BootProfile::ScopeTimer decode_timer(boot.enabled, boot.decode_image_us,
                                               &boot.decode_image_count);
#if defined(_WIN32)
    // Decode PNG/JPEG lock-free via thread-local Windows WIC directly into RGBA32;
    // any unsupported or exotic format falls back to the locked SDL_image path below.
    if (is_png_or_jpeg(bytes)) {
        if (auto decoded = decode_image_wic(bytes))
            return *decoded;
    }
#endif
    using Stream = std::unique_ptr<SDL_IOStream, decltype(&SDL_CloseIO)>;
    const Stream stream{SDL_IOFromConstMem(bytes.data(), bytes.size()), SDL_CloseIO};
    if (!stream)
        throw std::runtime_error(std::string("Unable to open image: ") + SDL_GetError());
    using Surface = std::unique_ptr<SDL_Surface, decltype(&SDL_DestroySurface)>;
    Surface source{nullptr, SDL_DestroySurface};
    const bool is_webp = bytes.size() >= 12 && std::memcmp(bytes.data(), "RIFF", 4) == 0 &&
                         std::memcmp(bytes.data() + 8, "WEBP", 4) == 0;
    static std::atomic<bool> webp_initialized{false};
    if (is_webp && webp_initialized.load(std::memory_order_acquire)) {
        // Static libwebp decoding is reentrant once SDL_image's one-time WebP init completes.
        source.reset(IMG_LoadWEBP_IO(stream.get()));
    } else {
        // SDL_image's codec initializers (and Windows WIC factory) mutate process-wide state.
        std::lock_guard lock(image_decoder_mutex());
        source.reset(IMG_Load_IO(stream.get(), false));
        if (is_webp && source)
            webp_initialized.store(true, std::memory_order_release);
    }
    if (!source)
        throw std::runtime_error(std::string("Unable to decode image: ") + SDL_GetError());
    Surface converted{SDL_ConvertSurface(source.get(), SDL_PIXELFORMAT_RGBA32), SDL_DestroySurface};
    source.reset();
    if (!converted)
        throw std::runtime_error(std::string("Unable to convert image: ") + SDL_GetError());

    DecodedImage result;
    result.width = converted->w;
    result.height = converted->h;
    result.rgba.resize(static_cast<std::size_t>(result.width) * result.height * 4);
    for (int y = 0; y < result.height; ++y) {
        const auto* source_row =
            static_cast<const std::uint8_t*>(converted->pixels) + y * converted->pitch;
        std::copy_n(source_row, static_cast<std::size_t>(result.width) * 4,
                    result.rgba.data() + static_cast<std::size_t>(y) * result.width * 4);
    }
    return result;
#else
    (void)bytes;
    throw std::runtime_error("This scene was built without image decoding.");
#endif
}

EncodedImage encode_image(std::span<const std::uint8_t> rgba, int width, int height,
                          const std::string& type, std::optional<double> quality) {
#if BBLITE_HAS_IMAGE_DECODER
    std::string mime = type;
    std::transform(mime.begin(), mime.end(), mime.begin(), [](unsigned char character) {
        return static_cast<char>(std::tolower(character));
    });
    const bool jpeg = mime == "image/jpeg";
    std::vector<std::uint8_t> pixels(rgba.begin(), rgba.end());
    if (jpeg)
        // JPEG has no alpha: the image composites onto opaque black.
        for (std::size_t offset = 0; offset + 3 < pixels.size(); offset += 4) {
            const std::uint32_t alpha = pixels[offset + 3];
            for (std::size_t channel = 0; channel < 3; ++channel)
                pixels[offset + channel] = static_cast<std::uint8_t>(
                    (static_cast<std::uint32_t>(pixels[offset + channel]) * alpha + 127u) / 255u);
            pixels[offset + 3] = 255;
        }
    using Surface = std::unique_ptr<SDL_Surface, decltype(&SDL_DestroySurface)>;
    const Surface surface{
        SDL_CreateSurfaceFrom(width, height, SDL_PIXELFORMAT_RGBA32, pixels.data(), width * 4),
        SDL_DestroySurface};
    if (!surface)
        throw std::runtime_error(std::string("Unable to wrap canvas pixels: ") + SDL_GetError());
    using Stream = std::unique_ptr<SDL_IOStream, decltype(&SDL_CloseIO)>;
    const Stream stream{SDL_IOFromDynamicMem(), SDL_CloseIO};
    if (!stream)
        throw std::runtime_error(std::string("Unable to open an image stream: ") + SDL_GetError());
    bool saved = false;
    {
        std::lock_guard lock(image_decoder_mutex());
        saved = jpeg ? IMG_SaveJPG_IO(surface.get(), stream.get(), false,
                                      quality && *quality >= 0.0 && *quality <= 1.0
                                          ? static_cast<int>(*quality * 100.0 + 0.5)
                                          : 92)
                     : IMG_SavePNG_IO(surface.get(), stream.get(), false);
    }
    if (!saved)
        throw std::runtime_error(std::string("Unable to encode canvas pixels: ") + SDL_GetError());
    const Sint64 size = SDL_GetIOSize(stream.get());
    std::vector<std::uint8_t> encoded(size > 0 ? static_cast<std::size_t>(size) : 0);
    if (SDL_SeekIO(stream.get(), 0, SDL_IO_SEEK_SET) < 0 ||
        SDL_ReadIO(stream.get(), encoded.data(), encoded.size()) != encoded.size())
        throw std::runtime_error(std::string("Unable to read encoded pixels: ") + SDL_GetError());
    return {jpeg ? "image/jpeg" : "image/png", std::move(encoded)};
#else
    (void)rgba;
    (void)width;
    (void)height;
    (void)type;
    (void)quality;
    throw std::runtime_error("This scene was built without image encoding.");
#endif
}

std::string encode_image_data_url(std::span<const std::uint8_t> rgba, int width, int height,
                                  const std::string& type, std::optional<double> quality) {
    // A canvas without pixels has no image to encode.
    if (width <= 0 || height <= 0)
        return "data:,";
    const EncodedImage image = encode_image(rgba, width, height, type, quality);
    return "data:" + image.type + ";base64," + js::bytes_to_base64(image.bytes);
}

} // namespace bbl::pal
