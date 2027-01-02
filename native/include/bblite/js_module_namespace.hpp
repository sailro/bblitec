#pragma once

#include <functional>
#include <mutex>
#include <set>
#include <string>
#include <string_view>

namespace bbl::js {

/** A finite compiled module's immutable identity; exports remain compiler-resolved live bindings. */
struct ModuleNamespace {
    std::string_view key;
    bool operator==(const ModuleNamespace&) const = default;
    /** The namespace object's identity: one per module, however many values name it. */
    [[nodiscard]] const void* identity() const {
        static std::mutex guard;
        static std::set<std::string, std::less<>> modules;
        const std::lock_guard lock(guard);
        auto found = modules.find(key);
        if (found == modules.end())
            found = modules.emplace(key).first;
        return &*found;
    }
};

} // namespace bbl::js
