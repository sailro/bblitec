#include <bblite/ir_clone.hpp>
#include <bblite/pal_clone_storage.hpp>

#include <cmath>
#include <iostream>
#include <thread>

namespace {
using namespace bbl;
void require(bool condition, const char* message) {
    if (!condition)
        throw std::runtime_error(message);
}

struct Record {
    double value = 0;
    std::string text;
    js::Ref<Record> next;
    js::Array<js::Ref<Record>> children;
    js::ArrayBuffer bytes;
    template <typename Visit> friend void clone_fields(const Record& item, Visit visit) {
        visit("value", item.value);
        visit("text", item.text);
        visit("next", item.next);
        visit("children", item.children);
        visit("bytes", item.bytes);
    }
    template <typename Visit> friend void clone_fields(Record& item, Visit visit) {
        visit("value", item.value);
        visit("text", item.text);
        visit("next", item.next);
        visit("children", item.children);
        visit("bytes", item.bytes);
    }
    void gc_trace(const js::TraceVisitor& visit) const {
        visit(next);
        visit(children);
    }
};

enum class Copy { local, message, transfer };

ir::Value program_copy(const ir::Value& source, const ir::Value& buffer, Copy method) {
    if (method == Copy::local)
        return ir::structured_clone(source);
    js::BufferTransfer item(ir::array_buffer_of(buffer, "transfer"));
    pal::Transferable* list[]{&item};
    auto message = method == Copy::transfer ? js::serialize_message(source, list)
                                            : js::serialize_message(source);
    pal::CloneReader reader(std::move(message));
    return js::clone_read<ir::Value>(reader, reader.root());
}

void program_view_aliases(Copy method, bool view_first) {
    const js::CollectOnExit collect;
    const auto bytes = ir::make_typed<std::uint8_t>(ir::Value(16.0));
    const auto buffer = ir::get(bytes, "buffer");
    const auto offset = ir::make_typed<std::uint8_t>(buffer, ir::Value(4.0), ir::Value(6.0));
    const auto distinct = ir::make_typed<std::uint8_t>(buffer, ir::Value(4.0), ir::Value(6.0));
    const auto date = ir::make_date(42.0);
    ir::set_element(bytes, 4.0, 7.0);
    const ir::Value source(js::Array<ir::Value>{view_first ? bytes : buffer, bytes, offset, buffer,
                                                bytes, buffer, date, date, distinct});
    const auto copy = program_copy(source, buffer, method);
    const bool transfer = method == Copy::transfer;
    require(ir::length_of(bytes) == (transfer ? 0.0 : 16.0), "Wrong transfer detachment");
    if (!transfer)
        ir::set_element(bytes, 4.0, 9.0);

    const auto at = [&](double i) { return ir::element(copy, i); };
    require(at(1) == at(4) && at(1) != bytes && at(1) != at(2), "Lost typed array identity");
    require(at(8) != at(2) && ir::get(at(8), "buffer") == at(3),
            "Separate views of the same range must remain distinct");
    require(at(3) == at(5) && at(3) != buffer, "Lost buffer identity");
    require(ir::get(at(1), "buffer") == at(3) && ir::get(at(2), "buffer") == at(3),
            "Views must share the received buffer object");
    require(at(6) == at(7) && at(6) != date, "Lost date identity");
    require(ir::element_number(at(2), 0.0) == 7.0 && ir::length_of(at(2)) == 6.0,
            "Lost view range or snapshot");
    ir::set_element(at(2), 0.0, 10.0);
    require(ir::element_number(at(1), 4.0) == 10.0, "Views lost their shared bytes");
    require(transfer || ir::element_number(bytes, 4.0) == 9.0, "Receiver changed sender");
}

/** What a file or folder handle holds, kept in a database. */
void stored_file_system_entries() {
    auto packet = js::serialize_message(ir::Value());
    const pal::FileSystemEntry folder{"C:/Users/café/saves", "saves", true},
        file{"C:/Users/café/saves/a.bin", "a.bin", false};
    for (const auto& entry : {folder, file}) {
        packet.nodes.assign({entry});
        const auto restored = pal::deserialize_from_storage(pal::serialize_for_storage(packet));
        const auto* read = std::get_if<pal::FileSystemEntry>(&restored.nodes.at(0));
        require(read && *read == entry, "Changed a file system entry in storage");
    }
}

#if BBLITE_WEB_OBJECTS
void program_data_view(Copy method) {
    const js::CollectOnExit collect;
    const auto buffer = ir::make_array_buffer(16);
    const auto view = ir::make_data_view(buffer, ir::Value(3.0), ir::Value(5.0));
    const auto blob = ir::make_blob_bytes({3, 5, 7}, "text/plain");
    const auto other = ir::structured_clone(blob);
    const auto file = ir::blob_value(js::Blob::from_bytes(
        {0, 7, 255}, "text/plain", pal::FileIdentity{"café.txt", 1700000000123.0}));
    const ir::Value source(js::Array<ir::Value>{view, buffer, view, blob, blob, other, file, file});
    const auto copy = program_copy(source, buffer, method);
    const auto received = ir::element(copy, 3.0);
    require(received != blob && received == ir::element(copy, 4.0) &&
                ir::instance_of(received, ir::blob_class),
            "Lost Blob identity or type");
    require(received != ir::element(copy, 5.0), "Distinct Blobs with equal data became aliases");
    const auto received_file = ir::element(copy, 6.0);
    require(received_file != file && received_file == ir::element(copy, 7.0) &&
                ir::instance_of(received_file, ir::file_class) &&
                ir::instance_of(received_file, ir::blob_class),
            "Lost File identity or Blob inheritance");
    require(ir::get(received, "name").is<ir::Undefined>() && !ir::has_own(received_file, "name"),
            "File name must be inherited only by files");
    const auto stored = pal::serialize_for_storage(js::serialize_message(copy));
    pal::CloneReader reader(pal::deserialize_from_storage(stored));
    const auto restored = js::clone_read<ir::Value>(reader, reader.root());
    const auto restored_file = ir::element(restored, 6.0);
    require(ir::get(received_file, "name") == ir::Value(std::string("café.txt")) &&
                ir::get(restored_file, "name") == ir::get(received_file, "name") &&
                ir::get(restored_file, "lastModified") == ir::Value(1700000000123.0) &&
                ir::get(restored_file, "type") == ir::get(blob, "type") &&
                ir::get(restored_file, "size") == ir::Value(3.0) &&
                ir::detail::host_of<js::Blob>(restored_file, "restored file").bytes() ==
                    std::vector<std::uint8_t>({0, 7, 255}) &&
                ir::get(ir::element(restored, 3.0), "name").is<ir::Undefined>(),
            "File metadata or ordinary Blob changed in storage");
    const auto first = ir::element(copy, 0.0);
    require(first == ir::element(copy, 2.0) && first != view, "Lost DataView identity");
    require(ir::get(first, "buffer") == ir::element(copy, 1.0), "Lost DataView buffer");
    require(ir::get(first, "byteOffset") == ir::Value(3.0) &&
                ir::get(first, "byteLength") == ir::Value(5.0),
            "Lost DataView range");
}
#endif

void stored_array_properties() {
    const js::RealmScope realm;
    const js::CollectOnExit collect;
    const ir::Value array = ir::make_array({ir::Value(ir::Hole{}), ir::Value()});
    ir::PropertyCache cache;
    ir::set(array, "self", array, cache);
    ir::PropertyCache integer;
    ir::set(array, "big", ir::Value(js::BigInt::from_string("-123456789012345678901")), integer);
    const auto stored = pal::serialize_for_storage(js::serialize_message(array));
    pal::CloneReader reader(pal::deserialize_from_storage(stored));
    const auto copy = js::clone_read<ir::Value>(reader, reader.root());
    require(copy != array && ir::get(copy, "self") == copy, "Stored array lost cycle");
    require(ir::length_of(copy) == 2 && !ir::has_own(copy, "0") && ir::has_own(copy, "1"),
            "A hole is not an explicit undefined");
    require(ir::get(copy, "big") == ir::get(array, "big"), "BigInt changed in storage");
}

void graph_clone() {
    const js::CollectOnExit collect;
    auto source = js::make_ref<Record>();
    source->value = -0.0;
    source->text = "before posting";
    source->next = source;
    source->children.push_back(source);
    source->children.push_back(source);
    source->bytes = js::ArrayBuffer(std::vector<std::uint8_t>{4, 5, 6});
    auto message = js::serialize_message(source);
    source->text = "after posting";
    source->bytes.data()[0] = 99;
    std::jthread worker([message = std::move(message)]() mutable {
        const js::CollectOnExit collect_worker;
        pal::CloneReader reader(std::move(message));
        auto copy = js::clone_read<js::Ref<Record>>(reader, reader.root());
        require(copy->text == "before posting", "Message was not snapshotted when posted");
        require(std::signbit(copy->value), "Negative zero was lost");
        require(copy->next == copy && copy->children[0] == copy && copy->children[1] == copy,
                "Clone lost graph identity");
        require(copy->bytes.data()[0] == 4, "Message bytes still alias sender storage");
        copy->bytes.data()[1] = 88;
        copy->text = "receiver changed";
    });
    worker.join();
    require(source->text == "after posting" && source->bytes.data()[1] == 5,
            "Receiver mutated sender state");
}

struct NativeBytes final : pal::TransferredResource {
    explicit NativeBytes(std::vector<std::uint8_t> value) : bytes(std::move(value)) {}
    std::vector<std::uint8_t> bytes;
};
struct TransferBuffer final : pal::Transferable {
    std::vector<std::uint8_t> bytes{1, 2, 3};
    bool detached = false;
    std::unique_ptr<pal::TransferredResource> transfer() override {
        if (detached)
            throw pal::DataCloneError("Buffer is detached");
        auto result = std::make_unique<NativeBytes>(std::move(bytes));
        detached = true;
        return result;
    }
};

void transfers() {
    TransferBuffer buffer;
    pal::Transferable* duplicated[]{&buffer, &buffer};
    try {
        pal::CloneWriter writer(duplicated);
        throw std::runtime_error("Duplicate transfer accepted");
    } catch (const pal::DataCloneError&) {
    }
    require(!buffer.detached, "Duplicate validation detached sender");
    pal::Transferable* transfer[]{&buffer};
    const auto* bytes = buffer.bytes.data();
    pal::CloneWriter writer(transfer);
    auto root = writer.transferable(buffer);
    auto message = std::move(writer).finish(root);
    require(buffer.detached && buffer.bytes.empty(), "Transfer did not detach the sender");
    pal::CloneReader reader(std::move(message));
    auto received = reader.take_transfer(root);
    const auto* received_bytes = dynamic_cast<NativeBytes*>(received.get());
    require(received_bytes && received_bytes->bytes.data() == bytes, "Transfer copied the buffer");
    try {
        auto duplicate = reader.take_transfer(root);
        throw std::runtime_error("Received twice");
    } catch (const pal::DataCloneError&) {
    }
    try {
        pal::CloneWriter repeated(transfer);
        auto result = std::move(repeated).finish(0);
        throw std::runtime_error("Detached buffer transferred twice");
    } catch (const pal::DataCloneError&) {
    }
}

void serialization_before_detachment() {
    TransferBuffer buffer;
    pal::Transferable* transfer[]{&buffer};
    try {
        auto message = js::serialize_message([] {}, transfer);
        throw std::runtime_error("Function was cloned");
    } catch (const pal::DataCloneError&) {
    }
    require(!buffer.detached, "Serialization failure detached a buffer");
}

struct OptionalMessage {
    std::string type;
    js::Nullable<std::string> detail;
    template <typename Visit> friend void clone_fields(OptionalMessage& item, Visit visit) {
        visit("type", item.type);
        visit("detail", item.detail);
    }
    template <typename Visit> friend void clone_fields(const OptionalMessage& item, Visit visit) {
        visit("type", item.type);
        visit("detail", item.detail);
    }
};
void optional_properties() {
    pal::CloneWriter writer;
    const auto type = writer.add(std::string("started"));
    const auto root = writer.add(pal::CloneObject{{{"type", type}}});
    pal::CloneReader reader(std::move(writer).finish(root));
    auto message = js::clone_read<OptionalMessage>(reader, reader.root());
    require(message.type == "started" && !message.detail,
            "Absent optional message field was not undefined");
    message.detail = "available";
    pal::CloneReader second(js::serialize_message(message));
    const auto copy = js::clone_read<OptionalMessage>(second, second.root());
    require(copy.detail && *copy.detail == "available", "Present optional message field was lost");
}

void indexed_properties() {
    pal::CloneWriter writer;
    pal::CloneObject object;
    for (int index = 0; index < 40; ++index) {
        object.properties.emplace_back("field" + std::to_string(index),
                                       writer.add(static_cast<double>(index)));
    }
    const auto root = writer.add(std::move(object));
    pal::CloneReader reader(std::move(writer).finish(root));
    for (int index = 39; index >= 0; --index) {
        const auto value = reader.property(root, "field" + std::to_string(index));
        require(js::clone_read<double>(reader, value) == index,
                "Indexed clone property returned another field");
    }
    require(!reader.find_property(root, "absent"), "Indexed clone invented an absent field");
}
} // namespace

int main() {
    try {
        graph_clone();
        stored_array_properties();
        stored_file_system_entries();
        for (auto method : {Copy::message, Copy::transfer, Copy::local}) {
            for (bool view_first : {false, true})
                program_view_aliases(method, view_first);
#if BBLITE_WEB_OBJECTS
            program_data_view(method);
#endif
        }
        transfers();
        serialization_before_detachment();
        optional_properties();
        indexed_properties();
        std::cout << "Structured clone: snapshots, cycles, identities and transfer order passed.\n";
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
