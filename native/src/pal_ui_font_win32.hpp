#pragma once
// Browser-compatible raster rules adapted from Skia b6d106297ff9ef2ff8094033695d045e87775581
// (src/ports/SkScalerContext_win_dw.cpp, src/core/SkMaskGamma.cpp).
// BSD-3-Clause notice: native/notices/Skia.txt.
#if defined(_WIN32)
#include "pal_win32_text.hpp"
#include "pal_ui_font_system.hpp"
#include "pal_ui_font_effect.hpp"
#include <bblite/byte_hash.hpp>
#include <RmlUi/Core/CallbackTexture.h>
#include <RmlUi/Core/FontEngineInterface.h>
#include <RmlUi/Core/FontFaceCache.h>
#include <RmlUi/Core/MeshUtilities.h>
#include <RmlUi/Core/RenderManager.h>
#include <RmlUi/Core/StringUtilities.h>
#include <dwrite_2.h>
#include <wrl/client.h>
#include <algorithm>
#include <array>
#include <bit>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <list>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {
// Windows font discovery, design metrics and rasterization are platform work.
// The registered RmlUi engine retains color glyphs, fallback faces and effects.
// Ordinary outline/bitmap text uses the same DirectWrite modes as Chromium's
// SkScalerContext_DW, including default grid fitting in the legacy API.
class Win32UiFontEngine final : public Rml::FontEngineInterface, public UiFontCascade {
public:
    struct CpuSample {
        std::uint64_t widths = 0, mapping = 0, shapes = 0, generated = 0, glyphs = 0;
        std::uint64_t width_fallback = 0, generate_fallback = 0;
        std::uint64_t cache_hits = 0, cache_evictions = 0, cache_oversized = 0;
        double width_ms = 0, mapping_ms = 0, shape_ms = 0, generate_ms = 0, glyph_ms = 0;
    };
    CpuSample take_cpu_sample() {
        const auto sample = cpu_sample;
        cpu_sample = {};
        return sample;
    }
    std::size_t shape_cache_max_entries = 16384;
    std::size_t shape_cache_max_bytes = 8 * 1024 * 1024;

private:
    const bool cpu_profile = [] {
        const char* value = std::getenv("BBLITE_CPU_PROFILE");
        return value && std::string_view(value) == "1";
    }();
    mutable CpuSample cpu_sample;
    struct CpuTimer {
        using Clock = std::chrono::steady_clock;
        double* elapsed;
        Clock::time_point started;
        CpuTimer(bool enabled, std::uint64_t& calls, double& elapsed)
            : elapsed(enabled ? &elapsed : nullptr),
              started(enabled ? Clock::now() : Clock::time_point{}) {
            if (enabled)
                ++calls;
        }
        ~CpuTimer() {
            if (elapsed)
                *elapsed +=
                    std::chrono::duration<double, std::milli>(Clock::now() - started).count();
        }
    };
    template <class T> using ComPtr = Microsoft::WRL::ComPtr<T>;
    static void check(HRESULT result, const char* operation) {
        if (FAILED(result))
            throw std::runtime_error(std::string("DirectWrite UI font: ") + operation);
    }
    struct Table {
        IDWriteFontFace* face;
        const std::uint8_t* bytes = nullptr;
        UINT32 length = 0;
        void* context = nullptr;
        Table(IDWriteFontFace* face, UINT32 tag) : face(face) {
            BOOL exists = FALSE;
            check(face->TryGetFontTable(tag, reinterpret_cast<const void**>(&bytes), &length,
                                        &context, &exists),
                  "font table lookup");
            if (!exists)
                length = 0;
        }
        ~Table() {
            if (context)
                face->ReleaseFontTable(context);
        }
        std::uint16_t u16(std::size_t offset) const {
            return offset + 2 <= length
                       ? static_cast<std::uint16_t>((bytes[offset] << 8) | bytes[offset + 1])
                       : 0;
        }
        std::uint32_t u32(std::size_t offset) const {
            return (std::uint32_t(u16(offset)) << 16) | u16(offset + 2);
        }
    };
    struct SourceFace {
        std::string family;
        Rml::Style::FontStyle style{};
        Rml::Style::FontWeight weight{};
        ComPtr<IDWriteFontFace> face;
        // Preserve the actual file face for shaping. DirectWrite's simulated
        // bold advance applies to native text-field sizing, not glyph paint.
        ComPtr<IDWriteFontFace> text_metric_face;
        bool color = false;
        std::array<UINT16, 128> ascii_glyphs{};
        bool ascii_glyphs_cached = false;
    };
    struct ShapeScratch {
        std::vector<UINT32> points;
        std::wstring wide;
        std::wstring locale;
        std::vector<DWRITE_SCRIPT_ANALYSIS> scripts;
        std::vector<UINT8> levels;
        std::vector<UINT16> clusters;
        std::vector<UINT16> mapped;
        std::vector<DWRITE_SHAPING_TEXT_PROPERTIES> text_properties;
        std::vector<DWRITE_SHAPING_GLYPH_PROPERTIES> glyph_properties;
        std::vector<FLOAT> advances;
        std::vector<DWRITE_GLYPH_OFFSET> offsets;
    };
    mutable ShapeScratch shape_scratch;
    struct Glyph {
        Rml::Vector2f origin, dimensions;
        // Filters consume the original DirectWrite mask. Apply contrast only
        // when packing a texture for a particular paint colour.
        std::vector<Rml::byte> coverage;
        std::map<unsigned, UiGlyphTexture> textures;

        Rml::FontGlyph font_glyph() const {
            Rml::FontGlyph result;
            result.bitmap_data = coverage.data();
            result.bitmap_dimensions = Rml::Vector2i(dimensions);
            result.bearing = {static_cast<int>(origin.x), -static_cast<int>(origin.y)};
            return result;
        }
    };
    using ShapeKey = std::tuple<std::string, std::string, Rml::Style::Direction,
                                Rml::Style::FontKerning, std::uint32_t>;
    using ShapeKeyView = std::tuple<std::string_view, std::string_view, Rml::Style::Direction,
                                    Rml::Style::FontKerning, std::uint32_t>;
    struct ShapeKeyHash {
        using is_transparent = void;
        template <typename Key> std::size_t operator()(const Key& key) const noexcept {
            std::size_t h = std::hash<std::string_view>{}(std::get<0>(key));
            hash_combine(h, std::hash<std::string_view>{}(std::get<1>(key)));
            hash_combine(h, static_cast<std::size_t>(std::get<2>(key)));
            hash_combine(h, static_cast<std::size_t>(std::get<3>(key)));
            hash_combine(h, static_cast<std::size_t>(std::get<4>(key)));
            return h;
        }
    };
    struct ShapeKeyEqual {
        using is_transparent = void;
        template <typename Left, typename Right>
        bool operator()(const Left& left, const Right& right) const noexcept {
            return std::get<4>(left) == std::get<4>(right) &&
                   std::get<2>(left) == std::get<2>(right) &&
                   std::get<3>(left) == std::get<3>(right) &&
                   std::string_view(std::get<0>(left)) == std::string_view(std::get<0>(right)) &&
                   std::string_view(std::get<1>(left)) == std::string_view(std::get<1>(right));
        }
    };
    struct ShapedRun {
        std::vector<UINT16> glyphs;
        std::vector<Rml::Vector2f> positions;
        float width = 0;
    };
    struct CachedRun;
    using ShapeCacheMap = std::unordered_map<ShapeKey, CachedRun, ShapeKeyHash, ShapeKeyEqual>;
    using ShapeLruList = std::list<ShapeCacheMap::iterator>;
    struct CachedRun {
        ShapedRun run;
        std::size_t bytes = 0;
        ShapeLruList::iterator lru;
    };
    struct Face {
        Rml::FontFaceHandle fallback_handle;
        SourceFace* source = nullptr;
        Rml::FontMetrics metrics{};
        DWRITE_RENDERING_MODE rendering = DWRITE_RENDERING_MODE_NATURAL_SYMMETRIC;
        std::map<std::pair<UINT16, int>, Glyph> glyphs;
        std::map<Rml::FontEffectsHandle, Rml::FontEffectList> effects;
        std::map<std::pair<Glyph*, std::size_t>, UiFontEffectRaster> effect_rasters;
        ShapeCacheMap shapes;
        ShapeLruList shape_lru;
        std::size_t shape_bytes = 0;
    };
    // A family list holds its resolved faces alive, but owns no separate
    // shaping cache or glyph textures. A single-family handle owns its face.
    struct Selection {
        std::shared_ptr<Face> primary;
        std::vector<Rml::FontFaceHandle> chain;
        // Names the selection in width caches: a released selection's address can serve another.
        std::uint64_t id = 0;
    };
    // Key shared by `prior_widths` (shaped-only widths after a prior character) and
    // `fallback_widths` (widths resolved through coverage spans or the fallback engine,
    // invalidated whenever a font face is registered or released).
    struct WidthKey {
        std::uint64_t selection = 0;
        Rml::Character prior = Rml::Character::Null;
        Rml::Style::Direction direction{};
        Rml::Style::FontKerning kerning{};
        std::uint32_t letter_spacing = 0;
        std::string text;
        std::string language;
    };
    struct WidthKeyView {
        std::uint64_t selection;
        Rml::Character prior;
        Rml::Style::Direction direction;
        Rml::Style::FontKerning kerning;
        std::uint32_t letter_spacing;
        std::string_view text;
        std::string_view language;
    };
    struct WidthKeyHash {
        using is_transparent = void;
        template <typename Key> std::size_t operator()(const Key& key) const noexcept {
            std::size_t h = std::hash<std::string_view>{}(key.text);
            hash_combine(h, std::hash<std::string_view>{}(key.language));
            hash_combine(h, static_cast<std::size_t>(key.selection));
            hash_combine(h, static_cast<std::size_t>(key.prior));
            hash_combine(h, static_cast<std::size_t>(key.direction));
            hash_combine(h, static_cast<std::size_t>(key.kerning));
            hash_combine(h, static_cast<std::size_t>(key.letter_spacing));
            return h;
        }
    };
    struct WidthKeyEqual {
        using is_transparent = void;
        template <typename Left, typename Right>
        bool operator()(const Left& left, const Right& right) const noexcept {
            return left.selection == right.selection && left.prior == right.prior &&
                   left.direction == right.direction && left.kerning == right.kerning &&
                   left.letter_spacing == right.letter_spacing &&
                   std::string_view(left.text) == std::string_view(right.text) &&
                   std::string_view(left.language) == std::string_view(right.language);
        }
    };
    using WidthCacheMap = std::unordered_map<WidthKey, float, WidthKeyHash, WidthKeyEqual>;
    static constexpr std::size_t width_cache_max_entries = 16384;
    // Cleared when full, and with the font resources.
    WidthCacheMap prior_widths;
    // Cleared when full, on any font registration or fallback load, and with the font resources.
    WidthCacheMap fallback_widths;
    std::uint64_t selection_ids = 0;
    // Counts the widths a shaped run did not give: those involve the fallback engine.
    std::uint64_t unshaped_widths = 0;
    void cache_width(WidthCacheMap& cache, const WidthKeyView& key, float width) {
        if (key.text.size() + key.language.size() > shape_cache_max_bytes)
            return;
        if (cache.size() >= width_cache_max_entries)
            cache.clear();
        cache.emplace(WidthKey{key.selection, key.prior, key.direction, key.kerning,
                               key.letter_spacing, std::string(key.text),
                               std::string(key.language)},
                      width);
    }
    static Selection& selection(const Rml::FontFaceHandle& handle) {
        return *static_cast<Selection*>(handle.get());
    }
    struct UnmapView {
        void operator()(const Rml::byte* view) const noexcept { UnmapViewOfFile(view); }
    };
    struct FontFile {
        std::unique_ptr<const Rml::byte, UnmapView> view;
        std::size_t size = 0;
    };
    /**
     * A font file as a read-only view, mapped once per path. FreeType reads the tables it needs
     * from the view, where RmlUi's file interface copies the whole file for every face it
     * loads. Empty when the file cannot be mapped.
     */
    Rml::Span<const Rml::byte> font_file(const std::wstring& path) {
        if (const auto found = font_files.find(path); found != font_files.end())
            return {found->second.view.get(), found->second.size};
        const HANDLE file =
            CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr,
                        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (file == INVALID_HANDLE_VALUE)
            return {};
        LARGE_INTEGER size{};
        const HANDLE mapping = GetFileSizeEx(file, &size) && size.QuadPart > 0
                                   ? CreateFileMappingW(file, nullptr, PAGE_READONLY, 0, 0, nullptr)
                                   : nullptr;
        CloseHandle(file);
        if (!mapping)
            return {};
        FontFile mapped{std::unique_ptr<const Rml::byte, UnmapView>(static_cast<const Rml::byte*>(
                            MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 0))),
                        static_cast<std::size_t>(size.QuadPart)};
        CloseHandle(mapping);
        if (!mapped.view)
            return {};
        const auto& kept = font_files.emplace(path, std::move(mapped)).first->second;
        return {kept.view.get(), kept.size};
    }
    struct ScriptAnalysis final : IDWriteTextAnalysisSource, IDWriteTextAnalysisSink {
        const std::wstring& text;
        const wchar_t* locale;
        DWRITE_READING_DIRECTION direction;
        std::vector<DWRITE_SCRIPT_ANALYSIS>& scripts;
        std::vector<UINT8>& levels;
        ScriptAnalysis(const std::wstring& text, const wchar_t* locale,
                       DWRITE_READING_DIRECTION direction,
                       std::vector<DWRITE_SCRIPT_ANALYSIS>& scripts, std::vector<UINT8>& levels)
            : text(text), locale(locale), direction(direction), scripts(scripts), levels(levels) {
            scripts.assign(text.size(), {});
            levels.assign(text.size(), 0);
        }
        HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void** out) override {
            *out = nullptr;
            if (id == __uuidof(IUnknown) || id == __uuidof(IDWriteTextAnalysisSource))
                *out = static_cast<IDWriteTextAnalysisSource*>(this);
            else if (id == __uuidof(IDWriteTextAnalysisSink))
                *out = static_cast<IDWriteTextAnalysisSink*>(this);
            return *out ? S_OK : E_NOINTERFACE;
        }
        ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
        ULONG STDMETHODCALLTYPE Release() override { return 1; }
        HRESULT STDMETHODCALLTYPE GetTextAtPosition(UINT32 position, const WCHAR** value,
                                                    UINT32* length) noexcept override {
            *value = position < text.size() ? text.data() + position : nullptr;
            *length = position < text.size() ? static_cast<UINT32>(text.size()) - position : 0;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetTextBeforePosition(UINT32 position, const WCHAR** value,
                                                        UINT32* length) noexcept override {
            *value = position && position <= text.size() ? text.data() : nullptr;
            *length = *value ? position : 0;
            return S_OK;
        }
        DWRITE_READING_DIRECTION STDMETHODCALLTYPE
        GetParagraphReadingDirection() noexcept override {
            return direction;
        }
        HRESULT STDMETHODCALLTYPE GetLocaleName(UINT32 position, UINT32* length,
                                                const WCHAR** value) noexcept override {
            *length = static_cast<UINT32>(text.size()) - position;
            *value = locale;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE GetNumberSubstitution(
            UINT32 position, UINT32* length, IDWriteNumberSubstitution** value) noexcept override {
            *length = static_cast<UINT32>(text.size()) - position;
            *value = nullptr;
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE SetScriptAnalysis(
            UINT32 position, UINT32 length, const DWRITE_SCRIPT_ANALYSIS* value) noexcept override {
            std::fill_n(scripts.begin() + position, length, *value);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE
        SetLineBreakpoints(UINT32, UINT32, const DWRITE_LINE_BREAKPOINT*) noexcept override {
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE SetBidiLevel(UINT32 position, UINT32 length, UINT8,
                                               UINT8 resolved) noexcept override {
            std::fill_n(levels.begin() + position, length, resolved);
            return S_OK;
        }
        HRESULT STDMETHODCALLTYPE
        SetNumberSubstitution(UINT32, UINT32, IDWriteNumberSubstitution*) noexcept override {
            return S_OK;
        }
    };
    static std::string lower(std::string value) {
        std::transform(value.begin(), value.end(), value.begin(),
                       [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        return value;
    }
    static DWRITE_RENDERING_MODE rendering_mode(IDWriteFontFace* face, float size) {
        Table gasp(face, DWRITE_MAKE_OPENTYPE_TAG('g', 'a', 's', 'p'));
        float minimum = size, maximum = size;
        int version = -1, flags = 0;
        if (gasp.length >= 4 && gasp.u16(0) <= 1 && gasp.u16(2) <= 1024 &&
            4u + 4u * gasp.u16(2) <= gasp.length) {
            int previous = -1;
            for (unsigned i = 0; i < gasp.u16(2); ++i) {
                const int upper = gasp.u16(4 + i * 4);
                if (previous < size && size <= upper) {
                    version = gasp.u16(0);
                    flags = gasp.u16(6 + i * 4);
                    if (flags == 1) {
                        minimum = static_cast<float>(previous + 1);
                        maximum = static_cast<float>(upper);
                    }
                    break;
                }
                previous = upper;
            }
        }
        Table eblc(face, DWRITE_MAKE_OPENTYPE_TAG('E', 'B', 'L', 'C'));
        if (eblc.length >= 8 && eblc.u32(0) == 0x20000 && eblc.u32(4) <= 1024 &&
            8u + 48u * eblc.u32(4) <= eblc.length) {
            for (unsigned i = 0; i < eblc.u32(4); ++i) {
                const unsigned p = 8 + 48 * i;
                const int ppem = eblc.bytes[p + 44];
                if (ppem == eblc.bytes[p + 45] && minimum <= ppem && ppem <= maximum &&
                    eblc.u16(p + 42) >= eblc.u16(p + 40) + 3)
                    return DWRITE_RENDERING_MODE_GDI_CLASSIC;
            }
        }
        Table ebsc(face, DWRITE_MAKE_OPENTYPE_TAG('E', 'B', 'S', 'C'));
        if (ebsc.length >= 8 && ebsc.u32(0) == 0x20000 && ebsc.u32(4) <= 1024 &&
            8u + 28u * ebsc.u32(4) <= ebsc.length) {
            for (unsigned i = 0; i < ebsc.u32(4); ++i) {
                const unsigned p = 8 + 28 * i;
                const int ppem = ebsc.bytes[p + 24];
                if (ppem == ebsc.bytes[p + 25] && minimum <= ppem && ppem <= maximum)
                    return DWRITE_RENDERING_MODE_GDI_CLASSIC;
            }
        }
        if (version >= 1)
            return flags & 8 ? DWRITE_RENDERING_MODE_NATURAL_SYMMETRIC
                             : DWRITE_RENDERING_MODE_NATURAL;
        Table maxp(face, DWRITE_MAKE_OPENTYPE_TAG('m', 'a', 'x', 'p'));
        const bool hinted = maxp.length >= 32 && maxp.u32(0) == 0x10000 && maxp.u16(26) != 0;
        return size > 20 || !hinted ? DWRITE_RENDERING_MODE_NATURAL_SYMMETRIC
                                    : DWRITE_RENDERING_MODE_NATURAL;
    }
    // Skia's three-bit luminance buckets and sRGB pre-blend. Coverage is
    // premultiplied once by RmlUi; the source foreground color stays separate.
    static std::array<std::uint8_t, 256> make_coverage_table(unsigned green, float contrast) {
        const unsigned bucket = green >> 5;
        const float source =
            static_cast<float>((bucket << 5) | (bucket << 2) | (bucket >> 1)) / 255.f;
        const auto linear = [](float value) {
            return value <= .04045f ? value / 12.92f : std::pow((value + .055f) / 1.055f, 2.4f);
        };
        const auto encoded = [](float value) {
            return value <= .0031308f ? value * 12.92f
                                      : 1.055f * std::pow(value, 1.f / 2.4f) - .055f;
        };
        const float destination = 1.f - source, source_linear = linear(source),
                    destination_linear = linear(destination);
        std::array<std::uint8_t, 256> result{};
        for (unsigned i = 0; i < result.size(); ++i) {
            const float raw = static_cast<float>(i) / 255.f;
            const float alpha = raw + (1.f - raw) * contrast * destination_linear * raw;
            const float corrected =
                std::abs(source - destination) < 1.f / 256.f
                    ? alpha
                    : (encoded(source_linear * alpha + destination_linear * (1.f - alpha)) -
                       destination) /
                          (source - destination);
            result[i] =
                static_cast<std::uint8_t>(std::clamp(std::lround(corrected * 255.f), 0l, 255l));
        }
        return result;
    }
    struct PendingGlyph {
        Glyph* glyph;
        UiGlyphTexture* image;
        Rml::Vector2i size;
    };

    // Pack only the misses of one shaped run. Retained meshes keep their original UVs
    // and each render manager materializes the same immutable pixels on first use.
    void pack_glyphs(const std::vector<PendingGlyph>& pending, unsigned bucket,
                     const Rml::FontEffect* effect = nullptr) const {
        const auto& table = coverage_tables[bucket];
        for (std::size_t first = 0; first < pending.size();) {
            std::size_t end = first + 1;
            int width = pending[first].size.x;
            int height = pending[first].size.y;
            auto area = static_cast<std::size_t>(width) * height;
            // Keep oversize glyphs standalone and cap padding for uneven glyph heights.
            while (end < pending.size()) {
                const auto next = pending[end].size;
                const int w = width + 2 + next.x, h = std::max(height, next.y);
                area += static_cast<std::size_t>(next.x) * next.y;
                if (w > 1024 || h > 128 || static_cast<std::size_t>(w) * h > 2 * area)
                    break;
                width = w;
                height = h;
                ++end;
            }
            std::vector<Rml::byte> pixels(static_cast<std::size_t>(width) * height * 4);
            int left = 0;
            for (std::size_t i = first; i < end; ++i) {
                const auto& [glyph, image, size] = pending[i];
                auto* first_pixel = pixels.data() + 4 * left;
                const int stride = width * 4;
                if (effect)
                    effect->GenerateGlyphTexture(first_pixel, size, stride, glyph->font_glyph());
                else
                    for (int y = 0; y < size.y; ++y)
                        for (int x = 0; x < size.x; ++x)
                            std::fill_n(first_pixel + y * stride + 4 * x, 4,
                                        table[glyph->coverage[y * size.x + x]]);
                // Extend all four channels at inner edges for clamp-to-edge sampling.
                if (size.y < height)
                    std::copy_n(first_pixel + (size.y - 1) * stride, 4 * size.x,
                                first_pixel + size.y * stride);
                for (int y = 0; y < std::min(height, size.y + 1); ++y) {
                    auto* row = first_pixel + y * stride;
                    if (left)
                        std::copy_n(row, 4, row - 4);
                    if (left + size.x < width)
                        std::copy_n(row + 4 * (size.x - 1), 4, row + 4 * size.x);
                }
                auto& packed = *image;
                packed.uv0 = {float(left) / width, 0};
                packed.uv1 = {float(left + size.x) / width, float(size.y) / height};
                left += size.x + 2;
            }
            auto texture = std::make_shared<Rml::CallbackTextureSource>(
                [pixels = std::move(pixels), width,
                 height](const Rml::CallbackTextureInterface& out) {
                    return out.GenerateTexture(pixels, {width, height});
                });
            for (std::size_t i = first; i < end; ++i)
                pending[i].image->texture = texture;
            first = end;
        }
    }

    Glyph& glyph(Face& face, UINT16 index, int quarter) {
        const auto key = std::pair{index, quarter};
        if (auto found = face.glyphs.find(key); found != face.glyphs.end())
            return found->second;
        const CpuTimer timer(cpu_profile, cpu_sample.glyphs, cpu_sample.glyph_ms);
        FLOAT advance = 0;
        const DWRITE_GLYPH_OFFSET offset{};
        const DWRITE_GLYPH_RUN run{face.source->face.Get(),
                                   static_cast<float>(face.metrics.size),
                                   1,
                                   &index,
                                   &advance,
                                   &offset,
                                   FALSE,
                                   0};
        const DWRITE_MATRIX transform{1, 0, 0, 1, quarter * .25f, 0};
        ComPtr<IDWriteGlyphRunAnalysis> analysis;
        check(factory->CreateGlyphRunAnalysis(&run, 1.f, &transform, face.rendering,
                                              DWRITE_MEASURING_MODE_NATURAL, 0, 0, &analysis),
              "glyph rasterization");
        RECT rect{};
        check(analysis->GetAlphaTextureBounds(DWRITE_TEXTURE_CLEARTYPE_3x1, &rect), "glyph bounds");
        const int width = rect.right - rect.left, height = rect.bottom - rect.top;
        Glyph value{{static_cast<float>(rect.left), static_cast<float>(rect.top)},
                    {static_cast<float>(width), static_cast<float>(height)},
                    {},
                    {}};
        if (width && height) {
            std::vector<std::uint8_t> mask(static_cast<std::size_t>(width) * height * 3);
            check(analysis->CreateAlphaTexture(DWRITE_TEXTURE_CLEARTYPE_3x1, &rect, mask.data(),
                                               static_cast<UINT32>(mask.size())),
                  "glyph coverage");
            value.coverage.resize(static_cast<std::size_t>(width) * height);
            for (std::size_t p = 0; p < mask.size() / 3; ++p) {
                value.coverage[p] = static_cast<std::uint8_t>(
                    (static_cast<unsigned>(mask[p * 3]) + mask[p * 3 + 1] + mask[p * 3 + 2]) / 3);
            }
        }
        return face.glyphs.emplace(key, std::move(value)).first->second;
    }
    static bool is_ascii(Rml::StringView text) noexcept {
        const char* const bytes = text.begin();
        const std::size_t len = text.size();
        for (std::size_t i = 0; i < len; ++i) {
            if (static_cast<unsigned char>(bytes[i]) >= 0x80)
                return false;
        }
        return true;
    }
    bool indices(Face& face, Rml::StringView text, std::vector<UINT16>& output) const {
        const CpuTimer timer(cpu_profile, cpu_sample.mapping, cpu_sample.mapping_ms);
        const char* const bytes = text.begin();
        const std::size_t len = text.size();
        if (is_ascii(text)) {
            output.resize(len);
            if (len == 0)
                return true;
            SourceFace& source = *face.source;
            if (!source.ascii_glyphs_cached) {
                std::array<UINT32, 128> ascii_points{};
                for (UINT32 cp = 0; cp < 128; ++cp)
                    ascii_points[cp] = cp;
                check(source.face->GetGlyphIndices(ascii_points.data(), 128,
                                                   source.ascii_glyphs.data()),
                      "glyph mapping");
                source.ascii_glyphs_cached = true;
            }
            bool all_mapped = true;
            for (std::size_t i = 0; i < len; ++i) {
                const auto cp = static_cast<unsigned char>(bytes[i]);
                const UINT16 glyph = source.ascii_glyphs[cp];
                output[i] = glyph;
                if (cp >= 32 && glyph == 0)
                    all_mapped = false;
            }
            return all_mapped;
        }
        auto& points = shape_scratch.points;
        points.clear();
        for (auto it = Rml::StringIteratorU8(text); it; ++it)
            points.push_back(static_cast<UINT32>(*it));
        output.resize(points.size());
        if (points.empty())
            return true;
        check(face.source->face->GetGlyphIndices(points.data(), static_cast<UINT32>(points.size()),
                                                 output.data()),
              "glyph mapping");
        for (std::size_t i = 0; i < points.size(); ++i)
            if (points[i] >= 32 && output[i] == 0)
                return false;
        return true;
    }
    struct CoverageSpan {
        Rml::StringView text;
        Rml::FontFaceHandle selected;
    };
    static bool continues_cluster(UINT32 point, UINT32 previous, WORD type) {
        if (point == 0x200d || previous == 0x200d || (point >= 0xfe00 && point <= 0xfe0f) ||
            (point >= 0xe0100 && point <= 0xe01ef) || (point >= 0x1f3fb && point <= 0x1f3ff))
            return true;
        return (type & (C3_NONSPACING | C3_DIACRITIC | C3_VOWELMARK)) != 0;
    }
    // Only used after a coverage miss. Keep combining sequences together, then
    // coalesce adjacent clusters using the same renderer so ordinary text keeps
    // its shaping, weight and rasterization around missing characters.
    std::vector<CoverageSpan> coverage_spans(Rml::FontFaceHandle primary, Rml::StringView text,
                                             const std::vector<UINT16>& mapped) {
        std::vector<CoverageSpan> spans;
        const auto wide = utf8_to_wide(std::string_view(text.begin(), text.size()));
        if (!wide)
            throw std::runtime_error("DirectWrite text is not UTF-8.");
        std::vector<WORD> types(wide->size());
        if (!wide->empty() &&
            !GetStringTypeW(CT_CTYPE3, wide->data(), static_cast<int>(wide->size()), types.data()))
            throw std::runtime_error("DirectWrite text classification failed.");
        const char* cluster = text.begin();
        bool supported = true;
        UINT32 previous = 0;
        std::size_t index = 0, wide_index = 0, regional_count = 0;
        const auto append = [&](const char* end) {
            if (cluster == end)
                return;
            Rml::FontFaceHandle selected = supported ? primary : nullptr;
            if (!selected) {
                std::vector<UINT16> glyphs;
                const auto& chain = selection(primary).chain;
                for (std::size_t i = 1; i < chain.size(); ++i) {
                    const auto& candidate = chain[i];
                    auto& face = *selection(candidate).primary;
                    if (face.source && indices(face, Rml::StringView(cluster, end), glyphs)) {
                        selected = candidate;
                        break;
                    }
                }
            }
            if (!spans.empty() && spans.back().selected == selected)
                spans.back().text = Rml::StringView(spans.back().text.begin(), end);
            else
                spans.push_back({Rml::StringView(cluster, end), selected});
        };
        for (auto it = Rml::StringIteratorU8(text); it; ++it, ++index) {
            const auto point = static_cast<UINT32>(*it);
            const bool regional = point >= 0x1f1e6 && point <= 0x1f1ff;
            const bool joined = continues_cluster(point, previous, types[wide_index]) ||
                                (regional && regional_count % 2 == 1);
            wide_index += point > 0xffff ? 2 : 1;
            if (it.get() != cluster && !joined) {
                append(it.get());
                cluster = it.get();
                supported = true;
            }
            supported = supported && (point < 32 || mapped[index] != 0);
            regional_count = regional ? regional_count + 1 : 0;
            previous = point;
        }
        append(text.end());
        return spans;
    }
    float shape(Face& face, Rml::StringView text, const Rml::TextShapingContext& context,
                std::vector<UINT16>& glyphs, std::vector<Rml::Vector2f>& positions) const {
        const CpuTimer timer(cpu_profile, cpu_sample.shapes, cpu_sample.shape_ms);
        auto& wide = shape_scratch.wide;
        wide.clear();
        const char* const bytes = text.begin();
        const std::size_t len = text.size();
        if (is_ascii(text)) {
            wide.reserve(len);
            for (std::size_t i = 0; i < len; ++i) {
                const auto ch = static_cast<unsigned char>(bytes[i]);
                if (ch >= 32)
                    wide.push_back(static_cast<wchar_t>(ch));
            }
        } else {
            auto converted = utf8_to_wide(std::string_view(text.begin(), text.size()));
            if (!converted)
                throw std::runtime_error("DirectWrite text is not UTF-8.");
            wide.reserve(converted->size());
            for (const wchar_t c : *converted) {
                if (c >= 32)
                    wide.push_back(c);
            }
        }
        glyphs.clear();
        positions.clear();
        if (wide.empty())
            return 0;
        const wchar_t* locale_ptr = L"en-us";
        if (!context.language.empty()) {
            if (auto locale = utf8_to_wide(context.language); locale && !locale->empty()) {
                shape_scratch.locale = std::move(*locale);
                locale_ptr = shape_scratch.locale.c_str();
            }
        }
        ScriptAnalysis analysis(wide, locale_ptr,
                                context.text_direction == Rml::Style::Direction::Rtl
                                    ? DWRITE_READING_DIRECTION_RIGHT_TO_LEFT
                                    : DWRITE_READING_DIRECTION_LEFT_TO_RIGHT,
                                shape_scratch.scripts, shape_scratch.levels);
        const auto count = static_cast<UINT32>(wide.size());
        check(analyzer->AnalyzeScript(&analysis, 0, count, &analysis), "script analysis");
        check(analyzer->AnalyzeBidi(&analysis, 0, count, &analysis), "direction analysis");
        float width = 0;
        for (UINT32 start = 0; start < count;) {
            UINT32 end = start + 1;
            while (end < count && analysis.scripts[end].script == analysis.scripts[start].script &&
                   analysis.levels[end] == analysis.levels[start])
                ++end;
            const UINT32 length = end - start, capacity = length * 3 / 2 + 16;
            const bool rtl = (analysis.levels[start] & 1) != 0;
            shape_scratch.clusters.resize(length);
            shape_scratch.mapped.resize(capacity);
            shape_scratch.text_properties.resize(length);
            shape_scratch.glyph_properties.resize(capacity);
            DWRITE_FONT_FEATURE kern{DWRITE_FONT_FEATURE_TAG_KERNING,
                                     context.font_kerning == Rml::Style::FontKerning::None ? 0u
                                                                                           : 1u};
            const DWRITE_TYPOGRAPHIC_FEATURES features{&kern, 1};
            const DWRITE_TYPOGRAPHIC_FEATURES* feature_pointer = &features;
            UINT32 actual = 0;
            check(analyzer->GetGlyphs(
                      wide.data() + start, length, face.source->face.Get(), FALSE, rtl,
                      &analysis.scripts[start], analysis.locale, nullptr, &feature_pointer, &length,
                      1, capacity, shape_scratch.clusters.data(),
                      shape_scratch.text_properties.data(), shape_scratch.mapped.data(),
                      shape_scratch.glyph_properties.data(), &actual),
                  "OpenType glyph mapping");
            shape_scratch.advances.resize(actual);
            shape_scratch.offsets.resize(actual);
            check(analyzer->GetGlyphPlacements(
                      wide.data() + start, shape_scratch.clusters.data(),
                      shape_scratch.text_properties.data(), length, shape_scratch.mapped.data(),
                      shape_scratch.glyph_properties.data(), actual, face.source->face.Get(),
                      static_cast<float>(face.metrics.size), FALSE, rtl, &analysis.scripts[start],
                      analysis.locale, &feature_pointer, &length, 1, shape_scratch.advances.data(),
                      shape_scratch.offsets.data()),
                  "OpenType glyph placement");
            for (UINT32 ordered = 0; ordered < actual; ++ordered) {
                const UINT32 i = rtl ? actual - ordered - 1 : ordered;
                glyphs.push_back(shape_scratch.mapped[i]);
                positions.push_back({width + shape_scratch.offsets[i].advanceOffset,
                                     -shape_scratch.offsets[i].ascenderOffset});
                width += shape_scratch.advances[i] + context.letter_spacing;
            }
            start = end;
        }
        return width;
    }

    const ShapedRun* find_shaped_run(Face& face, Rml::StringView text,
                                     const Rml::TextShapingContext& context) {
        // Face fixes the immutable font source, style, weight and size. The
        // borrowed lookup key avoids string allocation on a positive hit.
        const ShapeKeyView key{std::string_view(text.begin(), text.size()),
                               std::string_view(context.language), context.text_direction,
                               context.font_kerning,
                               std::bit_cast<std::uint32_t>(context.letter_spacing)};
        if (auto found = face.shapes.find(key); found != face.shapes.end()) {
            if (found->second.lru != face.shape_lru.begin())
                face.shape_lru.splice(face.shape_lru.begin(), face.shape_lru, found->second.lru);
            if (cpu_profile)
                ++cpu_sample.cache_hits;
            return &found->second.run;
        }
        return nullptr;
    }

    const ShapedRun* shape_and_cache_run(Face& face, Rml::StringView text,
                                         const Rml::TextShapingContext& context,
                                         ShapedRun& scratch) {
        // Missing glyphs remain owned by the fallback engine rather than the
        // per-face shaping cache: a later font registration can change them.
        if (!indices(face, text, scratch.glyphs))
            return nullptr;
        scratch.width = shape(face, text, context, scratch.glyphs, scratch.positions);
        const std::size_t max_entries = shape_cache_max_entries;
        const std::size_t max_bytes = shape_cache_max_bytes;
        const auto vector_bytes = scratch.glyphs.capacity() * sizeof(UINT16) +
                                  scratch.positions.capacity() * sizeof(Rml::Vector2f);
        if (text.size() + context.language.size() + vector_bytes > max_bytes) {
            if (cpu_profile)
                ++cpu_sample.cache_oversized;
            return &scratch;
        }
        ShapeKey owned{std::string(text.begin(), text.size()), context.language,
                       context.text_direction, context.font_kerning,
                       std::bit_cast<std::uint32_t>(context.letter_spacing)};
        const auto bytes =
            std::get<0>(owned).capacity() + std::get<1>(owned).capacity() + vector_bytes;
        if (bytes > max_bytes) {
            if (cpu_profile)
                ++cpu_sample.cache_oversized;
            return &scratch;
        }
        while (!face.shape_lru.empty() &&
               (face.shapes.size() >= max_entries || face.shape_bytes + bytes > max_bytes)) {
            const auto oldest = face.shape_lru.back();
            face.shape_lru.pop_back();
            face.shape_bytes -= oldest->second.bytes;
            face.shapes.erase(oldest);
            if (cpu_profile)
                ++cpu_sample.cache_evictions;
        }
        auto inserted =
            face.shapes.emplace(std::move(owned), CachedRun{std::move(scratch), bytes, {}}).first;
        face.shape_lru.push_front(inserted);
        inserted->second.lru = face.shape_lru.begin();
        face.shape_bytes += bytes;
        return &inserted->second.run;
    }

    const ShapedRun* shaped_run(Face& face, Rml::StringView text,
                                const Rml::TextShapingContext& context, ShapedRun& scratch) {
        if (const auto* cached = find_shaped_run(face, text, context))
            return cached;
        return shape_and_cache_run(face, text, context, scratch);
    }

public:
    explicit Win32UiFontEngine(Rml::FontEngineInterface& fallback) : fallback(fallback) {
        check(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory),
                                  reinterpret_cast<IUnknown**>(factory.GetAddressOf())),
              "factory initialization");
        check(factory->CreateTextAnalyzer(&analyzer), "text analyzer initialization");
        // The three subpixel samples become one alpha mask. Use the system's
        // grayscale contrast, not the contrast for a ClearType display.
        ComPtr<IDWriteRenderingParams> parameters;
        check(factory->CreateRenderingParams(&parameters), "font rendering parameters");
        ComPtr<IDWriteRenderingParams1> grayscale;
        check(parameters.As(&grayscale), "grayscale rendering parameters");
        const float contrast = grayscale->GetGrayscaleEnhancedContrast();
        for (unsigned bucket = 0; bucket < coverage_tables.size(); ++bucket)
            coverage_tables[bucket] = make_coverage_table(bucket << 5, contrast);
    }
    void set_fallback_loader(std::function<void()> loader) {
        on_fallback_needed = std::move(loader);
    }
    void Shutdown() override {
        on_fallback_needed = {};
        ReleaseFontResources();
        sources.clear();
        fallback.Shutdown();
        // FreeType's faces read the views until the fallback engine releases them.
        font_files.clear();
    }
    bool LoadFontFace(const Rml::String& path, int index, bool is_fallback,
                      Rml::Style::FontWeight weight) override {
        const bool loaded = fallback.LoadFontFace(path, index, is_fallback, weight);
        if (loaded)
            fallback_widths.clear();
        return loaded;
    }
    bool LoadFontFace(Rml::Span<const Rml::byte> data, int index, const Rml::String& family,
                      Rml::Style::FontStyle style, Rml::Style::FontWeight weight,
                      bool is_fallback) override {
        const bool loaded = fallback.LoadFontFace(data, index, family, style, weight, is_fallback);
        if (loaded)
            fallback_widths.clear();
        return loaded;
    }
    bool LoadFontFace(const Rml::String& path, int index, const Rml::String& family,
                      Rml::Style::FontStyle style, Rml::Style::FontWeight weight,
                      bool is_fallback) override {
        const auto wide = utf8_to_wide(path);
        // A file that cannot be mapped loads through RmlUi's file interface, which reports it.
        const auto bytes = wide ? font_file(*wide) : Rml::Span<const Rml::byte>{};
        if (!(bytes.empty()
                  ? fallback.LoadFontFace(path, index, family, style, weight, is_fallback)
                  : fallback.LoadFontFace(bytes, index, family, style, weight, is_fallback)))
            return false;
        if (!wide)
            throw std::runtime_error("DirectWrite font path is not UTF-8.");
        ComPtr<IDWriteFontFile> file;
        check(factory->CreateFontFileReference(wide->c_str(), nullptr, &file),
              "font file reference");
        BOOL supported;
        DWRITE_FONT_FILE_TYPE file_type;
        DWRITE_FONT_FACE_TYPE face_type;
        UINT32 count;
        check(file->Analyze(&supported, &file_type, &face_type, &count), "font file analysis");
        if (!supported || index < 0 || static_cast<UINT32>(index) >= count)
            throw std::runtime_error("DirectWrite cannot represent the registered font face.");
        auto source = std::make_unique<SourceFace>();
        source->family = lower(family);
        source->style = style;
        source->weight = weight;
        auto* raw = file.Get();
        check(factory->CreateFontFace(face_type, 1, &raw, static_cast<UINT32>(index),
                                      DWRITE_FONT_SIMULATIONS_NONE, &source->face),
              "font face creation");
        if (static_cast<int>(weight) >= 600) {
            Table os2(source->face.Get(), DWRITE_MAKE_OPENTYPE_TAG('O', 'S', '/', '2'));
            if (os2.length >= 6 && os2.u16(4) < 600)
                check(factory->CreateFontFace(face_type, 1, &raw, static_cast<UINT32>(index),
                                              DWRITE_FONT_SIMULATIONS_BOLD,
                                              &source->text_metric_face),
                      "simulated text field font");
        }
        ComPtr<IDWriteFontFace2> color;
        source->color = SUCCEEDED(source->face.As(&color)) && color->IsColorFont();
        sources.push_back(std::move(source));
        fallback_widths.clear();
        return true;
    }
    Rml::FontFaceHandle GetFontFaceHandle(const Rml::String& family, Rml::Style::FontStyle style,
                                          Rml::Style::FontWeight weight, float size) override {
        if (!std::isfinite(size) || size <= 0.f || size > 16384.f)
            return {};
        const auto handle = fallback.GetFontFaceHandle(family, style, weight, size);
        if (!handle)
            return {};
        return faces.Get({handle.get()}, [&]() {
            auto choice = std::make_shared<Selection>();
            choice->id = ++selection_ids;
            auto& result = choice->primary;
            result = std::make_shared<Face>();
            result->fallback_handle = handle;
            result->metrics = fallback.GetFontMetrics(handle);
            SourceFace* source = nullptr;
            for (auto& candidate : sources)
                if (candidate->family == lower(family) && candidate->style == style &&
                    (!source ||
                     std::abs(static_cast<int>(candidate->weight) - static_cast<int>(weight)) <
                         std::abs(static_cast<int>(source->weight) - static_cast<int>(weight))))
                    source = candidate.get();
            if (!source || source->color)
                return choice;
            result->source = source;
            DWRITE_FONT_METRICS original{};
            source->face->GetMetrics(&original);
            const float scale = size / original.designUnitsPerEm;
            auto& metrics = result->metrics;
            metrics.ascent = std::round(original.ascent * scale);
            metrics.descent = std::round(original.descent * scale);
            metrics.line_spacing =
                metrics.ascent + metrics.descent + std::round(original.lineGap * scale);
            metrics.x_height = original.xHeight * scale;
            result->rendering = rendering_mode(source->face.Get(), size);
            return choice;
        });
    }
    Rml::FontFaceHandle resolve_cascade(const std::vector<Rml::FontFaceHandle>& chain) override {
        const auto& first = selection(chain.front()).primary;
        if (!first->source)
            return chain.front();
        std::vector<const void*> key;
        key.reserve(chain.size());
        for (const auto& handle : chain)
            key.push_back(handle.get());
        return faces.Get(key, [&]() {
            auto choice = std::make_shared<Selection>();
            choice->id = ++selection_ids;
            choice->primary = first;
            choice->chain = chain;
            return choice;
        });
    }
    Rml::FontEffectsHandle PrepareFontEffects(Rml::FontFaceHandle handle,
                                              const Rml::FontEffectList& effects) override {
        auto& face = *selection(handle).primary;
        const auto result = fallback.PrepareFontEffects(face.fallback_handle, effects);
        face.effects.insert_or_assign(result, effects);
        return result;
    }
    // A normal single-line editor centers the full line, including fallback
    // faces, inside the primary font's line box. Layout and selection stay put.
    float text_baseline_adjustment(const Rml::FontFaceHandle& handle,
                                   Rml::StringView text) override {
        if (!handle || text.empty() || selection(handle).chain.empty())
            return 0.f;
        auto& face = *selection(handle).primary;
        std::vector<UINT16> mapped;
        if (!face.source || indices(face, text, mapped))
            return 0.f;
        const auto baseline = [](const Rml::FontMetrics& m) {
            return m.ascent + std::floor(.5f * (m.line_spacing - m.ascent - m.descent));
        };
        const float initial = baseline(face.metrics);
        float above = initial, below = face.metrics.line_spacing - initial;
        for (const auto& span : coverage_spans(handle, text, mapped)) {
            if (!span.selected)
                continue;
            const auto& metrics = GetFontMetrics(span.selected);
            const float ascent = baseline(metrics);
            above = std::max(above, ascent);
            below = std::max(below, metrics.line_spacing - ascent);
        }
        return above - initial - std::floor(.5f * (above + below - face.metrics.line_spacing));
    }

    // Chromium 152: TextFieldIntrinsicInlineSize (layout_box.cc), layout_text_control.cc
    // and SimpleFontData's Windows metrics. See native/notices/Chromium.txt.
    // The column advance excludes letter spacing. Reserve one wider glyph,
    // then ceil the content width in layout pixels, before adding box edges.
    std::optional<float> text_input_width(const Rml::FontFaceHandle& handle, int columns,
                                          float density) const override {
        if (!handle)
            return std::nullopt;
        const auto& face = *selection(handle).primary;
        if (!face.source)
            return std::nullopt;
        ComPtr<IDWriteFontFace1> font;
        const auto& metric_face =
            face.source->text_metric_face ? face.source->text_metric_face : face.source->face;
        check(metric_face.As(&font), "text field font metrics");
        DWRITE_FONT_METRICS1 metrics{};
        font->GetMetrics(&metrics);
        const UINT32 characters[] = {'x', '0'};
        UINT16 indices[2]{};
        DWRITE_GLYPH_METRICS glyphs[2]{};
        check(font->GetGlyphIndices(characters, 2, indices), "text field glyph mapping");
        check(font->GetDesignGlyphMetrics(indices, 2, glyphs), "text field advances");
        // The font cache keys layout sizes in hundredths of a CSS pixel.
        const float size = std::floor(face.metrics.size / density * 100.f) / 100.f;
        const float scale = size / metrics.designUnitsPerEm;
        const float average = (indices[0] ? glyphs[0].advanceWidth : metrics.xHeight) * scale;
        const float zero = glyphs[1].advanceWidth * scale;
        if (indices[1] && average > 1.7f * zero)
            return std::ceil(columns * zero) * density;
        const float advance = std::max(average, std::round(average));
        const float maximum = std::round((metrics.glyphBoxRight - metrics.glyphBoxLeft) * scale);
        return std::ceil(columns * advance + std::max(0.f, maximum - advance)) * density;
    }

    const Rml::FontMetrics& GetFontMetrics(Rml::FontFaceHandle handle) override {
        return selection(handle).primary->metrics;
    }
    float GetStringWidth(Rml::FontFaceHandle handle, Rml::StringView text,
                         const Rml::TextShapingContext& context, Rml::Character prior) override {
        const CpuTimer timer(cpu_profile, cpu_sample.widths, cpu_sample.width_ms);
        const auto& choice = selection(handle);
        auto& face = *choice.primary;
        if (face.source && prior != Rml::Character::Null) {
            char prefix_buf[8];
            std::size_t prefix_len = 0;
            const auto cp = static_cast<std::uint32_t>(prior);
            if (cp < 0x80u) {
                prefix_buf[0] = static_cast<char>(cp);
                prefix_len = 1;
            } else {
                const auto prefix = Rml::StringUtilities::ToUTF8(prior);
                prefix_len = (std::min)(prefix.size(), sizeof(prefix_buf));
                std::memcpy(prefix_buf, prefix.data(), prefix_len);
            }
            const Rml::StringView prefix_view(prefix_buf, prefix_buf + prefix_len);
            char stack_joined[256];
            if (prefix_len + text.size() <= sizeof(stack_joined)) {
                const WidthKeyView key{choice.id,
                                       prior,
                                       context.text_direction,
                                       context.font_kerning,
                                       std::bit_cast<std::uint32_t>(context.letter_spacing),
                                       std::string_view(text.begin(), text.size()),
                                       std::string_view(context.language)};
                if (const auto found = prior_widths.find(key); found != prior_widths.end())
                    return found->second;
                if (const auto found = fallback_widths.find(key); found != fallback_widths.end()) {
                    ++unshaped_widths;
                    if (cpu_profile)
                        ++cpu_sample.cache_hits;
                    return found->second;
                }
                std::memcpy(stack_joined, prefix_buf, prefix_len);
                if (!text.empty())
                    std::memcpy(stack_joined + prefix_len, text.begin(), text.size());
                const Rml::StringView joined_view(stack_joined,
                                                  stack_joined + prefix_len + text.size());
                const std::uint64_t unshaped = unshaped_widths;
                const float width = std::max(
                    0.f, GetStringWidth(handle, joined_view, context, Rml::Character::Null) -
                             GetStringWidth(handle, prefix_view, context, Rml::Character::Null));
                cache_width(unshaped == unshaped_widths ? prior_widths : fallback_widths, key,
                            width);
                return width;
            }
            Rml::String joined;
            joined.reserve(prefix_len + text.size());
            joined.append(prefix_buf, prefix_len);
            joined.append(text.begin(), text.size());
            return std::max(0.f,
                            GetStringWidth(handle, joined, context, Rml::Character::Null) -
                                GetStringWidth(handle, prefix_view, context, Rml::Character::Null));
        }
        if (face.source) {
            if (const auto* cached = find_shaped_run(face, text, context))
                return std::max(cached->width, 0.f);
        }
        const WidthKeyView fallback_key{choice.id,
                                        prior,
                                        context.text_direction,
                                        context.font_kerning,
                                        std::bit_cast<std::uint32_t>(context.letter_spacing),
                                        std::string_view(text.begin(), text.size()),
                                        std::string_view(context.language)};
        if (const auto found = fallback_widths.find(fallback_key); found != fallback_widths.end()) {
            ++unshaped_widths;
            if (cpu_profile)
                ++cpu_sample.cache_hits;
            return found->second;
        }
        ShapedRun scratch;
        if (face.source) {
            if (const auto* run = shape_and_cache_run(face, text, context, scratch))
                return std::max(run->width, 0.f);
        }
        ++unshaped_widths;
        float width = 0;
        if (!face.source) {
            ensure_fallbacks();
            if (cpu_profile)
                ++cpu_sample.width_fallback;
            width = fallback.GetStringWidth(face.fallback_handle, text, context, prior);
        } else {
            for (const auto& span : coverage_spans(handle, text, scratch.glyphs)) {
                if (span.selected)
                    width +=
                        GetStringWidth(span.selected, span.text, context, Rml::Character::Null);
                else {
                    ensure_fallbacks();
                    if (cpu_profile)
                        ++cpu_sample.width_fallback;
                    width += fallback.GetStringWidth(face.fallback_handle, span.text, context,
                                                     Rml::Character::Null);
                }
            }
        }
        cache_width(fallback_widths, fallback_key, width);
        return width;
    }
    float GenerateString(Rml::RenderManager& manager, Rml::FontFaceHandle handle,
                         Rml::FontEffectsHandle effects, Rml::StringView text,
                         Rml::Vector2f position, Rml::ColourbPremultiplied color, float opacity,
                         const Rml::TextShapingContext& context,
                         Rml::TexturedMeshList& meshes) override {
        const CpuTimer timer(cpu_profile, cpu_sample.generated, cpu_sample.generate_ms);
        auto& face = *selection(handle).primary;
        const auto generate_fallback = [&](Rml::StringView span, Rml::Vector2f offset) {
            ensure_fallbacks();
            if (cpu_profile)
                ++cpu_sample.generate_fallback;
            Rml::TexturedMeshList retained;
            const float width =
                fallback.GenerateString(manager, face.fallback_handle, effects, span, offset, color,
                                        opacity, context, retained);
            for (auto& mesh : retained)
                meshes.push_back(std::move(mesh));
            return width;
        };
        if (!face.source)
            return generate_fallback(text, position);
        ShapedRun scratch;
        const auto* run = shaped_run(face, text, context, scratch);
        if (!run) {
            float width = 0;
            for (const auto& span : coverage_spans(handle, text, scratch.glyphs)) {
                const auto layer = effects && span.selected && span.selected != handle
                                       ? PrepareFontEffects(span.selected, face.effects.at(effects))
                                       : effects;
                const float advance =
                    span.selected ? GenerateString(manager, span.selected, layer, span.text,
                                                   position, color, opacity, context, meshes)
                                  : generate_fallback(span.text, position);
                width += advance;
                position.x += advance;
            }
            return width;
        }
        struct Placement {
            Glyph* glyph;
            Rml::Vector2f origin;
            std::size_t group;
        };
        std::map<Glyph*, std::size_t> groups;
        std::vector<Placement> placements;
        placements.reserve(run->glyphs.size());
        std::vector<Glyph*> distinct;
        for (std::size_t i = 0; i < run->glyphs.size(); ++i) {
            const float x = position.x + run->positions[i].x;
            const int packed = static_cast<int>(std::floor(x * 4 + .5f)),
                      whole = static_cast<int>(std::floor(packed / 4.f)),
                      quarter = packed - whole * 4;
            auto& raster = glyph(face, run->glyphs[i], quarter);
            if (raster.coverage.empty())
                continue;
            const auto [group, first] = groups.try_emplace(&raster, groups.size());
            if (first)
                distinct.push_back(&raster);
            const auto origin = Rml::Vector2f(static_cast<float>(whole),
                                              std::round(position.y + run->positions[i].y)) +
                                raster.origin;
            placements.push_back({&raster, origin, group->second});
        }
        const unsigned green =
            color.alpha ? static_cast<unsigned>(color.green) * 255 / color.alpha : 0;
        const unsigned foreground = green >> 5;
        std::vector<PendingGlyph> pending;
        const auto prepare = [&](unsigned bucket) {
            pending.clear();
            for (auto* glyph : distinct)
                if (auto [it, fresh] = glyph->textures.try_emplace(bucket); fresh)
                    pending.push_back({glyph, &it->second, Rml::Vector2i(glyph->dimensions)});
            pack_glyphs(pending, bucket);
        };
        prepare(foreground);
        std::vector<const UiFontEffectRaster*> effect_glyphs;
        const auto draw_layer = [&](const Rml::FontEffect* effect) {
            const unsigned bucket =
                effect && !effect->HasUniqueTexture() ? effect->GetColour().green >> 5 : foreground;
            if (bucket != foreground)
                prepare(bucket);
            if (effect) {
                pending.clear();
                effect_glyphs.clear();
                for (auto* glyph : distinct) {
                    const auto key = std::pair{glyph, effect->GetFingerprint()};
                    auto found = face.effect_rasters.find(key);
                    if (found == face.effect_rasters.end()) {
                        auto value = ui_font_effect_metrics(glyph->font_glyph(), *effect);
                        if (!value) {
                            effect_glyphs.push_back(nullptr);
                            continue;
                        }
                        found = face.effect_rasters.emplace(key, std::move(*value)).first;
                        if (effect->HasUniqueTexture())
                            pending.push_back(
                                {glyph, &found->second.image, found->second.dimensions});
                    }
                    effect_glyphs.push_back(&found->second);
                }
                pack_glyphs(pending, bucket, effect);
            }
            const auto start = meshes.size();
            for (const auto& [glyph_ptr, origin, group] : placements) {
                auto& raster = *glyph_ptr;
                const auto& packed = raster.textures.at(bucket);
                if (effect) {
                    if (effect_glyphs[group])
                        ui_font_effect_mesh(manager, *effect_glyphs[group], *packed.texture, origin,
                                            *effect, opacity, meshes, packed.uv0, packed.uv1);
                    continue;
                }
                if (start + group == meshes.size()) {
                    meshes.emplace_back();
                    meshes.back().texture = packed.texture->GetTexture(manager);
                }
                Rml::MeshUtilities::GenerateQuad(meshes[start + group].mesh, origin,
                                                 raster.dimensions, color, packed.uv0, packed.uv1);
            }
        };
        const auto draw_effects = [&](Rml::FontEffect::Layer layer) {
            if (effects)
                for (const auto& effect : face.effects.at(effects))
                    if (effect->GetLayer() == layer)
                        draw_layer(effect.get());
        };
        draw_effects(Rml::FontEffect::Layer::Back);
        draw_layer(nullptr);
        draw_effects(Rml::FontEffect::Layer::Front);
        return std::max(run->width, 0.f);
    }
    int GetVersion(Rml::FontFaceHandle handle) override {
        return fallback.GetVersion(selection(handle).primary->fallback_handle);
    }
    void ReleaseFontResources() override {
        prior_widths.clear();
        fallback_widths.clear();
        faces.Clear([](Selection& choice) {
            if (!choice.chain.empty())
                return;
            auto& face = *choice.primary;
            face.effect_rasters.clear();
            face.effects.clear();
            face.glyphs.clear();
            face.shape_lru.clear();
            face.shapes.clear();
            face.shape_bytes = 0;
        });
        fallback.ReleaseFontResources();
    }

private:
    void ensure_fallbacks() {
        if (!on_fallback_needed)
            return;
        auto loader = std::exchange(on_fallback_needed, {});
        loader();
        fallback_widths.clear();
    }
    Rml::FontEngineInterface& fallback;
    std::function<void()> on_fallback_needed;
    ComPtr<IDWriteFactory> factory;
    ComPtr<IDWriteTextAnalyzer> analyzer;
    std::array<std::array<std::uint8_t, 256>, 8> coverage_tables{};
    std::vector<std::unique_ptr<SourceFace>> sources;
    std::map<std::wstring, FontFile> font_files;
    Rml::FontFaceCache<std::vector<const void*>, Selection> faces;
};
} // namespace bbl::pal
#endif
