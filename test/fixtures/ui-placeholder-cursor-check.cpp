// The cursor of a text field whose lines do not show its value: a placeholder's, or those of the
// value it had before the next layout. Every press and key keeps it in the value.
#include "ui-suite-fixture.hpp"
#include <RmlUi/Core/Elements/ElementFormControlInput.h>
#include <RmlUi/Core/Elements/ElementFormControlTextArea.h>

namespace {

/** The runtime's font engine, which refuses text read outside a field's strings. */
class TextGuard final : public Rml::FontEngineInterface {
public:
    TextGuard() : fonts_(*Rml::GetFontEngineInterface()) { Rml::SetFontEngineInterface(this); }
    ~TextGuard() override { Rml::SetFontEngineInterface(&fonts_); }
    TextGuard(const TextGuard&) = delete;
    TextGuard& operator=(const TextGuard&) = delete;

    Rml::FontFaceHandle GetFontFaceHandle(const Rml::String& family, Rml::Style::FontStyle style,
                                          Rml::Style::FontWeight weight, float size) override {
        return fonts_.GetFontFaceHandle(family, style, weight, size);
    }
    Rml::FontEffectsHandle PrepareFontEffects(Rml::FontFaceHandle face,
                                              const Rml::FontEffectList& effects) override {
        return fonts_.PrepareFontEffects(face, effects);
    }
    const Rml::FontMetrics& GetFontMetrics(Rml::FontFaceHandle face) override {
        return fonts_.GetFontMetrics(face);
    }
    float GetStringWidth(Rml::FontFaceHandle face, Rml::StringView text,
                         const Rml::TextShapingContext& context, Rml::Character prior) override {
        // A string ends with a NUL, which no text here holds.
        for (const char c : text)
            if (c == '\0')
                outside = true;
        return outside ? 0 : fonts_.GetStringWidth(face, text, context, prior);
    }
    float GenerateString(Rml::RenderManager& render, Rml::FontFaceHandle face,
                         Rml::FontEffectsHandle effects, Rml::StringView text,
                         Rml::Vector2f position, Rml::ColourbPremultiplied colour, float opacity,
                         const Rml::TextShapingContext& context,
                         Rml::TexturedMeshList& meshes) override {
        return fonts_.GenerateString(render, face, effects, text, position, colour, opacity,
                                     context, meshes);
    }
    int GetVersion(Rml::FontFaceHandle face) override { return fonts_.GetVersion(face); }

    bool outside = false;

private:
    Rml::FontEngineInterface& fonts_;
};

std::pair<int, int> selection(Rml::Element* field) {
    std::pair<int, int> range{-1, -1};
    if (auto* input = rmlui_dynamic_cast<Rml::ElementFormControlInput*>(field))
        input->GetSelection(&range.first, &range.second, nullptr);
    else if (auto* area = rmlui_dynamic_cast<Rml::ElementFormControlTextArea*>(field))
        area->GetSelection(&range.first, &range.second, nullptr);
    return range;
}

} // namespace

UI_FIXTURE(ui_placeholder_cursor) {
    using namespace ui_suite;
    using namespace bbl;
    namespace Input = Rml::Input;
    const HiddenWindow window(640, 480);
    for (const std::string tag : {"input", "textarea"}) {
        for (const std::string align : {"left", "center", "right"}) {
            const std::string name = tag + " " + align;
            Engine engine;
            const auto field = ui_create_element(engine, tag.c_str());
            ui_set_attribute(engine, field, "placeholder",
                             tag == "input" ? "Describe this place, if you like"
                                            : "Describe this\nplace, if\nyou like");
            ui_set_attribute(engine, field, "style",
                             "position:absolute;left:20px;top:20px;width:300px;height:90px;"
                             "font-size:16px;line-height:20px;padding:0;border:0;text-align:" +
                                 align);
            ui_append_to_root(engine, field);
            pal::UiRmlRuntime runtime(engine, window, 640, 480);
            TextGuard guard;
            auto& context = *runtime.context;
            pal::update_ui_rml_runtime(runtime, 640, 480);
            auto* raw = runtime.projected_elements.at(field.value).element;
            auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(raw);
            check(control != nullptr, "The field has no control.");
            const auto at = [&](const std::string& step, int cursor) {
                check(!guard.outside, (name + ": " + step + " read outside the value").c_str());
                check(selection(raw) == std::pair{cursor, cursor},
                      (name + ": " + step + " left the cursor at " +
                       std::to_string(selection(raw).first))
                          .c_str());
            };
            const auto key = [&](Input::KeyIdentifier code) {
                context.ProcessKeyDown(code, 0);
                context.ProcessKeyUp(code, 0);
            };
            const auto press = [&](int x, int y) {
                context.ProcessMouseMove(x, y, 0);
                context.ProcessMouseButtonDown(0, 0);
            };
            for (const int y : {30, 50, 70}) {
                for (const int x : {22, 60, 120, 170, 240, 318}) {
                    press(x, y);
                    at("a press", 0);
                    context.ProcessMouseMove(x > 170 ? 40 : 300, 30, 0);
                    at("a drag", 0);
                    context.ProcessMouseButtonUp(0, 0);
                    press(x, y);
                    context.ProcessMouseButtonUp(0, 0);
                    at("a double click", 0);
                }
            }
            for (const auto code :
                 {Input::KI_DOWN, Input::KI_DOWN, Input::KI_UP, Input::KI_END, Input::KI_RIGHT,
                  Input::KI_LEFT, Input::KI_HOME, Input::KI_NEXT, Input::KI_PRIOR}) {
                key(code);
                at("key " + std::to_string(code), 0);
            }
            context.ProcessTextInput("ab");
            pal::update_ui_rml_runtime(runtime, 640, 480);
            check(control->GetValue() == "ab", (name + ": typing changed the value").c_str());
            at("typing", 2);

            // A program shortens the value, and a press comes before the next layout.
            control->SetValue(tag == "input" ? "a longer value" : "a longer\nvalue\nof lines");
            pal::update_ui_rml_runtime(runtime, 640, 480);
            control->SetValue("a");
            press(align == "right" ? 319 : 200, tag == "input" ? 30 : 70);
            context.ProcessMouseButtonUp(0, 0);
            at("a press in a shortened value", 1);
        }
    }
}
