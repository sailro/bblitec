#pragma once

#include <bblite/ir_runtime.hpp>
#include <bblite/js_dom_geometry.hpp>

namespace bbl::ir {

inline Value point_record(const js::DomPointHandle& point) {
    static const Shape& shape = Shape::literal({"x", "y", "z", "w"});
    return make_object(shape, {Value(point->x), Value(point->y), Value(point->z), Value(point->w)});
}

inline Value matrix_record(const js::DomMatrixHandle& m) {
    static const Shape& shape = Shape::literal({"a", "b", "c", "d", "e", "f"});
    return make_object(
        shape, {Value(m->a), Value(m->b), Value(m->c), Value(m->d), Value(m->e), Value(m->f)});
}

inline Value screen_matrix(const js::Nullable<js::DomMatrixHandle>& matrix) {
    return matrix ? matrix_record(*matrix) : Value(js::Null{});
}

inline js::DomMatrixHandle read_matrix(const Value& m) {
    return js::make_ref<js::DomMatrix>(
        js::DomMatrix{to_number(get(m, "a")), to_number(get(m, "b")), to_number(get(m, "c")),
                      to_number(get(m, "d")), to_number(get(m, "e")), to_number(get(m, "f"))});
}

inline Value inverse_matrix(const Value& matrix) {
    return matrix_record(js::dom_matrix_inverse(read_matrix(matrix)));
}

inline Value transform_point(const Value& point, const Value& matrix) {
    const auto p = js::make_ref<js::DomPoint>(
        js::DomPoint{to_number(get(point, "x")), to_number(get(point, "y")),
                     to_number(get(point, "z")), to_number(get(point, "w"))});
    if (matrix.is<Undefined>())
        return point_record(p);
    return point_record(js::dom_point_matrix_transform(p, read_matrix(matrix)));
}

} // namespace bbl::ir
