#pragma once

#include <RmlUi/Core/ElementText.h>
#include <string>

inline std::string text_content(Rml::Element& element) {
    if (auto* text = dynamic_cast<Rml::ElementText*>(&element))
        return text->GetText();
    std::string result;
    for (int i = 0; i < element.GetNumChildren(); ++i)
        result += text_content(*element.GetChild(i));
    return result;
}
