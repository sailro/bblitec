#pragma once
#include <bblite/pal_construction.hpp>
#include <bblite/pal_environment.hpp>

#include <cstdint>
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
    /** `File.lastModified`, as an epoch time. */
    double last_modified = 0;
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
/** A process environment variable's value, empty when it is not set (defined in pal.cpp over `read_environment_variable`; test fixtures replace it). */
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
/** Every stored key, sorted by its encoded file name. */
std::vector<std::string> local_storage_keys();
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

} // namespace bbl::pal
