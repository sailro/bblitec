#pragma once
#include <bblite/pal_construction.hpp>

#include <array>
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
    std::atomic<bool> boot_done{false};
    std::atomic<std::uint64_t> realm_init_us{0};
    std::atomic<std::uint64_t> realm_wait_us{0};
    std::atomic<std::uint64_t> realm_task_us{0};
    std::atomic<std::uint64_t> realm_raf_us{0};
    std::atomic<std::uint64_t> realm_completion_us{0};
    std::atomic<std::uint64_t> realm_event_us{0};
    std::atomic<std::uint64_t> realm_turns{0};
    std::atomic<std::uint64_t> realm_max_turn_us{0};
    // Time the realm thread spent blocked inside its turns, waiting on the
    // display for a document publication or on the graphics device; a
    // publication that waits counts once, however many snapshots it waits for.
    std::atomic<std::uint64_t> realm_blocked_document_us{0};
    std::atomic<std::uint64_t> realm_blocked_graphics_us{0};
    std::atomic<std::uint64_t> realm_document_syncs{0};
    /** What made the realm wait on the display for a document publication. */
    enum class DocumentSync : std::uint8_t {
        flush,      // the program's own document update
        measure,    // an element's box, computed style or scroll range
        canvas_box, // an engine canvas's client box
        observer,   // a ResizeObserver's delivery
        screen,
        viewport,
        surfaces,
        hit_test,
        render, // an animation frame's rendering update
    };
    static constexpr std::array<const char*, 9> document_sync_names{
        "flush",    "measure",  "canvas_box", "observer", "screen",
        "viewport", "surfaces", "hit_test",   "render"};
    // `realm_document_syncs` and `realm_blocked_document_us` by `DocumentSync`.
    std::array<std::atomic<std::uint64_t>, document_sync_names.size()> realm_document_sync_counts{};
    std::array<std::atomic<std::uint64_t>, document_sync_names.size()> realm_document_sync_us{};
    // `realm_blocked_document_us` by what the display did meanwhile: other work
    // (presenting, building its presenter), then its updates of the document.
    std::atomic<std::uint64_t> realm_document_queued_us{0};
    std::atomic<std::uint64_t> realm_document_update_us{0};
    /** What ended a wait of the realm's loop: the work it found on waking. */
    enum class WaitCause : std::uint8_t {
        task,
        raf,
        completion,
        event,
        timer, // a timer's deadline, nothing queued
        stop,  // the loop closed or terminated
    };
    static constexpr std::array<const char*, 6> wait_cause_names{"task", "raf",   "comp",
                                                                 "evt",  "timer", "stop"};
    // `realm_wait_us` by `WaitCause`, and the waits each ended.
    std::array<std::atomic<std::uint64_t>, wait_cause_names.size()> realm_wait_cause_counts{};
    std::array<std::atomic<std::uint64_t>, wait_cause_names.size()> realm_wait_cause_us{};
    // High 8 bits: RealmTurnKind; low 56 bits: steady_clock start timestamp in us.
    std::atomic<std::uint64_t> open_turn_packed{0};

    enum class RealmTurnKind : std::uint8_t {
        none = 0,
        init = 1,
        task = 2,
        raf = 3,
        completion = 4,
        event = 5,
        wait = 6,
    };

    static constexpr std::uint64_t open_turn_ts_mask = 0x00FF'FFFF'FFFF'FFFFULL;

    [[nodiscard]] bool profiling_boot() const noexcept {
        return enabled && !boot_done.load(std::memory_order_relaxed);
    }

    void finish_boot() noexcept { boot_done.store(true, std::memory_order_relaxed); }

    /** Marks the calling thread as the realm thread `realm_blocked_*` measures. */
    void mark_realm_thread() noexcept {
        if (enabled)
            on_realm_thread() = true;
    }

    /** Whether a wait on the calling thread counts as the booting realm's blocked time. */
    [[nodiscard]] bool profiling_realm_boot() const noexcept {
        return profiling_boot() && on_realm_thread();
    }

    /** One wait of the realm on the display; `first` in the publication that waits. */
    void record_document_sync(DocumentSync caller, std::uint64_t elapsed_us, bool first) noexcept {
        const auto kind = static_cast<std::size_t>(caller);
        realm_blocked_document_us.fetch_add(elapsed_us, std::memory_order_relaxed);
        realm_document_sync_us[kind].fetch_add(elapsed_us, std::memory_order_relaxed);
        if (first) {
            realm_document_syncs.fetch_add(1, std::memory_order_relaxed);
            realm_document_sync_counts[kind].fetch_add(1, std::memory_order_relaxed);
        }
    }

    /** A display update that ended at `now_us` while the realm waited since `waited_from_us`. */
    void record_document_update(std::uint64_t waited_from_us, std::uint64_t update_started_us,
                                std::uint64_t now_us) noexcept {
        const std::uint64_t served_from =
            update_started_us > waited_from_us ? update_started_us : waited_from_us;
        realm_document_queued_us.fetch_add(served_from - waited_from_us,
                                           std::memory_order_relaxed);
        if (now_us > served_from)
            realm_document_update_us.fetch_add(now_us - served_from, std::memory_order_relaxed);
    }

    /** One wait of the realm's loop, `elapsed_us` long, that `cause` ended. */
    void record_wait_cause(WaitCause cause, std::uint64_t elapsed_us) noexcept {
        const auto kind = static_cast<std::size_t>(cause);
        realm_wait_cause_counts[kind].fetch_add(1, std::memory_order_relaxed);
        realm_wait_cause_us[kind].fetch_add(elapsed_us, std::memory_order_relaxed);
    }

    [[nodiscard]] std::atomic<std::uint64_t>& realm_bucket(RealmTurnKind kind) noexcept {
        switch (kind) {
        case RealmTurnKind::init:
            return realm_init_us;
        case RealmTurnKind::task:
            return realm_task_us;
        case RealmTurnKind::raf:
            return realm_raf_us;
        case RealmTurnKind::completion:
            return realm_completion_us;
        case RealmTurnKind::wait:
            return realm_wait_us;
        case RealmTurnKind::event:
        case RealmTurnKind::none:
            return realm_event_us;
        }
        return realm_event_us;
    }

    void record_realm_turn(RealmTurnKind kind, std::uint64_t elapsed_us) noexcept {
        realm_bucket(kind).fetch_add(elapsed_us, std::memory_order_relaxed);
        if (kind == RealmTurnKind::wait)
            return;
        realm_turns.fetch_add(1, std::memory_order_relaxed);
        std::uint64_t prev = realm_max_turn_us.load(std::memory_order_relaxed);
        while (elapsed_us > prev &&
               !realm_max_turn_us.compare_exchange_weak(prev, elapsed_us,
                                                        std::memory_order_relaxed)) {}
    }

    struct RealmTurnTimer {
        BootProfile* profile = nullptr;
        RealmTurnKind kind = RealmTurnKind::none;
        std::uint64_t started_us = 0;

        RealmTurnTimer(BootProfile* p, RealmTurnKind k) noexcept {
            if (p) {
                profile = p;
                kind = k;
                started_us = now_us();
                const std::uint64_t packed =
                    (static_cast<std::uint64_t>(k) << 56) | (started_us & open_turn_ts_mask);
                p->open_turn_packed.store(packed, std::memory_order_relaxed);
            }
        }
        ~RealmTurnTimer() noexcept {
            if (!profile)
                return;
            profile->open_turn_packed.store(0, std::memory_order_relaxed);
            const std::uint64_t now = now_us();
            profile->record_realm_turn(kind, now > started_us ? now - started_us : 0);
        }
        RealmTurnTimer(const RealmTurnTimer&) = delete;
        RealmTurnTimer& operator=(const RealmTurnTimer&) = delete;
    };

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

    [[nodiscard]] static bool& on_realm_thread() noexcept {
        thread_local bool marked = false;
        return marked;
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
        std::uint64_t init_us = realm_init_us.load(std::memory_order_relaxed);
        std::uint64_t wait_us = realm_wait_us.load(std::memory_order_relaxed);
        std::uint64_t task_us = realm_task_us.load(std::memory_order_relaxed);
        std::uint64_t raf_us = realm_raf_us.load(std::memory_order_relaxed);
        std::uint64_t comp_us = realm_completion_us.load(std::memory_order_relaxed);
        std::uint64_t evt_us = realm_event_us.load(std::memory_order_relaxed);
        std::uint64_t turns = realm_turns.load(std::memory_order_relaxed);
        std::uint64_t max_turn_us = realm_max_turn_us.load(std::memory_order_relaxed);
        const std::uint64_t open_packed = open_turn_packed.load(std::memory_order_relaxed);
        const auto open_kind = static_cast<RealmTurnKind>(open_packed >> 56);
        if (open_kind != RealmTurnKind::none) {
            const std::uint64_t open_start = open_packed & open_turn_ts_mask;
            const std::uint64_t now_masked = now & open_turn_ts_mask;
            const std::uint64_t open_elapsed =
                now_masked > open_start ? now_masked - open_start : 0;
            switch (open_kind) {
            case RealmTurnKind::init:
                init_us += open_elapsed;
                break;
            case RealmTurnKind::task:
                task_us += open_elapsed;
                break;
            case RealmTurnKind::raf:
                raf_us += open_elapsed;
                break;
            case RealmTurnKind::completion:
                comp_us += open_elapsed;
                break;
            case RealmTurnKind::event:
                evt_us += open_elapsed;
                break;
            case RealmTurnKind::wait:
                wait_us += open_elapsed;
                break;
            case RealmTurnKind::none:
                break;
            }
            if (open_kind != RealmTurnKind::wait) {
                ++turns;
                if (open_elapsed > max_turn_us)
                    max_turn_us = open_elapsed;
            }
        }
        const auto us_to_ms = [](std::uint64_t us) noexcept {
            return static_cast<double>(us) / 1000.0;
        };
        // `name:count/milliseconds` of each kind that counted, or "none".
        const auto by_kind = [&](char* text, std::size_t size, const auto& names,
                                 const auto& counts, const auto& micros) noexcept {
            std::size_t used = 0;
            for (std::size_t kind = 0; kind < names.size(); ++kind) {
                const std::uint64_t count = counts[kind].load(std::memory_order_relaxed);
                if (count == 0)
                    continue;
                const int written = std::snprintf(
                    text + used, size - used, "%s%s:%llu/%.1f", used ? "," : "", names[kind],
                    static_cast<unsigned long long>(count), to_ms(micros[kind]));
                if (written < 0 || static_cast<std::size_t>(written) >= size - used)
                    break;
                used += static_cast<std::size_t>(written);
            }
        };
        // `doc_callers`: each caller that waited on the display, and its blocked time.
        char callers[320] = "none";
        by_kind(callers, sizeof callers, document_sync_names, realm_document_sync_counts,
                realm_document_sync_us);
        // `wait_causes`: what ended the loop's completed waits, and the time each waited.
        char wait_causes[192] = "none";
        by_kind(wait_causes, sizeof wait_causes, wait_cause_names, realm_wait_cause_counts,
                realm_wait_cause_us);
        std::fprintf(
            stderr,
            "[cpu][boot-realm] stage=%s init_ms=%.3f wait_ms=%.3f task_ms=%.3f "
            "raf_ms=%.3f comp_ms=%.3f evt_ms=%.3f turns=%llu max_turn_ms=%.3f "
            "blocked_doc_ms=%.3f blocked_gfx_ms=%.3f doc_syncs=%llu "
            "doc_queued_ms=%.3f doc_update_ms=%.3f doc_callers=%s wait_causes=%s\n",
            stage, us_to_ms(init_us), us_to_ms(wait_us), us_to_ms(task_us), us_to_ms(raf_us),
            us_to_ms(comp_us), us_to_ms(evt_us), static_cast<unsigned long long>(turns),
            us_to_ms(max_turn_us), to_ms(realm_blocked_document_us),
            to_ms(realm_blocked_graphics_us),
            static_cast<unsigned long long>(
                realm_document_syncs.load(std::memory_order_relaxed)),
            to_ms(realm_document_queued_us), to_ms(realm_document_update_us), callers,
            wait_causes);
    }
};

inline BootProfile& boot_profile() noexcept {
    static BootProfile instance;
    return instance;
}

} // namespace bbl::pal
