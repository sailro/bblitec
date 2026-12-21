#pragma once
#include <bblite/pal_construction.hpp>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace bbl {
struct Engine;
struct EngineOptions;
} // namespace bbl

namespace bbl::pal {

struct FileDialogOptions {
    std::string title;
    std::string suggested_name;
    std::string filter_name;
    std::string filter_pattern;
};

/** Bytes and display metadata captured while an open-file choice is accepted. */
struct SelectedFileSnapshot {
    std::vector<std::uint8_t> bytes;
    std::string display_name;
};

Engine create_engine(EngineOptions options);
void run_engine(Engine& engine);
/**
 * The generated build stamp, behind one function so only its own tiny
 * translation unit (pal_build_stamp.cpp) includes the generated header:
 * every other PAL object stays byte-identical across scenes and a
 * compiler cache can serve it.
 */
const char* bblite_build_stamp();
/** Write the build stamp where a measured run asked (`BBLITE_BUILD_STAMP_OUT`). */
void report_build_stamp();
/** Owned binary file snapshot: copy-on-write memory-mapped view for large files, or
 * uninitialized-allocated heap storage for small files (avoids zero-filling). */
struct OwnedBinaryBytes {
    std::shared_ptr<void> owner;
    std::uint8_t* data = nullptr;
    std::size_t size = 0;

    [[nodiscard]] bool empty() const noexcept { return size == 0; }
    [[nodiscard]] std::span<const std::uint8_t> span() const noexcept { return {data, size}; }
};

std::vector<std::uint8_t> read_binary_file(const std::string& path);
OwnedBinaryBytes read_binary_file_owned(const std::string& path);
/** Whether `path` names a file `read_binary_file` reads. */
bool is_file(const std::string& path);
std::string join_path(const std::string& root, const std::string& relative_path);
std::string parent_path(const std::string& path);
std::string executable_directory();
/** A process environment variable's value, empty when it is not set (defined in pal.cpp; test fixtures stub it). */
[[nodiscard]] std::string environment_variable(const char* name);
/**
 * Durable per-user key/value storage: the platform service behind Web
 * Storage. The root is the host's own preference directory
 * (`SDL_GetPrefPath`) under one bblitec namespace, so nothing outside PAL
 * names a path and no scene decides where its data lives.
 *
 * A read of an absent key answers `std::nullopt`; a write replaces the
 * value atomically; removing an absent key succeeds. Every other failure
 * throws, because a silent one would let a scene believe it saved.
 */
std::optional<std::string> read_local_storage(const std::string& key);
void write_local_storage(const std::string& key, const std::string& value);
void remove_local_storage(const std::string& key);
// Synchronous selection and publication; false is cancellation. Validation
// runs on the caller's realm before committing or handing bytes to a provider.
// Saved bytes stage beside the destination and replace it atomically.
bool save_file(Engine& engine, const FileDialogOptions& options,
               std::span<const std::uint8_t> bytes, const std::function<void()>& validate = {});
bool save_file(Engine& engine, const FileDialogOptions& options, std::string_view text,
               const std::function<void()>& validate = {});
// The selected file's contents as a bounded immutable snapshot.
std::optional<SelectedFileSnapshot> choose_open_file(Engine& engine,
                                                     const FileDialogOptions& options);
double monotonic_milliseconds();
// Browser-facing `performance.now()`. In ordinary runs this is the same
// monotonic clock; fixed-delta captures advance it deterministically, and a
// capture realm reads its event loop's fixed clock.
double performance_milliseconds();
// `performance.timeOrigin`: the epoch time of `performance_milliseconds()`'s
// zero, so the two add up to `Date.now()`; one per process.
double performance_time_origin();
void advance_performance_milliseconds(double delta_ms);
/**
 * Resident bytes on Windows and Apple platforms; refuses on other platforms.
 * BBLITE_MEM_PROFILE uses this to measure whether a long run's memory settles.
 */
std::size_t process_working_set_bytes();

/**
 * Lightweight Phase 2 cold-startup telemetry gated on `BBLITE_CPU_PROFILE=1`.
 * Header-only and `steady_clock`-backed so standalone test fixtures that do
 * not link `pal.cpp` incur zero external symbol dependencies, and non-profiled
 * runs pay only a single relaxed boolean check.
 */
struct BootProfile {
    bool enabled = false;
    std::atomic<std::uint64_t> window_start_us{0};
    std::atomic<std::uint64_t> presenter_us{0};
    std::atomic<std::uint64_t> ui_rml_us{0};
    std::atomic<std::uint64_t> gltf_count{0};
    std::atomic<std::uint64_t> gltf_io_us{0};
    std::atomic<std::uint64_t> gltf_prepare_us{0};
    std::atomic<std::uint64_t> gltf_realm_us{0};
    std::atomic<std::uint64_t> file_tex_count{0};
    std::atomic<std::uint64_t> file_tex_us{0};
    std::atomic<std::uint64_t> decode_image_count{0};
    std::atomic<std::uint64_t> decode_image_us{0};

    BootProfile() noexcept {
#if defined(_MSC_VER)
#pragma warning(push)
#pragma warning(disable : 4996)
#endif
        const char* value = std::getenv("BBLITE_CPU_PROFILE");
#if defined(_MSC_VER)
#pragma warning(pop)
#endif
        enabled = value && value[0] == '1' && value[1] == '\0';
    }

    [[nodiscard]] static std::uint64_t now_us() noexcept {
        return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(
                                              std::chrono::steady_clock::now().time_since_epoch())
                                              .count());
    }

    struct ScopeTimer {
        std::atomic<std::uint64_t>* target_us = nullptr;
        std::atomic<std::uint64_t>* target_count = nullptr;
        std::uint64_t started_us = 0;

        ScopeTimer(bool active, std::atomic<std::uint64_t>& us,
                   std::atomic<std::uint64_t>* count = nullptr) noexcept
            : target_us(active ? &us : nullptr),
              target_count(active ? count : nullptr),
              started_us(active ? now_us() : 0) {}
        ~ScopeTimer() noexcept {
            if (!target_us)
                return;
            const std::uint64_t now = now_us();
            if (now > started_us)
                target_us->fetch_add(now - started_us, std::memory_order_relaxed);
            if (target_count)
                target_count->fetch_add(1, std::memory_order_relaxed);
        }
        ScopeTimer(const ScopeTimer&) = delete;
        ScopeTimer& operator=(const ScopeTimer&) = delete;
    };

    void record_window_start() noexcept {
        if (!enabled)
            return;
        window_start_us.store(now_us(), std::memory_order_relaxed);
    }

    void report(const char* stage) const noexcept {
        if (!enabled)
            return;
        const std::uint64_t start = window_start_us.load(std::memory_order_relaxed);
        const std::uint64_t now = now_us();
        const double window_to_stage_ms =
            (start != 0 && now >= start) ? static_cast<double>(now - start) / 1000.0 : 0.0;
        const auto to_ms = [](const std::atomic<std::uint64_t>& us) noexcept {
            return static_cast<double>(us.load(std::memory_order_relaxed)) / 1000.0;
        };
        const double gltf_io_ms = to_ms(gltf_io_us);
        const double gltf_prep_ms = to_ms(gltf_prepare_us);
        const double gltf_realm_ms = to_ms(gltf_realm_us);
        const double gltf_total_ms = gltf_io_ms + gltf_prep_ms + gltf_realm_ms;
        std::fprintf(
            stderr,
            "[cpu][boot] stage=%s window_to_stage_ms=%.3f presenter_ms=%.3f ui_rml_ms=%.3f "
            "gltf_n=%llu gltf_ms=%.3f gltf_io_ms=%.3f gltf_prep_ms=%.3f gltf_realm_ms=%.3f "
            "file_tex_n=%llu file_tex_ms=%.3f "
            "decode_n=%llu decode_ms=%.3f\n",
            stage, window_to_stage_ms, to_ms(presenter_us), to_ms(ui_rml_us),
            static_cast<unsigned long long>(gltf_count.load(std::memory_order_relaxed)),
            gltf_total_ms, gltf_io_ms, gltf_prep_ms, gltf_realm_ms,
            static_cast<unsigned long long>(file_tex_count.load(std::memory_order_relaxed)),
            to_ms(file_tex_us),
            static_cast<unsigned long long>(decode_image_count.load(std::memory_order_relaxed)),
            to_ms(decode_image_us));
    }
};

inline BootProfile& boot_profile() noexcept {
    static BootProfile instance;
    return instance;
}

} // namespace bbl::pal
