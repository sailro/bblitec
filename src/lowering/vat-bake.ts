/**
 * `bakeVat`'s CPU half, lowered whole from `prepareVat` and
 * `prepareVatMany`: the target and binding checks, the row block each clip
 * gets, and the palette of every frame. The mesh, its skeleton, the
 * animation groups and their skeleton bindings are native views; seeking a
 * group without publishing its palette is the glTF runtime's.
 */
import type { LoweringContext } from "./context.js";
import {
    type CallAdapter,
    PinnedRecordModel,
    type RecordSpec,
} from "./pinned-record-lowerer.js";
import {
    matrixValues,
    members,
    optionalOf,
    reads,
    recordOf,
    recordScalars,
    type RecordShape,
    typedF32,
} from "./record-shapes.js";

const VAT_MODULE = "src/vat/vat-baker.ts";
const GROUP_MODULE = "src/animation/animation-group.ts";

const { number, string } = recordScalars;

/** A native view the bake reads by value: its members, spelled over it. */
const view = (
    pinned: string,
    cpp: string,
    entries: readonly (readonly [string, RecordShape, string])[],
): RecordSpec => ({
    pinned: [pinned],
    cpp,
    reference: false,
    native: true,
    members: members(
        entries.map(([name, shape, read]) => [
            name,
            reads(shape, (owner) => `${owner}.${read}`),
        ]),
    ),
});

const VIEWS: readonly RecordSpec[] = [
    view("Mesh", "VatMeshView", [
        ["name", string, "record().name"],
        ["skeleton", optionalOf(recordOf("SkeletonData")), "skeleton()"],
    ]),
    view("SkeletonData", "VatSkeletonView", [
        ["boneCount", number, "bone_count"],
    ]),
    view("AnimationGroup", "VatGroupView", [
        ["name", string, "record().name"],
        ["duration", number, "record().duration"],
        ["frameRate", number, "record().frame_rate"],
    ]),
    view("SkeletonBinding", "VatBindingView", [
        ["boneCount", number, "bone_count"],
        ["boneMatrices", typedF32, "bone_matrices()"],
        ["inverseBindMatrices", typedF32, "inverse_bind_matrices()"],
    ]),
];

/** The records emitted from the pin's own declarations, in emission order. */
const RECORDS: readonly RecordSpec[] = [
    { pinned: ["VatClip"], cpp: "PreparedVatClip", reference: false },
    { pinned: ["VatBakeOptions"], cpp: "VatBakeOptions", reference: false },
    { pinned: ["VatBakeTarget"], cpp: "VatBakeTarget", reference: false },
    {
        pinned: ["PreparedVatBakeResult"],
        cpp: "PreparedVatBake",
        reference: true,
    },
    { pinned: ["VatBakeState"], cpp: "VatBakeState", reference: true },
];

/** `bakeVat`, and the CPU preparation it uploads. */
export function lowerVatBake(context: LoweringContext): {
    includes: readonly string[];
    source: string;
} {
    for (const [name, body] of [
        [
            "bakeVat",
            "return bakeVatMany(engine, [{ mesh, captureBoneOrigins: opts?.captureBoneOrigins, captureBoneMatrices: opts?.captureBoneMatrices }], groups)[0]!;",
        ],
        [
            "bakeVatMany",
            "return uploadPreparedMany(engine, prepareVatMany(targets, groups));",
        ],
    ] as const) {
        const { declaration } = context.functionDeclaration(VAT_MODULE, name);
        context.assertStatementShapes(
            declaration,
            declaration.body!.statements,
            body,
            `VAT ${name}`,
        );
    }
    // The baker finds the binding a mesh's skeleton belongs to by identity;
    // the glTF runtime answers that for a native mesh.
    const binding = context.functionDeclaration(
        VAT_MODULE,
        "bindingOf",
    ).declaration;
    context.assertStatementShapes(
        binding,
        binding.body!.statements,
        `const skeleton = mesh.skeleton;
        if (!skeleton) {
            return undefined;
        }
        const bindings = group._gltfMixer?.[2];
        return bindings?.find((binding) => binding.runtimeSkeleton === skeleton || binding.boneTexture === skeleton.boneTexture);`,
        "VAT runtime-skeleton or bone-texture identity lookup",
    );
    const adapters = new Map<string, CallAdapter>([
        [
            `${VAT_MODULE}#bindingOf`,
            {
                cpp: (argument) =>
                    `vat_binding_of(${argument(0)}, ${argument(1)})`,
            },
        ],
        [
            `${VAT_MODULE}#goToFrameCpu`,
            {
                cpp: (argument) =>
                    `${argument(0)}.go_to_frame_cpu(${argument(1)})`,
            },
        ],
        [
            `${GROUP_MODULE}#stopAnimation`,
            {
                cpp: (argument) =>
                    `stop_animation(*${argument(0)}.engine, ${argument(0)}.group)`,
            },
        ],
    ]);
    const model = new PinnedRecordModel(
        context,
        context.store.program.modules([VAT_MODULE]),
        {
            records: [...VIEWS, ...RECORDS],
            values: new Map(matrixValues),
            adapters,
        },
    );
    const { declarations, definitions } = model.lower([
        model.functionDeclaration(VAT_MODULE, "prepareVat"),
    ]);
    const structs = model.structs([
        ...RECORDS.map((spec) => spec.pinned[0]!),
        ...model.literalRecords(),
    ]);
    return {
        includes: ["bblite/pinned_records.hpp", ...model.includes],
        source: `
/** \`mesh.skeleton\`: the live palette the mesh renders from. */
struct VatSkeletonView {
    double bone_count = 0.0;
};

struct VatMeshView {
    Engine* engine = nullptr;
    MeshHandle mesh{};
    [[nodiscard]] const MeshRecord& record() const { return handle_at(engine->meshes, mesh); }
    [[nodiscard]] js::Nullable<VatSkeletonView> skeleton() const {
        const MeshRecord& target = record();
        if (!target.skinned || target.has_vat) return {};
        return VatSkeletonView{static_cast<double>(target.bone_matrices.size())};
    }
};

struct VatGroupView {
    Engine* engine = nullptr;
    AnimationGroupHandle group{};
    [[nodiscard]] const AnimationGroupRecord& record() const {
        return handle_at(engine->animation_groups, group);
    }
    [[nodiscard]] const AssetRecord* asset() const {
        const std::uint32_t index = record().asset;
        return index < engine->assets.size() ? &engine->assets[index] : nullptr;
    }
    /** \`goToFrameCpu\`: seeks without publishing the live palette. */
    void go_to_frame_cpu(double frame) const { asset()->animation_cpu_go_to_frame(record().clip, frame); }
};

/** The skeleton binding a group drives a mesh through: its CPU palette. */
struct VatBindingView {
    const AssetRecord* asset = nullptr;
    MeshHandle mesh{};
    double bone_count = 0.0;
    [[nodiscard]] js::F32Array bone_matrices() const {
        const std::vector<std::array<float, 16>> palette = asset->animation_bone_palette(mesh);
        js::F32Array lanes(palette.size() * 16u);
        for (std::size_t bone = 0; bone < palette.size(); ++bone)
            std::copy(palette[bone].begin(), palette[bone].end(), lanes.data() + bone * 16u);
        return lanes;
    }
    [[nodiscard]] js::F32Array inverse_bind_matrices() const {
        throw std::runtime_error("bakeVat captureBoneOrigins is not supported.");
    }
};

js::Nullable<VatBindingView> vat_binding_of(const VatGroupView& group, const VatMeshView& target) {
    const AssetRecord* const asset = group.asset();
    if (!target.skeleton() || !asset || !asset->animation_has_skeleton ||
        !asset->animation_has_skeleton(target.mesh))
        return {};
    if (!asset->animation_cpu_go_to_frame || !asset->animation_bone_palette)
        throw std::runtime_error(
            "CPU-only animation evaluation is unavailable for this animation controller");
    return VatBindingView{asset, target.mesh,
        static_cast<double>(asset->animation_bone_palette(target.mesh).size())};
}

${structs}
${declarations}
${definitions}

VatBake bake_vat(
    Engine& engine,
    MeshHandle mesh,
    const std::vector<AnimationGroupHandle>& groups) {
    js::Array<VatGroupView> views;
    for (const AnimationGroupHandle group : groups) views.push_back(VatGroupView{&engine, group});
    const auto prepared = prepare_vat(VatMeshView{&engine, mesh}, views, {});
    VatBakeRecord bake;
    bake.bone_count = static_cast<std::uint32_t>(prepared->bone_count);
    bake.frame_count = static_cast<std::uint32_t>(prepared->frame_count);
    for (const auto& [name, clip] : prepared->clips)
        bake.clips.push_back(VatClipRow{name, clip.from_row, clip.frame_count, clip.fps});
    auto texels = std::make_shared<GpuTextureTexels>();
    texels->width = bake.bone_count * 4u;
    texels->height = bake.frame_count;
    texels->rgba.assign(prepared->data.begin(), prepared->data.end());
    bake.texture = publish_gpu_texture_identity(engine);
    bake.texture.texels = std::move(texels);
    return vat_store_bake(engine, std::move(bake));
}

`,
    };
}
