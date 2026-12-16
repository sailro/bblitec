#pragma once

#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>
#include <bblite/pal_fetch_response.hpp>
#include <bblite/pal_native_job.hpp>
#include <bblite/pal_packaged_responses.hpp>
#include <array>

namespace bbl::pal {

template <std::size_t Count>
js::Promise<HttpResponse> fetch_packaged(const std::string& key, std::string_view base,
                                         const std::array<PackagedFetchEntry, Count>& entries) {
    try {
        // Keep site-specific keys (including module aliases), but compare request URLs
        // in the same absolute, escaped, fragment-free form as registered responses.
        const auto url = packaged_response_key(key, base);
        for (const auto& entry : entries)
            if (entry.key == key || entry.url == url)
                return entry.output.empty()
                           ? fetch_not_packaged(std::string(entry.url))
                           : fetch_packaged(std::string(entry.url),
                                            bbl::asset_path(std::string(entry.output)));
        throw std::runtime_error("Unknown packaged asset: " + key);
    } catch (...) {
        return js::Promise<HttpResponse>::rejected(std::current_exception());
    }
}

} // namespace bbl::pal
