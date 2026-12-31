#pragma once

/** The decomposed parent transform the pin's mat4Decompose fills. */

namespace bbl {

/** The pin's own `{x, y, z, w}`, as its math helpers return one. */
struct PinnedQuat {
    double x;
    double y;
    double z;
    double w;
};

struct PinnedParentVec3 {
    double x;
    double y;
    double z;
};

struct PinnedParentQuat {
    double x;
    double y;
    double z;
    double w;
};

struct PinnedParentDecomposed {
    PinnedParentVec3 translation;
    PinnedParentQuat rotation;
    PinnedParentVec3 scale;
};

} // namespace bbl
