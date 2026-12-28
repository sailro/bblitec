/**
 * `enableSkeletonShadows`: the caster fit's live skinned bounds.
 *
 * Upstream the provider builds one bind-space box per influencing bone
 * (`buildSkinnedBoneCorners`), then each fit transforms every box's eight
 * corners by that bone's live `boneMatrices` entry and grows a mesh-local
 * box over them. The pin wraps each caster in a proxy mesh whose bounds it
 * rewrites; this port has one caster carrier per fit, so the provider runs
 * where the carrier is filled and composes over the morph provider's box
 * there, in the pin's stage order.
 *
 * The corner arithmetic and the bone-box build are lowered from
 * `src/mesh/aabb-corners.ts`. The provider is a method on an object literal
 * over a WeakMap cache, which `lowerPinnedFunction` does not translate: it is
 * restated below, and every pinned function it restates is held to its
 * complete body.
 */
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { lowerPinnedFunction } from "./pinned-function-lowerer.js";
import {
    type PinnedBinding,
    type PinnedRecordShape,
} from "./pinned-numeric-lowerer.js";

const cornersModule = "src/mesh/aabb-corners.ts";
const providerModule = "src/shadow/enable-skeleton-shadows.ts";
const deformableModule = "src/shadow/deformable-shadow-casters.ts";

/** The pinned bodies the native provider restates, whole. */
const restatedBodies: readonly (readonly [string, string, string])[] = [
    [
        providerModule,
        "enableSkeletonShadows",
        `{
    enableDeformableShadowBounds(generator, createSkeletonBoundsProvider(generator));
}`,
    ],
    [
        providerModule,
        "createSkeletonBoundsProvider",
        `{
    return {
        kind: "skeleton",
        applies: (mesh) => !!mesh.skeleton?.weights && !!mesh.skeleton.boneMatrices,
        getLocalBounds(mesh) {
            const bounds = getPreviousDeformableShadowBounds(generator, mesh, "skeleton");
            const cache = getCache(mesh);
            const boneMatrices = mesh.skeleton?.boneMatrices;
            if (!cache?.boxes || !boneMatrices) {
                return bounds;
            }
            const min = cache.result[0];
            const max = cache.result[1];
            if (bounds && cache.base) {
                for (let axis = 0; axis < 3; axis++) {
                    min[axis] = Math.min(bounds[0][axis]!, cache.base[0][axis]!);
                    max[axis] = Math.max(bounds[1][axis]!, cache.base[1][axis]!);
                }
                setExtentCorners(cache.composedCorners, min, max);
            }
            min[0] = min[1] = min[2] = Infinity;
            max[0] = max[1] = max[2] = -Infinity;
            for (const box of cache.boxes) {
                growCornersByMatrix(bounds ? cache.composedCorners : box.corners, boneMatrices, min, max, box.boneIndex * 16);
            }
            return Number.isFinite(min[0]) ? cache.result : bounds;
        },
    };
}`,
    ],
    [
        providerModule,
        "getCache",
        `{
    const skeleton = mesh.skeleton;
    if (!skeleton?.weights || !skeleton.boneMatrices) {
        return null;
    }
    const cache = (caches ??= new WeakMap()).get(mesh);
    if (
        cache &&
        cache.positions === mesh._cpuPositions &&
        cache.skeleton === skeleton &&
        cache.joints === skeleton.joints &&
        cache.weights === skeleton.weights &&
        cache.joints1 === skeleton.joints1 &&
        cache.weights1 === skeleton.weights1
    ) {
        return cache;
    }
    const boxes = buildSkinnedBoneCorners(mesh);
    const base: Aabb | null = boxes
        ? [
              [Infinity, Infinity, Infinity],
              [-Infinity, -Infinity, -Infinity],
          ]
        : null;
    for (const box of boxes ?? []) {
        for (let axis = 0; axis < 3; axis++) {
            base![0][axis] = Math.min(base![0][axis]!, box.corners[axis]!);
            base![1][axis] = Math.max(base![1][axis]!, box.corners[21 + axis]!);
        }
    }
    const next: SkeletonBoundsCache = {
        positions: mesh._cpuPositions,
        skeleton,
        joints: skeleton.joints,
        weights: skeleton.weights,
        joints1: skeleton.joints1,
        weights1: skeleton.weights1,
        boxes,
        base,
        composedCorners: new Float32Array(24),
        result: [
            [0, 0, 0],
            [0, 0, 0],
        ],
    };
    caches.set(mesh, next);
    return next;
}`,
    ],
    // The stage order the composition reads: skeleton bounds sit at
    // provider index 0 and morph bounds at 1, so a caster that both apply
    // to takes the skeleton provider, over the morph provider's box.
    [
        deformableModule,
        "getPreviousDeformableShadowBounds",
        `{
    const providers = states?.get(generator)?.providers;
    let bounds: Aabb | null = null;
    for (let i = providers?.length ?? 0, kindIndex = kind === "morph" ? 1 : 0; --i > kindIndex;) {
        const provider = providers![i];
        if (provider?.applies(mesh)) {
            bounds = provider.getLocalBounds(mesh, bounds);
        }
    }
    return bounds;
}`,
    ],
    [
        deformableModule,
        "mapCasterMeshes",
        `{
    if (state.sourceMeshes === casterMeshes) {
        return state.shadowMeshes!;
    }
    const entries: ShadowMeshEntry[] = [];
    const shadowMeshes = casterMeshes.map((mesh) => {
        const provider = state.providers.find((candidate) => candidate?.applies(mesh));
        if (!provider) {
            return mesh;
        }
        const entry = createShadowMesh(mesh, provider);
        entries.push(entry);
        return entry.shadow;
    });
    state.sourceMeshes = casterMeshes;
    state.shadowMeshes = shadowMeshes;
    state.entries = entries;
    return shadowMeshes;
}`,
    ],
];

/** The pin's `BoneCornerBox` as the geometry's cache holds it. */
const boneCornerBox: PinnedRecordShape = {
    cpp: "SkinnedBoneCorners",
    members: [
        {
            name: "boneIndex",
            read: (owner) =>
                new Map([["", { cpp: `${owner}.bone_index`, type: "scalar" }]]),
            store: (value) => `static_cast<std::uint32_t>(${value})`,
        },
        {
            name: "corners",
            read: (owner) =>
                new Map([["", { cpp: `${owner}.corners`, type: "f32" }]]),
            store: (value) => value,
        },
    ],
};

/**
 * `buildSkinnedBoneCorners` past its reads of the mesh, which the native
 * caller hands over as the pin's flat arrays.
 */
function lowerBuildSkinnedBoneCorners(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        cornersModule,
        "buildSkinnedBoneCorners",
    );
    const statements = declaration.body!.statements;
    context.assertStatementShapes(
        declaration,
        statements.slice(0, 3),
        `const positions = mesh._cpuPositions;
    const skeleton = mesh.skeleton;
    if (!positions || positions.length === 0 || !skeleton || !skeleton.weights) {
        return null;
    }`,
        "Skinned bone box inputs",
    );
    const f32 = (cpp: string): PinnedBinding => ({ cpp, type: "f32" });
    const body = lowerPinnedBody(file, statements.slice(3), {
        bindings: new Map<string, PinnedBinding>([
            ["positions", f32("positions")],
            ["skeleton.boneCount", { cpp: "bone_count", type: "scalar" }],
            ["skeleton.joints", { cpp: "joints", type: "u32" }],
            ["skeleton.weights", f32("weights")],
            [
                "skeleton.joints1",
                {
                    cpp: "joints1",
                    type: "u32",
                    absentCpp: "joints1.empty()",
                },
            ],
            [
                "skeleton.weights1",
                { ...f32("weights1"), absentCpp: "weights1.empty()" },
            ],
            [
                "Number.POSITIVE_INFINITY",
                {
                    cpp: "std::numeric_limits<double>::infinity()",
                    type: "scalar",
                },
            ],
            [
                "Number.NEGATIVE_INFINITY",
                {
                    cpp: "-std::numeric_limits<double>::infinity()",
                    type: "scalar",
                },
            ],
        ]),
        calls: new Map(),
        recordTypes: new Map([["BoneCornerBox", boneCornerBox]]),
        // The local storage: the filled `new F32(count).fill(value)` and the
        // zeroed `new Uint8Array(count)`.
        statement: (statement, lowerer, indent) => {
            const declared = ts.isVariableStatement(statement)
                ? statement.declarationList.declarations[0]
                : undefined;
            const initializer = declared?.initializer;
            if (!declared || !initializer || !ts.isIdentifier(declared.name))
                return undefined;
            const fill =
                ts.isCallExpression(initializer) &&
                ts.isPropertyAccessExpression(initializer.expression) &&
                initializer.expression.name.text === "fill" &&
                initializer.arguments.length === 1
                    ? {
                          of: initializer.expression.expression,
                          value: initializer.arguments[0]!,
                      }
                    : undefined;
            const allocation = fill?.of ?? initializer;
            if (
                !ts.isNewExpression(allocation) ||
                allocation.arguments?.length !== 1
            )
                return undefined;
            context.assertExpressionShape(
                allocation.expression,
                fill ? "F32" : "Uint8Array",
                "Bone box storage",
            );
            const name = declared.name.text;
            const element = fill ? "float" : "std::uint8_t";
            lowerer.bindLocal(declared.name, {
                cpp: name,
                type: fill ? "f32" : "u8",
            });
            return [
                `${indent}std::vector<${element}> ${name}(static_cast<std::size_t>(${lowerer.expression(allocation.arguments[0]!)}), static_cast<${element}>(${fill ? lowerer.expression(fill.value) : "0"}));`,
            ];
        },
        expression: (node, lowerer) => {
            if (
                !ts.isCallExpression(node) ||
                !ts.isIdentifier(node.expression) ||
                node.expression.text !== "extentCorners"
            )
                return undefined;
            const point = (argument: ts.Expression): string =>
                ts.isArrayLiteralExpression(argument)
                    ? `{${argument.elements.map((lane) => lowerer.expression(lane)).join(", ")}}`
                    : context.contractError(
                          argument,
                          "Expected a bone box corner written as three lanes.",
                      );
            return `extent_corners(${node.arguments.map(point).join(", ")})`;
        },
        returnValue: (expression, lowerer) =>
            lowerer.binding(expression!)?.cpp ??
            context.contractError(
                declaration,
                "Expected the bone boxes to be returned.",
            ),
    });
    return `// ${context.provenance(cornersModule, "buildSkinnedBoneCorners")}
inline std::vector<SkinnedBoneCorners> build_skinned_bone_corners(
    const std::vector<float>& positions,
    const std::vector<std::uint32_t>& joints,
    const std::vector<float>& weights,
    const std::vector<std::uint32_t>& joints1,
    const std::vector<float>& weights1,
    double bone_count) {
${body}
}`;
}

/** The lowered corner helpers and the provider, for the shadow header. */
export function lowerSkeletonShadowBounds(context: LoweringContext): string {
    for (const [module, name, body] of restatedBodies) {
        context.assertFunctionBodyShape(
            context.functionDeclaration(module, name).declaration,
            body,
            `Pinned ${name}`,
        );
    }
    context.expectShapeCount(
        context.sourceFile(deformableModule),
        'provider.kind === "morph" ? 1 : 0',
        "deformable bounds stage index",
    );
    const corner = (name: string) =>
        ({
            pinned: name,
            kind: "numberList",
            cpp: name,
            annotation: "ArrayLike<number>",
            cppType: "std::array<double, 3>",
        }) as const;
    const setExtentCorners = lowerPinnedFunction(
        context,
        cornersModule,
        "setExtentCorners",
        [
            {
                pinned: "corners",
                kind: "f32Buffer",
                cpp: "corners",
                cppType: "std::array<float, 24>",
                mutableRecord: true,
            },
            corner("min"),
            corner("max"),
        ],
        { cppName: "set_extent_corners", returns: "void", inline: true },
    );
    const extentCorners = lowerPinnedFunction(
        context,
        cornersModule,
        "extentCorners",
        [corner("min"), corner("max")],
        {
            cppName: "extent_corners",
            returns: {
                type: "std::array<float, 24>",
                value: (lowerer, expression) =>
                    lowerer.binding(expression!)?.cpp ??
                    context.contractError(
                        expression!,
                        "Expected extentCorners to return its corners.",
                    ),
            },
            inline: true,
            calls: new Map([
                [
                    "setExtentCorners",
                    (args) => `set_extent_corners(${args.join(", ")})`,
                ],
            ]),
        },
    );
    const growCornersByMatrix = lowerPinnedFunction(
        context,
        cornersModule,
        "growCornersByMatrix",
        [
            {
                pinned: "corners",
                kind: "f32Buffer",
                cpp: "corners",
                cppType: "std::array<float, 24>",
            },
            { pinned: "matrix", kind: "numberArray", cpp: "matrix" },
            {
                pinned: "min",
                kind: "numberList",
                cpp: "min",
                cppType: "std::array<double, 3>",
                mutableRecord: true,
            },
            {
                pinned: "max",
                kind: "numberList",
                cpp: "max",
                cppType: "std::array<double, 3>",
                mutableRecord: true,
            },
            // The pin indexes one flat palette at `boneIndex * 16`; the
            // native palette is one matrix per bone, handed over whole.
            {
                pinned: "offset",
                kind: "index",
                cpp: "offset",
                defaultValue: 0,
                specialized: true,
                binding: { cpp: "0", type: "index" },
            },
        ],
        { cppName: "grow_corners_by_matrix", returns: "void", inline: true },
    );
    return `
${setExtentCorners}

${extentCorners}

${lowerBuildSkinnedBoneCorners(context)}

${growCornersByMatrix}

/**
 * \`getCache\`: the bone boxes \`buildSkinnedBoneCorners\` builds, with their
 * union, kept on the geometry until its skin lanes or bone count change. A
 * scene skeleton's attachment writes its joints and weights into those
 * lanes, so they are the one skin source.
 */
inline const SkinnedBoneBounds& skinned_bone_bounds(
    const ModelGeometry& geometry, std::size_t bone_count) {
    SkinnedBoneBounds& cache = geometry.skinned_bones;
    if (cache.source == geometry.vertices.data() && cache.bone_count == bone_count) return cache;
    std::vector<float> positions, weights, weights1;
    std::vector<std::uint32_t> joints, joints1;
    positions.reserve(geometry.vertices.size() * 3u);
    weights.reserve(geometry.vertices.size() * 4u);
    joints.reserve(geometry.vertices.size() * 4u);
    weights1.reserve(geometry.vertices.size() * 4u);
    joints1.reserve(geometry.vertices.size() * 4u);
    for (const ModelVertex& vertex : geometry.vertices) {
        positions.insert(positions.end(), {vertex.position.x, vertex.position.y, vertex.position.z});
        weights.insert(weights.end(), {vertex.weights.x, vertex.weights.y, vertex.weights.z, vertex.weights.w});
        joints.insert(joints.end(), vertex.joints.begin(), vertex.joints.end());
        weights1.insert(weights1.end(), {vertex.weights1.x, vertex.weights1.y, vertex.weights1.z, vertex.weights1.w});
        joints1.insert(joints1.end(), vertex.joints1.begin(), vertex.joints1.end());
    }
    cache.boxes = build_skinned_bone_corners(
        positions, joints, weights, joints1, weights1, static_cast<double>(bone_count));
    constexpr float inf = std::numeric_limits<float>::infinity();
    cache.base = {std::array<float, 3>{inf, inf, inf}, std::array<float, 3>{-inf, -inf, -inf}};
    for (const SkinnedBoneCorners& box : cache.boxes) {
        for (std::size_t axis = 0; axis < 3u; ++axis) {
            cache.base[0][axis] = std::min(cache.base[0][axis], box.corners[axis]);
            cache.base[1][axis] = std::max(cache.base[1][axis], box.corners[21u + axis]);
        }
    }
    cache.source = geometry.vertices.data();
    cache.bone_count = bone_count;
    return cache;
}

/**
 * The skeleton provider over the carrier's box: it applies to a mesh with a
 * live palette (\`attachVat\` drops the skeleton). \`composed\` says the morph
 * stage already wrote that box (the pin's \`bounds\`), which every bone then
 * moves whole; otherwise each bone moves its own box. Bounds stay as they
 * were when no bone grew them, as the pin falls back to \`bounds\`.
 */
inline void expand_skeleton_caster_bounds(
    const ModelGeometry& geometry, const MeshRecord& mesh, bool composed,
    std::array<float, 3>& bounds_min, std::array<float, 3>& bounds_max) {
    if (mesh.bone_matrices.empty() || mesh.has_vat) return;
    const SkinnedBoneBounds& cache = skinned_bone_bounds(geometry, mesh.bone_matrices.size());
    std::array<float, 24> composed_corners{};
    if (composed) {
        std::array<double, 3> union_min{};
        std::array<double, 3> union_max{};
        for (std::size_t axis = 0; axis < 3u; ++axis) {
            union_min[axis] = std::min<double>(bounds_min[axis], cache.base[0][axis]);
            union_max[axis] = std::max<double>(bounds_max[axis], cache.base[1][axis]);
        }
        set_extent_corners(composed_corners, union_min, union_max);
    }
    constexpr double inf = std::numeric_limits<double>::infinity();
    std::array<double, 3> min{inf, inf, inf};
    std::array<double, 3> max{-inf, -inf, -inf};
    for (const SkinnedBoneCorners& box : cache.boxes) {
        grow_corners_by_matrix(composed ? composed_corners : box.corners,
                               mesh.bone_matrices.at(box.bone_index), min, max);
    }
    if (!std::isfinite(min[0])) return;
    for (std::size_t axis = 0; axis < 3u; ++axis) {
        bounds_min[axis] = static_cast<float>(min[axis]);
        bounds_max[axis] = static_cast<float>(max[axis]);
    }
}
`;
}
