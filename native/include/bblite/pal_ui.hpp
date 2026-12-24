#pragma once

#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/workers.hpp>

#include <bblite/js_data.hpp>
#include <bblite/js_dom_geometry.hpp>
#include <bblite/runtime.hpp>
#include <bblite/pal_canvas_pixels.hpp>
#if BBLITE_WORKERS
#include <bblite/js_promise.hpp>
#endif

#include <algorithm>
#include <array>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

struct SDL_Window;
union SDL_Event;

namespace bbl {

/** DOM-lowering entry points. They mutate only the retained UI IR. */
enum class UiDocumentPart { Html, Head, Body };
UiElementHandle ui_document_root(Engine& engine, UiDocumentPart part);
UiElementHandle ui_create_element(Engine& engine, std::string_view tag);
/** A parser script whose checked startup body is dispatched by generated code. */
UiElementHandle ui_create_compiled_script(Engine& engine);
UiElementHandle ui_create_svg_element(Engine& engine, std::string_view tag);
#if BBLITE_WORKERS
bool ui_image_complete(Engine&, UiElementHandle);
double ui_image_natural_width(Engine&, UiElementHandle);
double ui_image_natural_height(Engine&, UiElementHandle);
/** An unrendered img's width/height: its dimension attribute, else its natural size, else 0. */
double ui_image_width(Engine&, UiElementHandle);
double ui_image_height(Engine&, UiElementHandle);
js::Promise<js::PromiseVoid> ui_decode_image(Engine&, UiElementHandle);
#endif
/**
 * A video element without a decoder (docs/fidelity.md): it renders its poster, and its media
 * element load algorithm fails every source as one no decoder supports
 * (MEDIA_ERR_SRC_NOT_SUPPORTED). `muted` is the element's muted state, which the `muted`
 * attribute does not reflect.
 */
bool ui_video_muted(Engine&, UiElementHandle);
void ui_video_set_muted(Engine&, UiElementHandle, bool muted);
bool ui_video_paused(Engine&, UiElementHandle);
void ui_video_pause(Engine&, UiElementHandle);
#if BBLITE_WORKERS
/** play(): rejects with NotSupportedError once the source fails, after an `error` event. */
js::Promise<js::PromiseVoid> ui_video_play(Engine&, UiElementHandle);
/** load(): the media element load algorithm, which a src write runs too. */
void ui_video_load(Engine&, UiElementHandle);
#endif
/** A reflected `unsigned long` attribute (a video's width/height): its value, or 0. */
double ui_dimension_attribute(Engine&, UiElementHandle, std::string_view name);
void ui_set_dimension_attribute(Engine&, UiElementHandle, std::string name, double value);
UiElementHandle ui_create_text_node(Engine& engine, std::string text);
/**
 * `node.cloneNode(deep)`: a detached copy of an authored node's tag, text, attributes, inline
 * style, checkedness and stylesheet rules, without its listeners; `deep` clones its children.
 * innerHTML content refuses; a canvas, script, file input or object-URL link throws
 * NotSupportedError.
 */
UiElementHandle ui_clone_node(Engine& engine, UiElementHandle node, bool deep);
// An invalid parent denotes the document root.
void ui_append_text(Engine& engine, UiElementHandle parent, std::string text);
js::Nullable<UiElementHandle> ui_find_element_by_id(Engine& engine, std::string_view id);
UiElementHandle ui_get_element_by_id(Engine& engine, std::string_view id);
enum class UiQueryMode { All, First, Closest, Matches };
js::Array<UiElementHandle>
ui_query_elements(Engine& engine, UiElementHandle root,
                  const std::vector<std::vector<UiSelectorStep>>& selectors,
                  UiQueryMode mode = UiQueryMode::All);
js::Nullable<UiElementHandle>
ui_query_element(Engine& engine, UiElementHandle root,
                 const std::vector<std::vector<UiSelectorStep>>& selectors,
                 UiQueryMode mode = UiQueryMode::First);
bool ui_matches_element(Engine& engine, UiElementHandle element,
                        const std::vector<std::vector<UiSelectorStep>>& selectors);
/**
 * `form.elements.namedItem(name)`: the form's first listed element in tree
 * order whose id or name is `name`, or null. Several (a RadioNodeList) throw
 * NotSupportedError.
 */
js::Nullable<UiElementHandle> ui_form_named_item(Engine& engine, UiElementHandle form,
                                                 const std::string& name);
/**
 * `new FormData(form)`: the form's entry list without a submitter, as
 * name/value pairs in tree order. A file input throws NotSupportedError.
 */
std::vector<std::array<std::string, 2>> ui_form_entries(Engine& engine, UiElementHandle form);
/**
 * A runtime attribute value of a selector template, delimited by `quote`.
 * A line break makes the selector invalid (SyntaxError); a quote, escape,
 * tab or NUL is outside the admitted grammar (NotSupportedError).
 */
std::string ui_selector_value(std::string value, char quote);
/** The index of `text` among the literal selectors its type declares, else NotSupportedError. */
std::size_t ui_selector_choice(std::string_view text,
                               std::initializer_list<std::string_view> candidates);
/** Element tree reads over retained parents and children; innerHTML content throws. */
enum class UiTreeRead {
    Parent,
    FirstChild,
    LastChild,
    PreviousSibling,
    NextSibling,
    FirstNode,
    LastNode,
    PreviousNode,
    NextNode
};
double ui_child_count(Engine& engine, UiElementHandle node, bool elements_only);
/** The current children in order; childNodes also materializes the text nodes. */
js::Array<UiElementHandle> ui_element_children(Engine& engine, UiElementHandle node,
                                               bool elements_only = true);
js::Nullable<UiElementHandle> ui_tree_element(Engine& engine, UiElementHandle node,
                                              UiTreeRead read);
std::string ui_text_content(Engine& engine, UiElementHandle node);
std::string ui_get_form_value(Engine& engine, UiElementHandle element);
double ui_get_selected_index(Engine& engine, UiElementHandle element);
std::vector<UiElementHandle> ui_select_options(Engine& engine, UiElementHandle element);
UiElementHandle ui_create_option(Engine& engine, std::string text,
                                 std::optional<std::string> value = std::nullopt,
                                 bool default_selected = false, bool selected = false);
bool ui_get_checked(Engine& engine, UiElementHandle element);
void ui_set_checked(Engine& engine, UiElementHandle element, bool checked);
bool ui_get_selected(Engine& engine, UiElementHandle element);
void ui_set_selected(Engine& engine, UiElementHandle element, bool selected);
void ui_set_selection(Engine& engine, UiElementHandle select, UiElementHandle option);
void ui_set_form_value(Engine& engine, UiElementHandle element, std::string value);
UiClientRect ui_get_client_rect(Engine& engine, UiElementHandle element);
/** The element's content box as `ui_get_client_rect` measures its border box, in CSS pixels. */
UiContentBox ui_get_content_box(Engine& engine, UiElementHandle element);
/**
 * `getScreenCTM()` of an SVG element: its root's user space (viewBox, preserveAspectRatio) in viewport
 * CSS pixels; none for an element outside the document.
 */
js::Nullable<js::DomMatrixHandle> ui_svg_screen_ctm(Engine& engine, UiElementHandle element);
/**
 * `document.elementFromPoint(x, y)`: the topmost element at a viewport point in CSS pixels,
 * laid out now; the canvas where the page lays nothing over it, and nothing outside the
 * viewport.
 */
std::optional<DomEventTarget> ui_element_from_point(Engine& engine, double x, double y);
/** getComputedStyle(element)[property] for display, opacity, visibility and z-index. */
std::string ui_computed_style(Engine& engine, UiElementHandle element, std::string_view property);
void ui_set_text(Engine& engine, UiElementHandle element, std::string text);
void ui_set_inner_rml(Engine& engine, UiElementHandle element, std::string markup);
/** Parse an HTML/SVG fragment at runtime into retained child elements. */
void ui_set_inner_html(Engine& engine, UiElementHandle element, std::string_view html);
UiElementHandle ui_query_markup(Engine& engine, UiElementHandle owner, std::uint32_t node_id,
                                std::string_view tag);
struct UiMarkupNode {
    std::uint32_t id;
    std::string_view tag;
};
js::Nullable<UiElementHandle> ui_query_markup_first(Engine&, UiElementHandle,
                                                    std::initializer_list<UiMarkupNode>,
                                                    const UiSelectorTest&);
js::Array<UiElementHandle> ui_query_markup_all(Engine&, UiElementHandle,
                                               std::initializer_list<UiMarkupNode>,
                                               const UiSelectorTest&);
std::string ui_get_attribute(Engine& engine, UiElementHandle element, std::string_view name);
/** The element's lowercase tag name (e.g. "div", "img", "#text"). */
std::string ui_tag_name(Engine& engine, UiElementHandle element);
/** The type IDL value, including input and button keyword defaults. */
std::string ui_element_type(Engine& engine, UiElementHandle element);
/** The element's DOM `tagName`/`nodeName`: ASCII-uppercased unless it starts with `#` (e.g. `#text`). */
[[nodiscard]] inline std::string ui_upper_tag_name(Engine& engine, UiElementHandle element) {
    std::string tag = ui_tag_name(engine, element);
    if (!tag.empty() && tag.front() != '#') {
        for (char& ch : tag) {
            if (ch >= 'a' && ch <= 'z')
                ch = static_cast<char>(ch - 'a' + 'A');
        }
    }
    return tag;
}
/** A URL-reflecting attribute: its value parsed against `base`, the value if that fails, else "". */
std::string ui_get_url_attribute(Engine& engine, UiElementHandle element, std::string_view name,
                                 std::string_view base);
/**
 * An enumerated attribute limited to known keywords: the matching keyword, the
 * `empty` value default's keyword for the empty value when it has one, else
 * the keyword of its missing and invalid value default (none: "").
 */
std::string ui_get_enumerated_attribute(Engine& engine, UiElementHandle element,
                                        std::string_view name,
                                        std::initializer_list<std::string_view> keywords,
                                        std::string_view missing = {},
                                        std::optional<std::string_view> empty = {});
/** `draggable`: the true/false state, else whether the element drags by default. */
bool ui_get_draggable(Engine& engine, UiElementHandle element);
/** `spellcheck`: the nearest true/false state of the element and its ancestors, else true. */
bool ui_get_spellcheck(Engine& engine, UiElementHandle element);
/** `maxLength`: the non-negative `maxlength`, else -1; a negative write throws IndexSizeError. */
double ui_get_max_length(Engine& engine, UiElementHandle element);
void ui_set_max_length(Engine& engine, UiElementHandle element, double value);
/** `scrollLeft`/`scrollTop` in CSS pixels; a write applies, clamped, at the next layout. */
double ui_scroll_offset(Engine& engine, UiElementHandle element, bool left);
void ui_set_scroll_offset(Engine& engine, UiElementHandle element, bool left, double value);
/**
 * HTMLScriptElement.async: force async (set at creation) or the async attribute. A connected
 * external script fails to load: a task fires `error` at it.
 */
bool ui_script_async(Engine& engine, UiElementHandle element);
void ui_set_script_async(Engine& engine, UiElementHandle element, bool async);
js::Nullable<std::string> ui_dataset_value(Engine& engine, UiElementHandle element,
                                           std::string_view name);
bool ui_has_attribute(Engine& engine, UiElementHandle element, std::string_view name);
/** `Element.getAttributeNames()`: the qualified names in attribute-list order. */
js::Array<std::string> ui_attribute_names(Engine& engine, UiElementHandle element);
void ui_remove_attribute(Engine& engine, UiElementHandle element, std::string_view name);
void ui_set_boolean_attribute(Engine& engine, UiElementHandle element, std::string name,
                              bool present);
bool ui_toggle_attribute(Engine& engine, UiElementHandle element, std::string name,
                         std::optional<bool> force = std::nullopt);
std::string ui_escape_rml(std::string_view text);
/**
 * A URL as a packaged document names its file: an absolute URL on `deployment`'s origin is its
 * root-relative path, as the browser loads the same file for both; any other URL is itself.
 */
std::string ui_document_url(std::string url, std::string_view deployment);
void ui_set_attribute(Engine& engine, UiElementHandle element, std::string name, std::string value);
/**
 * A reflected `property` write through an element of statically unknown tag: its content attribute
 * `name` when the element is one of `tags`; on another element the write would add an expando
 * property, which throws NotSupportedError.
 */
void ui_set_declared_attribute(Engine& engine, UiElementHandle element,
                               std::initializer_list<std::string_view> tags,
                               std::string_view property, std::string name, std::string value);
void ui_set_style_property(Engine& engine, UiElementHandle element, std::string name,
                           std::string value);
/** CSSOM setProperty with the important priority: an empty value removes the declaration. */
void ui_set_important_style_property(Engine& engine, UiElementHandle element, std::string name,
                                     std::string value);
/** What a run-time `background` shorthand gives a longhand: its CSS-wide keyword, else `initial`. */
std::string ui_background_longhand(std::string_view shorthand, std::string_view initial);
/** The background shorthand's value, after its reset longhands: a colour or plain gradient layers. */
void ui_set_background(Engine& engine, UiElementHandle element, std::string value);
std::string ui_get_style_property(Engine& engine, UiElementHandle element, std::string_view name);
std::string ui_remove_style_property(Engine& engine, UiElementHandle element,
                                     std::string_view name);
/** classList.add (present) or remove: the token list's update steps run even when it keeps its tokens. */
void ui_set_class(Engine& engine, UiElementHandle element, std::string name, bool present);
/** classList.toggle(name, force): the class list changes only when the class's presence does. */
void ui_toggle_class(Engine& engine, UiElementHandle element, std::string name, bool enabled);
/** classList.toggle(name): flips the class and returns whether it is now present. */
bool ui_toggle_class(Engine& engine, UiElementHandle element, std::string name);
bool ui_has_class(Engine& engine, UiElementHandle element, std::string_view name);
void ui_add_class_style(Engine& engine, UiElementHandle stylesheet, std::string class_name,
                        std::string style);
void ui_clear_style_rules(Engine& engine, UiElementHandle stylesheet);
/** The `<style>` element's `@keyframes` blocks, their declarations lowered as its rules' are. */
void ui_set_style_keyframes(Engine& engine, UiElementHandle stylesheet, std::string keyframes);
void ui_add_id_style(Engine& engine, UiElementHandle stylesheet, std::string id, std::string style);
/** Appends `rule` to the `<style>` element `stylesheet`. */
void ui_add_style_rule(Engine& engine, UiElementHandle stylesheet, UiStyleRule rule);
js::Array<UiElementHandle> ui_query_class(Engine& engine, UiElementHandle root,
                                          std::string_view class_name);
UiElementHandle ui_append_child(Engine& engine, UiElementHandle parent, UiElementHandle child);
/** The parent's first child node other than `inserted`, its leaf text becoming a text node;
 * invalid when it has none. */
UiElementHandle ui_first_child_node(Engine& engine, UiElementHandle parent,
                                    std::initializer_list<UiElementHandle> inserted = {});
/** Inserts before `reference`, a child of `parent`, or appends when the reference is invalid. */
UiElementHandle ui_insert_child(Engine& engine, UiElementHandle parent, UiElementHandle child,
                                UiElementHandle reference);
void ui_insert_text(Engine& engine, UiElementHandle parent, std::string text,
                    UiElementHandle reference);
UiElementHandle ui_append_to_root(Engine& engine, UiElementHandle child);
void ui_replace_children(Engine& engine, UiElementHandle parent);
void ui_remove(Engine& engine, UiElementHandle element);
/** Node.removeChild(child): `child`, removed, or NotFoundError when `parent` is not its parent. */
UiElementHandle ui_remove_child(Engine& engine, UiElementHandle parent, UiElementHandle child);
/** ChildNode.replaceWith(nodes...): a parentless node is left unchanged. */
void ui_replace_with(Engine& engine, UiElementHandle node,
                     std::initializer_list<UiElementHandle> nodes);
/** ChildNode.after(nodes...) (`after`) or before(nodes...): a parentless node inserts nothing. */
void ui_insert_siblings(Engine& engine, UiElementHandle node,
                        std::initializer_list<UiElementHandle> nodes, bool after);
/** Element.insertAdjacentElement: null when beforebegin/afterend find no parent. */
js::Nullable<UiElementHandle> ui_insert_adjacent_element(Engine& engine, UiElementHandle target,
                                                         std::string_view where,
                                                         UiElementHandle element);
/** Queue the converted scroll dictionary for projection in call order. */
void ui_scroll_into_view(Engine& engine, UiElementHandle element, UiScrollIntoView request);
/** Element.scrollIntoView(options); invalid enum values throw TypeError. */
void ui_scroll_into_view(Engine& engine, UiElementHandle element, std::string_view block,
                         std::string_view inline_axis, std::string_view behavior);
/** Element.scrollIntoView(alignToTop). */
void ui_scroll_into_view(Engine& engine, UiElementHandle element, bool align_to_top);
/** HTMLElement.tabIndex: the parsed tabindex attribute, else 0 for controls and -1 otherwise. */
double ui_tab_index(Engine& engine, UiElementHandle element);
/** Writes the tabindex attribute; positive values throw (navigation follows tree order). */
void ui_set_tab_index(Engine& engine, UiElementHandle element, double value);
void ui_on_click(Engine& engine, UiElementHandle element, std::function<void()> callback);
/** Programmatic HTMLElement.click(), including reached default actions. */
void ui_click(Engine& engine, UiElementHandle element, bool trusted = false);
/** A link's default action: the realm's `location.assign` of its href. */
void ui_set_link_navigation(Engine& engine, void (*navigate)(const std::string& url));
void ui_focus(Engine& engine, UiElementHandle element, std::optional<bool> visible = std::nullopt);
/** HTMLElement.blur(): unfocuses the element only while it is the focused element. */
void ui_blur(Engine& engine, UiElementHandle element);
/** HTMLInputElement/HTMLTextAreaElement select(): selects the control's whole text. */
void ui_select_text(Engine& engine, UiElementHandle element);
/** Records focus without focus or blur events: native focus a Window display resolved. */
void ui_record_focus(Engine& engine, UiElementHandle element, bool visible);
bool ui_clear_focus(Engine& engine, UiElementHandle next = {});
UiElementHandle ui_active_element(Engine& engine);
#if BBLITE_HAS_BROWSER_FILE
void ui_set_download_url(Engine& engine, UiElementHandle element, ObjectUrlHandle url);
void ui_set_download_name(Engine& engine, UiElementHandle element, std::string name);
void ui_set_file_input(Engine& engine, UiElementHandle element);
void ui_set_file_accept(Engine& engine, UiElementHandle element, std::string accept);
#endif
/** A form-control listener; a file input's change listeners are its picker's. */
void ui_on_event(Engine& engine, UiElementHandle element, const std::string& event,
                 UiEventListeners::Callback callback);
/** A form control's `on<event>` handler; an empty callback removes it. */
void ui_set_event_handler(Engine& engine, UiElementHandle element, const std::string& event,
                          UiEventListeners::Callback callback);

/** Bounded Canvas2D command IR used by retained UI canvas elements. */
UiElementHandle ui_primary_canvas(Engine&, std::string_view id);
void ui_canvas_set_width(Engine&, UiElementHandle, double);
void ui_canvas_set_height(Engine&, UiElementHandle, double);
double ui_canvas_width(Engine&, UiElementHandle);
double ui_canvas_height(Engine&, UiElementHandle);
void ui_canvas_set_fill_style(Engine&, UiElementHandle, std::string);
void ui_canvas_set_stroke_style(Engine&, UiElementHandle, std::string);
void ui_canvas_set_line_width(Engine&, UiElementHandle, double);
void ui_canvas_set_line_join(Engine&, UiElementHandle, std::string);
void ui_canvas_set_line_cap(Engine&, UiElementHandle, std::string);
/** `save()`/`restore()`: push or pop the drawing state (transform and styles, not the path). */
void ui_canvas_save(Engine&, UiElementHandle);
void ui_canvas_restore(Engine&, UiElementHandle);
/** The transform methods, in Canvas2D's (a, b, c, d, e, f) order; non-finite arguments do nothing. */
void ui_canvas_transform(Engine&, UiElementHandle, double, double, double, double, double, double);
void ui_canvas_set_transform(Engine&, UiElementHandle, double, double, double, double, double,
                             double);
void ui_canvas_reset_transform(Engine&, UiElementHandle);
void ui_canvas_scale(Engine&, UiElementHandle, double, double);
void ui_canvas_translate(Engine&, UiElementHandle, double, double);
void ui_canvas_rotate(Engine&, UiElementHandle, double);
void ui_canvas_clear_rect(Engine&, UiElementHandle, double, double, double, double);
void ui_canvas_fill_rect(Engine&, UiElementHandle, double, double, double, double);
void ui_canvas_begin_path(Engine&, UiElementHandle);
void ui_canvas_move_to(Engine&, UiElementHandle, double, double);
void ui_canvas_line_to(Engine&, UiElementHandle, double, double);
void ui_canvas_close_path(Engine&, UiElementHandle);
void ui_canvas_arc_to(Engine&, UiElementHandle, double, double, double, double, double);
void ui_canvas_arc(Engine&, UiElementHandle, double, double, double, double, double, bool);
void ui_canvas_fill(Engine&, UiElementHandle);
void ui_canvas_stroke(Engine&, UiElementHandle);
void ui_canvas_stroke_rect(Engine&, UiElementHandle, double, double, double, double);
void ui_canvas_set_image_smoothing(Engine&, UiElementHandle, bool);
/** An ImageSmoothingQuality enum value; any other string is ignored. */
void ui_canvas_set_image_smoothing_quality(Engine&, UiElementHandle, std::string);
/** `putImageData(new ImageData(rgba, width, height), dx, dy)` over the RGBA bytes of `rgba`. */
void ui_canvas_put_image_data(Engine&, UiElementHandle, std::span<const std::uint8_t>, double,
                              double, double, double);
/** The same over a Uint8Array's bytes in place. */
inline void ui_canvas_put_image_data(Engine& engine, UiElementHandle element,
                                     const js::U8Array& rgba, double width, double height,
                                     double destination_x, double destination_y) {
    ui_canvas_put_image_data(engine, element,
                             std::span<const std::uint8_t>(rgba.data(), rgba.size()), width, height,
                             destination_x, destination_y);
}
/** The same over a Uint8ClampedArray's bytes in place. */
inline void ui_canvas_put_image_data(Engine& engine, UiElementHandle element,
                                     const js::U8CArray& rgba, double width, double height,
                                     double destination_x, double destination_y) {
    ui_canvas_put_image_data(engine, element,
                             std::span<const std::uint8_t>(js::typed_array_bytes(rgba)), width,
                             height, destination_x, destination_y);
}
/**
 * `drawImage(source, dx, dy[, dw, dh])` and `drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)`
 * from a canvas or img source: an image still loading draws nothing, a broken one throws.
 */
void ui_canvas_draw_image(Engine&, UiElementHandle, UiElementHandle, double, double);
void ui_canvas_draw_image(Engine&, UiElementHandle, UiElementHandle, double, double, double,
                          double);
void ui_canvas_draw_image(Engine&, UiElementHandle, UiElementHandle, double, double, double, double,
                          double, double, double, double);
/** `getImageData`'s result: the rectangle's unpremultiplied RGBA rows. */
using UiCanvasImageData = pal::CanvasImageData;
/**
 * `canvas.toDataURL(type, quality)`: the whole canvas as `getImageData` composes it, encoded
 * by `pal::encode_image_data_url`; a path, stroke or text draw throws.
 */
std::string ui_canvas_to_data_url(Engine&, UiElementHandle, std::optional<std::string>,
                                  std::optional<double>);
/**
 * `getImageData(sx, sy, sw, sh)` rasterized from what the canvas holds: putImageData pixels,
 * filled rectangles and image blits. A path, stroke or text draw refuses.
 */
UiCanvasImageData ui_canvas_get_image_data(Engine&, UiElementHandle, double, double, double,
                                           double);
void ui_canvas_set_font(Engine&, UiElementHandle, std::string);
void ui_canvas_set_text_baseline(Engine&, UiElementHandle, std::string);
void ui_canvas_set_shadow_color(Engine&, UiElementHandle, std::string);
void ui_canvas_set_shadow_blur(Engine&, UiElementHandle, double);
void ui_canvas_fill_text(Engine&, UiElementHandle, std::string, double, double);

namespace pal {

/** Backend-neutral vertex stream recorded from RmlUi. */
struct UiRenderVertex {
    float x = 0.0f;
    float y = 0.0f;
    std::uint8_t red = 0;
    std::uint8_t green = 0;
    std::uint8_t blue = 0;
    std::uint8_t alpha = 0;
    float u = 0.0f;
    float v = 0.0f;
};

inline constexpr std::string_view ui_canvas_prefix = "bbl-canvas://";

struct UiRenderTexture {
    std::uint64_t id = 0;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::shared_ptr<const std::vector<std::uint8_t>> rgba;
#if BBLITE_WORKERS
    std::uint32_t external_canvas = invalid_handle;
#endif
};

struct UiRenderDraw {
    std::uint32_t first_index = 0;
    std::uint32_t index_count = 0;
    std::uint64_t texture_id = 0;
    std::int32_t scissor_x = 0;
    std::int32_t scissor_y = 0;
    std::uint32_t scissor_width = 0;
    std::uint32_t scissor_height = 0;
    bool nearest_sampling = false;
    std::uint32_t layer = 0;
    bool operator==(const UiRenderDraw&) const = default;
};

enum class UiFilterKind { Color, Blur, DropShadow };
struct UiFilter {
    UiFilterKind kind = UiFilterKind::Color;
    std::array<float, 16> matrix{};
    std::array<float, 4> offset{};
    std::array<float, 4> color{};
    float sigma = 0;
    float offset_x = 0, offset_y = 0;
    bool operator==(const UiFilter&) const = default;
};

enum class UiBlendMode { Normal, Multiply, Difference };

/** Layer composites stay in source order, between recorded geometry draws. */
struct UiLayerComposite {
    std::uint32_t source = 0, destination = 0;
    std::uint32_t first_index = 0, index_count = 0;
    std::int32_t left = 0, top = 0;
    std::uint32_t width = 0, height = 0;
    std::vector<UiFilter> filters;
    UiBlendMode blend = UiBlendMode::Normal;
    bool operator==(const UiLayerComposite&) const = default;

    bool reads_layer(std::uint32_t layer) const {
        return source == layer || (destination == layer && blend == UiBlendMode::Difference);
    }
};

struct UiRenderOperation {
    enum class Kind { ResetLayer, Backdrop, Composite };
    Kind kind = Kind::Backdrop;
    std::uint32_t before_draw = 0, index = 0;
    bool operator==(const UiRenderOperation&) const = default;
};

/** A group with no spatial filters needs only the pixels its draws reach. */
struct UiBoundedLayer {
    std::uint32_t id = 0;
    PixelViewport rect{};
    std::uint32_t composite_first_index = 0;
    bool operator==(const UiBoundedLayer&) const = default;
};

/** A backdrop snapshot and separable blur, ordered between ordinary UI draws. */
struct UiBackdrop {
    static constexpr std::uint32_t sample_index_count = 6;

    std::int32_t left = 0;
    std::int32_t top = 0;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t blur_width = 0;
    std::uint32_t blur_height = 0;
    std::int32_t blur_radius = 0;
    std::array<float, 20> blur_weights{};
    std::uint32_t sample_index = 0;
    std::uint32_t kernel_index_count = 0;
    std::uint32_t composite_index_count = 0;
    bool operator==(const UiBackdrop&) const = default;

    std::uint32_t horizontal_index() const { return sample_index + sample_index_count; }
    std::uint32_t vertical_index() const { return horizontal_index() + kernel_index_count; }
    std::uint32_t composite_index() const { return vertical_index() + kernel_index_count; }
};

/**
 * One self-contained RmlUi frame. GPU backends upload the aggregate geometry,
 * cache textures by id, and own all render-target/sample-count decisions.
 */
struct UiRenderFrame {
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::vector<UiRenderVertex> vertices;
    std::vector<std::uint32_t> indices;
    std::vector<UiRenderTexture> textures;
    std::vector<UiRenderDraw> draws;
    std::vector<UiBackdrop> backdrops;
    std::vector<UiLayerComposite> composites;
    std::vector<UiRenderOperation> operations;
    std::vector<UiBoundedLayer> bounded_layers;
    std::uint32_t layer_count = 0;
    /**
     * First index of the trailing full-frame quad the recorder appends after
     * the RmlUi draws. No entry in `draws` references it: multisampled consumers
     * draw its six indices to composite their resolved transparent UI layer.
     * Bounded groups carry their own local quad in `bounded_layers`.
     */
    std::uint32_t composite_first_index = 0;
};

inline UiBoundedLayer ui_layer_target(const UiRenderFrame& frame, std::uint32_t layer) {
    for (const auto& bounded : frame.bounded_layers)
        if (bounded.id == layer)
            return bounded;
    return {layer,
            {0, 0, static_cast<std::int32_t>(frame.width), static_cast<std::int32_t>(frame.height)},
            frame.composite_first_index};
}

/** SDL swapchain textures cannot be sampled or copied for backdrop effects. */
inline bool ui_frame_reads_target(const UiRenderFrame& frame) {
    if (!frame.backdrops.empty())
        return true;
    for (const auto& composite : frame.composites)
        if (composite.reads_layer(0))
            return true;
    return false;
}

/** An untextured quad in premultiplied `red`, `green`, `blue` and `alpha`. */
inline void append_ui_quad(UiRenderFrame& frame, float left, float top, float right, float bottom,
                           std::uint8_t red, std::uint8_t green, std::uint8_t blue,
                           std::uint8_t alpha) {
    const std::uint32_t base = static_cast<std::uint32_t>(frame.vertices.size());
    frame.vertices.insert(frame.vertices.end(),
                          {
                              UiRenderVertex{left, top, red, green, blue, alpha, 0, 0},
                              UiRenderVertex{right, top, red, green, blue, alpha, 1, 0},
                              UiRenderVertex{right, bottom, red, green, blue, alpha, 1, 1},
                              UiRenderVertex{left, bottom, red, green, blue, alpha, 0, 1},
                          });
    frame.indices.insert(frame.indices.end(), {
                                                  base,
                                                  base + 1,
                                                  base + 2,
                                                  base,
                                                  base + 2,
                                                  base + 3,
                                              });
}

/** An opaque untextured quad in grey `color`. */
inline void append_ui_quad(UiRenderFrame& frame, float left, float top, float right, float bottom,
                           std::uint8_t color) {
    append_ui_quad(frame, left, top, right, bottom, color, color, color, 255);
}

/** Browser host chrome for a programmatically focused render canvas. */
inline void append_canvas_focus_outline(UiRenderFrame& frame, UiClientRect rectangle) {
    if (rectangle.width < 2 || rectangle.height < 2)
        return;
    const std::uint32_t first_index = static_cast<std::uint32_t>(frame.indices.size());
    frame.vertices.reserve(frame.vertices.size() + 16u);
    frame.indices.reserve(frame.indices.size() + 24u);
    const float left = static_cast<float>(rectangle.left);
    const float top = static_cast<float>(rectangle.top);
    const float right = left + static_cast<float>(rectangle.width);
    const float bottom = top + static_cast<float>(rectangle.height);
    append_ui_quad(frame, left, top, right, top + 1, 16);
    append_ui_quad(frame, left, bottom - 1, right, bottom, 16);
    append_ui_quad(frame, left, top + 1, left + 1, bottom - 1, 16);
    append_ui_quad(frame, right - 1, top + 1, right, bottom - 1, 16);
    frame.draws.push_back(
        UiRenderDraw{first_index, static_cast<std::uint32_t>(frame.indices.size()) - first_index, 0,
                     0, 0, frame.width, frame.height, false});
}

/** Opaque RmlUi projection of an engine's retained UI tree. */
struct UiRmlRuntime;

UiRmlRuntime* create_ui_rml_runtime(Engine& engine, SDL_Window* window, std::uint32_t width,
                                    std::uint32_t height);
void destroy_ui_rml_runtime(UiRmlRuntime* runtime) noexcept;

/** Returns true when the event should continue to the canvas/scene. */
bool handle_ui_rml_event(UiRmlRuntime& runtime, SDL_Event& event);
/** Settles the page's styles and layout; `defer_paint_only` leaves what only paint reads to the next frame. */
void update_ui_rml_runtime(UiRmlRuntime& runtime, std::uint32_t width, std::uint32_t height,
                           bool defer_scroll_dispatch = false, bool defer_paint_only = false);
void dispatch_ui_rml_scrolls(UiRmlRuntime& runtime);
/**
 * The time CSS animations and transitions evaluate at: a Window display
 * runs its application realm's published capture time; without one they
 * follow `performance_milliseconds()`.
 */
void set_ui_rml_time(UiRmlRuntime& runtime, std::optional<double> milliseconds);
/**
 * The device state the media features read, as a host read it for its frame: the
 * runtime reads a feature left absent itself, while a sheet observes it.
 */
void supply_ui_rml_media_device(UiRmlRuntime& runtime, std::optional<bool> reduced_motion,
                                std::optional<InputCapabilities> input);
/**
 * When time-driven UI work (animations, transitions, caret blink, scrolling,
 * animated gradient text) next changes the document after an update at a set
 * time.
 */
struct UiRmlNextUpdate {
    /** The update's `set_ui_rml_time` time. */
    double milliseconds = 0;
    /** RmlUi's `Context::GetNextUpdateDelay`: seconds, infinite when no such work runs. */
    double delay = 0;
    /** RmlUi's timers step by the float difference of its elapsed seconds. */
    [[nodiscard]] bool due(double at) const {
        return static_cast<float>(at / 1000.0 - milliseconds / 1000.0) >= delay;
    }
};
/** The latest update's next update; none while the runtime follows `performance_milliseconds()`. */
std::optional<UiRmlNextUpdate> ui_rml_next_update(const UiRmlRuntime& runtime);
/** Record RmlUi output; the active GPU renderer consumes the returned frame. */
const UiRenderFrame& record_ui_rml_frame(UiRmlRuntime& runtime, std::uint32_t width,
                                         std::uint32_t height);

} // namespace pal
} // namespace bbl
