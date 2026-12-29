/** A mesh's thin-instance reads. */

#include <bblite/js_error.hpp>
#include <bblite/runtime.hpp>
#include <bblite/thin_instance.hpp>
#include <bblite/thin_instance_data.hpp>

#include <memory>

namespace bbl {

ThinInstanceMatrices thin_instance_matrices(Engine& engine, MeshHandle mesh) {
    const auto& record = bbl::handle_at(engine.meshes, mesh);
    if (!record.thin_instances) throw js::NamedError("TypeError", "Thin-instance matrix storage is absent.");
    return record.thin_instances->matrices;
}

ThinInstanceMatrices thin_instance_matrices(const std::shared_ptr<ThinInstancePoolData>& pool) {
    return thin_instance_data(pool).matrices;
}

double thin_instance_count(const std::shared_ptr<ThinInstancePoolData>& pool) {
    return thin_instance_data(pool).count;
}

double thin_instance_count(const Engine& engine, MeshHandle mesh) {
    const auto& record = bbl::handle_at(engine.meshes, mesh);
    if (!record.thin_instances) throw js::NamedError("TypeError", "Thin-instance pool is absent.");
    return record.thin_instances->count;
}

} // namespace bbl
