#include <cassert>
namespace bbl {
double compute_uniform_slot_offset(const std::shared_ptr<ComputeUniformArena>& arena, double slot) {
    return arena->slot_stride * slot;
}
} // namespace bbl
template <class F> void rejects(F callback, const std::string& message) {
    std::string thrown;
    try {
        callback();
    } catch (const std::exception& error) {
        thrown = error.what();
    }
    assert(thrown == message);
}
int main() {
    using namespace bbl;
    const auto arena = std::make_shared<ComputeUniformArena>();
    arena->buffer = std::make_shared<UniformBuffer>();
    arena->buffer->data = js::U8Array(std::size_t{64});
    arena->slot_byte_length = 16;
    arena->slot_stride = 32;
    arena->dirty_start = 64;
    const auto layout = [](const char* type, double bytes, double count, double scalar,
                           double kind) {
        return std::make_shared<const ComputeUniformLayout>(ComputeUniformLayout{
            16, {{"value", {type, 4, bytes, count, count, bytes, scalar, kind}}}});
    };
    const auto writer = create_compute_uniform_writer(arena, 1, layout("f32", 4, 1, 0, 0));
    set_compute_uniform_f32(writer, "value", 2.5);
    assert(js::TypedArray<float>(arena->buffer->data->buffer(), 36.0, 1.0).load(0) == 2.5f);
    assert(arena->dirty_start == 36 && arena->dirty_end == 40);

    const auto halves = layout("vec2<f16>", 4, 2, 3, 1);
    rejects([&] { create_compute_uniform_writer(arena, 1, halves); }, pinned_errors::f16_field);
    writer->layout = halves;
    rejects(
        [&] {
            set_compute_uniform_vector(writer, "value", UniformNumericView(std::array{1.0, 2.0}));
        },
        pinned_errors::f16_write);
}
