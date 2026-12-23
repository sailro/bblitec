#include <bblite/pal_system_fonts.hpp>
#include <RmlUi/Core.h>
#include "pal_ui_font_win32.hpp"
#include "pal_ui_style_properties.hpp"
#include "pal_ui_font_system.hpp"
#include <array>
#include <cassert>
#include <cmath>
#include <iostream>
#include <map>

struct Recorder final : Rml::RenderInterface {
    struct Texture {
        Rml::Vector2i size;
        std::vector<Rml::byte> bytes;
    };
    std::map<Rml::TextureHandle, Texture> textures;
    std::map<Rml::CompiledGeometryHandle, std::vector<Rml::Vertex>> geometry;
    std::vector<Rml::Vertex> drawn;
    std::size_t next = 1;
    Rml::CompiledGeometryHandle CompileGeometry(Rml::Span<const Rml::Vertex> vertices,
                                                Rml::Span<const int>) override {
        const auto handle = next++;
        geometry.emplace(handle, std::vector<Rml::Vertex>(vertices.begin(), vertices.end()));
        return handle;
    }
    void RenderGeometry(Rml::CompiledGeometryHandle handle, Rml::Vector2f translation,
                        Rml::TextureHandle) override {
        for (auto vertex : geometry.at(handle)) {
            vertex.position += translation;
            drawn.push_back(vertex);
        }
    }
    void ReleaseGeometry(Rml::CompiledGeometryHandle handle) override { geometry.erase(handle); }
    Rml::TextureHandle LoadTexture(Rml::Vector2i&, const Rml::String&) override { return 0; }
    Rml::TextureHandle GenerateTexture(Rml::Span<const Rml::byte> bytes,
                                       Rml::Vector2i size) override {
        const auto id = next++;
        textures.emplace(id, Texture{size, {bytes.begin(), bytes.end()}});
        return id;
    }
    void ReleaseTexture(Rml::TextureHandle id) override { assert(textures.erase(id) == 1); }
    void EnableScissorRegion(bool) override {}
    void SetScissorRegion(Rml::Rectanglei) override {}
};

// The default font engine keys effect layers by instance. Repainting a translated
// label must not allocate another layer for the same device-scale effect.
struct CountingEffect final : Rml::FontEffectInstancer {
    Rml::PropertyId offset = RegisterProperty("offset", "0px", true).AddParser("length").GetId();
    std::vector<int> offsets;
    CountingEffect() {
        RegisterShorthand("font-effect", "offset", Rml::ShorthandType::FallThrough);
    }
    Rml::SharedPtr<Rml::FontEffect>
    InstanceFontEffect(const Rml::String&, const Rml::PropertyDictionary& properties) override {
        offsets.push_back(properties.GetProperty(offset)->Get<int>());
        return Rml::MakeShared<Rml::FontEffect>();
    }
};

int main() {
    assert(_putenv_s("BBLITE_CPU_PROFILE", "1") == 0);
    Recorder recorder, secondary;
    Rml::SystemInterface system;
    Rml::SetSystemInterface(&system);
    Rml::SetRenderInterface(&recorder);
    assert(Rml::Initialise());
    bbl::pal::register_ui_style_properties();
    CountingEffect count;
    Rml::Factory::RegisterFontEffectInstancer("count", &count);
    bbl::pal::Win32UiFontEngine engine(*Rml::GetFontEngineInterface());
    Rml::SetFontEngineInterface(&engine);
    for (const auto family : {"Consolas", "Segoe UI"}) {
        const auto font = bbl::pal::find_system_font(family, 400);
        assert(font);
        assert(engine.LoadFontFace(font->path.string(), font->face_index, family,
                                   Rml::Style::FontStyle::Normal, Rml::Style::FontWeight::Normal,
                                   false));
    }
    const auto consolas = engine.GetFontFaceHandle("consolas", Rml::Style::FontStyle::Normal,
                                                   Rml::Style::FontWeight::Normal, 13);
    const auto segoe = engine.GetFontFaceHandle("segoe ui", Rml::Style::FontStyle::Normal,
                                                Rml::Style::FontWeight::Normal, 13);
    assert(consolas && segoe);
    const auto& metrics = engine.GetFontMetrics(consolas);
    assert(metrics.ascent == 12 && metrics.descent == 3);
    const Rml::String language = "en-us";
    Rml::TextShapingContext context{language};
    const auto measured = [&](Rml::FontFaceHandle face, Rml::StringView value,
                              const Rml::TextShapingContext& shaping) {
        return engine.GetStringWidth(face, value, shaping, Rml::Character::Null);
    };
    engine.take_cpu_sample();
    const float cache_width = measured(segoe, "Cache", context);
    assert(engine.take_cpu_sample().shapes == 1);
    assert(measured(segoe, "Cache", context) == cache_width);
    auto sample = engine.take_cpu_sample();
    assert(sample.shapes == 0 && sample.mapping == 0 && sample.cache_hits == 1);
    assert(measured(consolas, "Cache", context) > 0);
    assert(engine.take_cpu_sample().shapes == 1); // Font source and size belong to the Face.
    context.letter_spacing = 1.25f;
    assert(measured(segoe, "Cache", context) > cache_width);
    assert(engine.take_cpu_sample().shapes == 1);
    context.letter_spacing = 0;
    context.text_direction = Rml::Style::Direction::Rtl;
    assert(measured(segoe, "Cache", context) == cache_width);
    assert(engine.take_cpu_sample().shapes == 1);
    context.text_direction = Rml::Style::Direction::Auto;
    {
        Rml::String temporary_language = "tr";
        const Rml::TextShapingContext localized{temporary_language};
        assert(measured(segoe, "Cache", localized) == cache_width);
        assert(engine.take_cpu_sample().shapes == 1);
        temporary_language = "ar";
        assert(measured(segoe, "Cache", localized) == cache_width);
        assert(engine.take_cpu_sample().shapes == 1);
    }
    const Rml::String turkish = "tr";
    assert(measured(segoe, "Cache", Rml::TextShapingContext{turkish}) == cache_width);
    sample = engine.take_cpu_sample();
    assert(sample.shapes == 0 && sample.cache_hits == 1); // Keys own language bytes.
    engine.GetStringWidth(segoe, "Cache", context, Rml::Character{'A'});
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 0 && sample.shapes == 2);
    const Rml::String missing = "\xf4\x8f\xbf\xbf";
    const float missing_first =
        engine.GetStringWidth(segoe, missing, context, Rml::Character::Null);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 1 && sample.cache_hits == 0 && sample.mapping == 1);
    assert(engine.GetStringWidth(segoe, missing, context, Rml::Character::Null) == missing_first);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 0 && sample.cache_hits == 1 && sample.mapping == 0);
    // Changing shaping context misses the fallback width cache; repeating hits it.
    context.letter_spacing = 1.25f;
    const float missing_spaced =
        engine.GetStringWidth(segoe, missing, context, Rml::Character::Null);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 1 && sample.cache_hits == 0 && sample.mapping == 1);
    assert(engine.GetStringWidth(segoe, missing, context, Rml::Character::Null) == missing_spaced);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 0 && sample.cache_hits == 1 && sample.mapping == 0);
    context.letter_spacing = 0;
    // Registering a font face invalidates cached fallback widths.
    const auto segoe_file = bbl::pal::find_system_font("Segoe UI", 400);
    assert(segoe_file);
    assert(engine.LoadFontFace(segoe_file->path.string(), segoe_file->face_index, "Segoe UI",
                               Rml::Style::FontStyle::Normal, Rml::Style::FontWeight::Normal,
                               false));
    assert(engine.GetStringWidth(segoe, missing, context, Rml::Character::Null) == missing_first);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 1 && sample.cache_hits == 0 && sample.mapping == 1);
    assert(engine.GetStringWidth(segoe, missing, context, Rml::Character::Null) == missing_first);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 0 && sample.cache_hits == 1 && sample.mapping == 0);
    // A deferred fallback load triggered by another missing glyph also clears cached fallback widths.
    bool fallback_loader_ran = false;
    engine.set_fallback_loader([&] { fallback_loader_ran = true; });
    const Rml::String other_missing = "\xf4\x8f\xbf\xbe";
    engine.GetStringWidth(segoe, other_missing, context, Rml::Character::Null);
    assert(fallback_loader_ran);
    engine.take_cpu_sample();
    assert(engine.GetStringWidth(segoe, missing, context, Rml::Character::Null) == missing_first);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 1 && sample.cache_hits == 0 && sample.mapping == 1);

    // A finite hot set must evict old runs, and oversized runs must remain uncached.
    const std::size_t default_max_entries = engine.shape_cache_max_entries;
    const std::size_t default_max_bytes = engine.shape_cache_max_bytes;
    engine.shape_cache_max_entries = 256;
    engine.shape_cache_max_bytes = 64 * 1024;
    for (int index = 0; index < 260; ++index)
        engine.GetStringWidth(segoe, "Cache entry " + std::to_string(index), context,
                              Rml::Character::Null);
    assert(engine.take_cpu_sample().cache_evictions > 0);
    assert(measured(segoe, "Cache", context) == cache_width);
    assert(engine.take_cpu_sample().shapes == 1);
    const Rml::String oversized(15000, 'A');
    const auto oversized_width =
        engine.GetStringWidth(segoe, oversized, context, Rml::Character::Null);
    assert(engine.GetStringWidth(segoe, oversized, context, Rml::Character::Null) ==
           oversized_width);
    sample = engine.take_cpu_sample();
    assert(sample.shapes == 2 && sample.cache_oversized == 2 && sample.cache_hits == 0);
    const auto larger = engine.GetFontFaceHandle("segoe ui", Rml::Style::FontStyle::Normal,
                                                 Rml::Style::FontWeight::Normal, 14);
    assert(larger);
    for (int index = 0; index < 80; ++index)
        engine.GetStringWidth(larger, Rml::String(120, 'A') + std::to_string(index), context,
                              Rml::Character::Null);
    // Fewer than 256 entries still evict when owned strings/vectors exceed 64 KiB.
    assert(engine.take_cpu_sample().cache_evictions > 0);
    engine.shape_cache_max_entries = default_max_entries;
    engine.shape_cache_max_bytes = default_max_bytes;
    assert(std::abs(engine.GetStringWidth(consolas, "ABCDEFGHIJKLMNOPQRSTUVWXYZ", context,
                                          Rml::Character::Null) -
                    186) < .5f);
    // Browser widths: OpenType GPOS differs from the font's legacy kern table.
    assert(std::abs(engine.GetStringWidth(
                        segoe, "WeightWeightWeightWeightWeightWeightWeightWeightWeightWeight",
                        context, Rml::Character::Null) -
                    410) < .5f);
    assert(std::abs(engine.GetStringWidth(
                        segoe,
                        "OpacityOpacityOpacityOpacityOpacityOpacityOpacityOpacityOpacityOpacity",
                        context, Rml::Character::Null) -
                    439) < .5f);
    context.font_kerning = Rml::Style::FontKerning::None;
    assert(std::abs(engine.GetStringWidth(
                        segoe, "WeightWeightWeightWeightWeightWeightWeightWeightWeightWeight",
                        context, Rml::Character::Null) -
                    415) < .5f);
    context.font_kerning = Rml::Style::FontKerning::Auto;
    auto* layout = Rml::CreateContext("font-coverage", {320, 100});
    assert(layout);
    {
        bbl::pal::SystemUiFontEngine system_fonts(engine, "segoe ui");
        const auto font = [&](const std::string& list) {
            return system_fonts.GetFontFaceHandle(list, Rml::Style::FontStyle::Normal,
                                                  Rml::Style::FontWeight::Bold, 13);
        };
        auto first = font("Consolas"), second = font("Segoe UI");
        auto mixed = font("Consolas, Missing-Family, Segoe UI");
        auto width = [&](auto face, const Rml::String& text) {
            return engine.GetStringWidth(face, text, context, Rml::Character::Null);
        };
        const Rml::String text = "\u05d0";
        engine.take_cpu_sample();
        const auto expected = width(second, text);
        assert(expected > 0 && engine.take_cpu_sample().width_fallback == 0);
        const auto total = width(mixed, "A" + text + "B");
        const auto actual = width(mixed, text);
        assert(engine.take_cpu_sample().width_fallback == 0 && actual == expected);
        assert(std::abs(total - expected - width(first, "A") - width(first, "B")) < 0.0001f);
        Rml::TexturedMeshList meshes;
        engine.GenerateString(layout->GetRenderManager(), mixed, 0, text, {0, 20},
                              Rml::Colourb{10, 10, 10}.ToPremultiplied(), 1, context, meshes);
        assert(!meshes.empty() && engine.take_cpu_sample().generate_fallback == 0);
        // Changing only the fallback list must not duplicate the primary face's
        // glyph textures, or leak a fallback into single-family handles.
        const auto plain = [&](const Rml::FontFaceHandle& face) {
            Rml::TexturedMeshList out;
            engine.GenerateString(layout->GetRenderManager(), face, 0, "Q", {0, 20},
                                  Rml::Colourb{10, 10, 10}.ToPremultiplied(), 1, context, out);
            assert(out.size() == 1);
            return out.front().texture;
        };
        assert(first == font("Consolas, consolas"));
        assert(mixed != first);
        assert(mixed == font("Consolas, Segoe UI"));
        assert(mixed == font("Consolas, Segoe UI, Consolas"));
        assert(mixed != font("Segoe UI, Consolas"));
        assert(plain(first) == plain(mixed));
        std::weak_ptr<void> alternate = second;
        second.reset();
        for (int i = 0; i < 48; ++i)
            assert(engine.GetFontFaceHandle("segoe ui", Rml::Style::FontStyle::Normal,
                                            Rml::Style::FontWeight::Bold, 19.f + i));
        assert(!alternate.expired() && width(mixed, text) == expected);
        width(first, text);
        assert(engine.take_cpu_sample().width_fallback == 1);
    }
    {
        // A missing emoji must not change the renderer of the surrounding text.
        const Rml::String tool = "\xf0\x9f\x9b\xa0";
        const auto color = Rml::Colourb{230, 237, 243}.ToPremultiplied();
        Rml::TexturedMeshList ordinary, mixed;
        const float a = engine.GenerateString(layout->GetRenderManager(), segoe, 0, "A", {0, 20},
                                              color, 1, context, ordinary);
        const float missing_width = measured(segoe, tool, context);
        const float b = measured(segoe, "B", context);
        engine.take_cpu_sample();
        const float width =
            engine.GenerateString(layout->GetRenderManager(), segoe, 0, "A" + tool + "B", {0, 20},
                                  color, 1, context, mixed);
        sample = engine.take_cpu_sample();
        assert(sample.generate_fallback == 1 && sample.cache_hits == 2);
        assert(std::abs(width - (a + missing_width + b)) < .001f);
        assert(std::abs(measured(segoe, "A" + tool + "B", context) - width) < .001f);
        assert(mixed.size() >= 3 && ordinary.size() == 1);
        assert(mixed[0].texture == ordinary[0].texture);
        for (std::size_t i = 0; i < 4; ++i)
            assert(mixed[0].mesh.vertices[i].position == ordinary[0].mesh.vertices[i].position);
        // A combining sequence follows its missing base into fallback as one unit.
        engine.take_cpu_sample();
        measured(segoe, "A" + missing + "\xcc\x81" + "B", context);
        sample = engine.take_cpu_sample();
        assert(sample.width_fallback == 1 && sample.cache_hits == 2);
    }
    {
        measured(consolas, "A", context);
        engine.take_cpu_sample();
        Rml::TexturedMeshList meshes;
        engine.GenerateString(layout->GetRenderManager(), consolas, 0, "A", {10, 20},
                              Rml::Colourb{230, 237, 243}.ToPremultiplied(), 1, context, meshes);
        assert(meshes.size() == 1 && meshes[0].mesh.vertices.size() == 4);
        sample = engine.take_cpu_sample();
        assert(sample.shapes == 0 && sample.cache_hits == 1); // Rendering reuses measured shaping.
        Rml::TexturedMeshList shifted;
        engine.GenerateString(layout->GetRenderManager(), consolas, 0, "A", {20, 25},
                              Rml::Colourb{230, 237, 243}.ToPremultiplied(), 1, context, shifted);
        assert(shifted.size() == 1);
        for (std::size_t vertex = 0; vertex < shifted[0].mesh.vertices.size(); ++vertex)
            assert(shifted[0].mesh.vertices[vertex].position ==
                   meshes[0].mesh.vertices[vertex].position + Rml::Vector2f(10, 5));
        assert(engine.take_cpu_sample().cache_hits == 1);
        Rml::TexturedMeshList recolored;
        const auto color = Rml::Colourb{80, 237, 243}.ToPremultiplied();
        engine.GenerateString(layout->GetRenderManager(), consolas, 0, "A", {10, 20}, color, 1,
                              context, recolored);
        assert(recolored.size() == 1 && recolored[0].mesh.vertices[0].colour == color);
        assert(recolored[0].mesh.vertices[0].position == meshes[0].mesh.vertices[0].position);
        assert(engine.take_cpu_sample().cache_hits == 1);
        auto geometry = layout->GetRenderManager().MakeGeometry(std::move(meshes[0].mesh));
        geometry.Render({}, meshes[0].texture);
        assert(recorder.textures.size() == 1);
        const auto& texture = recorder.textures.begin()->second;
        assert(texture.size == Rml::Vector2i(9, 8));
        // Chromium's DirectWrite bitmap strike, default grid-fit, A8 sRGB mask.
        const std::array<unsigned, 9> first_row{0, 0, 0, 156, 255, 188, 0, 0, 0};
        for (std::size_t x = 0; x < first_row.size(); ++x)
            for (unsigned channel = 0; channel < 4; ++channel)
                assert(texture.bytes[x * 4 + channel] == first_row[x]);
        const auto retained = meshes.size();
        engine.GenerateString(layout->GetRenderManager(), consolas, 0, "B", {10, 38.2f},
                              Rml::Colourb{230, 237, 243}.ToPremultiplied(), 1, context, meshes);
        assert(meshes.size() > retained); // Adding a line must preserve earlier line meshes.
    }
    {
        auto* other = Rml::CreateContext("second-renderer", {320, 100}, &secondary);
        assert(other);
        const auto color = Rml::Colourb{80, 237, 243}.ToPremultiplied();
        const auto generate = [&](Rml::Context& target, Rml::StringView text) {
            Rml::TexturedMeshList result;
            engine.GenerateString(target.GetRenderManager(), consolas, 0, text, {-0.25f, 20}, color,
                                  1, context, result);
            return result;
        };
        auto run = generate(*layout, "MgW");
        assert(run.size() == 3);
        // Keep individual glyph placement, but share one immutable coverage texture.
        assert(run[0].texture == run[1].texture && run[1].texture == run[2].texture);
        auto copy = generate(*other, "MgW");
        assert(copy.size() == run.size() && copy.front().texture != run.front().texture);
        const auto draw = [&](Rml::Context& target, Rml::TexturedMeshList& list) {
            for (auto& item : list) {
                auto geometry = target.GetRenderManager().MakeGeometry(std::move(item.mesh));
                geometry.Render({}, item.texture);
            }
        };
        draw(*other, copy);
        assert(secondary.textures.size() == 1);
        const auto& strip = secondary.textures.begin()->second;
        const auto texel = [&](int x, int y) { return strip.bytes.at(4 * (y * strip.size.x + x)); };
        int left = 0;
        for (const auto& item : run) {
            const auto& vertices = item.mesh.vertices;
            assert(vertices.size() == 4);
            const auto first = vertices[0].tex_coord, last = vertices[2].tex_coord;
            const auto size = Rml::Vector2i(vertices[2].position - vertices[0].position);
            const int right = left + size.x;
            assert(first.y == 0 && std::lround(first.x * strip.size.x) == left);
            assert(std::lround(last.x * strip.size.x) == right);
            assert(std::lround(last.y * strip.size.y) == size.y);
            // Bilinear sampling must see the same clamp as a standalone glyph.
            for (int y = 0; y < size.y; ++y) {
                if (left)
                    assert(texel(left - 1, y) == texel(left, y));
                if (right < strip.size.x)
                    assert(texel(right, y) == texel(right - 1, y));
            }
            if (size.y < strip.size.y)
                for (int x = left; x < right; ++x)
                    assert(texel(x, size.y) == texel(x, size.y - 1));
            left = right + 2;
        }
        assert(left == strip.size.x + 2);
        auto extended = generate(*layout, "MgWQD");
        assert(extended.size() == 5 && extended[3].texture != run.front().texture);
        for (std::size_t i = 0; i < run.size(); ++i) {
            assert(extended[i].texture == run[i].texture);
            assert(extended[i].mesh == run[i].mesh);
        }
        const auto old_count = recorder.textures.size();
        draw(*layout, run);
        assert(recorder.textures.size() == old_count + 1);
        assert(recorder.textures.rbegin()->second.bytes == strip.bytes);
    }
    {
        auto* document = layout->CreateDocument();
        document->SetAttribute("style", "font-family:segoe ui;font-size:13px;line-height:17px;");
        document->SetInnerRML("<div id='positioned' style='position:absolute;'>A</div>");
        document->Show();
        auto* positioned = document->GetElementById("positioned");
        auto* text = rmlui_dynamic_cast<Rml::ElementText*>(positioned->GetChild(0));
        assert(text);
        // Rasterization uses the final subpixel origin, including ancestor
        // movement. Rounding only the geometry's translation selects the
        // wrong glyph coverage and can shift it by a pixel.
        for (const auto position : {Rml::Vector2f{10.25f, 20.25f},
                                    {10.75f, 20.75f},
                                    {-0.25f, 20.25f},
                                    {11.75f, 21.75f}}) {
            positioned->SetProperty("left", std::to_string(position.x) + "px");
            positioned->SetProperty("top", std::to_string(position.y) + "px");
            layout->Update();
            recorder.drawn.clear();
            layout->Render();
            const auto origin = text->GetAbsoluteOffset() + text->GetLines().at(0).position;
            Rml::TexturedMeshList expected;
            engine.GenerateString(layout->GetRenderManager(), text->GetFontFaceHandle(), 0, "A",
                                  origin, text->GetComputedValues().color().ToPremultiplied(), 1,
                                  context, expected);
            assert(expected.size() == 1 && recorder.drawn.size() == 4);
            for (std::size_t index = 0; index < recorder.drawn.size(); ++index) {
                const auto actual = recorder.drawn[index].position;
                const auto wanted = expected[0].mesh.vertices[index].position;
                if (actual != wanted) {
                    std::cerr << "fractional text: " << actual.x << ',' << actual.y
                              << " != " << wanted.x << ',' << wanted.y << '\n';
                    throw std::runtime_error("Text raster phase excludes its absolute position");
                }
            }
        }
        // At half scale an ordinary glyph is rasterized at device size. A separately
        // composited layer instead scales its original bitmap. Neither changes layout.
        positioned->SetProperty("left", "12px");
        positioned->SetProperty("top", "22px");
        positioned->SetProperty("transform-origin", "0 0");
        layout->Update();
        const auto size = positioned->GetBox().GetSize();
        const auto face = text->GetFontFaceHandle();
        struct RasterCase {
            const char* transform;
            const char* change;
            float device_size;
        };
        const RasterCase cases[] = {
            {"scale(0.5)", "auto", 6.5f},    {"scale(0.5)", "opacity, transform", 0},
            {"scale(0.5)", "auto", 6.5f},    {"scale(0.75)", "auto", 9.75f},
            {"scale(0.5, 0.75)", "auto", 0}, {"rotate(12deg)", "auto", 0},
            {"scale(0.5)", "auto", 6.5f},
        };
        for (const auto& test : cases) {
            const bool layer = test.device_size == 0;
            const auto device_face =
                layer ? face
                      : engine.GetFontFaceHandle("segoe ui", Rml::Style::FontStyle::Normal,
                                                 Rml::Style::FontWeight::Normal, test.device_size);
            assert(device_face);
            assert(positioned->SetProperty("transform", test.transform));
            assert(positioned->SetProperty("will-change", test.change));
            layout->Update();
            recorder.drawn.clear();
            layout->Render();
            assert(positioned->GetBox().GetSize() == size && text->GetFontFaceHandle() == face);
            const auto* transform = text->GetTransformMatrix();
            assert(transform);
            const auto device = [&](Rml::Vector2f point) {
                const auto p = *transform * Rml::Vector4f(point.x, point.y, 0, 1);
                return Rml::Vector2f(p.x, p.y);
            };
            const auto origin = text->GetAbsoluteOffset() + text->GetLines().at(0).position;
            Rml::TexturedMeshList expected;
            engine.GenerateString(
                layout->GetRenderManager(), device_face, 0, "A", layer ? origin : device(origin),
                text->GetComputedValues().color().ToPremultiplied(), 1, context, expected);
            assert(expected.size() == 1 && recorder.drawn.size() == 4);
            for (std::size_t index = 0; index < recorder.drawn.size(); ++index) {
                const auto actual = recorder.drawn[index].position;
                const auto wanted = expected[0].mesh.vertices[index].position;
                const auto error = (layer ? actual : device(actual)) - wanted;
                assert(std::abs(error.x) < 0.0001f && std::abs(error.y) < 0.0001f);
            }
            engine.take_cpu_sample();
            recorder.drawn.clear();
            layout->Render();
            assert(recorder.drawn.size() == 4 && engine.take_cpu_sample().generated == 0);
        }
        assert(text->SetProperty("font-effect", "count(4px)"));
        layout->Update();
        layout->Render();
        assert(!count.offsets.empty() && count.offsets.back() == 2);
        const auto initial = count.offsets.size();
        // Evict the device size from the hot set while its geometry is on screen.
        std::weak_ptr<void> retained = engine.GetFontFaceHandle(
            "segoe ui", Rml::Style::FontStyle::Normal, Rml::Style::FontWeight::Normal, 6.5f);
        for (int i = 0; i != 48; ++i)
            assert(engine.GetFontFaceHandle("segoe ui", Rml::Style::FontStyle::Normal,
                                            Rml::Style::FontWeight::Normal, 20.f + i));
        assert(!retained.expired());
        for (const char* left : {"12.25px", "12.5px", "12.75px", "12px"}) {
            assert(positioned->SetProperty("left", left));
            layout->Update();
            layout->Render();
        }
        assert(count.offsets.size() == initial);
        assert(positioned->SetProperty("transform", "scale(0.75)"));
        layout->Update();
        layout->Render();
        assert(count.offsets.back() == 3);
        assert(positioned->SetProperty("transform", "scale(0.5)"));
        layout->Update();
        layout->Render();
        assert(count.offsets.size() == initial + 1);
        assert(text->SetProperty("font-effect", "shadow(2px 4px #000)"));
        layout->Update();
        recorder.drawn.clear();
        layout->Render();
        assert(recorder.drawn.size() == 8);
        for (int i = 0; i < 4; ++i)
            assert(recorder.drawn[i].position - recorder.drawn[i + 4].position ==
                   Rml::Vector2f(2, 4));
        // Odd line spacing at half scale alternates the snapped displacement
        // of a one-pixel shadow. CSS pixel lengths arrive as dp as well as px.
        assert(positioned->SetProperty("white-space", "pre"));
        text->SetText("A\nA");
        for (const char* effect :
             {"shadow(0px 1px black)", "shadow(0dp 1dp black)", "glow(0dp 1dp 0dp 1dp black)"}) {
            assert(text->SetProperty("font-effect", effect));
            layout->Update();
            recorder.drawn.clear();
            layout->Render();
            assert(text->GetLines().size() == 2 && recorder.drawn.size() == 16);
            float total = 0;
            for (std::size_t i = 0; i < 2; ++i) {
                const float y = std::round(text->GetLines()[i].position.y);
                const float dy = std::round((y + 1) * .5f) - std::round(y * .5f);
                total += dy;
                for (std::size_t j = 0; j < 4; ++j) {
                    const auto k = 8 * i + j;
                    assert(recorder.drawn[k].position - recorder.drawn[k + 4].position ==
                           Rml::Vector2f(0, 2 * dy));
                }
            }
            assert(total == 1);
        }
        text->SetText("A");
        positioned->RemoveProperty("white-space");
        // A valid 1px outline must remain drawable even below half scale.
        assert(text->SetProperty("font-effect", "outline(1px black)"));
        assert(positioned->SetProperty("transform", "scale(0.375)"));
        layout->Update();
        recorder.drawn.clear();
        layout->Render();
        assert(recorder.drawn.size() == 8);
        text->RemoveProperty("font-effect");
        positioned->RemoveProperty("transform");
        positioned->RemoveProperty("will-change");
        layout->Update();
        // A 1px shadow blur has sigma 0.5. Check the actual premultiplied
        // impulse response, independently of platform glyph hinting.
        assert(text->SetProperty("font-effect", "glow(0px 1px 0px 0px black)"));
        layout->Update();
        {
            const auto* property = text->GetProperty(Rml::PropertyId::FontEffect);
            assert(property);
            const auto effects = property->Get<Rml::FontEffectsPtr>();
            assert(effects && effects->list.size() == 1);
            Rml::FontGlyph glyph;
            const Rml::byte ink = 255;
            glyph.bitmap_data = &ink;
            glyph.bitmap_dimensions = {1, 1};
            const auto& blur = *effects->list.front();
            Rml::Vector2i origin{0, 0}, dimensions{1, 1};
            assert(blur.GetGlyphMetrics(origin, dimensions, glyph));
            assert(origin == Rml::Vector2i(-2, -2) && dimensions == Rml::Vector2i(5, 5));
            std::array<Rml::byte, 100> pixels{};
            blur.GenerateGlyphTexture(pixels.data(), dimensions, 20, glyph);
            for (int c = 0; c < 4; ++c) {
                assert(pixels[48 + c] >= 157 && pixels[48 + c] <= 160);
                assert(pixels[44 + c] >= 18 && pixels[44 + c] <= 20);
                assert(pixels[44 + c] == pixels[52 + c]);
            }
            dimensions = {16384, 1};
            bool refused = false;
            try {
                blur.GetGlyphMetrics(origin, dimensions, glyph);
            } catch (const std::runtime_error&) {
                refused = true;
            }
            assert(refused);
        }
        for (const char* effect : {"shadow(2px 3px #000)", "glow(0px 4px 1px 2px #123456)"}) {
            assert(text->SetProperty("font-effect", effect));
            layout->Update();
            const auto* property = text->GetProperty(Rml::PropertyId::FontEffect);
            assert(property);
            const auto list = property->Get<Rml::FontEffectsPtr>();
            assert(list && list->list.size() == 1);
            const auto face = text->GetFontFaceHandle();
            const auto effects = engine.PrepareFontEffects(face, list->list);
            Rml::TexturedMeshList plain, decorated;
            const auto color = Rml::Colourb{230, 237, 243}.ToPremultiplied();
            const auto width = engine.GenerateString(layout->GetRenderManager(), face, 0, "VZ",
                                                     {10.25f, 30.75f}, color, 1, context, plain);
            engine.take_cpu_sample();
            const auto decorated_width =
                engine.GenerateString(layout->GetRenderManager(), face, effects, "VZ",
                                      {10.25f, 30.75f}, color, 1, context, decorated);
            const auto stats = engine.take_cpu_sample();
            assert(stats.generate_fallback == 0 && stats.glyphs == 0);
            assert(width == decorated_width && decorated.size() > plain.size());
            assert(plain.size() == 2 && decorated.size() == 4);
            assert(plain[0].texture == plain[1].texture);
            // A unique effect packs its new glyphs into one immutable strip.
            assert(decorated[0].texture == decorated[1].texture);
            // A shadow's coverage must not depend on the foreground colour.
            Rml::TexturedMeshList dark, changed;
            const auto black = Rml::Colourb{0, 0, 0}.ToPremultiplied();
            engine.GenerateString(layout->GetRenderManager(), face, 0, "VZ", {10.25f, 30.75f},
                                  black, 1, context, dark);
            engine.GenerateString(layout->GetRenderManager(), face, effects, "VZ", {10.25f, 30.75f},
                                  black, 1, context, changed);
            assert(engine.take_cpu_sample().glyphs == 0);
            assert(dark.size() == plain.size() && changed.size() == decorated.size());
            for (std::size_t i = 0; i < plain.size(); ++i) {
                const auto& shadow = decorated[i];
                assert(shadow.texture == changed[i].texture);
                assert(shadow.mesh == changed[i].mesh);
                assert(shadow.texture != plain[i].texture);
                if (list->list.front()->HasUniqueTexture()) {
                    assert(shadow.texture != dark[i].texture);
                    const auto size = shadow.texture.GetDimensions();
                    const auto& vertices = shadow.mesh.vertices;
                    const auto begin = vertices[0].tex_coord, end = vertices[2].tex_coord;
                    const auto extent = vertices[2].position - vertices[0].position;
                    assert(begin.y == 0 && std::lround(end.y * size.y) == extent.y);
                    assert(std::lround((end.x - begin.x) * size.x) == extent.x);
                    if (i == 0)
                        assert(begin.x == 0);
                    else {
                        const auto previous = decorated[i - 1].mesh.vertices[2].tex_coord;
                        assert(std::lround((begin.x - previous.x) * size.x) == 2 && end.x == 1);
                    }
                } else {
                    assert(shadow.texture == dark[i].texture);
                    for (std::size_t j = 0; j < 4; ++j)
                        assert(shadow.mesh.vertices[j].tex_coord ==
                               dark[i].mesh.vertices[j].tex_coord);
                }
            }
            // Applying a shadow must leave the foreground glyphs, shaping,
            // quarter-pixel coverage and advance unchanged.
            for (std::size_t index = 0; index < plain.size(); ++index) {
                const auto& front = decorated[decorated.size() - plain.size() + index];
                assert(front.texture == plain[index].texture);
                assert(front.mesh == plain[index].mesh);
            }
        }
    }
    {
        auto* document = layout->CreateDocument();
        document->SetAttribute("style", "font-family:consolas;font-size:10px;line-height:12px;");
        document->Show();
        const auto check_lines = [&](const char* content, const char* width, float height) {
            document->SetInnerRML(Rml::String("<div id='wrap' style='display:block;width:") +
                                  width + "px'>" + content + "</div>");
            layout->Update();
            auto* box = document->GetElementById("wrap");
            assert(box && box->GetBox().GetSize().y == height);
        };
        // Eight glyphs advance 43.984375px. Measure the remaining line space
        // before pixel snapping, including after a preceding inline fragment.
        check_lines("red blue", "43.875", 24);
        check_lines("red blue", "43.984375", 12);
        check_lines("red    blue  ", "44.125", 12);
        check_lines("red blue sky", "43.875", 36);
        check_lines("<span style='display:inline'>red</span> blue", "43.875", 24);
        check_lines("<span style='display:inline'>red</span> blue", "44.125", 12);
        check_lines("unsplittable", "43.875", 12);
        // Chromium reserves whole 1/64px units per shaped run. The next
        // flex item sees that same edge, including after trimming spaces.
        const auto check_width = [&](const char* style, const char* text, float width) {
            document->SetInnerRML(
                Rml::String("<div id='row' style='display:flex;width:240px;gap:12px'>"
                            "<div id='label' style='white-space:nowrap;flex:0 0 auto;") +
                style + "'>" + text +
                "</div><div id='track' style='flex:1 1 auto;height:12px'></div></div>");
            layout->Update();
            auto* label = document->GetElementById("label");
            auto* track = document->GetElementById("track");
            auto* row = document->GetElementById("row");
            assert(label && track && row);
            assert(label->GetBox().GetSize().x == width);
            assert(track->GetAbsoluteOffset(Rml::BoxArea::Border).x -
                       row->GetAbsoluteOffset(Rml::BoxArea::Border).x ==
                   width + 12);
            assert(track->GetBox().GetSize().x == 228 - width);
        };
        check_width("font-size:12.5px", "Sample", 41.25f);
        check_width("font-size:12.5px", "Sample   ", 41.25f);
        check_width("font-size:13px", "<span style='display:inline'>A</span>B", 14.3125f);
        check_width("font-size:10px", "<span style='display:inline;font-size:11px'>xy</span>AB",
                    23.109375f);
        // Equal shaping on both sides preserves the W-o kerning pair.
        check_width("font-family:segoe ui;font-size:13px",
                    "<span style='display:inline'>W</span>ord gaps", 62.421875f);
        document->Close();
        layout->Update();
    }
    Rml::RemoveContext("second-renderer");
    Rml::RemoveContext("font-coverage");
    Rml::ReleaseFontResources();
    const auto reloaded = engine.GetFontFaceHandle("segoe ui", Rml::Style::FontStyle::Normal,
                                                   Rml::Style::FontWeight::Normal, 13);
    assert(reloaded);
    engine.take_cpu_sample();
    assert(measured(reloaded, "Cache", context) == cache_width);
    assert(engine.take_cpu_sample().shapes == 1); // Released handles retain no shaped runs.
    // Releasing font resources also clears cached fallback widths.
    assert(measured(reloaded, missing, context) == missing_first);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 1 && sample.cache_hits == 0 && sample.mapping == 1);
    assert(measured(reloaded, missing, context) == missing_first);
    sample = engine.take_cpu_sample();
    assert(sample.width_fallback == 0 && sample.cache_hits == 1 && sample.mapping == 0);
    // Loading an actual fallback face (is_fallback=true) invalidates and updates fallback widths.
    if (const auto emoji_font = bbl::pal::find_system_font("Segoe UI Emoji", 400)) {
        const Rml::String tool = "\xf0\x9f\x9b\xa0";
        const float before_emoji = measured(reloaded, tool, context);
        engine.take_cpu_sample();
        assert(measured(reloaded, tool, context) == before_emoji);
        assert(engine.take_cpu_sample().cache_hits == 1);
        assert(engine.LoadFontFace(emoji_font->path.string(), emoji_font->face_index, "bbl-emoji",
                                   Rml::Style::FontStyle::Normal, Rml::Style::FontWeight::Normal,
                                   true));
        engine.take_cpu_sample();
        const float after_emoji = measured(reloaded, tool, context);
        sample = engine.take_cpu_sample();
        assert(sample.width_fallback == 1 && sample.cache_hits == 0 && sample.mapping == 1);
        assert(after_emoji > 0.f);
    }
    Rml::Shutdown();
    assert(recorder.textures.empty() && secondary.textures.empty());
    std::cout << "ui-win32-font-check: ok\n";
}