#pragma once

#include <bblite/pal_packaged_responses.hpp>

#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <vector>

namespace bbl::pal {

namespace detail {

struct UiPackagedResponseMirror {
    std::mutex mutex;
    std::string base;
    PackagedAssetPath asset_path = nullptr;
    std::vector<std::span<const PackagedFetchEntry>> tables;
};

inline UiPackagedResponseMirror& ui_packaged_response_mirror() {
    static UiPackagedResponseMirror mirror;
    return mirror;
}

} // namespace detail

/**
 * Mirrors the Window realm's registered packaged response tables for the
 * display thread's UI texture loader (`UiRenderRecorder::LoadTexture`),
 * which runs on the SDL main thread rather than the Window realm thread.
 */
inline void sync_ui_packaged_responses() {
    const auto& realm = packaged_responses();
    if (realm.tables.empty())
        return;
    thread_local std::size_t synced_tables = 0;
    thread_local std::string synced_base;
    if (synced_tables == realm.tables.size() && synced_base == realm.base)
        return;
    auto& mirror = detail::ui_packaged_response_mirror();
    const std::lock_guard lock(mirror.mutex);
    mirror.base = realm.base;
    mirror.asset_path = realm.asset_path;
    mirror.tables = realm.tables;
    synced_tables = realm.tables.size();
    synced_base = realm.base;
}

/** Resolves `url` against the Window realm's mirrored packaged tables. */
[[nodiscard]] inline std::optional<PackagedResponse> ui_packaged_response(const std::string& url) {
    if (auto local = packaged_response(url))
        return local;
    auto& mirror = detail::ui_packaged_response_mirror();
    const std::lock_guard lock(mirror.mutex);
    if (mirror.tables.empty())
        return std::nullopt;
    std::string key;
    try {
        key = packaged_response_key(url, mirror.base);
    } catch (const js::NamedError&) {
        return std::nullopt;
    }
    for (const auto& table : mirror.tables) {
        for (const auto& entry : table) {
            if (entry.url == key) {
                return PackagedResponse{
                    std::move(key),
                    entry.output.empty() || !mirror.asset_path
                        ? std::string{}
                        : mirror.asset_path(std::string(entry.output)),
                };
            }
        }
    }
    return std::nullopt;
}

/** Resolves a UI asset URL (raw or normalized) against the mirrored packaged tables. */
[[nodiscard]] inline std::optional<std::string>
resolve_ui_packaged_path(const std::string& raw_url, const std::string& normalized_path) {
    if (auto packaged = ui_packaged_response(raw_url); packaged && !packaged->path.empty())
        return packaged->path;
    if (normalized_path != raw_url) {
        if (auto packaged = ui_packaged_response(normalized_path);
            packaged && !packaged->path.empty()) {
            return packaged->path;
        }
    }
    return std::nullopt;
}

} // namespace bbl::pal
