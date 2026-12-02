#pragma once

// A compute storage texture's creation as the IR program holds it: a
// promise of its handle, as the entry compiler awaits the native promise.

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_compute_storage_texture.hpp>

#include <exception>
#include <utility>

namespace bbl::ir {

/** A native promise of an engine object (a compute storage texture) as a promise value of its handle. */
template <typename T> [[nodiscard]] Value promise_engine(const js::Promise<T>& source) {
    js::Promise<Value> promise;
    source.observe([promise](const T& handle) { promise.resolve(box_engine(handle)); },
                   [promise](std::exception_ptr error) { promise.reject(error); });
    return promise_object(std::move(promise));
}

} // namespace bbl::ir
