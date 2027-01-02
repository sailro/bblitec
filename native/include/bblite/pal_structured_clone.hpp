#pragma once

#include <any>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

namespace bbl::pal {

struct DataCloneError : std::runtime_error {
    using std::runtime_error::runtime_error;
};

/** Exclusive native resources, never source-language references or callbacks. */
struct TransferredResource {
    virtual ~TransferredResource() = default;
};

/** A transferred ArrayBuffer's bytes; the receiver's reader holds them as its buffer node. */
struct TransferredBuffer final : TransferredResource {
    explicit TransferredBuffer(std::vector<std::uint8_t> value) : bytes(std::move(value)) {}
    std::vector<std::uint8_t> bytes;
};

/**
 * JavaScript objects of different classes never share an identity, although an
 * owned typed array's element storage is also its ArrayBuffer's storage.
 */
enum class CloneIdentitySpace : std::uint8_t { object, buffer, view };

/** Implemented by a realm-owned transferable's shared logical state. */
struct Transferable {
    virtual ~Transferable() = default;
    virtual std::unique_ptr<TransferredResource> transfer() = 0;
    /** The identity serialization meets this value by: a platform object, or a buffer's storage. */
    [[nodiscard]] virtual std::pair<const void*, CloneIdentitySpace> transfer_identity() const {
        return {this, CloneIdentitySpace::object};
    }
};

using CloneId = std::uint32_t;
struct CloneUndefined {};
struct CloneNull {};
struct CloneBigInt {
    std::string decimal;
};
struct CloneArray {
    // No node can have this id. A missing index differs from an own undefined.
    static constexpr CloneId hole = std::numeric_limits<CloneId>::max();
    std::vector<CloneId> elements;
    std::optional<CloneId> properties{};
};
struct CloneObject {
    std::vector<std::pair<std::string, CloneId>> properties;
};
/** A snapshot owns only native elements. Keep their allocation through delivery when the
 * receiver asks for the same type; storage and other views see the same raw bytes. */
struct CloneBuffer {
    std::variant<std::vector<std::uint8_t>, std::vector<std::int8_t>, std::vector<std::uint16_t>,
                 std::vector<std::int16_t>, std::vector<std::uint32_t>, std::vector<std::int32_t>,
                 std::vector<float>, std::vector<double>>
        storage;

    template <typename T>
    static constexpr bool holds = std::is_constructible_v<decltype(storage), std::vector<T>>;

    [[nodiscard]] std::span<const std::byte> bytes() const {
        return std::visit([](const auto& values) { return std::as_bytes(std::span(values)); },
                          storage);
    }

    template <typename T> std::vector<T> take() && {
        static_assert(std::is_trivially_copyable_v<T>);
        if constexpr (holds<T>) {
            if (auto* values = std::get_if<std::vector<T>>(&storage))
                return std::move(*values);
        }
        const auto data = bytes();
        if (data.size() % sizeof(T) != 0)
            throw DataCloneError("Message buffer is not aligned to its elements.");
        std::vector<T> copy(data.size() / sizeof(T));
        if (!data.empty())
            std::memcpy(copy.data(), data.data(), data.size());
        return copy;
    }
};
struct CloneTransfer {
    std::size_t index;
};
struct CloneMap {
    std::vector<std::pair<CloneId, CloneId>> entries;
};
struct CloneSet {
    std::vector<CloneId> elements;
};
struct CloneDate {
    double time;
};
/** What a File has that a Blob has not: its display name and when it was modified, as an epoch time. */
struct FileIdentity {
    std::string name;
    double last_modified = 0;
};
/** A Blob or File. Only a File carries an identity. */
struct CloneBlob {
    std::string type;
    std::vector<std::uint8_t> bytes;
    std::optional<FileIdentity> file;
};
/** The class a buffer view is received as; a DataView has no element type. */
enum class CloneViewKind : std::uint8_t {
    int8,
    uint8,
    int16,
    uint16,
    int32,
    uint32,
    float32,
    float64,
    uint8_clamped,
    data_view
};
/** A typed array or DataView; every view of one buffer names the same buffer node. */
struct CloneView {
    CloneViewKind kind;
    CloneId buffer;
    std::size_t byte_offset;
    std::size_t byte_length;
};
/** A file or a folder under one the user picked (`pal_file_system.hpp`): what its handle holds. */
struct FileSystemEntry {
    std::string path;
    std::string name;
    bool directory = false;

    [[nodiscard]] bool operator==(const FileSystemEntry&) const = default;
};
using CloneNode = std::variant<CloneUndefined, CloneNull, bool, double, std::string, CloneArray,
                               CloneObject, CloneBuffer, CloneTransfer, CloneMap, CloneSet,
                               CloneDate, CloneView, CloneBlob, CloneBigInt, FileSystemEntry>;

/** Edges are indices: cycles neither share JS ownership nor form native leaks. */
struct SerializedMessage {
    CloneId root = 0;
    std::vector<CloneNode> nodes;
    std::vector<std::unique_ptr<TransferredResource>> transfers;
};

class CloneWriter {
public:
    explicit CloneWriter(std::span<Transferable* const> transfers = {})
        : transfer_list_(transfers.begin(), transfers.end()) {
        for (std::size_t index = 0; index < transfer_list_.size(); ++index) {
            auto* value = transfer_list_[index];
            if (!value)
                throw DataCloneError("Invalid transferable.");
            const auto [identity, space] = value->transfer_identity();
            auto& known = identities(space);
            if (known.contains(identity))
                throw DataCloneError("Duplicate transferable.");
            known.emplace(identity, add(CloneTransfer{index}));
        }
    }

    CloneId add(CloneNode node) {
        if (nodes_.size() >= std::numeric_limits<CloneId>::max())
            throw DataCloneError("Message graph is too large.");
        const auto id = static_cast<CloneId>(nodes_.size());
        nodes_.push_back(std::move(node));
        return id;
    }
    void replace(CloneId id, CloneNode node) { nodes_.at(id) = std::move(node); }
    /** A written node, for the identity it is really of (`replace`). */
    [[nodiscard]] CloneNode take(CloneId id) { return std::move(nodes_.at(id)); }

    /** Reserve before traversing fields, preserving repeated and cyclic edges. */
    std::pair<CloneId, bool> remember(const void* identity,
                                      CloneIdentitySpace space = CloneIdentitySpace::object) {
        if (!identity)
            throw DataCloneError("Cannot clone an empty object identity.");
        auto& known = identities(space);
        if (const auto found = known.find(identity); found != known.end())
            return {found->second, false};
        const auto id = add(CloneUndefined{});
        known.emplace(identity, id);
        return {id, true};
    }

    /** A later getter may release the last source reference. Keep addresses
     * used as identities live until serialization finishes, never across realms. */
    void retain(std::shared_ptr<const void> identity) { retained_.push_back(std::move(identity)); }

    /** Pin a single-threaded realm reference (e.g. `js::Ref<T>`) until serialization finishes. */
    void retain_pin(void* token, void (*release)(void*) noexcept) {
        if (token && release)
            retained_pins_.emplace_back(token, release);
    }

    ~CloneWriter() noexcept = default;
    CloneWriter(const CloneWriter&) = delete;
    CloneWriter& operator=(const CloneWriter&) = delete;
    CloneWriter(CloneWriter&&) noexcept = default;
    CloneWriter& operator=(CloneWriter&&) noexcept = default;

    CloneId transferable(Transferable& value) const {
        const auto& objects = identities(CloneIdentitySpace::object);
        const auto found = objects.find(&value);
        if (found == objects.end())
            throw DataCloneError("Transferable is missing from the transfer list.");
        return found->second;
    }

    SerializedMessage finish(CloneId root) && {
        if (root >= nodes_.size())
            throw DataCloneError("Message has no root.");
        // A getter can detach a listed buffer during serialization. Recheck
        // the list before committing any transfer, including an earlier buffer.
        for (auto* value : transfer_list_)
            static_cast<void>(value->transfer_identity());
        SerializedMessage result{root, std::move(nodes_), {}};
        result.transfers.reserve(transfer_list_.size());
        // Serialization must finish before transfer side effects begin. The
        // standard then transfers in list order; a later failure does not
        // undo an earlier successful detachment.
        for (auto* value : transfer_list_) {
            auto resource = value->transfer();
            if (!resource)
                throw DataCloneError("Transfer produced no resource.");
            result.transfers.push_back(std::move(resource));
        }
        return result;
    }

private:
    using Identities = std::unordered_map<const void*, CloneId>;
    Identities& identities(CloneIdentitySpace space) {
        return identities_[static_cast<std::size_t>(space)];
    }
    const Identities& identities(CloneIdentitySpace space) const {
        return identities_[static_cast<std::size_t>(space)];
    }

    struct RetainedPin {
        void* token = nullptr;
        void (*release)(void*) noexcept = nullptr;
        RetainedPin(void* t, void (*r)(void*) noexcept) noexcept : token(t), release(r) {}
        RetainedPin(const RetainedPin&) = delete;
        RetainedPin& operator=(const RetainedPin&) = delete;
        RetainedPin(RetainedPin&& other) noexcept
            : token(std::exchange(other.token, nullptr)),
              release(std::exchange(other.release, nullptr)) {}
        RetainedPin& operator=(RetainedPin&& other) noexcept {
            if (this != &other) {
                if (token && release)
                    release(token);
                token = std::exchange(other.token, nullptr);
                release = std::exchange(other.release, nullptr);
            }
            return *this;
        }
        ~RetainedPin() noexcept {
            if (token && release)
                release(token);
        }
    };

    std::vector<CloneNode> nodes_;
    std::array<Identities, static_cast<std::size_t>(CloneIdentitySpace::view) + 1> identities_;
    std::vector<Transferable*> transfer_list_;
    std::vector<std::shared_ptr<const void>> retained_;
    std::vector<RetainedPin> retained_pins_;
};

/** Temporary decode memoization lives and is destroyed on the receiving realm. */
class CloneReader {
public:
    explicit CloneReader(SerializedMessage message) : message_(std::move(message)) {
        if (message_.root >= message_.nodes.size())
            throw DataCloneError("Message has no root.");
        // A transferred buffer is received as the buffer it was: every view
        // of it decodes as one of a copied buffer does.
        for (auto& node : message_.nodes) {
            const auto* transfer = std::get_if<CloneTransfer>(&node);
            if (!transfer || transfer->index >= message_.transfers.size())
                continue;
            auto& resource = message_.transfers[transfer->index];
            if (auto* buffer = dynamic_cast<TransferredBuffer*>(resource.get())) {
                node = CloneBuffer{std::move(buffer->bytes)};
                resource.reset();
            }
        }
    }
    CloneReader(const CloneReader&) = delete;
    CloneReader& operator=(const CloneReader&) = delete;
    CloneId root() const { return message_.root; }
    const CloneNode& node(CloneId id) const {
        if (id >= message_.nodes.size())
            throw DataCloneError("Invalid message graph edge.");
        return message_.nodes[id];
    }
    template <typename T> const T& get(CloneId id) const {
        const auto* value = std::get_if<T>(&node(id));
        if (!value)
            throw DataCloneError("Message value does not match the receiving type.");
        return *value;
    }
    CloneId property(CloneId id, std::string_view name) const {
        if (const auto found = find_property(id, name))
            return *found;
        throw DataCloneError("Required message property is absent: " + std::string(name));
    }
    std::optional<CloneId> find_property(CloneId id, std::string_view name) const {
        const auto& properties = get<CloneObject>(id).properties;
        // Small protocol records need no second allocation. For wider records
        // build one index over the immutable message strings, reused by every
        // typed field lookup instead of rescanning F properties for F fields.
        if (properties.size() <= 8) {
            for (const auto& [key, value] : properties)
                if (key == name)
                    return value;
            return std::nullopt;
        }
        auto [entry, inserted] = property_indices_.try_emplace(id);
        if (inserted) {
            entry->second.reserve(properties.size());
            for (const auto& [key, value] : properties)
                entry->second.try_emplace(key, value);
        }
        const auto found = entry->second.find(name);
        return found == entry->second.end() ? std::nullopt : std::optional<CloneId>(found->second);
    }
    template <typename T = std::uint8_t> std::vector<T> take_buffer(CloneId id) {
        get<CloneBuffer>(id);
        auto& buffer = std::get<CloneBuffer>(message_.nodes[id]);
        return std::exchange(buffer, CloneBuffer{}).take<T>();
    }
    template <typename T> const T* recalled(CloneId id) const {
        const auto found = decoded_.find(id);
        if (found == decoded_.end())
            return nullptr;
        const auto* value = std::any_cast<T>(&found->second.native);
        if (!value)
            throw DataCloneError("Incompatible receiving types for one message identity.");
        return value;
    }
    template <typename T> void remember(CloneId id, T value) {
        node(id);
        if (!decoded_.emplace(id, Decoded{std::move(value), {}}).second)
            throw DataCloneError("Message identity was decoded twice.");
    }
    /** Views and their buffer can be read both as native storage and as
     * program objects. Keep the wrapper alongside the native identity. */
    template <typename Wrap> auto wrapped(CloneId id, Wrap wrap) {
        const auto found = decoded_.find(id);
        if (found != decoded_.end() && found->second.wrapper.has_value()) {
            const auto* known = std::any_cast<decltype(wrap())>(&found->second.wrapper);
            if (!known)
                throw DataCloneError("Incompatible wrappers for one message identity.");
            return *known;
        }
        auto value = wrap();
        decoded_.at(id).wrapper = value;
        return value;
    }
    std::unique_ptr<TransferredResource> take_transfer(CloneId id) {
        const auto index = get<CloneTransfer>(id).index;
        if (index >= message_.transfers.size() || !message_.transfers[index])
            throw DataCloneError("Transferred resource is missing or already received.");
        return std::move(message_.transfers[index]);
    }

private:
    SerializedMessage message_;
    mutable std::unordered_map<CloneId, std::unordered_map<std::string_view, CloneId>>
        property_indices_;
    struct Decoded {
        std::any native;
        std::any wrapper;
    };
    std::unordered_map<CloneId, Decoded> decoded_;
};

} // namespace bbl::pal
