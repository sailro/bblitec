#pragma once

// A compute storage texture's creation as the IR program holds it: the
// native creation, whose promise the program holds boxed
// (`bbl::ir::promise_boxed`).

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_compute_storage_texture.hpp>
