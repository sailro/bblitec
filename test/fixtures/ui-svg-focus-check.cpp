#include "pal_ui_rml.cpp"
#include "pal_platform_events.hpp"
#include <cassert>

namespace bbl {
std::string asset_path(const std::string&) {
    throw std::runtime_error("Unexpected SVG focus asset read");
}
} // namespace bbl
namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected SVG focus asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

// Chromium, one device pixel per CSS pixel. Check the texture RmlUi actually uploads.
static void check_svg_coverage(bbl::Engine& engine, bbl::pal::UiRmlRuntime& runtime) {
    using namespace bbl;
    const auto host = ui_create_element(engine, "div");
    ui_set_inner_rml(
        engine, host,
        R"svg(<svg xmlns="http://www.w3.org/2000/svg" width="18" height="12" viewBox="0 0 18 12">
        <rect width="18" height="12" fill="#ffffff"/>
        <g fill="#000000">
            <circle cx="2" cy="2" r="0.3"/><circle cx="4.5" cy="3.5" r="0.4"/><circle cx="3" cy="6" r="0.5"/>
            <g transform="translate(12 6) rotate(34)">
                <path d="M-3 -2H3v.6h-6zM-3 -.4H3v.6h-6zM-3 1.2H3v.6h-6z"/>
                <rect x="-.5" y="-3" width="1" height="6" fill="#ffffff"/>
            </g>
        </g>
        <rect x="1" y="9" width="4" height="2" fill="#11804a"/>
    </svg>)svg");
    ui_append_to_root(engine, host);
    pal::update_ui_rml_runtime(runtime, 320, 240);
    const auto& frame = pal::record_ui_rml_frame(runtime, 320, 240);
    const auto texture = std::ranges::find_if(
        frame.textures, [](const auto& t) { return t.width == 18 && t.height == 12 && t.rgba; });
    assert(texture != frame.textures.end());
    const auto sample = [&](int x, int y, int red, int tolerance) {
        const auto actual = texture->rgba->at((y * 18 + x) * 4);
        if (std::abs(actual - red) > tolerance)
            throw std::runtime_error("SVG coverage at " + std::to_string(x) + "," +
                                     std::to_string(y) + ": " + std::to_string(actual));
    };
    sample(1, 1, 208, 6);
    sample(4, 3, 51, 2);
    sample(2, 5, 174, 8);
    sample(10, 2, 191, 2);
    sample(10, 3, 127, 2);
    sample(11, 6, 255, 8);
    sample(3, 9, 17, 0);
}

// An SVG alpha mask needs only the SVG plugin, not a second raster image decoder.
static void check_svg_mask(bbl::Engine& engine, bbl::pal::UiRmlRuntime& runtime) {
    using namespace bbl;
    const auto box = ui_create_element(engine, "div");
    ui_set_attribute(engine, box, "style",
                     "position:absolute;width:20px;height:10px;background-color:#123456;");
    const auto image = js::string_to_base64(
        R"(<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"><rect width="1" height="1"/></svg>)");
    ui_set_style_property(engine, box, "bbl-mask-image",
                          "url(data:image/svg+xml;base64," + image + ")");
    ui_append_to_root(engine, box);
    pal::update_ui_rml_runtime(runtime, 320, 240);
    const auto& frame = pal::record_ui_rml_frame(runtime, 320, 240);
    const std::vector<std::uint8_t> expected{0x12, 0x34, 0x56, 255, 0, 0, 0, 0};
    assert(std::ranges::any_of(frame.textures, [&](const auto& texture) {
        return texture.width == 2 && texture.height == 1 && texture.rgba &&
               *texture.rgba == expected;
    }));
    ui_remove(engine, box);
}

// The painted shape, its client rectangle and the pointer target share one viewport.
static void check_svg_viewport(bbl::Engine& engine, bbl::pal::UiRmlRuntime& runtime) {
    using namespace bbl;
    const auto root = ui_create_svg_element(engine, "svg");
    const auto mark = ui_create_svg_element(engine, "rect");
    ui_set_attribute(engine, root, "viewBox", "10 20 100 100");
    ui_set_attribute(engine, root, "style",
                     "position:absolute;left:20px;top:15px;width:160px;height:100px;");
    ui_set_attribute(engine, mark, "x", "50");
    ui_set_attribute(engine, mark, "y", "60");
    ui_set_attribute(engine, mark, "width", "20");
    ui_set_attribute(engine, mark, "height", "20");
    ui_set_attribute(engine, mark, "fill", "red");
    ui_set_style_property(engine, mark, "pointer-events", "fill");
    ui_append_child(engine, root, mark);
    ui_append_to_root(engine, root);
    const auto check = [&](int x, int y, int width, int height) {
        pal::update_ui_rml_runtime(runtime, 320, 240);
        runtime.sync_client_rects(true, nullptr);
        const auto matrix = ui_svg_screen_ctm(engine, root);
        assert(matrix && std::abs((*matrix)->a * 20 - width) < .001 &&
               std::abs((*matrix)->d * 20 - height) < .001);
        const auto bounds = ui_get_client_rect(engine, mark);
        assert(std::abs(bounds.left - 20 - x) < .001 && std::abs(bounds.top - 15 - y) < .001);
        assert(std::abs(bounds.bounding_width - width) < .001 &&
               std::abs(bounds.bounding_height - height) < .001);
        const auto& frame = pal::record_ui_rml_frame(runtime, 320, 240);
        const auto texture = std::ranges::find_if(frame.textures, [](const auto& t) {
            return t.width == 160 && t.height == 100 && t.rgba;
        });
        assert(texture != frame.textures.end());
        for (int j = 0; j < 100; ++j) {
            for (int i = 0; i < 160; ++i) {
                const bool inside = i >= x && i < x + width && j >= y && j < y + height;
                assert((texture->rgba->at((j * 160 + i) * 4 + 3) > 127) == inside);
                if (j == y + height / 2 || i == x + width / 2)
                    assert((runtime.svg_hit(root, {20.5f + i, 15.5f + j}) == mark) == inside);
            }
        }
    };
    check(70, 40, 20, 20);
    ui_set_attribute(engine, root, "preserveAspectRatio", "none");
    check(64, 40, 32, 20);
    ui_set_attribute(engine, root, "preserveAspectRatio", "xMinYMin meet");
    check(40, 40, 20, 20);
    ui_set_attribute(engine, root, "preserveAspectRatio", "xMaxYMax slice");
    check(64, 4, 32, 32);
    ui_remove_attribute(engine, root, "preserveAspectRatio");
    check(70, 40, 20, 20);
    ui_set_style_property(engine, mark, "pointer-events", "stroke");
    ui_set_attribute(engine, mark, "stroke-width", "6");
    const auto hit = [&](float dx, float dy) {
        pal::update_ui_rml_runtime(runtime, 320, 240);
        return runtime.svg_hit(root, {110 + dx, 75 + dy}) == mark;
    };
    assert(hit(2.5f, 2.5f) && !hit(3.5f, 2.5f));
    ui_set_attribute(engine, mark, "stroke-linejoin", "round");
    assert(!hit(2.5f, 2.5f) && hit(2, 2));
    ui_set_attribute(engine, mark, "stroke-linejoin", "bevel");
    assert(!hit(2, 2) && hit(1.5f, 1.5f));
    ui_set_attribute(engine, mark, "rx", "8");
    assert(!hit(1.5f, 1.5f));
    ui_set_style_property(engine, mark, "pointer-events", "fill");
    ui_remove_attribute(engine, mark, "rx");
    // Without a viewBox, user units are CSS pixels even when the element's CSS
    // dimensions override its intrinsic dimensions.
    ui_remove_attribute(engine, root, "viewBox");
    ui_set_attribute(engine, root, "width", "100");
    ui_set_attribute(engine, root, "height", "100");
    check(50, 60, 20, 20);
    ui_set_attribute(engine, mark, "x", "10");
    ui_set_attribute(engine, mark, "y", "10");
    check(10, 10, 20, 20);
    // Keep the 160 by 100 texture size fixed: only the user-unit scale changes.
    ui_set_style_property(engine, root, "zoom", "2");
    ui_set_style_property(engine, root, "width", "80px");
    ui_set_style_property(engine, root, "height", "50px");
    ui_set_style_property(engine, root, "left", "10px");
    ui_set_style_property(engine, root, "top", "7.5px");
    check(20, 20, 40, 40);
    ui_set_attribute(engine, root, "viewBox", "0 0 100 100");
    check(40, 10, 20, 20);

    // One group's client box combines its shapes, even when neither takes input.
    ui_set_inner_html(engine, root,
                      "<g pointer-events='none'><rect width='4' height='6'/>"
                      "<rect x='10' y='10' width='20' height='20'/></g>");
    const auto group = ui_element(engine, root).children.at(0);
    pal::update_ui_rml_runtime(runtime, 320, 240);
    const auto together = ui_get_client_rect(engine, group);
    assert(together.offset_width == 30 && together.offset_height == 30);
    ui_remove(engine, ui_element(engine, group).children.at(1));
    pal::update_ui_rml_runtime(runtime, 320, 240);
    const auto remaining = ui_get_client_rect(engine, group);
    assert(remaining.offset_width == 4 && remaining.offset_height == 6);

    // An initially unmatched sibling rule can start selecting a retained shape.
    const auto sheet = ui_create_element(engine, "style");
    const auto lead = ui_create_element(engine, "div");
    const auto parent = ui_create_element(engine, "div");
    ui_append_to_root(engine, sheet);
    ui_append_to_root(engine, lead);
    ui_append_to_root(engine, parent);
    ui_append_child(engine, parent, root);
    ui_set_attribute(engine, parent, "class", "frame");
    const std::string selector = ".on + .frame rect";
    ui_add_style_rule(engine, sheet,
                      {.selector = UiStyleSelectorKind::Sequence,
                       .primary = selector,
                       .style = "fill:#123456;",
                       .sequence = parse_ui_selector_list(selector).at(0)});
    const auto selected = [&] {
        pal::update_ui_rml_runtime(runtime, 320, 240);
        return runtime.projected_elements.at(root.value).svg_markup.find("#123456") !=
               std::string::npos;
    };
    assert(!selected());
    ui_set_attribute(engine, lead, "class", "on");
    assert(selected());
    ui_remove_attribute(engine, lead, "class");
    assert(!selected());
    ui_remove(engine, parent);
    ui_remove(engine, lead);
    ui_remove(engine, sheet);

    // Scaling snaps the ancestor's paint origin independently from the SVG
    // inside it. The DOM rectangle and screen matrix keep both fractions.
    const auto host = ui_create_element(engine, "div");
    ui_set_attribute(engine, host, "style",
                     "position:absolute;left:8.375px;top:8.375px;width:40px;height:40px;"
                     "transform-origin:0 0;transform:scale(.5)");
    const auto tile = ui_create_svg_element(engine, "svg");
    ui_set_attribute(
        engine, tile, "style",
        "position:absolute;display:block;left:4.375px;top:4.375px;width:16px;height:16px;");
    ui_set_attribute(engine, tile, "viewBox", "0 0 16 16");
    ui_set_inner_html(engine, tile, "<rect width='16' height='16' fill='#000'/>");
    ui_append_child(engine, host, tile);
    ui_append_to_root(engine, host);
    pal::update_ui_rml_runtime(runtime, 320, 240);
    runtime.sync_client_rects(true, nullptr);
    const auto ctm = ui_svg_screen_ctm(engine, tile);
    assert(ctm && std::abs((*ctm)->e - 10.5625) < .001);
    const auto& painted = pal::record_ui_rml_frame(runtime, 320, 240);
    const auto texture = std::ranges::find_if(
        painted.textures, [](const auto& t) { return t.width == 16 && t.height == 16 && t.rgba; });
    assert(texture != painted.textures.end());
    const auto draw = std::ranges::find_if(
        painted.draws, [&](const auto& item) { return item.texture_id == texture->id; });
    assert(draw != painted.draws.end());
    const auto& corner = painted.vertices.at(painted.indices.at(draw->first_index));
    assert(std::abs(corner.x - 10.f) < .001f && std::abs(corner.y - 10.f) < .001f);
    // A reduced transform layer filters transparent texels around the SVG.
    // Its triangle boundaries cover complete device pixels rather than
    // applying a second edge mask to the same bilinear sample.
    ui_set_style_property(engine, host, "will-change", "transform");
    ui_set_style_property(engine, host, "transform", "scale(.75)");
    ui_set_style_property(engine, tile, "left", "5px");
    ui_set_style_property(engine, tile, "top", "5px");
    const auto verify_layer = [&] {
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto& layer = pal::record_ui_rml_frame(runtime, 320, 240);
        const auto image = std::ranges::find_if(layer.textures, [](const auto& t) {
            return t.width == 18 && t.height == 18 && t.rgba;
        });
        assert(image != layer.textures.end());
        const auto painted_tile = std::ranges::find_if(
            layer.draws, [&](const auto& item) { return item.texture_id == image->id; });
        assert(painted_tile != layer.draws.end());
        const auto& a = layer.vertices.at(layer.indices.at(painted_tile->first_index));
        const auto& b = layer.vertices.at(layer.indices.at(painted_tile->first_index + 5));
        assert(a.x == 11 && a.y == 11 && b.x == 24 && b.y == 24);
        const auto alpha = [&](float x) {
            const auto u = std::lerp(a.u, b.u, (x - a.x) / (b.x - a.x));
            return pal::UiSnapshotSurface::sample(
                image->width, image->height, u, .5f, false, [&](int col, int row) {
                    return pal::UiSnapshotSurface::Pixel{
                        0, 0, 0, image->rgba->at((row * image->width + col) * 4 + 3) / 255.f};
                })[3];
        };
        assert(std::abs(alpha(11.5f) - 1.f / 6) < .002f &&
               std::abs(alpha(23.5f) - 5.f / 6) < .002f);
        return image->id;
    };
    const auto id = verify_layer();
    assert(verify_layer() == id);
    ui_set_style_property(engine, tile, "will-change", "transform");
    pal::update_ui_rml_runtime(runtime, 320, 240);
    const auto& own = pal::record_ui_rml_frame(runtime, 320, 240);
    assert(std::ranges::none_of(own.textures, [&](const auto& t) { return t.id == id; }));
    ui_set_style_property(engine, tile, "will-change", "auto");
    assert(verify_layer() == id);
    ui_set_style_property(engine, host, "will-change", "auto");
    pal::update_ui_rml_runtime(runtime, 320, 240);
    const auto& restored = pal::record_ui_rml_frame(runtime, 320, 240);
    assert(std::ranges::none_of(restored.textures, [&](const auto& t) { return t.id == id; }));
    // Enlarging the layer resolves coverage at the device phase without
    // changing the DOM transform. Unchanged samples retain their texture.
    ui_set_style_property(engine, host, "will-change", "transform");
    ui_set_style_property(engine, host, "transform", "scale(1.25)");
    ui_set_style_property(engine, tile, "top", "6px");
    const auto enlarged = [&](unsigned size, float x, float y) {
        pal::update_ui_rml_runtime(runtime, 320, 240);
        runtime.sync_client_rects(true, nullptr);
        const auto& layer = pal::record_ui_rml_frame(runtime, 320, 240);
        const auto image = std::ranges::find_if(layer.textures, [size](const auto& t) {
            return t.width == size && t.height == size && t.rgba;
        });
        assert(image != layer.textures.end());
        const auto draw = std::ranges::find_if(
            layer.draws, [&](const auto& item) { return item.texture_id == image->id; });
        assert(draw != layer.draws.end());
        const auto& a = layer.vertices.at(layer.indices.at(draw->first_index));
        const auto& b = layer.vertices.at(layer.indices.at(draw->first_index + 5));
        assert(a.x == x && a.y == y && b.x == x + size && b.y == y + size);
        return *image;
    };
    const auto quarter = enlarged(21, 14, 15);
    const auto screen = ui_svg_screen_ctm(engine, tile);
    assert(screen && std::abs((*screen)->e - 14.625) < .001 &&
           std::abs((*screen)->f - 15.875) < .001);
    const auto alpha = [](const auto& image, unsigned x, unsigned y) {
        return image.rgba->at((y * image.width + x) * 4 + 3);
    };
    assert(alpha(quarter, 0, 4) == 191 && alpha(quarter, 20, 4) == 64);
    assert(alpha(quarter, 4, 0) == 128 && alpha(quarter, 0, 0) == 128);
    assert(enlarged(21, 14, 15).id == quarter.id);
    ui_set_style_property(engine, host, "transform", "scale(1.5)");
    ui_set_style_property(engine, tile, "top", "5px");
    const auto half = enlarged(25, 15, 15);
    assert(half.id != quarter.id && alpha(half, 0, 0) == 128 && alpha(half, 24, 24) == 128);
    // Internal edges are composited in document order, not interpolated
    // between adjacent pixels of a stretched 16px texture.
    ui_set_inner_html(engine, tile,
                      "<rect width='8' height='16' fill='#f00'/>"
                      "<rect x='8' width='8' height='16' fill='#00f'/>");
    const auto split = enlarged(25, 15, 15);
    const auto seam = (4 * split.width + 12) * 4;
    assert(split.rgba->at(seam) == 64 && split.rgba->at(seam + 2) == 128 &&
           split.rgba->at(seam + 3) == 192);
    ui_set_inner_html(engine, tile, "<rect x='-4' y='-4' width='24' height='24' fill='#000'/>");
    const auto clipped = enlarged(25, 15, 15);
    assert(alpha(clipped, 0, 4) == 128 && alpha(clipped, 24, 4) == 128 &&
           alpha(clipped, 4, 0) == 128 && alpha(clipped, 4, 24) == 128 &&
           alpha(clipped, 0, 0) == 128 && alpha(clipped, 4, 4) == 255);
    ui_set_inner_html(engine, tile, "<rect width='16' height='16' fill='#000'/>");
    ui_set_style_property(engine, host, "transform", "scale(.75)");
    assert(verify_layer() != id);
    ui_remove(engine, host);
}

static void check_svg_text_inputs(bbl::Engine& engine, bbl::pal::UiRmlRuntime& runtime) {
    using namespace bbl;
    const auto host = ui_create_element(engine, "div");
    const auto sibling = ui_create_element(engine, "div");
    const auto svg = ui_create_svg_element(engine, "svg");
    const auto label = ui_create_svg_element(engine, "text");
    ui_set_attribute(engine, host, "style",
                     "position:absolute;left:120px;top:15px;font-size:12px;");
    ui_set_attribute(engine, svg, "width", "140");
    ui_set_attribute(engine, svg, "height", "50");
    ui_set_attribute(engine, label, "y", "25");
    ui_set_attribute(engine, label, "pointer-events", "all");
    ui_set_text(engine, label, "abc");
    ui_append_child(engine, svg, label);
    const auto mark = ui_create_svg_element(engine, "rect");
    ui_set_attribute(engine, mark, "width", "6");
    ui_set_attribute(engine, mark, "height", "6");
    ui_set_style_property(engine, mark, "filter", "drop-shadow(2px 0)");
    ui_append_child(engine, svg, mark);
    ui_append_child(engine, host, svg);
    ui_append_to_root(engine, host);
    ui_append_to_root(engine, sibling);
    const auto update = [&]() -> const auto& {
        pal::update_ui_rml_runtime(runtime, 320, 240);
        return runtime.projected_elements.at(svg.value);
    };
    const auto& first = update();
    const auto advance = first.svg_hits.at(0).cells.at(0).advance;
    assert(advance > 0 && first.svg_markup.find("abc") != std::string::npos);
    const auto& last = first.svg_hits.at(0).cells.back();
    const pal::UiSvgPoint edge{1.5 * (last.origin.x + last.advance), 25};
    assert(!pal::ui_svg_hits(first.svg_hits.at(0), edge));
    ui_set_style_property(engine, host, "font-size", "24px");
    const auto& larger = update();
    assert(std::abs(larger.svg_hits.at(0).cells.at(0).advance - 2 * advance) < 0.001);
    assert(pal::ui_svg_hits(larger.svg_hits.at(0), edge));
    const auto* drawing = larger.svg_drawing.get();
    ui_set_attribute(engine, sibling, "title", "changed");
    assert(update().svg_drawing.get() == drawing && drawing);
    // Shadow tint is outside the XML passed to the SVG plugin.
    const auto source = larger.svg_markup;
    ui_set_style_property(engine, host, "color", "#123456");
    const auto& recolored = update();
    assert(recolored.svg_markup == source);
    auto* raw = dynamic_cast<pal::UiSvgRootElement*>(recolored.element);
    assert(raw && raw->filters);
    assert((raw->filters->back().shadows.at(0).bgra ==
            std::array<std::uint8_t, 4>{0x56, 0x34, 0x12, 255}));
    ui_set_style_property(engine, host, "text-transform", "uppercase");
    assert(update().svg_markup.find("ABC") != std::string::npos);
    ui_set_text(engine, label, "next");
    assert(update().svg_markup.find("NEXT") != std::string::npos);
    const auto alternate = ui_create_element(engine, "div");
    ui_set_attribute(engine, alternate, "style", "font-size:12px;");
    ui_append_to_root(engine, alternate);
    ui_append_child(engine, alternate, svg);
    const auto& moved = update();
    assert(moved.svg_markup.find("next") != std::string::npos);
    assert(moved.svg_hits.at(0).cells.size() == 4);
    ui_set_style_property(engine, label, "pointer-events", "none");
    assert(!update().svg_hits.at(0).pointer);
    assert(ui_remove_style_property(engine, label, "pointer-events") == "none");
    assert(update().svg_hits.at(0).pointer);
    ui_remove_attribute(engine, label, "pointer-events");
    ui_set_style_property(engine, alternate, "pointer-events", "none");
    assert(!update().svg_hits.at(0).pointer);
    ui_set_style_property(engine, alternate, "pointer-events", "auto");
    assert(update().svg_hits.at(0).pointer);
    ui_remove(engine, label);
    const auto replacement = ui_create_svg_element(engine, "text");
    ui_set_text(engine, replacement, "next");
    ui_append_child(engine, svg, replacement);
    assert(update().svg_hits.back().target == replacement);
    // An image sibling disables markup reuse, not text style reconciliation.
    const auto image = ui_create_svg_element(engine, "image");
    ui_set_attribute(engine, image, "width", "1");
    ui_set_attribute(engine, image, "height", "1");
    ui_set_attribute(
        engine, image, "href",
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
    ui_append_child(engine, svg, image);
    const auto& mixed = update();
    const auto mixed_advance = mixed.svg_hits.at(1).cells.at(0).advance;
    ui_set_style_property(engine, alternate, "font-size", "18px");
    assert(std::abs(update().svg_hits.at(1).cells.at(0).advance - 1.5 * mixed_advance) < 0.001);
    ui_remove(engine, alternate);
    ui_remove(engine, host);
    ui_remove(engine, sibling);
    pal::update_ui_rml_runtime(runtime, 320, 240);
}

int run() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("SVG focus fixture", 320, 240, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto button = [&](const char* text) {
            const auto element = ui_create_element(engine, "button");
            ui_set_text(engine, element, text);
            ui_append_to_root(engine, element);
            return element;
        };
        const auto before = button("Before");
        const auto svg = ui_create_svg_element(engine, "svg");
        for (const auto& [name, value] : std::array<std::pair<const char*, const char*>, 4>{
                 {{"viewBox", "0 0 100 100"},
                  {"width", "100"},
                  {"height", "100"},
                  {"style", "position:absolute;left:20px;top:60px;"}}})
            ui_set_attribute(engine, svg, name, value);
        const auto circle = [&](const char* x, const char* order) {
            const auto shape = ui_create_svg_element(engine, "circle");
            ui_set_attribute(engine, shape, "cx", x);
            ui_set_attribute(engine, shape, "cy", "50");
            ui_set_attribute(engine, shape, "r", "10");
            ui_set_attribute(engine, shape, "fill", "#00ff00");
            ui_set_attribute(engine, shape, "tabindex", order);
            ui_append_child(engine, svg, shape);
            return shape;
        };
        // A slider thumb: focusable, with its accessibility attributes, which draw nothing.
        const auto first = circle("25", "0");
        for (const auto& [name, value] :
             std::array<std::pair<const char*, const char*>, 6>{{{"class", "thumb"},
                                                                 {"role", "slider"},
                                                                 {"aria-label", "First"},
                                                                 {"aria-valuemin", "0"},
                                                                 {"aria-valuemax", "1"},
                                                                 {"aria-valuenow", "0.5"}}})
            ui_set_attribute(engine, first, name, value);
        // The important focus rule overrides the inline write only while it matches.
        ui_set_style_property(engine, first, "stroke", "#0000ff");
        const auto skipped = circle("50", "-1");
        const auto second = circle("75", "0");
        ui_append_to_root(engine, svg);
        const auto after = button("After");
        const auto sheet = ui_create_element(engine, "style");
        ui_add_style_rule(engine, sheet,
                          {.selector = UiStyleSelectorKind::Class,
                           .primary = "thumb",
                           .style = "stroke:#101010;stroke:#ff0000 !important;",
                           .focus_visible = true});
        ui_append_to_root(engine, sheet);
        std::vector<std::string> log;
        std::size_t identity = 10;
        for (const auto& [shape, name] : std::array<std::pair<UiElementRef, const char*>, 3>{
                 {{first, "first"}, {skipped, "skipped"}, {second, "second"}}})
            for (const char* type : {"focus", "blur"})
                on_dom_pointer(engine, DomEventTarget::node(shape), type, identity++,
                               [&log, name, type](const PlatformMouseEvent&) {
                                   log.push_back(std::string(type) + " " + name);
                               });
        int first_keys = 0;
        on_dom_keyboard(engine, DomEventTarget::node(first), "keydown", 1,
                        [&](const PlatformKeyboardEvent&) { ++first_keys; });
        on_dom_pointer(engine, DomEventTarget::node(skipped), "pointerdown", 2,
                       [](const PlatformMouseEvent&) {});
        pal::UiRmlRuntime runtime(engine, window, 320, 240);
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto send = [&](SDL_Event event) {
            static_cast<void>(pal::handle_ui_rml_event(runtime, event));
            pal::update_ui_rml_runtime(runtime, 320, 240);
        };
        const auto tab = [&](bool back = false) {
            SDL_Event event{};
            event.type = SDL_EVENT_KEY_DOWN;
            event.key.which = ~0u;
            event.key.key = SDLK_TAB;
            event.key.mod = back ? SDL_KMOD_SHIFT : SDL_KMOD_NONE;
            send(event);
            event.type = SDL_EVENT_KEY_UP;
            send(event);
        };
        auto* root = runtime.projected_elements.at(svg.value).element;
        const auto expect = [&](UiElementHandle element, const char* step) {
            if (ui_active_element(engine) != element)
                throw std::runtime_error(std::string("SVG focus after ") + step + ": " +
                                         std::to_string(ui_active_element(engine).value) +
                                         " before=" + std::to_string(before.value) +
                                         " svg=" + std::to_string(svg.value) +
                                         " after=" + std::to_string(after.value) +
                                         " second=" + std::to_string(second.value));
        };
        // Tab visits the shapes whose tabindex is 0 in tree order, held by the root's element.
        ui_focus(engine, before, true);
        pal::update_ui_rml_runtime(runtime, 320, 240);
        tab();
        expect(first, "Tab into the root");
        assert(runtime.context->GetFocusElement() == root);
        assert(!root->IsPseudoClassSet("focus") && !root->IsPseudoClassSet("focus-visible"));
        if (runtime.projected_elements.at(svg.value).svg_markup.find("stroke=\"#ff0000\"") ==
            std::string::npos)
            throw std::runtime_error("A focus-visible rule draws the focused shape: " +
                                     runtime.projected_elements.at(svg.value).svg_markup);
        // Keys reach the focused shape.
        SDL_Event arrow{};
        arrow.type = SDL_EVENT_KEY_DOWN;
        arrow.key.scancode = SDL_SCANCODE_RIGHT;
        arrow.key.key = SDLK_RIGHT;
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, arrow));
        assert(first_keys == 1);
        tab();
        expect(second, "Tab within the root");
        assert(runtime.projected_elements.at(svg.value).svg_markup.find("stroke=\"#ff0000\"") ==
               std::string::npos);
        assert(runtime.projected_elements.at(svg.value).svg_markup.find("stroke=\"#0000ff\"") !=
               std::string::npos);
        dispatch_dom_batch(engine, pal::prepare_dom_platform_input(engine, arrow));
        assert(first_keys == 1);
        tab();
        expect(after, "Tab out of the root");
        // Shift+Tab enters at the last stop and walks back.
        tab(true);
        expect(second, "Shift+Tab into the root");
        tab(true);
        expect(first, "Shift+Tab within the root");
        tab(true);
        expect(before, "Shift+Tab out of the root");
        const std::vector<std::string> order{"focus first", "blur first",   "focus second",
                                             "blur second", "focus second", "blur second",
                                             "focus first", "blur first"};
        if (log != order)
            throw std::runtime_error("SVG focus events out of order");
        // A press focuses the shape under it; a source focus reaches a negative tabindex.
        log.clear();
        SDL_Event press{};
        press.type = SDL_EVENT_MOUSE_MOTION;
        press.motion.x = 70;
        press.motion.y = 110;
        send(press);
        press = {};
        press.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        press.button.button = SDL_BUTTON_LEFT;
        press.button.x = 70;
        press.button.y = 110;
        send(press);
        press.type = SDL_EVENT_MOUSE_BUTTON_UP;
        send(press);
        expect(skipped, "a press on a focusable shape");
        // The shape under the pointer is on the pointer's path, not on the keys': the root has them.
        const auto innermost = [&](std::vector<DomEventTarget> path) {
            return ui_element_handle_at(engine, path.front().element);
        };
        assert(innermost(engine.dom_input->hit_test(70, 110).path) == skipped);
        ui_set_attribute(engine, svg, "tabindex", "0");
        ui_focus(engine, svg, false);
        pal::update_ui_rml_runtime(runtime, 320, 240);
        assert(innermost(engine.dom_input->focus_path()) == svg);
        ui_focus(engine, skipped, false);
        ui_remove_attribute(engine, svg, "tabindex");
        ui_focus(engine, second, false);
        pal::update_ui_rml_runtime(runtime, 320, 240);
        expect(second, "a source focus");
        assert(runtime.context->GetFocusElement() == root);
        assert((log == std::vector<std::string>{"focus skipped", "blur skipped", "focus skipped",
                                                "blur skipped", "focus second"}));
        assert(ui_tab_index(engine, first) == 0 && ui_tab_index(engine, skipped) == -1);
        // Sequential navigation follows tree order only.
        bool refused = false;
        try {
            ui_set_attribute(engine, first, "tabindex", "2");
        } catch (...) {
            refused = true;
        }
        assert(refused && ui_tab_index(engine, first) == 0);

        // Hit regions follow geometry even with no stroke or fill paint.
        static_cast<void>(ui_remove_style_property(engine, first, "stroke"));
        ui_set_attribute(engine, first, "stroke", "none");
        ui_set_attribute(engine, first, "stroke-width", "4");
        ui_set_style_property(engine, first, "pointer-events", "stroke");
        const auto hits = [&](double x) {
            pal::update_ui_rml_runtime(runtime, 320, 240);
            return runtime.svg_hit(svg, {static_cast<float>(20 + x), 110}) == first;
        };
        assert(!hits(25) && hits(36) && !hits(38));
        const auto bounds = runtime.projected_elements.at(svg.value).svg_hits.front().bounds;
        ui_set_attribute(engine, first, "fill", "none");
        ui_set_style_property(engine, first, "pointer-events", "all");
        assert(hits(25) && hits(36));
        ui_set_style_property(engine, first, "pointer-events", "fill");
        assert(hits(25) && !hits(36));
        assert(runtime.projected_elements.at(svg.value).svg_hits.front().bounds == bounds);

        // A shape-only edit can switch the retained root between literal paint and tint.
        ui_set_style_property(engine, svg, "color", "#123456");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        for (const auto& shape : {first, skipped, second})
            ui_set_attribute(engine, shape, "fill", "currentColor");
        assert(hits(25));
        assert(root->HasAttribute("data-bbl-current-color"));
        assert(root->GetComputedValues().image_color() == Rml::Colourb(18, 52, 86));
        ui_set_attribute(engine, first, "fill", "#00ff00");
        assert(hits(25));
        assert(!root->HasAttribute("data-bbl-current-color"));
        assert(root->GetComputedValues().image_color() == Rml::Colourb(255, 255, 255));
        ui_set_attribute(engine, first, "fill", "currentColor");
        assert(hits(25));
        assert(root->GetComputedValues().image_color() == Rml::Colourb(18, 52, 86));
        expect(second, "shape paint changes");

        // Unrelated tree updates retain the drawing. Moving just a shape must
        // change its hit region, including when the same node is moved back.
        const auto sibling = ui_create_element(engine, "div");
        ui_append_to_root(engine, sibling);
        assert(hits(25) && !hits(10));
        ui_set_attribute(engine, first, "cx", "10");
        assert(hits(10) && !hits(25));
        ui_set_attribute(engine, first, "cx", "25");
        ui_remove(engine, sibling);
        assert(hits(25) && !hits(10));

        // Screen coordinates include the SVG viewport and CSS transform, not just layout.
        ui_set_attribute(engine, svg, "viewBox", "-50 -50 100 100");
        ui_set_style_property(engine, svg, "transform", "rotate(90deg) scale(0.5)");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto matrix = ui_svg_screen_ctm(engine, svg);
        assert(matrix && std::abs((*matrix)->b - 0.5) < 0.001 &&
               std::abs((*matrix)->c + 0.5) < 0.001);
        const auto point = js::dom_point_origin();
        point->x = 60;
        point->y = 115;
        const auto user = js::dom_point_matrix_transform(point, js::dom_matrix_inverse(*matrix));
        assert(std::abs(user->x - 10) < 0.001 && std::abs(user->y - 20) < 0.001);
        runtime.sync_client_rects(true, nullptr);
        const auto thumb = ui_get_client_rect(engine, first);
        assert(std::abs(thumb.left - 40) < 0.001 && std::abs(thumb.top - 117.5) < 0.001);
        assert(std::abs(thumb.bounding_width - 10) < 0.001 &&
               std::abs(thumb.bounding_height - 10) < 0.001);
        assert(!ui_svg_screen_ctm(engine, ui_create_svg_element(engine, "svg")));

        check_svg_coverage(engine, runtime);
        check_svg_mask(engine, runtime);
        check_svg_viewport(engine, runtime);
        check_svg_text_inputs(engine, runtime);

        // A stylesheet's text-shadow:none reaches SVG text as font-effect:none.
        const auto label = ui_create_svg_element(engine, "text");
        ui_set_attribute(engine, label, "class", "caption");
        ui_set_attribute(engine, label, "y", "16");
        ui_set_text(engine, label, "caption");
        ui_append_child(engine, svg, label);
        ui_add_class_style(engine, sheet, "caption", "font-effect:none;text-transform:uppercase;");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        assert(runtime.projected_elements.at(svg.value).svg_markup.find("CAPTION") !=
               std::string::npos);
        ui_set_text(engine, label, "updated");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        assert(runtime.projected_elements.at(svg.value).svg_markup.find("UPDATED") !=
               std::string::npos);
        ui_add_class_style(engine, sheet, "caption", "font-effect:shadow(1px 2px #111);");
        try {
            pal::update_ui_rml_runtime(runtime, 320, 240);
            throw std::logic_error("An unrepresented SVG font effect was dropped.");
        } catch (const std::runtime_error& error) {
            assert(std::string_view(error.what()).find("font-effect") != std::string_view::npos);
        }
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
}

int main() {
    try {
        return run();
    } catch (const std::exception& error) {
        std::fprintf(stderr, "%s\n", error.what());
        return 1;
    }
}
