#pragma once

#include <bblite/pal_system_fonts.hpp>
#include <RmlUi/Core/FontEngineInterface.h>
#include <RmlUi/Core/Log.h>
#include <RmlUi/Core/StringUtilities.h>
#include <algorithm>
#include <array>
#include <bit>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {

// Renderers capable of testing glyph coverage opt into ordered CSS fallback.
class UiFontCascade {
public:
    virtual ~UiFontCascade() = default;
    virtual std::optional<float> text_input_width(const Rml::FontFaceHandle&, int, float) const {
        return std::nullopt;
    }
    virtual float text_baseline_adjustment(const Rml::FontFaceHandle&, Rml::StringView) {
        return 0.f;
    }
    virtual Rml::FontFaceHandle resolve_cascade(const std::vector<Rml::FontFaceHandle>& chain) = 0;
};

/** Resolve CSS family lists and load installed faces before delegating shaping. */
class SystemUiFontEngine final : public Rml::FontEngineInterface {
    using FaceKey = std::tuple<std::string, Rml::Style::FontStyle, Rml::Style::FontWeight>;
    Rml::FontEngineInterface& renderer_;
    UiFontCascade* cascade_;
    std::string default_family_;
    std::map<FaceKey, Rml::Style::FontWeight> processed_;
    std::map<std::string, std::vector<std::string>> families_;
    std::set<std::string> reported_;
    std::function<void()> load_fallbacks_;
    std::set<std::string> deferred_fallback_families_;
    bool time_loads_ = false;
    int load_depth_ = 0;
    double load_ms_ = 0;
    /** Times a face resolution or load, the outermost of nested ones, once `time_loads` asks. */
    class LoadScope {
        SystemUiFontEngine& fonts_;
        const bool timed_;
        const bool outermost_;
        std::chrono::steady_clock::time_point started_{};

    public:
        explicit LoadScope(SystemUiFontEngine& fonts)
            : fonts_(fonts), timed_(fonts.time_loads_),
              outermost_(timed_ && fonts.load_depth_++ == 0) {
            if (outermost_)
                started_ = std::chrono::steady_clock::now();
        }
        LoadScope(const LoadScope&) = delete;
        LoadScope& operator=(const LoadScope&) = delete;
        ~LoadScope() {
            if (!timed_)
                return;
            --fonts_.load_depth_;
            if (outermost_)
                fonts_.load_ms_ += std::chrono::duration<double, std::milli>(
                                       std::chrono::steady_clock::now() - started_)
                                       .count();
        }
    };

public:
    /** A loaded face's file, so SVG text can draw and measure the face this engine resolved. */
    struct FaceSource {
        std::string path;
        int index = 0;
    };

private:
    std::map<FaceKey, FaceSource> sources_;
    struct HandleKey {
        std::string family;
        Rml::Style::FontStyle style = Rml::Style::FontStyle::Normal;
        Rml::Style::FontWeight weight = Rml::Style::FontWeight::Normal;
        std::uint32_t size_bits = 0;
        bool operator==(const HandleKey&) const = default;
    };
    struct HandleKeyView {
        std::string_view family;
        Rml::Style::FontStyle style;
        Rml::Style::FontWeight weight;
        std::uint32_t size_bits;
    };
    struct HandleKeyHash {
        using is_transparent = void;
        static std::size_t mix(std::string_view family, Rml::Style::FontStyle style,
                               Rml::Style::FontWeight weight, std::uint32_t size_bits) noexcept {
            std::size_t h = std::hash<std::string_view>{}(family);
            const auto combine = [&h](std::size_t v) noexcept {
                h ^= v + 0x9e3779b97f4a7c15ULL + (h << 6) + (h >> 2);
            };
            combine(static_cast<std::size_t>(style));
            combine(static_cast<std::size_t>(weight));
            combine(static_cast<std::size_t>(size_bits));
            return h;
        }
        std::size_t operator()(const HandleKey& k) const noexcept {
            return mix(k.family, k.style, k.weight, k.size_bits);
        }
        std::size_t operator()(const HandleKeyView& k) const noexcept {
            return mix(k.family, k.style, k.weight, k.size_bits);
        }
    };
    struct HandleKeyEq {
        using is_transparent = void;
        bool operator()(const HandleKey& a, const HandleKey& b) const noexcept { return a == b; }
        bool operator()(const HandleKey& a, const HandleKeyView& b) const noexcept {
            return a.style == b.style && a.weight == b.weight && a.size_bits == b.size_bits &&
                   a.family == b.family;
        }
        bool operator()(const HandleKeyView& a, const HandleKey& b) const noexcept {
            return (*this)(b, a);
        }
    };
    std::unordered_map<HandleKey, Rml::FontFaceHandle, HandleKeyHash, HandleKeyEq> handle_cache_;
    struct HandleMruEntry {
        std::uint32_t size_bits = 0;
        Rml::Style::FontWeight weight = Rml::Style::FontWeight::Normal;
        Rml::Style::FontStyle style = Rml::Style::FontStyle::Normal;
        Rml::FontFaceHandle handle = 0;
        std::string family;
    };
    static constexpr std::size_t HandleMruSize = 4;
    std::array<HandleMruEntry, HandleMruSize> handle_mru_{};
    std::size_t handle_mru_next_ = 0;
    void clear_handle_caches() {
        handle_cache_.clear();
        for (auto& entry : handle_mru_) {
            entry.handle = 0;
            entry.family.clear();
        }
        handle_mru_next_ = 0;
    }
    void record_mru(const Rml::String& family, Rml::Style::FontStyle style,
                    Rml::Style::FontWeight weight, std::uint32_t size_bits,
                    Rml::FontFaceHandle handle) {
        if (!handle)
            return;
        auto& slot = handle_mru_[handle_mru_next_];
        handle_mru_next_ = (handle_mru_next_ + 1) % HandleMruSize;
        slot.size_bits = size_bits;
        slot.weight = weight;
        slot.style = style;
        slot.handle = handle;
        slot.family.assign(family.data(), family.size());
    }

    const std::vector<std::string>& families(const std::string& value) {
        if (const auto found = families_.find(value); found != families_.end())
            return found->second;
        std::vector<std::string> names;
        std::string name;
        char quote = 0;
        bool escaped = false;
        for (const char character : value) {
            if (escaped) {
                name += character;
                escaped = false;
            } else if (character == '\\') {
                escaped = true;
            } else if (quote) {
                if (character == quote)
                    quote = 0;
                else
                    name += character;
            } else if (character == '\'' || character == '"') {
                quote = character;
            } else if (character == ',') {
                names.push_back(Rml::StringUtilities::StripWhitespace(name));
                name.clear();
            } else {
                name += character;
            }
        }
        if (quote || escaped)
            throw std::runtime_error("Unterminated retained UI font-family name.");
        names.push_back(Rml::StringUtilities::StripWhitespace(name));
        for (auto& family : names)
            family = Rml::StringUtilities::ToLower(family);
        return families_.emplace(value, std::move(names)).first->second;
    }

    Rml::Style::FontWeight ensure_face(const std::string& family, Rml::Style::FontStyle style,
                                       Rml::Style::FontWeight weight) {
        const FaceKey key{family, style, weight};
        if (const auto found = processed_.find(key); found != processed_.end())
            return found->second;
        const LoadScope load(*this);
        if (load_fallbacks_ && deferred_fallback_families_.contains(family)) {
            ensure_fallbacks();
            if (const auto found = processed_.find(key); found != processed_.end())
                return found->second;
        }
        if (family == "bbl-emoji") {
            processed_.emplace(key, weight);
            return weight;
        }
        // Chromium's Windows system-ui mapping selects Semibold for weights 500/600 and
        // Black for 800/900; register the 600/900 face under 500/800 so FontFaceHandleDefault
        // keeps face_weight = 500/800 (preserving CJK fallback weight matching).
        int lookup_weight = static_cast<int>(weight);
        bool keep_requested_weight = false;
        if (family == default_family_ && style == Rml::Style::FontStyle::Normal) {
            if (weight == static_cast<Rml::Style::FontWeight>(500)) {
                lookup_weight = 600;
                keep_requested_weight = true;
            } else if (weight == static_cast<Rml::Style::FontWeight>(800)) {
                lookup_weight = 900;
                keep_requested_weight = true;
            }
        }
        const auto face =
            find_system_font(family, lookup_weight, style == Rml::Style::FontStyle::Italic);
        if (!face || Rml::StringUtilities::ToLower(face->family) != family) {
            processed_.emplace(key, weight);
            return weight;
        }
        const auto resolved_weight =
            keep_requested_weight || weight == Rml::Style::FontWeight::Auto
                ? weight
                : static_cast<Rml::Style::FontWeight>(
                      face->named_weight.value_or(static_cast<int>(weight)));
        if (!processed_.contains(FaceKey{family, style, resolved_weight}) &&
            !LoadFontFace(face->path.string(), face->face_index, family, style, resolved_weight,
                          false))
            throw std::runtime_error("RmlUi failed to load installed font: " + family);
        processed_.emplace(key, resolved_weight);
        return resolved_weight;
    }

public:
    SystemUiFontEngine(Rml::FontEngineInterface& renderer, std::string default_family)
        : renderer_(renderer), cascade_(dynamic_cast<UiFontCascade*>(&renderer)),
          default_family_(Rml::StringUtilities::ToLower(default_family)) {}

    UiFontCascade* cascade() const { return cascade_; }

    /** Whether to time face resolution and loads for the CPU profile (`take_load_ms`). */
    void time_loads(bool enabled) { time_loads_ = enabled; }
    /** The milliseconds of face resolution and loads since the last `take_load_ms`. */
    double load_ms() const { return load_ms_; }
    /** The milliseconds of face resolution and loads since the last call. */
    double take_load_ms() { return std::exchange(load_ms_, 0.0); }

    void set_fallback_loader(std::function<void()> loader,
                             std::initializer_list<std::string_view> deferred_families = {}) {
        load_fallbacks_ = std::move(loader);
        deferred_fallback_families_.clear();
        for (const std::string_view family : deferred_families)
            deferred_fallback_families_.emplace(
                Rml::StringUtilities::ToLower(Rml::String(family)));
    }

    void ensure_fallbacks() {
        if (!load_fallbacks_)
            return;
        const LoadScope load(*this);
        auto loader = std::exchange(load_fallbacks_, {});
        deferred_fallback_families_.clear();
        loader();
    }

    void Shutdown() override {
        load_fallbacks_ = {};
        deferred_fallback_families_.clear();
        processed_.clear();
        families_.clear();
        reported_.clear();
        clear_handle_caches();
        renderer_.Shutdown();
    }
    bool LoadFontFace(const Rml::String& path, int index, bool fallback,
                      Rml::Style::FontWeight weight) override {
        const LoadScope load(*this);
        const bool loaded = renderer_.LoadFontFace(path, index, fallback, weight);
        if (loaded)
            clear_handle_caches();
        return loaded;
    }
    bool LoadFontFace(const Rml::String& path, int index, const Rml::String& family,
                      Rml::Style::FontStyle style, Rml::Style::FontWeight weight,
                      bool fallback) override {
        const LoadScope load(*this);
        const bool loaded = renderer_.LoadFontFace(path, index, family, style, weight, fallback);
        if (loaded) {
            const FaceKey key{Rml::StringUtilities::ToLower(family), style, weight};
            processed_.insert_or_assign(key, weight);
            sources_.insert_or_assign(key, FaceSource{path, index});
            clear_handle_caches();
        }
        return loaded;
    }
    /**
     * The file of the face GetFontFaceHandle resolves a family list, style and weight to: the
     * first family that loads, at its nearest loaded weight (a tie the heavier), else the default
     * family's; nullopt when that face came from memory.
     */
    std::optional<FaceSource> face_source(const std::string& family, Rml::Style::FontStyle style,
                                          Rml::Style::FontWeight weight) {
        std::vector<std::string> names = families(family);
        names.push_back(default_family_);
        for (const auto& name : names) {
            if (name.empty())
                continue;
            const auto resolved = static_cast<int>(ensure_face(name, style, weight));
            const FaceSource* best = nullptr;
            int distance = 0;
            // Keys order by family, style, then weight: the family's faces in this style are
            // one run from its lowest weight.
            for (auto entry = sources_.lower_bound(FaceKey{name, style, Rml::Style::FontWeight{}});
                 entry != sources_.end() && std::get<0>(entry->first) == name &&
                 std::get<1>(entry->first) == style;
                 ++entry) {
                const auto& [key, source] = *entry;
                const int loaded = static_cast<int>(std::get<2>(key));
                const int gap = std::abs(loaded - resolved) * 2 - (loaded > resolved ? 1 : 0);
                if (!best || gap < distance) {
                    best = &source;
                    distance = gap;
                }
            }
            if (best)
                return *best;
        }
        return std::nullopt;
    }
    bool LoadFontFace(Rml::Span<const Rml::byte> bytes, int index, const Rml::String& family,
                      Rml::Style::FontStyle style, Rml::Style::FontWeight weight,
                      bool fallback) override {
        const LoadScope load(*this);
        const bool loaded = renderer_.LoadFontFace(bytes, index, family, style, weight, fallback);
        if (loaded) {
            processed_.insert_or_assign(
                FaceKey{Rml::StringUtilities::ToLower(family), style, weight}, weight);
            clear_handle_caches();
        }
        return loaded;
    }
    Rml::FontFaceHandle GetFontFaceHandle(const Rml::String& family, Rml::Style::FontStyle style,
                                          Rml::Style::FontWeight weight, float size) override {
        if (size == 0)
            return 0;
        if (!std::isfinite(size) || size < 0 || size > 16384.f)
            throw std::runtime_error(
                "The retained UI font size must be finite and between 0 and 16384 pixels.");
        const std::uint32_t size_bits = std::bit_cast<std::uint32_t>(size);
        for (const auto& entry : handle_mru_) {
            if (entry.handle && entry.size_bits == size_bits && entry.weight == weight &&
                entry.style == style && entry.family == family)
                return entry.handle;
        }
        const HandleKeyView lookup{family, style, weight, size_bits};
        if (const auto cached = handle_cache_.find(lookup); cached != handle_cache_.end()) {
            record_mru(family, style, weight, size_bits, cached->second);
            return cached->second;
        }
        const auto cache_result = [&](Rml::FontFaceHandle result) {
            if (result) {
                handle_cache_.emplace(HandleKey{family, style, weight, size_bits}, result);
                record_mru(family, style, weight, size_bits, result);
            }
            return result;
        };
        const auto& names = families(family);
        auto* cascade = names.size() > 1 ? cascade_ : nullptr;
        std::vector<Rml::FontFaceHandle> chain;
        for (const auto& name : names) {
            if (name.empty())
                continue;
            const auto resolved_weight = ensure_face(name, style, weight);
            if (const auto handle =
                    renderer_.GetFontFaceHandle(name, style, resolved_weight, size)) {
                if (!cascade)
                    return cache_result(handle);
                if (std::find(chain.begin(), chain.end(), handle) == chain.end())
                    chain.push_back(handle);
            }
        }
        if (!chain.empty())
            return cache_result(chain.size() == 1 ? chain.front()
                                                  : cascade->resolve_cascade(chain));
        if (reported_.insert(family).second)
            Rml::Log::Message(Rml::Log::LT_WARNING,
                              "UI font-family '%s' is unavailable; using '%s'.", family.c_str(),
                              default_family_.c_str());
        const auto resolved_weight = ensure_face(default_family_, style, weight);
        const auto handle =
            renderer_.GetFontFaceHandle(default_family_, style, resolved_weight, size);
        if (!handle)
            throw std::runtime_error("The retained UI has no usable default font face.");
        return cache_result(handle);
    }
    Rml::FontEffectsHandle PrepareFontEffects(Rml::FontFaceHandle handle,
                                              const Rml::FontEffectList& effects) override {
        return renderer_.PrepareFontEffects(handle, effects);
    }
    const Rml::FontMetrics& GetFontMetrics(Rml::FontFaceHandle handle) override {
        return renderer_.GetFontMetrics(handle);
    }
    float GetStringWidth(Rml::FontFaceHandle handle, Rml::StringView text,
                         const Rml::TextShapingContext& context, Rml::Character previous) override {
#if !defined(_WIN32)
        if (load_fallbacks_ &&
            std::any_of(text.begin(), text.end(),
                        [](char ch) { return (static_cast<unsigned char>(ch) & 0x80u) != 0; }))
            ensure_fallbacks();
#endif
        return renderer_.GetStringWidth(handle, text, context, previous);
    }
    float GenerateString(Rml::RenderManager& manager, Rml::FontFaceHandle handle,
                         Rml::FontEffectsHandle effects, Rml::StringView text,
                         Rml::Vector2f position, Rml::ColourbPremultiplied color, float opacity,
                         const Rml::TextShapingContext& context,
                         Rml::TexturedMeshList& meshes) override {
#if !defined(_WIN32)
        if (load_fallbacks_ &&
            std::any_of(text.begin(), text.end(),
                        [](char ch) { return (static_cast<unsigned char>(ch) & 0x80u) != 0; }))
            ensure_fallbacks();
#endif
        return renderer_.GenerateString(manager, handle, effects, text, position, color, opacity,
                                        context, meshes);
    }
    int GetVersion(Rml::FontFaceHandle handle) override { return renderer_.GetVersion(handle); }
    void ReleaseFontResources() override {
        clear_handle_caches();
        renderer_.ReleaseFontResources();
    }
};

} // namespace bbl::pal
