#include <bblite/pal_system_fonts.hpp>
#include <RmlUi/Core.h>
#include <RmlUi/Core/FontFaceCache.h>
#include <RmlUi/Core/FontGlyph.h>
#include "pal_ui_font_system.hpp"
#include "pal_ui_font_win32.hpp"
#include "pal_ui_style_properties.hpp"
#include <ft2build.h>
#include FT_FREETYPE_H
#include <cassert>
#include <cmath>
#include <limits>
#include <map>
#include <memory>
#include <tuple>
#include <vector>

namespace {
struct Clock final : Rml::SystemInterface {
    double now = 0;
    double GetElapsedTime() override { return now; }
};

struct Recorder final : Rml::RenderInterface {
    std::map<Rml::TextureHandle, std::vector<Rml::byte>> textures;
    std::size_t next = 1;
    Rml::TextureHandle drawn = 0;
    std::map<Rml::CompiledGeometryHandle, float> tops;
    Rml::TextureHandle image = 0;
    Rml::Matrix4f transform = Rml::Matrix4f::Identity();
    Rml::Vector4f image_center{};
    float device_glyph_top = 0;
    float glyph_top = 0, image_top = 0, background_top = 0;
    Rml::CompiledGeometryHandle CompileGeometry(Rml::Span<const Rml::Vertex> vertices,
                                                Rml::Span<const int>) override {
        const auto id = next++;
        tops.emplace(id, vertices[0].position.y);
        return id;
    }
    void RenderGeometry(Rml::CompiledGeometryHandle id, Rml::Vector2f offset,
                        Rml::TextureHandle texture) override {
        drawn = texture;
        if (texture && texture == image)
            image_center = transform * Rml::Vector4f{offset.x + 6.f, offset.y + 5.f, 0.f, 1.f};
        const float top = offset.y + tops.at(id);
        if (!texture)
            background_top = top;
        else if (texture == image)
            image_top = top;
        else {
            glyph_top = top;
            device_glyph_top = (transform * Rml::Vector4f{offset.x, top, 0, 1}).y;
        }
    }
    void ReleaseGeometry(Rml::CompiledGeometryHandle id) override { tops.erase(id); }
    Rml::TextureHandle LoadTexture(Rml::Vector2i& size, const Rml::String&) override {
        size = {12, 10};
        image = next++;
        textures[image] = {};
        return image;
    }
    Rml::TextureHandle GenerateTexture(Rml::Span<const Rml::byte> bytes, Rml::Vector2i) override {
        const auto id = next++;
        textures.emplace(id, std::vector<Rml::byte>(bytes.begin(), bytes.end()));
        return id;
    }
    void ReleaseTexture(Rml::TextureHandle id) override { assert(textures.erase(id) == 1); }
    void SetTransform(const Rml::Matrix4f* value) override {
        transform = value ? *value : Rml::Matrix4f::Identity();
    }
    Rml::LayerHandle PushLayer() override { return next++; }
    void PopLayer() override {}
    void CompositeLayers(Rml::LayerHandle, Rml::LayerHandle, Rml::BlendMode,
                         Rml::Span<const Rml::CompiledFilterHandle>) override {}
    Rml::CompiledFilterHandle CompileFilter(const Rml::String&, const Rml::Dictionary&) override {
        return next++;
    }
    void ReleaseFilter(Rml::CompiledFilterHandle) override {}
    void EnableScissorRegion(bool) override {}
    void SetScissorRegion(Rml::Rectanglei) override {}
};

void check_cache() {
    Rml::FontFaceCache<int, int, 4> cache;
    const auto request = [&](int key) {
        return cache.Get(key, [=] { return std::make_shared<int>(key); });
    };
    auto held = request(1);
    const std::weak_ptr<int> evicted = request(2);
    for (int i = 3; i < 100; ++i)
        request(i);
    assert(evicted.expired());
    assert(request(1) == held);
    // A live handle keeps its identity after leaving the hot set.
    for (int i = 100; i < 200; ++i)
        request(i);
    assert(request(1) == held);
    cache.Clear([](int& value) { value = -1; });
    assert(*held == -1 && request(1) != held);

    Rml::FontGlyph copy;
    std::weak_ptr<Rml::byte[]> bitmap;
    {
        Rml::FontGlyph glyph;
        glyph.bitmap_owned_data.reset(new Rml::byte[1]{123});
        glyph.bitmap_data = glyph.bitmap_owned_data.get();
        bitmap = glyph.bitmap_owned_data;
        copy = glyph;
    }
    assert(!bitmap.expired() && copy.bitmap_data[0] == 123);
    copy = {};
    assert(bitmap.expired());
}

void check_paint_origin(Rml::Context& layout, Recorder& recorder) {
    auto* document = layout.CreateDocument();
    document->SetInnerRML(
        "<div id='box' style='position:absolute;width:100px;height:80px;'>"
        "<div id='row' style='position:absolute;top:10.375px;width:90px;height:60px;"
        "background-color:#080;'>"
        "<div style='font-family:fixture;font-size:14px;line-height:20px;'>A</div>"
        "<img src='tile.png' style='position:absolute;top:30px;width:12px;height:10px;'/>"
        "</div></div>");
    document->Show();
    auto* box = document->GetElementById("box");
    auto* row = document->GetElementById("row");
    const auto paint = [&](const char* containment, float top) {
        box->SetProperty("top", std::to_string(top) + "px");
        box->SetProperty("contain", containment);
        layout.Update();
        recorder.glyph_top = recorder.image_top = recorder.background_top = -1;
        layout.Render();
        assert(recorder.glyph_top >= 0 && recorder.image_top >= 0);
        assert(row->GetAbsoluteOffset(Rml::BoxArea::Border).y == top + 10.375f);
        return std::pair{recorder.glyph_top, recorder.image_top};
    };
    const auto origin = paint("none", 0);
    // Paint containment snaps the box origin separately from its contents.
    assert(paint("paint", .375f) == origin);
    assert(recorder.background_top == 10);
    assert(paint("layout paint", .375f) == origin);
    const auto moved = paint("content", .625f);
    assert(moved.first == origin.first + 1 && moved.second == origin.second + 1);
    assert(paint("layout", .375f).second == moved.second);
    assert(recorder.background_top == 11);
    assert(paint("paint", .375f) == origin);
    // Transform hints establish an origin even with no matrix. Translate alone does not.
    for (const char* value :
         {"transform", "opacity, transform", "rotate", "scale", "perspective", "transform-style"}) {
        box->SetProperty("will-change", value);
        assert(paint("none", .375f) == origin);
        assert(recorder.background_top == 10);
        assert(paint("none", .625f) == moved);
    }
    for (const char* value : {"opacity", "translate", "filter", "auto"}) {
        box->SetProperty("will-change", value);
        assert(paint("none", .375f).second == moved.second);
    }
    box->SetProperty("will-change", "transform");
    assert(paint("none", .375f) == origin);
    box->RemoveProperty("will-change");
    assert(paint("none", .375f).second == moved.second);
    // Rotating the row paints its children in the row's local axes. A translation alone does not.
    auto* tile = row->GetChild(1);
    tile->SetProperty("top", "30.375px");
    assert(paint("paint", .375f).second == moved.second);
    row->SetProperty("contain", "paint");
    assert(paint("paint", .375f).second == origin.second);
    row->SetProperty("contain", "none");
    row->SetProperty("transform", "rotate(2deg)");
    assert(paint("paint", .375f).second == origin.second);
    row->SetProperty("transform", "translateX(1px)");
    assert(paint("paint", .375f).second == moved.second);
    document->Close();
    layout.Update();
    assert(Rml::ReleaseTexture("tile.png"));
}

void check_scrolled_layer(Rml::Context& layout, Recorder& recorder, Clock& clock) {
    for (const auto& test :
         std::vector<std::tuple<int, int, int, bool, bool>>{{100, 76, 400, false, true},
                                                            {100, 76, 400, true, false},
                                                            {100, 76, 2000, false, false},
                                                            {600, 200, 2000, false, true}}) {
        const auto [width, height, distance, hidden, retained] = test;
        auto* document = layout.LoadDocumentFromMemory(R"(<rml><head><style>
            @keyframes glow { from { opacity:.9; } to { opacity:.99; } }
            #panel { position:absolute; top:.375px; width:620px; height:220px; transform:scale(.8); transition:transform 240ms ease; animation:glow 2s linear infinite alternate; }
            #panel.open { transform:scale(1); }
            #view { display:block; position:relative; overflow:auto; }
            scrollbarvertical { width:10px; }
            scrollbarhorizontal { height:10px; }
            #row { display:block; position:absolute; left:0; width:52px; height:48px; background-color:#080; }
            img { position:absolute; left:8px; top:20px; width:12px; height:10px; }
        </style></head><body><div id="panel"><div id="view"><div id="row"><img src="tile.png"/></div>
        <div style="display:block;width:1px;height:2400px;"></div></div></div></body></rml>)");
        assert(document);
        auto* panel = document->GetElementById("panel");
        auto* view = document->GetElementById("view");
        auto* row = document->GetElementById("row");
        view->SetProperty("width", std::to_string(width) + "px");
        view->SetProperty("height", std::to_string(height) + "px");
        if (hidden)
            view->SetProperty("overflow", "hidden");
        row->SetProperty("top", std::to_string(distance + 10) + ".375px");
        document->Show();
        const auto tick = [&] {
            clock.now += .04;
            layout.Update();
            recorder.image_top = recorder.background_top = -1;
            layout.Render();
        };
        tick();
        tick();
        assert(view->GetClientWidth() == width - (hidden ? 0 : 10));
        panel->SetClass("open", true);
        for (int i = 0; i < 10; ++i)
            tick();
        view->SetScrollTop(static_cast<float>(distance));
        tick();
        tick();
        assert(row->GetAbsoluteOffset(Rml::BoxArea::Border).y == 10.75f);
        assert(recorder.image_top == (retained ? 30.f : 31.f));
        assert(recorder.background_top == (retained ? 10.f : 11.f));
        view->SetScrollTop(1851);
        tick();
        view->SetScrollTop(static_cast<float>(distance));
        tick();
        assert(recorder.image_top == (retained ? 30.f : 31.f));
        assert(recorder.background_top == (retained ? 10.f : 11.f));
        row->SetProperty("left", "2px");
        tick();
        assert(recorder.image_top == 31 && recorder.background_top == 11);
        document->Close();
        layout.Update();
        assert(Rml::ReleaseTexture("tile.png"));
    }
}

void check_scaled_baseline(Rml::Context& layout, Recorder& recorder) {
    auto* document = layout.CreateDocument();
    document->SetInnerRML(
        "<div id='box' style='position:absolute;left:8px;width:58px;height:50px;transform:scale(.375);'>"
        "<div id='label' style='position:absolute;left:12px;width:30px;font-family:fixture;"
        "font-size:16px;line-height:20px;'>A</div></div>");
    document->Show();
    auto* box = document->GetElementById("box");
    auto* label = document->GetElementById("label");
    const auto top = [&](const char* parent_y, const char* text_y) {
        box->SetProperty("top", parent_y);
        label->SetProperty("top", text_y);
        layout.Update();
        recorder.device_glyph_top = -1;
        layout.Render();
        assert(recorder.device_glyph_top >= 0);
        return recorder.device_glyph_top;
    };
    // Parent and line each cross one independent snapping boundary, as in Chromium.
    const float initial = top("8px", "10px");
    assert(top("8.375px", "10px") == initial);
    assert(top("8.5px", "10px") == initial + 1);
    const float next = top("8px", "10.5px");
    assert(top("8.5px", "10.5px") == next + 1);
#if defined(_WIN32)
    assert(next == initial + 1);
#endif
    // A non-binary scale must not turn a fractional origin into a one-pixel jump.
    label->SetProperty("font-size", "13px");
    box->SetProperty("transform-origin", "0 0");
    box->SetProperty("transform", "scale(.9)");
    const float reference = top("8px", "10px");
    assert(std::abs(top("8.125px", "10px") - reference) < .001f);
    assert(std::abs(top("8.5px", "10px") - reference - 1) < .001f);
    document->Close();
    layout.Update();
}

void check_transform_origin(Rml::Context& layout, Recorder& recorder) {
    auto* document = layout.CreateDocument();
    document->SetInnerRML(
        "<div id='parent' style='position:absolute;width:60px;height:60px;'>"
        "<img id='tile' src='tile.png' style='position:absolute;left:8.375px;top:10.5px;"
        "width:12px;height:10px;'/></div>");
    document->Show();
    auto* parent = document->GetElementById("parent");
    auto* tile = document->GetElementById("tile");
    for (const char* transform : {"rotate(180deg)", "scale(-1)", "rotate(90deg)", "scale(.5)"}) {
        tile->SetProperty("transform", transform);
        layout.Update();
        recorder.image_center = {};
        layout.Render();
        // Painted geometry rotates around the snapped center, not the layout center.
        assert(std::abs(recorder.image_center.x - 14.f) < .001f);
        assert(std::abs(recorder.image_center.y - 16.f) < .001f);
        const auto* matrix = tile->GetTransformMatrix();
        assert(matrix);
        const auto center = *matrix * Rml::Vector4f{14.375f, 15.5f, 0, 1};
        assert(std::abs(center.x - 14.375f) < .001f && std::abs(center.y - 15.5f) < .001f);
        Rml::Vector2f hit{center.x, center.y};
        assert(tile->Project(hit));
        assert(std::abs(hit.x - 14.375f) < .001f && std::abs(hit.y - 15.5f) < .001f);
    }
    parent->SetProperty("top", ".375px");
    parent->SetProperty("transform", "rotate(180deg)");
    layout.Update();
    layout.Render();
    assert(std::abs(recorder.image_center.y - 44.f) < .001f);
    tile->RemoveProperty("transform");
    tile->SetProperty("top", "10.375px");
    parent->SetProperty("transform", "scale(.5)");
    parent->SetProperty("transform-origin", "0 0");
    layout.Update();
    layout.Render();
    assert(std::abs(recorder.image_center.y - 7.5f) < .001f);
    document->Close();
    layout.Update();
    assert(Rml::ReleaseTexture("tile.png"));
}

void check_layer_origin(Rml::Context& layout, Recorder& recorder, Clock& clock) {
    auto* document = layout.CreateDocument();
    assert(document);
    const Rml::String sheet = R"(
        body { --ink:#222; --family:fixture; --size:14px; --zoom:1; zoom:var(--zoom); }
        @keyframes glow { from { opacity:.9; } to { opacity:.99; } }
        .panel { position:absolute; width:100px; height:80px; transform:scale(.8); transition:transform 240ms ease; animation:glow 2s linear infinite alternate; }
        .panel.open { transform:scale(1); }
        .row { position:absolute; top:10.375px; width:90px; height:60px; background-color:#080; color:var(--ink); }
        .label { font:normal var(--size)/20px var(--family); }
    )";
    document->SetStyleSheetContainer(Rml::Factory::InstanceStyleSheetString(sheet));
    document->SetInnerRML("<div class='panel' id='panel'></div>");
    const auto row =
        "<div class='row' id='row'><div class='label' id='label'>A</div>"
        "<img src='tile.png' style='position:absolute;top:30px;width:12px;height:10px;'/></div>";
    auto* panel = document->GetElementById("panel");
    panel->SetInnerRML(row);
    document->Show();
    const auto paint = [&](int count) {
        for (int i = 0; i < count; ++i) {
            clock.now += .04;
            layout.Update();
            recorder.glyph_top = recorder.image_top = recorder.background_top = -1;
            layout.Render();
        }
        assert(recorder.glyph_top >= 0 && recorder.image_top >= 0 && recorder.background_top >= 0);
    };
    paint(2);
    panel->SetClass("open", true);
    paint(10);
    const float glyph = recorder.glyph_top;
    panel->SetClass("open", false);
    panel->SetProperty("top", ".375px");
    paint(10);
    panel->SetClass("open", true);
    paint(10);
    assert(document->GetElementById("row")->GetAbsoluteOffset(Rml::BoxArea::Border).y == 10.75f);
    assert(recorder.glyph_top == glyph && recorder.image_top == 40 &&
           recorder.background_top == 10);
    // A regenerated sheet may use different viewport units elsewhere while this
    // layer's inherited colors, zoom and font shorthand resolve to the same values.
    layout.SetDimensions({639, 240});
    document->SetStyleSheetContainer(
        Rml::Factory::InstanceStyleSheetString(sheet + ".unused { width:32px; }"));
    paint(2);
    assert(recorder.glyph_top == glyph && recorder.image_top == 40 &&
           recorder.background_top == 10);
    // Repainting the text and image does not move the untouched background.
    document->GetElementById("label")->SetProperty("color", "#123456");
    paint(1);
    assert(recorder.glyph_top == glyph + 1 && recorder.image_top == 41 &&
           recorder.background_top == 10);
    // Changing only the layer's position preserves each item's last raster origin.
    panel->SetProperty("top", ".125px");
    paint(1);
    assert(recorder.glyph_top == glyph + 1 && recorder.image_top == 41 &&
           recorder.background_top == 10);
    panel->SetProperty("top", ".375px");
    paint(1);
    // A reattached subtree cannot reuse the previous layer's background origin.
    auto detached = panel->RemoveChild(panel->GetChild(0));
    panel->AppendChild(std::move(detached));
    paint(1);
    assert(recorder.glyph_top == glyph + 1 && recorder.image_top == 41 &&
           recorder.background_top == 11);
    document->SetStyleSheetContainer(
        Rml::Factory::InstanceStyleSheetString(sheet + "body { --size:16px; --ink:#443322; }"));
    paint(2);
    assert(document->GetElementById("label")->GetComputedValues().font_size() == 16);
    assert(document->GetElementById("row")->GetComputedValues().color().red == 68);
    // A non-scaling effect retains the fractional paint origin until the layer ends.
    panel->SetClassNames("");
    panel->SetProperty("position", "absolute");
    panel->SetProperty("will-change", "opacity");
    panel->SetInnerRML(row);
    paint(2);
    assert(recorder.image_top == 41 && recorder.background_top == 11);
    panel->SetProperty("top", ".625px");
    paint(2);
    assert(recorder.image_top == 42 && recorder.background_top == 12);
    panel->SetProperty("will-change", "auto");
    paint(2);
    assert(recorder.image_top == 41 && recorder.background_top == 11);
    panel->SetProperty("will-change", "opacity");
    paint(2);
    assert(recorder.image_top == 41 && recorder.background_top == 11);
    panel->SetProperty("top", ".375px");
    paint(2);
    assert(recorder.image_top == 40 && recorder.background_top == 10);
    layout.SetDimensions({640, 240});
    document->Close();
    layout.Update();
    assert(Rml::ReleaseTexture("tile.png"));
}

void check_engine(bool windows) {
    Recorder recorder;
    Clock system;
    Rml::SetSystemInterface(&system);
    Rml::SetRenderInterface(&recorder);
    assert(Rml::Initialise());
    bbl::pal::register_ui_style_properties();
    auto* freetype = Rml::GetFontEngineInterface();
    auto* renderer = freetype;
#if defined(_WIN32)
    std::unique_ptr<bbl::pal::Win32UiFontEngine> platform;
    if (windows) {
        platform = std::make_unique<bbl::pal::Win32UiFontEngine>(*renderer);
        renderer = platform.get();
    }
#endif
    bbl::pal::SystemUiFontEngine engine(*renderer, "fixture");
    Rml::SetFontEngineInterface(&engine);
    const auto font = bbl::pal::find_system_font(
#if defined(_WIN32)
        "Segoe UI",
#elif defined(__APPLE__)
        "Helvetica",
#else
        "sans-serif",
#endif
        400);
    assert(font);
    assert(engine.LoadFontFace(font->path.string(), font->face_index, "fixture",
                               Rml::Style::FontStyle::Normal, Rml::Style::FontWeight::Normal,
                               false));
    const auto fallback_font = bbl::pal::find_system_font(
#if defined(_WIN32)
        "Segoe UI Symbol",
#elif defined(__APPLE__)
        "Apple Symbols",
#else
        "Noto Sans Symbols 2",
#endif
        400);
    assert(fallback_font);
    assert(engine.LoadFontFace(fallback_font->path.string(), fallback_font->face_index, "symbols",
                               Rml::Style::FontStyle::Normal, Rml::Style::FontWeight::Normal,
                               true));
    FT_Library coverage_library = nullptr;
    FT_Face primary_face = nullptr, symbol_face = nullptr;
    assert(FT_Init_FreeType(&coverage_library) == 0);
    assert(FT_New_Face(coverage_library, font->path.string().c_str(), font->face_index,
                       &primary_face) == 0);
    assert(FT_New_Face(coverage_library, fallback_font->path.string().c_str(),
                       fallback_font->face_index, &symbol_face) == 0);
    FT_UInt glyph_index = 0;
    FT_ULong missing_point = FT_Get_First_Char(symbol_face, &glyph_index);
    while (glyph_index &&
           (missing_point < 0x2000 || FT_Get_Char_Index(primary_face, missing_point)))
        missing_point = FT_Get_Next_Char(symbol_face, missing_point, &glyph_index);
    assert(glyph_index);
    const auto symbol = Rml::StringUtilities::ToUTF8(static_cast<Rml::Character>(missing_point));
    FT_Done_Face(symbol_face);
    FT_Done_Face(primary_face);
    FT_Done_FreeType(coverage_library);
    const auto request = [&](float size) {
        return renderer->GetFontFaceHandle("fixture", Rml::Style::FontStyle::Normal,
                                           Rml::Style::FontWeight::Normal, size);
    };
    assert(!request(0) && !request(-1) && !request(std::numeric_limits<float>::quiet_NaN()) &&
           !request(std::numeric_limits<float>::infinity()));
    auto fractional = request(11.52f);
    const auto integral = request(11.f);
    assert(fractional && integral && fractional != integral && request(11.52f) == fractional);
    assert(renderer->GetFontMetrics(fractional).size == 11.52f);
    const Rml::String language = "en";
    const Rml::TextShapingContext shaping{language};
    const Rml::String text(16, 'W');
    const auto width = [&](Rml::FontFaceHandle handle) {
        return renderer->GetStringWidth(handle, text, shaping, Rml::Character::Null);
    };
    const float fractional_width = width(fractional);
    const auto measure = [&](Rml::StringView value) {
        return renderer->GetStringWidth(fractional, value, shaping, Rml::Character::Null);
    };
    std::weak_ptr<void> fallback_sized;
    {
        auto symbols = freetype->GetFontFaceHandle("symbols", Rml::Style::FontStyle::Normal,
                                                   Rml::Style::FontWeight::Normal, 11.52f);
        fallback_sized = symbols;
        const float symbol_width =
            freetype->GetStringWidth(symbols, symbol, shaping, Rml::Character::Null);
        assert(symbol_width > 0 && std::abs(measure(symbol) - symbol_width) < .001f);
        assert(std::abs(measure("A" + symbol + "B") -
                        (measure("A") + symbol_width + measure("B"))) < .001f);
    }
    assert(fractional_width > width(integral));
    assert(request(.5f) && renderer->GetFontMetrics(request(.5f)).size == .5f);
    assert(width(request(.5f)) < width(request(1.f)));
    if (!windows) {
        // Independent FreeType metrics at the requested 26.6 size, with no CSS integer cast.
        FT_Library library = nullptr;
        FT_Face face = nullptr;
        assert(FT_Init_FreeType(&library) == 0);
        assert(FT_New_Face(library, font->path.string().c_str(), font->face_index, &face) == 0);
        assert(FT_Set_Char_Size(face, 0, static_cast<FT_F26Dot6>(std::lround(11.52 * 64)), 0, 0) ==
               0);
        assert(FT_Load_Char(face, 'W', FT_LOAD_COLOR) == 0);
        assert(std::abs(fractional_width - 16.0 * face->glyph->linearHoriAdvance / 65536.0) < .001);
        FT_Done_Face(face);
        FT_Done_FreeType(library);
    }
    auto* layout = Rml::CreateContext("fractional", {640, 240});
    assert(layout);
    check_scrolled_layer(*layout, recorder, system);
    check_transform_origin(*layout, recorder);
    check_scaled_baseline(*layout, recorder);
    check_layer_origin(*layout, recorder, system);
    check_paint_origin(*layout, recorder);
    auto* document = layout->CreateDocument();
    document->SetAttribute("style", "font-family:fixture;font-size:11.52px;");
    document->SetInnerRML("<div id='parent'><span id='child'>WWWW</span></div>");
    document->Show();
    layout->Update();
    auto* parent = document->GetElementById("parent");
    auto* child = document->GetElementById("child");
    assert(renderer->GetFontMetrics(child->GetFontFaceHandle()).size == 11.52f);
    auto* text_element = rmlui_dynamic_cast<Rml::ElementText*>(child->GetChild(0));
    assert(text_element);
    Rml::String words = "i";
    for (int i = 0; i < 31; ++i)
        words += " i";
    text_element->SetText(words);
    const float exact_width =
        renderer->GetStringWidth(fractional, words, shaping, Rml::Character::Null);
    Rml::String line;
    int length = 0;
    float line_width = 0;
    text_element->GenerateLine(line, length, line_width, 0, exact_width + .1f, 0, true, true,
                               false);
    assert(line == words && std::abs(line_width - exact_width) < .1f);
    auto detached = parent->RemoveChild(child);
    const auto detached_face = detached->GetFontFaceHandle();

    const auto pixels = [&](Rml::FontFaceHandle handle, const Rml::String& value) {
        Rml::TexturedMeshList meshes;
        assert(renderer->GenerateString(layout->GetRenderManager(), handle, {}, value, {0, 30},
                                        Rml::Colourb{255, 255, 255}.ToPremultiplied(), 1, shaping,
                                        meshes) > 0);
        assert(!meshes.empty());
        auto geometry = layout->GetRenderManager().MakeGeometry(std::move(meshes[0].mesh));
        geometry.Render({}, meshes[0].texture);
        return recorder.textures.at(recorder.drawn);
    };
    const auto fallback_pixels = pixels(fractional, symbol);
    const auto original_pixels = pixels(fractional, "W");
    assert(original_pixels != pixels(integral, "W"));
    std::vector<std::weak_ptr<void>> old_sizes;
    for (int i = 0; i < 256; ++i) {
        auto face = request(12.f + float(i) / 256.f);
        old_sizes.emplace_back(face);
        pixels(face, symbol);
        parent->SetProperty("font-size", std::to_string(12.f + float(i) / 256.f) + "px");
        layout->Update();
    }
    std::size_t live = 0;
    for (const auto& face : old_sizes)
        live += !face.expired();
    assert(live > 0 && live <= 128);
    assert(fallback_sized.expired());
    assert(pixels(fractional, symbol) == fallback_pixels);
    assert(width(fractional) == fractional_width && pixels(fractional, "W") == original_pixels);
    assert(detached->GetFontFaceHandle() == detached_face);
    parent->AppendChild(std::move(detached));
    parent->SetProperty("font-size", "11.25px");
    layout->Update();
    assert(renderer->GetFontMetrics(child->GetFontFaceHandle()).size == 11.25f);
    parent->SetProperty("font-size", "11.52dp");
    layout->SetDensityIndependentPixelRatio(1.25f);
    layout->Update();
    assert(std::abs(renderer->GetFontMetrics(child->GetFontFaceHandle()).size - 14.4f) < .0001f);
    parent->SetProperty("font-size", "0px");
    layout->Update();
    assert(!child->GetFontFaceHandle());
    Rml::ReleaseFontResources();
    assert(recorder.textures.empty());
    assert(request(11.52f) != fractional);
    Rml::Shutdown();
    assert(recorder.textures.empty());
}
} // namespace

int main() {
    check_cache();
    check_engine(false);
#if defined(_WIN32)
    check_engine(true);
#endif
}
