#pragma once

/** A compute resource's registration. */

#include <bblite/pal_compute_bindings.hpp>
#include <bblite/pal_compute_storage_texture.hpp>

#include <memory>

namespace bbl {
namespace {

// Native representation of the pin's per-engine WeakMap<Engine, Set<Resource>>.
inline void register_compute_resource(const std::shared_ptr<Engine>& engine,
                                      const std::shared_ptr<ComputeStorageTexture>& resource) {
    auto registry = engine->compute_storage_textures.lock();
    if (!registry) {
        registry = std::make_shared<ComputeStorageTextureRegistry>();
        registry->engine = engine;
        engine->compute_storage_textures = registry;
        engine->native_resource_owners.push_back(registry);
    }
    resource->registry = registry;
    registry->resources.insert(resource);
}

} // namespace
} // namespace bbl
