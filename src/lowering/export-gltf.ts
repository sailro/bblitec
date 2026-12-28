/**
 * Binary glTF 2.0 scene exporter (`exportSceneAsGlb`).
 *
 * Carries the pinned `src/export-gltf/*` pipeline over the native records: root
 * collection and loader-root stripping, handedness conversion, node folding,
 * CPU geometry and morph targets, core PBR and Standard materials with their
 * textures, the scene camera, punctual lights and GLB framing. The scalar and
 * quaternion leaves are the pin's own, and so is the text of each warning.
 *
 * Content the pin exports and this module does not carry refuses by name, so
 * a file never loses it silently.
 */
import ts from "typescript";
import type { LoweredSource, LoweringContext } from "./context.js";
import { lowerExportLeaves } from "./gltf/export-leaves.js";
import { lowerMat4DecomposeFull } from "./pinned-mat4-decompose.js";
import { pinnedErrorCode, pinnedErrorMessageCpp } from "./pinned-error.js";

interface ExportGltfOptions {
    /** The program compiles cameras and the renderer's aspect ratio. */
    readonly cameras: boolean;
}

const diagnosticsModule = "src/export-gltf/export-diagnostics.ts";
const pbrModule = "src/export-gltf/export-material-pbr.ts";

/**
 * The pin's extension table (`METALLIC_ROUGHNESS_EXTENSIONS`): each row's
 * predicate and its reading of a native record. A row the pin adds or changes
 * fails here.
 */
const materialLayers: ReadonlyMap<
    string,
    { readonly enabled: string; readonly cpp: string }
> = new Map([
    [
        "clearcoat",
        {
            enabled: "(m) => m._clearCoat?.isEnabled === true",
            cpp: "m.has_clearcoat",
        },
    ],
    [
        "sheen",
        { enabled: "(m) => m._sheen?.isEnabled === true", cpp: "m.has_sheen" },
    ],
    [
        "iridescence",
        {
            enabled: "(m) => m._iridescence?.isEnabled === true",
            cpp: "m.has_iridescence",
        },
    ],
    [
        "anisotropy",
        {
            enabled: "(m) => m._anisotropy?.isEnabled === true",
            cpp: "m.has_anisotropy",
        },
    ],
    [
        "ior",
        {
            enabled:
                "(m) => { const ior = m._subsurface?.refraction?.indexOfRefraction; " +
                "return ior === undefined ? !m.specGlossTexture && (m.reflectance ?? 0.04) !== 0.04 : Math.abs(ior - 1.5) > 1e-9; }",
            cpp: "std::abs(static_cast<double>(m.index_of_refraction) - 1.5) > 1e-9 || (!m.spec_gloss_texture.has_image() && m.reflectance != 0.04f)",
        },
    ],
    [
        "specular",
        {
            enabled:
                "(m) => (m._specularWeight ?? m._metallicF0Factor ?? 1) !== 1 || " +
                "m._metallicReflectanceColor?.some((c) => c !== 1) === true || " +
                "!!m._metallicReflectanceTexture || !!m._reflectanceTexture",
            cpp:
                "m.specular_weight != 1.0f || m.metallic_reflectance_color.r != 1.0f || m.metallic_reflectance_color.g != 1.0f || " +
                "m.metallic_reflectance_color.b != 1.0f || m.metallic_reflectance_texture.has_image() || m.reflectance_texture.has_image()",
        },
    ],
    [
        "transmission",
        {
            enabled: "(m) => m._transmissive === true",
            cpp: "m.source_transmissive",
        },
    ],
    ["volume", { enabled: "(m) => hasVolume(m)", cpp: "m.has_volume" }],
    [
        "dispersion",
        {
            enabled: "(m) => (m._subsurface?.refraction?.dispersion ?? 0) > 0",
            cpp: "m.dispersion > 0.0f",
        },
    ],
    [
        "diffuse_transmission",
        {
            enabled: "(m) => hasDiffuseTransmission(m)",
            cpp: "has_diffuse_transmission(m)",
        },
    ],
]);

/** The pinned extension table over native records, in the pin's order. */
function materialLayersCpp(context: LoweringContext): string {
    const table = context.unwrapExpression(
        context.variableInitializer(
            context.sourceFile(pbrModule),
            "METALLIC_ROUGHNESS_EXTENSIONS",
        ),
    );
    if (!ts.isArrayLiteralExpression(table))
        return context.contractError(
            table,
            "Expected the exporter's material extension table.",
        );
    const rows = table.elements.map((element) => {
        const row = context.unwrapExpression(element);
        const [name, , enabled] = ts.isArrayLiteralExpression(row)
            ? row.elements
            : [];
        const layer =
            name && ts.isStringLiteral(name)
                ? materialLayers.get(name.text)
                : undefined;
        if (!name || !enabled || !layer)
            return context.contractError(
                element,
                "The exporter has no decision for this material extension.",
            );
        context.assertExpressionShape(
            enabled,
            layer.enabled,
            "Exported material extension predicate",
        );
        return `    {${name.getText()}, [](const MaterialRecord& m) { return ${layer.cpp}; }},`;
    });
    return `struct MaterialLayer {
    const char* extension;
    bool (*enabled)(const MaterialRecord&);
};

bool has_diffuse_transmission(const MaterialRecord& m) {
    return m.has_subsurface && m.subsurface_minimum_thickness == 0.0f && m.subsurface_maximum_thickness == 0.0f;
}

// ${context.provenance(pbrModule, "METALLIC_ROUGHNESS_EXTENSIONS")}
const std::array<MaterialLayer, ${rows.length}> kMetallicRoughnessLayers{{
${rows.join("\n")}
}};`;
}

/**
 * One pinned diagnostic (`formatWarning`) as a \`ctx.warn(...)\` call, its
 * placeholders filled with `args`, C++ expressions of string type.
 */
function warningSpelling(
    context: LoweringContext,
): (code: string, ...args: readonly string[]) => string {
    const { declaration } = context.functionDeclaration(
        diagnosticsModule,
        "formatWarning",
    );
    const messages = new Map<string, ts.Expression>();
    for (const clause of context.findNodes(declaration, ts.isCaseClause)) {
        const [statement] = clause.statements;
        if (
            ts.isStringLiteral(clause.expression) &&
            clause.statements.length === 1 &&
            statement &&
            ts.isReturnStatement(statement) &&
            statement.expression
        )
            messages.set(
                clause.expression.text,
                context.unwrapExpression(statement.expression),
            );
    }
    return (code, ...args) => {
        const message = messages.get(code);
        if (message && ts.isStringLiteralLike(message) && args.length === 0)
            return `ctx.warn(${JSON.stringify(message.text)})`;
        if (!message || !ts.isTemplateExpression(message))
            return context.contractError(
                message ?? declaration,
                `Expected the pinned exporter to format '${code}' with ${args.length} argument(s).`,
            );
        const used = new Set<number>();
        const parts = message.templateSpans.flatMap((span) => {
            const index = args.findIndex((_, at) =>
                context.expressionMatchesShape(
                    span.expression,
                    `warning[${at + 1}]`,
                ),
            );
            if (index < 0)
                context.contractError(
                    span.expression,
                    `The '${code}' diagnostic names an argument the exporter does not pass.`,
                );
            used.add(index);
            return [
                args[index]!,
                ...(span.literal.text
                    ? [JSON.stringify(span.literal.text)]
                    : []),
            ];
        });
        if (used.size !== args.length)
            context.contractError(
                message,
                `The '${code}' diagnostic no longer uses each argument.`,
            );
        return `ctx.warn(std::string(${JSON.stringify(message.head.text)}) + ${parts.join(" + ")})`;
    };
}

/** The label the pin puts before each of its warnings. */
function warningPrefix(context: LoweringContext): string {
    const { declaration } = context.functionDeclaration(
        diagnosticsModule,
        "emitExportWarnings",
    );
    const [label] = context
        .findNodes(declaration, ts.isTemplateExpression)
        .filter((node) => node.templateSpans.length === 1);
    if (!label || label.templateSpans[0]!.literal.text)
        return context.contractError(
            declaration,
            "Expected the exporter's diagnostics to share one label.",
        );
    return label.head.text;
}

export function lowerExportGltf(
    context: LoweringContext,
    options: ExportGltfOptions,
): LoweredSource {
    const rightHanded = context.store.rightHanded();
    const warn = warningSpelling(context);
    const provenance = context.provenance(
        "src/export-gltf/export-gltf.ts",
        "exportSceneAsGlb",
        [
            "src/export-gltf/export-nodes.ts",
            "src/export-gltf/export-geometry.ts",
            "src/export-gltf/export-buffers.ts",
            "src/export-gltf/export-cameras.ts",
            "src/export-gltf/ext/export-ext-lights-punctual.ts",
            "src/export-gltf/export-material-pbr.ts",
            "src/export-gltf/export-material-standard.ts",
            "src/export-gltf/export-images.ts",
            "src/export-gltf/export-glb.ts",
        ].join(", "),
    );
    const constant = (modulePath: string, name: string): number => {
        const file = context.sourceFile(modulePath);
        return context.numericValue(
            context.variableInitializer(file, name),
            file,
        );
    };
    const infiniteFar = context.doubleLiteral(
        constant("src/export-gltf/export-cameras.ts", "INFINITE_FAR"),
    );
    const minimumCone = context.doubleLiteral(
        constant(
            "src/export-gltf/ext/export-ext-lights-punctual.ts",
            "MIN_OUTER_CONE",
        ),
    );
    // The pin stamps its package version (`src/engine/version.ts`).
    const generator = `Babylon Lite v${context.store.pin.version}`;
    const cameraSource = options.cameras
        ? `
// ${context.provenance("src/export-gltf/export-cameras.ts", "projectionOf")}
json camera_projection(ExportContext& ctx, Engine& engine, const CameraRecord& camera) {
    const double width = canvas_backing_width(engine);
    const double height = canvas_backing_height(engine);
    std::optional<double> aspect;
    if (width > 0.0 && height > 0.0) {
        const double ratio = upstream::effective_aspect_ratio(camera, width, height);
        if (ratio > 0.0 && std::isfinite(ratio))
            aspect = ratio;
    }
    json out = json::object();
    if (!camera.name.empty())
        out["name"] = camera.name;
    if (!camera.orthographic) {
        out["type"] = "perspective";
        json perspective = {{"yfov", camera.fov}, {"znear", camera.near_plane}};
        if (std::isfinite(camera.far_plane) && camera.far_plane != ${infiniteFar} && camera.far_plane > camera.near_plane)
            perspective["zfar"] = camera.far_plane;
        if (aspect)
            perspective["aspectRatio"] = *aspect;
        out["perspective"] = std::move(perspective);
        return out;
    }
    out["type"] = "orthographic";
    if ((!camera.ortho_left || !camera.ortho_right) && !aspect)
        ${warn("cameraMissingOrthoAspect")};
    const double half_width = camera.ortho_half_height * aspect.value_or(1.0);
    const double left = camera.ortho_left.value_or(-half_width);
    const double right = camera.ortho_right.value_or(half_width);
    const double top = camera.ortho_top.value_or(camera.ortho_half_height);
    const double bottom = camera.ortho_bottom.value_or(-camera.ortho_half_height);
    const double xmag = (right - left) / 2.0;
    const double ymag = (top - bottom) / 2.0;
    if (xmag == 0.0 || ymag == 0.0 || !std::isfinite(xmag) || !std::isfinite(ymag))
        throw std::runtime_error(${pinnedErrorMessageCpp(
            context,
            pinnedErrorCode(
                context,
                context.functionDeclaration(
                    "src/export-gltf/export-cameras.ts",
                    "projectionOf",
                ).declaration,
            ),
            [{ cpp: "camera.name" }],
        )});
    if (std::abs(left + right) > kExportEpsilon || std::abs(top + bottom) > kExportEpsilon)
        ${warn("cameraOffCenter", "camera.name")};
    out["orthographic"] = {{"xmag", xmag}, {"ymag", ymag}, {"znear", camera.near_plane}, {"zfar", camera.far_plane}};
    return out;
}

// ${context.provenance("src/export-gltf/export-cameras.ts", "exportCamera")}
void export_camera(ExportContext& ctx, Engine& engine, const CameraRecord& camera) {
    if (camera.has_parent_world)
        refuse_export("a scene camera parented to a loaded node");
    ctx.cameras.push_back(camera_projection(ctx, engine, camera));
    std::array<float, 16> relative{};
    const auto world = upstream::camera_world_matrix(camera);
    std::transform(world.begin(), world.end(), relative.begin(), [](auto cell) { return static_cast<float>(cell); });
    if (pinned_parent_mat4_determinant3(relative) < 0.0) {
        ${warn("cameraMirroredView", "camera.name")};
        for (std::size_t cell = 0; cell < 3; ++cell)
            relative[cell] = -relative[cell];
    }
    const auto [t, q, s] = pinned_parent_mat4_decompose(relative);
    static_cast<void>(s);
    // Lite's left-handed cameras look along local +Z, glTF's along -Z.
    const auto rotation = [&]() -> std::array<double, 4> {
        if constexpr (kRightHanded)
            return {q.x, q.y, q.z, q.w};
        const auto c = convert_rotation(q.x, q.y, q.z, q.w);
        return rotate_180_y(c[0], c[1], c[2], c[3]);
    }();
    json node = placed_node(rotation, {kRightHanded ? t.x : -t.x, t.y, t.z});
    if (!camera.name.empty())
        node["name"] = camera.name;
    node["camera"] = ctx.cameras.size() - 1;
    ctx.scene_nodes.push_back(ctx.nodes.size());
    ctx.nodes.push_back(std::move(node));
}
`
        : "";
    const source = `// ${provenance}
#include <bblite/js_data.hpp>
#include <bblite/mesh_cpu_streams.hpp>
#include <bblite/pal_image.hpp>
#include <bblite/pal_texture_texels.hpp>
#include <bblite/pinned_records.hpp>
#include <bblite/runtime.hpp>
#include <bblite/thin_instance_data.hpp>
${options.cameras ? "#include <bblite/upstream/camera_math.hpp>\n" : ""}#include <bblite/upstream/pinned_world_transform.hpp>
${options.cameras ? "#include <bblite/upstream/renderer_plan.hpp>\n" : ""}#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>

namespace bbl {
namespace {

constexpr bool kRightHanded = ${rightHanded};
constexpr double kOmitEpsilon = ${constant("src/export-gltf/export-handedness.ts", "OMIT_EPSILON")};
constexpr double kExportEpsilon = ${constant("src/export-gltf/export-handedness.ts", "EXPORT_EPSILON")};
constexpr std::uint32_t kArrayBuffer = 34962u;
constexpr std::uint32_t kElementArrayBuffer = 34963u;
constexpr std::uint32_t kComponentUnsignedShort = 5123u;
constexpr std::uint32_t kComponentUnsignedInt = 5125u;
constexpr std::uint32_t kComponentFloat = 5126u;
constexpr std::uint32_t kGlbMagic = 0x46546C67u;
constexpr std::uint32_t kGlbVersion = 2u;
constexpr std::uint32_t kChunkJson = 0x4E4F534Au;
constexpr std::uint32_t kChunkBin = 0x004E4942u;

using json = nlohmann::json;

/** Content the pin writes to the file and this exporter does not. */
[[noreturn]] void refuse_export(const std::string& content) {
    throw std::runtime_error("exportSceneAsGlb does not support " + content + ".");
}

struct NodeKey {
    bool is_mesh = false;
    std::uint32_t index = invalid_handle;
    bool operator==(const NodeKey& other) const = default;
};

struct NodeKeyHash {
    std::size_t operator()(const NodeKey& key) const noexcept {
        return (static_cast<std::size_t>(key.index) << 1u) | (key.is_mesh ? 1u : 0u);
    }
};

${lowerExportLeaves(context)}

${lowerMat4DecomposeFull(context)}

${materialLayersCpp(context)}

std::array<double, 3> xyz(const auto& value) {
    return {static_cast<double>(value.x), static_cast<double>(value.y), static_cast<double>(value.z)};
}

/** A record's \`rotationQuaternion\`: its quaternion, or its Euler angles as one. */
std::array<double, 4> node_quaternion(const auto& node) {
    const Vec3& euler = node.rotation;
    const Vec4& quat = node.rotation_quaternion;
    if (node.has_rotation_quaternion || (euler.x == 0.0f && euler.y == 0.0f && euler.z == 0.0f))
        return {static_cast<double>(quat.x), static_cast<double>(quat.y),
                static_cast<double>(quat.z), static_cast<double>(quat.w)};
    return euler_to_quat(static_cast<double>(euler.x), static_cast<double>(euler.y),
                         static_cast<double>(euler.z));
}

std::uint32_t fnv1a_32(const std::vector<std::uint8_t>& bytes) {
    std::uint32_t h = 2166136261u;
    for (const std::uint8_t b : bytes) {
        h ^= static_cast<std::uint32_t>(b);
        h *= 16777619u;
    }
    return h;
}
struct ExportBuffers {
    std::vector<std::vector<std::uint8_t>> payloads;
    json buffer_views = json::array();
    json accessors = json::array();

    std::size_t add_buffer_view(const void* data, std::size_t byte_length,
                                std::optional<std::uint32_t> target = std::nullopt) {
        const auto* bytes = static_cast<const std::uint8_t*>(data);
        payloads.emplace_back(bytes, bytes + byte_length);
        json bv = {{"buffer", 0}, {"byteLength", byte_length}};
        if (target)
            bv["target"] = *target;
        buffer_views.push_back(std::move(bv));
        return buffer_views.size() - 1;
    }

    // export-buffers.ts#finalize: views by descending alignment need, stably,
    // concatenated with no padding.
    std::vector<std::uint8_t> finalize() {
        std::vector<std::uint8_t> out;
        for (const std::size_t alignment : {4u, 2u, 1u}) {
            for (std::size_t view = 0; view < payloads.size(); ++view) {
                const auto& bytes = payloads[view];
                const std::size_t need =
                    bytes.size() % 4 == 0 ? 4u : bytes.size() % 2 == 0 ? 2u : 1u;
                if (need != alignment)
                    continue;
                if (!out.empty())
                    buffer_views[view]["byteOffset"] = out.size();
                out.insert(out.end(), bytes.begin(), bytes.end());
            }
        }
        payloads.clear();
        return out;
    }

    std::size_t add_accessor(std::size_t buffer_view, std::uint32_t component_type,
                             std::size_t count, const char* type,
                             const std::vector<double>* min_vals = nullptr,
                             const std::vector<double>* max_vals = nullptr) {
        json acc = {
            {"bufferView", buffer_view},
            {"componentType", component_type},
            {"count", count},
            {"type", type},
        };
        if (min_vals && !min_vals->empty())
            acc["min"] = *min_vals;
        if (max_vals && !max_vals->empty())
            acc["max"] = *max_vals;
        const std::size_t index = accessors.size();
        accessors.push_back(std::move(acc));
        return index;
    }
};

struct TextureSlotTransform {
    std::array<double, 2> offset{0.0, 0.0};
    std::array<double, 2> scale{1.0, 1.0};
    double rotation = 0.0;
};

struct TextureSlotMapping {
    std::uint32_t tex_coord = 0;
    std::optional<TextureSlotTransform> transform;
    bool reversed_rows = false;
    std::uint8_t invert_channels = 0; // 0 none, 1 r, 2 rg
    std::uint8_t color_decode = 0;    // 0 none, 1 linear, 2 gamma
    bool srgb_data = false;
};

struct PendingImage {
    int width = 0;
    int height = 0;
    std::vector<std::uint8_t> rgba;
};

struct ExportContext {
    const Engine& engine;
    ExportBuffers buffers;
    json nodes = json::array();
    json meshes = json::array();
    json materials = json::array();
    json textures = json::array();
    json images = json::array();
    json cameras = json::array();
    json extensions = json::object();
    json scene_nodes = json::array();
    std::vector<std::string> extensions_used;
    std::unordered_set<std::string> extensions_seen;
    std::unordered_map<NodeKey, std::size_t, NodeKeyHash> node_index;
    std::unordered_map<NodeKey, bool, NodeKeyHash> node_convert;
    std::unordered_map<std::string, std::size_t> accessor_cache;
    std::unordered_map<std::size_t, std::size_t> zero_uv_accessors;
    std::unordered_map<std::string, std::size_t> mesh_cache;
    std::unordered_map<std::string, std::size_t> material_cache;
    std::unordered_set<std::size_t> materials_using_uv0;
    std::unordered_map<std::string, std::vector<std::size_t>> image_dedup;
    std::vector<PendingImage> image_pixels;
    std::vector<std::string> warnings;

    explicit ExportContext(const Engine& eng) : engine(eng) {}

    /** Reports what is written once per export, whether or not it succeeds. */
    ~ExportContext() {
        for (const std::string& message : warnings)
            pinned::console_line(${JSON.stringify(warningPrefix(context))} + message);
    }
    ExportContext(const ExportContext&) = delete;
    ExportContext& operator=(const ExportContext&) = delete;

    void warn(std::string message) {
        if (std::find(warnings.begin(), warnings.end(), message) == warnings.end())
            warnings.push_back(std::move(message));
    }

    void use_extension(const std::string& ext) {
        if (extensions_seen.insert(ext).second)
            extensions_used.push_back(ext);
    }

    void attach_extension(json& owner, const std::string& ext, json payload) {
        owner["extensions"][ext] = std::move(payload);
        use_extension(ext);
    }
};

/** The RGBA texels of a texture slot that holds one. */
pal::DecodedImage read_texture_pixels(const TextureData& tex) {
    if (!tex.gpu_source && !tex.render_source && !tex.float_texels && !tex.bytes.empty()) {
        pal::DecodedImage img;
        if (tex.rgba_width > 0 && tex.rgba_height > 0) {
            img.width = static_cast<int>(tex.rgba_width);
            img.height = static_cast<int>(tex.rgba_height);
            img.rgba.assign(tex.bytes.begin(), tex.bytes.end());
            pal::orient_image(img, tex.invert_y, tex.premultiply_alpha);
            return img;
        }
        const pal::SharedImage shared = pal::shared_texture_texels(tex);
        if (shared.rgba && shared.width > 0 && shared.height > 0) {
            img.width = shared.width;
            img.height = shared.height;
            img.rgba = *shared.rgba;
            return img;
        }
    }
    refuse_export("a texture whose texels are only on the GPU (a render target, compressed or floating-point texture)");
}

std::size_t insert_image(ExportContext& ctx, const pal::DecodedImage& pixels,
                         const TextureSlotMapping& mapping, const std::string& name) {
    const int width = pixels.width;
    const int height = pixels.height;
    std::vector<std::uint8_t> out(pixels.rgba.size());
    const std::size_t row_bytes = static_cast<std::size_t>(width) * 4u;
    for (int y = 0; y < height; ++y) {
        const int src_row = mapping.reversed_rows ? (height - 1 - y) : y;
        std::memcpy(out.data() + static_cast<std::size_t>(y) * row_bytes,
                    pixels.rgba.data() + static_cast<std::size_t>(src_row) * row_bytes,
                    row_bytes);
    }
    if (mapping.srgb_data) {
        std::array<std::uint8_t, 256> lut{};
        for (std::size_t v = 0; v < 256; ++v)
            lut[v] = static_cast<std::uint8_t>(
                std::lround(srgb_byte_to_linear(static_cast<double>(v)) * 255.0));
        for (std::size_t i = 0; i + 3 < out.size(); i += 4) {
            out[i] = lut[out[i]];
            out[i + 1] = lut[out[i + 1]];
            out[i + 2] = lut[out[i + 2]];
        }
    }
    if (mapping.invert_channels != 0) {
        const bool invert_g = mapping.invert_channels == 2;
        for (std::size_t i = 0; i + 3 < out.size(); i += 4) {
            out[i] = static_cast<std::uint8_t>(255u - out[i]);
            if (invert_g)
                out[i + 1] = static_cast<std::uint8_t>(255u - out[i + 1]);
        }
    }
    if (mapping.color_decode != 0) {
        std::array<std::uint8_t, 256> lut{};
        for (std::size_t v = 0; v < 256; ++v) {
            const double norm = static_cast<double>(v) / 255.0;
            const double lin = mapping.color_decode == 2 ? gamma_to_linear(norm) : norm;
            lut[v] = linear_to_srgb_byte(lin);
        }
        for (std::size_t i = 0; i + 3 < out.size(); i += 4) {
            out[i] = lut[out[i]];
            out[i + 1] = lut[out[i + 1]];
            out[i + 2] = lut[out[i + 2]];
        }
    }
    const std::string key = std::to_string(width) + "x" + std::to_string(height) + ":" +
                            std::to_string(fnv1a_32(out));
    auto& candidates = ctx.image_dedup[key];
    for (const std::size_t idx : candidates) {
        if (ctx.image_pixels[idx].rgba == out)
            return idx;
    }
    const std::size_t index = ctx.images.size();
    ctx.images.push_back(json{{"name", name}, {"mimeType", "image/png"}});
    ctx.image_pixels.push_back(PendingImage{width, height, std::move(out)});
    candidates.push_back(index);
    return index;
}

void write_texture_transform(ExportContext& ctx, json& info, const TextureSlotMapping& mapping) {
    if (!mapping.transform)
        return;
    const auto& t = *mapping.transform;
    json payload = json::object();
    if (t.offset[0] != 0.0 || t.offset[1] != 0.0)
        payload["offset"] = json::array({t.offset[0], t.offset[1]});
    if (t.scale[0] != 1.0 || t.scale[1] != 1.0)
        payload["scale"] = json::array({t.scale[0], t.scale[1]});
    if (t.rotation != 0.0)
        payload["rotation"] = t.rotation;
    if (payload.empty())
        return;
    if (mapping.tex_coord != 0)
        payload["texCoord"] = mapping.tex_coord;
    ctx.use_extension("KHR_texture_transform");
    info["extensions"]["KHR_texture_transform"] = std::move(payload);
}
void attach_texture_slot(ExportContext& ctx, json& owner, const std::string& key,
                         const TextureData& tex, const TextureSlotMapping& mapping,
                         const json& extra = json()) {
    const std::size_t image_idx = insert_image(ctx, read_texture_pixels(tex), mapping, key);
    if (image_idx == ctx.textures.size())
        ctx.textures.push_back(json{{"source", image_idx}});
    json info = json{{"index", image_idx}};
    if (mapping.tex_coord == 1)
        info["texCoord"] = 1;
    if (extra.is_object())
        info.update(extra);
    write_texture_transform(ctx, info, mapping);
    owner[key] = std::move(info);
}

template <std::size_t N>
std::array<double, N> clamp_factors(ExportContext& ctx, const std::array<double, N>& values, const std::string& name) {
    std::array<double, N> out = values;
    for (double& value : out)
        value = std::min(std::max(value, 0.0), 1.0);
    if (out != values)
        ${warn("clampedFactors", "name")};
    return out;
}

void write_base_color_factor(ExportContext& ctx, json& pmr, const std::array<double, 4>& factor, const std::string& name) {
    const auto clamped = clamp_factors(ctx, factor, name);
    if (!nearly_equal(clamped, std::array<double, 4>{1.0, 1.0, 1.0, 1.0}, kOmitEpsilon))
        pmr["baseColorFactor"] = clamped;
}

void write_metallic_roughness(ExportContext& ctx, json& pmr, double metallic, double roughness, const std::string& name) {
    const auto [m, r] = clamp_factors(ctx, std::array<double, 2>{metallic, roughness}, name);
    if (m != 1.0)
        pmr["metallicFactor"] = m;
    if (r != 1.0)
        pmr["roughnessFactor"] = r;
}

std::optional<TextureSlotTransform> texture_transform_of(const TextureUvTransform& t) {
    if (t.u_offset == 0.0 && t.v_offset == 0.0 && t.u_scale == 1.0 && t.v_scale == 1.0 &&
        t.u_ang == 0.0)
        return std::nullopt;
    return TextureSlotTransform{{t.u_offset, t.v_offset}, {t.u_scale, t.v_scale}, t.u_ang};
}

std::optional<TextureSlotTransform> slot_transform_of(const TextureTransform& t) {
    if (t.u_offset == 0.0f && t.v_offset == 0.0f && t.u_scale == 1.0f && t.v_scale == 1.0f &&
        t.rotation == 0.0f)
        return std::nullopt;
    return TextureSlotTransform{{static_cast<double>(t.u_offset), static_cast<double>(t.v_offset)},
                                {static_cast<double>(t.u_scale), static_cast<double>(t.v_scale)},
                                static_cast<double>(t.rotation)};
}
/**
 * A PBR slot's texture: its image, or the 1x1 texel a solid or factor-baked
 * texture left in the slot's fallback. A white texel is also what an empty
 * slot holds, and both leave the factors as they are.
 */
TextureData pbr_slot_texture(const TextureData& image, const std::array<std::uint8_t, 4>& texel, bool srgb) {
    if (image.has_image() || texel == std::array<std::uint8_t, 4>{255, 255, 255, 255})
        return image;
    TextureData solid;
    solid.bytes.assign(texel.begin(), texel.end());
    solid.rgba_width = solid.rgba_height = 1;
    solid.srgb = srgb;
    return solid;
}

/** The one texel of a 1x1 texture. */
std::optional<std::array<std::uint8_t, 4>> one_by_one_texel(const TextureData& tex) {
    if (!tex.has_image())
        return std::nullopt;
    const pal::DecodedImage pixels = read_texture_pixels(tex);
    if (pixels.width != 1 || pixels.height != 1)
        return std::nullopt;
    return std::array<std::uint8_t, 4>{pixels.rgba[0], pixels.rgba[1], pixels.rgba[2], pixels.rgba[3]};
}

/** The second UV set as a mesh exports it: absent, written, or lost with its GPU-only stream. */
enum class UvState : std::uint8_t { uv0, uv1, lost };

json scale_extra(float scale) {
    return scale != 1.0f ? json{{"scale", static_cast<double>(scale)}} : json();
}

/** Every texture slot of a material: the pin's slot mapping, and whether one samples UV0. */
struct MaterialSlots {
    ExportContext& ctx;
    const std::string& name;
    UvState uv_state;
    bool uses_uv0 = false;

    void attach(json& owner, const char* key, const TextureData& tex, const TextureSlotMapping& mapping, const json& extra = json()) {
        attach_texture_slot(ctx, owner, key, tex, mapping, extra);
        uses_uv0 = uses_uv0 || mapping.tex_coord == 0;
    }

    /** Whether a slot that samples the second UV set only exports with it. */
    bool has_uv1() {
        if (uv_state == UvState::lost)
            ${warn("missingUv1", "name")};
        return uv_state == UvState::uv1;
    }
};

// ${context.provenance("src/export-gltf/export-material-standard.ts", "exportStandardMaterial")}
void export_standard_material(MaterialSlots& slots, const MaterialRecord& mat, json& out) {
    ExportContext& ctx = slots.ctx;
    const std::string& name = slots.name;
    if (mat.has_diffuse_render_texture || mat.has_emissive_render_texture)
        refuse_export("a material that samples a render target");
    json pmr = json::object();
    const double alpha = static_cast<double>(mat.alpha);
    const std::array<double, 3> diffuse = {
        static_cast<double>(mat.diffuse_color.r),
        static_cast<double>(mat.diffuse_color.g),
        static_cast<double>(mat.diffuse_color.b),
    };
    const std::array<double, 3> emissive = {
        static_cast<double>(mat.emissive_factor.r),
        static_cast<double>(mat.emissive_factor.g),
        static_cast<double>(mat.emissive_factor.b),
    };
    const bool unlit = mat.disable_lighting;
    if (unlit) {
        const auto shade = [&](std::size_t c) {
            return gamma_to_linear(std::min(std::max(emissive[c] * diffuse[c], 0.0), 1.0));
        };
        write_base_color_factor(ctx, pmr, {shade(0), shade(1), shade(2), alpha}, name);
        ctx.attach_extension(out, "KHR_materials_unlit", json::object());
        if (mat.emissive_texture.has_image())
            ${warn("unlitEmissive", "name")};
    } else {
        write_base_color_factor(ctx, pmr, {gamma_to_linear(diffuse[0]) * 0.5, gamma_to_linear(diffuse[1]) * 0.5,
                                           gamma_to_linear(diffuse[2]) * 0.5, alpha}, name);
        pmr["metallicFactor"] = 0.0;
        const double roughness = specular_power_to_roughness(
            std::min(std::max(static_cast<double>(mat.specular_power), 0.0), 1024.0));
        if (roughness != 1.0)
            pmr["roughnessFactor"] = roughness;
    }

    const bool flipped_wide =
        mat.base_color_texture.has_image()
            ? mat.base_color_texture.uv_invert_y
            : (mat.opacity_texture.has_image()
                   ? mat.opacity_texture.uv_invert_y
                   : (mat.bump_texture.has_image() ? mat.bump_texture.uv_invert_y : false));
    const double sx = static_cast<double>(mat.diffuse_u_scale);
    const double sy = static_cast<double>(mat.diffuse_v_scale);
    const double ox = mat.standard_uv_offset_x != 0.0 ? mat.standard_uv_offset_x
                                                      : static_cast<double>(mat.diffuse_u_offset);
    const double oy = mat.standard_uv_offset_y != 0.0 ? mat.standard_uv_offset_y
                                                      : static_cast<double>(mat.diffuse_v_offset);

    const auto export_slot = [&](json& owner, const char* key, const TextureData& tex,
                                 std::uint32_t coord_index, bool bump, const json& extra = json()) -> bool {
        if (!tex.has_image())
            return false;
        const bool uv1 = coord_index == 1;
        if (uv1 && !slots.has_uv1())
            return false;
        TextureSlotMapping mapping;
        mapping.tex_coord = uv1 ? 1u : 0u;
        mapping.srgb_data = tex.srgb;
        if (!mat.has_uv_transform) {
            const bool flipped = !uv1 && flipped_wide;
            mapping.reversed_rows = flipped;
            if (!uv1)
                mapping.transform = TextureSlotTransform{
                    {ox, flipped ? (1.0 - sy - oy) : oy}, {sx, sy}, 0.0};
        } else {
            mapping.reversed_rows = tex.uv_invert_y;
            const auto& t = tex.uv_transform;
            const double c = std::cos(t.u_ang);
            const double s = std::sin(t.u_ang);
            if (uv1) {
                mapping.transform =
                    TextureSlotTransform{{t.u_offset, t.v_offset}, {t.u_scale, t.v_scale}, t.u_ang};
            } else {
                const double mox = c * t.u_scale * ox + s * t.v_scale * oy;
                const double moy = -s * t.u_scale * ox + c * t.v_scale * oy;
                mapping.transform = TextureSlotTransform{
                    {mox + t.u_offset, moy + t.v_offset},
                    {t.u_scale * sx, t.v_scale * sy},
                    t.u_ang};
            }
        }
        if (bump)
            mapping.invert_channels = mapping.reversed_rows ? 2u : 1u;
        slots.attach(owner, key, tex, mapping, extra);
        return true;
    };

    export_slot(pmr, "baseColorTexture", mat.base_color_texture, mat.diffuse_coord_index, false);
    out["pbrMetallicRoughness"] = std::move(pmr);
    if (!unlit) {
        export_slot(out, "normalTexture", mat.bump_texture, 0, true, scale_extra(mat.bump_scale));
        export_slot(out, "occlusionTexture", mat.ambient_texture, mat.ambient_coord_index, false);
        const bool has_emissive_tex = export_slot(out, "emissiveTexture", mat.emissive_texture, 0, false);
        if (emissive[0] != 0.0 || emissive[1] != 0.0 || emissive[2] != 0.0)
            out["emissiveFactor"] = clamp_factors(ctx, std::array<double, 3>{
                gamma_to_linear(emissive[0]), gamma_to_linear(emissive[1]), gamma_to_linear(emissive[2])}, name);
        else if (has_emissive_tex)
            out["emissiveFactor"] = json::array({1.0, 1.0, 1.0});
    }
    if (mat.opacity_texture.has_image())
        ${warn("standardOpacity", "name")};
    const bool blends = alpha < 1.0 || mat.opacity_texture.has_image();
    const bool tests = mat.has_alpha_cutoff && mat.alpha_cutoff > 0.0f && mat.base_color_texture.has_image();
    if (tests && !blends) {
        out["alphaMode"] = "MASK";
        if (mat.alpha_cutoff != 0.5f)
            out["alphaCutoff"] = static_cast<double>(mat.alpha_cutoff);
    } else if (blends) {
        out["alphaMode"] = "BLEND";
        if (tests)
            ${warn("alphaTestAndBlend", "name", '"BLEND"')};
    }
    if (mat.double_sided)
        out["doubleSided"] = true;
}

// ${context.provenance(pbrModule, "writeMaterialExtensions")}
void write_material_extensions(ExportContext& ctx, const MaterialRecord& mat, json& out, const std::string& name) {
    const bool spec_gloss = mat.spec_gloss_texture.has_image();
    const char* const alternative = mat.unlit ? "KHR_materials_unlit"
                                    : spec_gloss ? "KHR_materials_pbrSpecularGlossiness" : nullptr;
    const bool transmission = mat.source_transmissive;
    const bool volume = mat.has_volume && (transmission || has_diffuse_transmission(mat));
    if (mat.unlit) {
        ctx.attach_extension(out, "KHR_materials_unlit", json::object());
        const std::array<double, 3> tint = {static_cast<double>(mat.unlit_color.r),
                                            static_cast<double>(mat.unlit_color.g),
                                            static_cast<double>(mat.unlit_color.b)};
        if (tint != std::array<double, 3>{1.0, 1.0, 1.0}) {
            json& pmr = out["pbrMetallicRoughness"];
            auto factor = pmr.value("baseColorFactor", std::array<double, 4>{1.0, 1.0, 1.0, 1.0});
            for (std::size_t c = 0; c < 3; ++c)
                factor[c] = std::min(std::max(factor[c] * tint[c], 0.0), 1.0);
            pmr.erase("baseColorFactor");
            if (factor != std::array<double, 4>{1.0, 1.0, 1.0, 1.0})
                pmr["baseColorFactor"] = factor;
        }
    }
    if (mat.has_emissive_color) {
        const double peak = static_cast<double>(std::max({mat.emissive_factor.r, mat.emissive_factor.g, mat.emissive_factor.b}));
        if (peak > 1.0)
            ctx.attach_extension(out, "KHR_materials_emissive_strength", {{"emissiveStrength", peak}});
    }
    for (const MaterialLayer& layer : kMetallicRoughnessLayers) {
        if (!layer.enabled(mat))
            continue;
        const std::string extension = layer.extension;
        if (alternative)
            ${warn("incompatibleMaterialExtension", "name", "alternative", "extension")};
        else if (extension == "volume" && !volume)
            ${warn("missingVolumeTransmission", "name")};
        else if (extension == "dispersion" && !(volume && transmission))
            ${warn("missingDispersionTransmission", "name")};
        else
            refuse_export("KHR_materials_" + extension + " (material \\"" + name + "\\")");
    }
    if (spec_gloss) {
        if (!mat.unlit)
            refuse_export("KHR_materials_pbrSpecularGlossiness (material \\"" + name + "\\")");
        ${warn("unlitSpecGloss", "name")};
    }
}

// ${context.provenance(pbrModule, "exportPbrMaterial")}
void export_pbr_material(MaterialSlots& slots, const MaterialRecord& mat, json& out) {
    ExportContext& ctx = slots.ctx;
    const std::string& name = slots.name;
    json pmr = json::object();
    const TextureData base_color = pbr_slot_texture(mat.base_color_texture, mat.base_color_fallback, mat.base_color_srgb);
    const TextureData orm = pbr_slot_texture(mat.metallic_roughness_texture, mat.orm_fallback, false);
    const double alpha = static_cast<double>(mat.alpha);
    const std::array<double, 4> base_factor = {
        static_cast<double>(mat.base_color_factor.r),
        static_cast<double>(mat.base_color_factor.g),
        static_cast<double>(mat.base_color_factor.b),
        static_cast<double>(mat.base_color_factor.a) * alpha,
    };
    const bool blend_flag = mat.alpha_mode == MaterialAlphaMode::blend;
    const bool is_mask = mat.has_alpha_cutoff && mat.alpha_cutoff > 0.0f;
    const bool is_blend = !is_mask && (blend_flag || alpha < 1.0);
    if (is_mask && blend_flag)
        ${warn("alphaTestAndBlend", "name", '"MASK"')};

    const auto base_texel = one_by_one_texel(base_color);
    if (base_texel) {
        const auto decode = [&](std::uint8_t byte) -> double {
            if (base_color.srgb)
                return srgb_byte_to_linear(byte);
            if (mat.source_gamma_albedo)
                return gamma_to_linear(static_cast<double>(byte) / 255.0);
            return static_cast<double>(byte) / 255.0;
        };
        const auto snap_rgb = [&](std::size_t c) -> double {
            const double v = decode((*base_texel)[c]) * base_factor[c];
            return (v >= 0.0 && v <= 1.0) ? srgb_byte_to_linear(linear_to_srgb_byte(v)) : v;
        };
        const double out_a = (!is_mask && !is_blend)
                                 ? base_factor[3]
                                 : (static_cast<double>((*base_texel)[3]) / 255.0) * base_factor[3];
        write_base_color_factor(ctx, pmr, {snap_rgb(0), snap_rgb(1), snap_rgb(2), out_a}, name);
    } else {
        if (base_color.has_image()) {
            TextureSlotMapping mapping;
            if (mat.has_uv_transform) {
                mapping.transform = slot_transform_of(mat.base_color_transform);
                if (!mapping.transform)
                    mapping.transform = texture_transform_of(base_color.uv_transform);
            }
            if (!base_color.srgb)
                mapping.color_decode = mat.source_gamma_albedo ? 2u : 1u;
            slots.attach(pmr, "baseColorTexture", base_color, mapping);
        }
        write_base_color_factor(ctx, pmr, base_factor, name);
    }

    const double metallic = static_cast<double>(mat.metallic_factor);
    const double roughness = static_cast<double>(mat.roughness_factor);
    const auto attach_slot = [&](json& owner, const char* key, const TextureData& tex, const TextureTransform& transform,
                                const json& extra = json()) {
        TextureSlotMapping mapping;
        mapping.srgb_data = tex.srgb;
        if (mat.has_uv_transform)
            mapping.transform = slot_transform_of(transform);
        slots.attach(owner, key, tex, mapping, extra);
    };
    // The specular-glossiness path takes both factors from its own texture.
    const bool exports_orm = !mat.spec_gloss_texture.has_image();
    // A 1x1 ORM folds into the factors unless occlusion reads its R channel,
    // which no glTF factor can express.
    const bool occlusion_reads_orm = mat.occlusion_strength != 0.0f && !mat.occlusion_texture.has_image();
    const auto orm_texel = exports_orm ? one_by_one_texel(orm) : std::nullopt;
    const bool folds_orm = orm_texel && !(occlusion_reads_orm && !mat.has_occlusion_transform && (*orm_texel)[0] != 255);
    if (folds_orm) {
        const auto decode = [&](std::uint8_t byte) -> double {
            return orm.srgb ? srgb_byte_to_linear(byte) : static_cast<double>(byte) / 255.0;
        };
        const auto snap_byte = [](double v) -> double {
            return (v >= 0.0 && v <= 1.0) ? std::round(v * 255.0) / 255.0 : v;
        };
        write_metallic_roughness(ctx, pmr, snap_byte(metallic * decode((*orm_texel)[2])),
                                 snap_byte(roughness * decode((*orm_texel)[1])), name);
    } else {
        if (exports_orm && orm.has_image())
            attach_slot(pmr, "metallicRoughnessTexture", orm, mat.orm_transform);
        write_metallic_roughness(ctx, pmr, metallic, roughness, name);
    }
    out["pbrMetallicRoughness"] = std::move(pmr);

    if (mat.normal_texture.has_image())
        attach_slot(out, "normalTexture", mat.normal_texture, mat.normal_transform, scale_extra(mat.normal_texture_scale));
    if (mat.occlusion_strength != 0.0f) {
        const json extra = mat.occlusion_strength != 1.0f
                               ? json{{"strength", static_cast<double>(mat.occlusion_strength)}}
                               : json();
        if (mat.occlusion_texture.has_image() && mat.occlusion_texture_uv2) {
            // The shader samples raw uv2, and nothing on a mesh without it.
            if (slots.has_uv1()) {
                TextureSlotMapping mapping;
                mapping.tex_coord = 1;
                mapping.srgb_data = mat.occlusion_texture.srgb;
                slots.attach(out, "occlusionTexture", mat.occlusion_texture, mapping, extra);
            }
        } else if (mat.occlusion_texture.has_image()) {
            attach_slot(out, "occlusionTexture", mat.occlusion_texture, mat.occlusion_transform, extra);
        } else if (orm.has_image() && (!folds_orm || mat.has_occlusion_transform)) {
            attach_slot(out, "occlusionTexture", orm,
                       mat.has_occlusion_transform ? mat.occlusion_transform : mat.orm_transform, extra);
        }
    }
    if (mat.emissive_texture.has_image()) {
        TextureSlotMapping mapping;
        if (!mat.emissive_texture.srgb)
            mapping.color_decode = 1u;
        if (mat.has_uv_transform)
            mapping.transform = slot_transform_of(mat.emissive_transform);
        slots.attach(out, "emissiveTexture", mat.emissive_texture, mapping);
    }
    if (mat.has_emissive_color) {
        const Color3& e = mat.emissive_factor;
        const double peak = std::max(1.0, static_cast<double>(std::max({e.r, e.g, e.b})));
        const std::array<double, 3> factor = {std::max(static_cast<double>(e.r) / peak, 0.0),
                                              std::max(static_cast<double>(e.g) / peak, 0.0),
                                              std::max(static_cast<double>(e.b) / peak, 0.0)};
        if (!nearly_equal(factor, std::array<double, 3>{}, kOmitEpsilon))
            out["emissiveFactor"] = factor;
    } else if (mat.emissive_texture.has_image()) {
        out["emissiveFactor"] = json::array({1.0, 1.0, 1.0});
    }
    if (is_mask) {
        out["alphaMode"] = "MASK";
        if (mat.alpha_cutoff != 0.5f)
            out["alphaCutoff"] = static_cast<double>(mat.alpha_cutoff);
    } else if (is_blend) {
        out["alphaMode"] = "BLEND";
    }
    if (mat.double_sided)
        out["doubleSided"] = true;
    write_material_extensions(ctx, mat, out, name);
}

// ${context.provenance("src/export-gltf/export-materials.ts", "exportMaterial")}
std::optional<std::size_t> export_material(ExportContext& ctx, MaterialHandle handle, UvState uv_state) {
    if (handle.value >= ctx.engine.materials.size())
        return std::nullopt;
    while (ctx.engine.materials[handle.value].source_material.value != invalid_handle)
        handle = ctx.engine.materials[handle.value].source_material;
    const MaterialRecord& mat = ctx.engine.materials[handle.value];
    if (mat.shader_material || mat.node_material) {
        const char* const family = mat.node_material ? "node" : "shader";
        ${warn("unsupportedMaterialFamily", "mat.name", "family")};
        return std::nullopt;
    }
    const bool selects_uv1 = mat.standard_material
        ? (mat.base_color_texture.has_image() && mat.diffuse_coord_index == 1) ||
              (mat.ambient_texture.has_image() && mat.ambient_coord_index == 1)
        : mat.occlusion_texture_uv2;
    const UvState state = selects_uv1 ? uv_state : UvState::uv0;
    const std::string cache_key = std::to_string(handle.value) + ":" + std::to_string(static_cast<int>(state));
    if (const auto it = ctx.material_cache.find(cache_key); it != ctx.material_cache.end())
        return it->second;

    json out = json::object();
    if (!mat.name.empty())
        out["name"] = mat.name;
    MaterialSlots slots{ctx, mat.name, state};
    if (mat.standard_material)
        export_standard_material(slots, mat, out);
    else
        export_pbr_material(slots, mat, out);
    if (out["pbrMetallicRoughness"].empty())
        out.erase("pbrMetallicRoughness");

    const std::size_t index = ctx.materials.size();
    ctx.materials.push_back(std::move(out));
    ctx.material_cache.emplace(cache_key, index);
    if (slots.uses_uv0)
        ctx.materials_using_uv0.insert(index);
    return index;
}

std::size_t zero_uv_accessor(ExportContext& ctx, std::size_t count) {
    if (const auto it = ctx.zero_uv_accessors.find(count); it != ctx.zero_uv_accessors.end())
        return it->second;
    const std::vector<float> zeros(count * 2u, 0.0f);
    const std::size_t bv =
        ctx.buffers.add_buffer_view(zeros.data(), zeros.size() * sizeof(float), kArrayBuffer);
    const std::size_t acc = ctx.buffers.add_accessor(bv, kComponentFloat, count, "VEC2");
    ctx.zero_uv_accessors.emplace(count, acc);
    return acc;
}

template <typename Build>
std::size_t float_accessor(ExportContext& ctx, const std::string& cache_key,
                           std::size_t components, std::size_t count, bool with_bounds,
                           Build&& build) {
    if (const auto it = ctx.accessor_cache.find(cache_key); it != ctx.accessor_cache.end())
        return it->second;
    const std::vector<float> data = build();
    const std::size_t bv =
        ctx.buffers.add_buffer_view(data.data(), data.size() * sizeof(float), kArrayBuffer);
    const char* type = components == 2 ? "VEC2" : (components == 3 ? "VEC3" : "VEC4");
    std::vector<double> min_v;
    std::vector<double> max_v;
    if (with_bounds && count > 0) {
        min_v.assign(components, std::numeric_limits<double>::infinity());
        max_v.assign(components, -std::numeric_limits<double>::infinity());
        for (std::size_t i = 0; i < count; ++i) {
            for (std::size_t c = 0; c < components; ++c) {
                const double v = static_cast<double>(data[i * components + c]);
                min_v[c] = std::min(min_v[c], v);
                max_v[c] = std::max(max_v[c], v);
            }
        }
    }
    const std::size_t acc = ctx.buffers.add_accessor(
        bv, kComponentFloat, count, type, with_bounds ? &min_v : nullptr,
        with_bounds ? &max_v : nullptr);
    ctx.accessor_cache.emplace(cache_key, acc);
    return acc;
}

struct ExportedPrimitive {
    json primitive;
    UvState uv_state = UvState::uv0;
    std::vector<double> weights;
    std::size_t vertex_count = 0;
};

/** A mesh's \`_topology\`, else its authored primitive state, as a glTF mode. */
int primitive_mode(const MeshRecord& mesh, const ModelGeometry& geometry) {
    if (mesh.topology_index) {
        if (*mesh.topology_index == 1.0) return 0;
        if (*mesh.topology_index == 2.0) return 1;
        if (*mesh.topology_index == 3.0) return 3;
        if (*mesh.topology_index == 4.0) return 5;
    }
    switch (mesh.primitive_override ? mesh.primitive_override->topology : geometry.topology) {
    case MeshTopology::points: return 0;
    case MeshTopology::lines: return 1;
    case MeshTopology::line_strip: return 3;
    case MeshTopology::triangles: break;
    }
    return 4;
}

/** The index order that reverses each triangle of a list, or of a strip expanded to one. */
std::vector<std::uint32_t> reversed_triangles(const std::vector<std::uint32_t>& list, bool strip) {
    const std::size_t triangles = strip ? (list.size() < 2 ? 0 : list.size() - 2) : list.size() / 3;
    std::vector<std::uint32_t> out;
    out.reserve(triangles * 3);
    for (std::size_t i = 0; i < triangles; ++i) {
        const std::size_t at = strip ? i : i * 3;
        const bool odd = strip && (i & 1u) != 0;
        out.push_back(list[at + (odd ? 1 : 0)]);
        out.push_back(list[at + 2]);
        out.push_back(list[at + (odd ? 0 : 1)]);
    }
    return out;
}

std::size_t index_accessor(ExportContext& ctx, const std::vector<std::uint32_t>& indices) {
    const std::uint32_t max_idx = indices.empty() ? 0u : *std::max_element(indices.begin(), indices.end());
    // 65535 is the 16-bit primitive-restart value.
    if (max_idx < 65535u) {
        const std::vector<std::uint16_t> narrow(indices.begin(), indices.end());
        const std::size_t bv = ctx.buffers.add_buffer_view(
            narrow.data(), narrow.size() * sizeof(std::uint16_t), kElementArrayBuffer);
        return ctx.buffers.add_accessor(bv, kComponentUnsignedShort, narrow.size(), "SCALAR");
    }
    const std::size_t bv = ctx.buffers.add_buffer_view(
        indices.data(), indices.size() * sizeof(std::uint32_t), kElementArrayBuffer);
    return ctx.buffers.add_accessor(bv, kComponentUnsignedInt, indices.size(), "SCALAR");
}

/** Whether every morph target covers the mesh; targets that do not are left out of the file. */
bool morph_targets_fit(const ModelGeometry& geometry) {
    return std::all_of(geometry.morph_positions.begin(), geometry.morph_positions.end(),
                       [&](const auto& target) { return target.size() == geometry.vertices.size(); });
}

std::vector<float> packed(const std::vector<Vec3>& values) {
    std::vector<float> out;
    out.reserve(values.size() * 3u);
    for (const Vec3& value : values)
        out.insert(out.end(), {value.x, value.y, value.z});
    return out;
}

// ${context.provenance("src/export-gltf/export-geometry.ts", "exportPrimitive")}
std::optional<ExportedPrimitive> export_primitive(ExportContext& ctx, const MeshRecord& mesh, bool convert) {
    if (mesh.thin_instances) {
        if (mesh.thin_instances->count == 0.0)
            return std::nullopt;
        refuse_export("thin instances (mesh \\"" + mesh.name + "\\")");
    }
    if (mesh.geometry >= ctx.engine.geometries.size()) {
        ${warn("meshNoCpuGeometry", "mesh.name")};
        return std::nullopt;
    }
    const ModelGeometry& geom = ctx.engine.geometries[mesh.geometry];
    const MeshCpuStreamsView streams(mesh, &geom);
    if (!streams.positions) {
        ${warn("meshNoCpuGeometry", "mesh.name")};
        return std::nullopt;
    }
    const std::size_t count = streams.positions.size() / 3u;
    if (count == 0 || streams.indices.empty())
        return std::nullopt;
    const int source_mode = primitive_mode(mesh, geom);
    const bool flip = needs_winding_flip(mesh.authored_sign, convert) && (source_mode == 4 || source_mode == 5);
    if (flip && streams.indices.size() < 3)
        return std::nullopt;

    const std::string gkey = std::to_string(mesh.geometry) + ":";
    // Meshes made of the same typed arrays share their accessors.
    const auto stream_key = [&](const void* retained, const char* lane) {
        return (retained ? "@" + std::to_string(reinterpret_cast<std::uintptr_t>(retained)) + ":" : gkey) + lane;
    };
    // A loaded mesh keeps its optional streams on the CPU only for device
    // recovery; every other one holds what its factory was given.
    const bool retained = mesh.authored_sign > 0 || mesh.gltf_cpu_colors_retained;
    const auto stream = [&](const auto& view, bool on_gpu, bool kept, auto member, std::size_t components,
                            const char* label) -> std::optional<std::vector<float>> {
        std::vector<float> values;
        if (view && kept) {
            values = view.copy();
        } else if (on_gpu && retained && !mesh.cpu_streams) {
            values = MeshCpuFloatView(nullptr, std::span<const ModelVertex>(geom.vertices), member, true).copy();
        } else {
            if (on_gpu)
                ${warn("gpuAttribute", "mesh.name", "label")};
            return std::nullopt;
        }
        if (values.empty())
            return std::nullopt;
        if (values.size() != components * count) {
            ${warn("attributeLength", "mesh.name", "label")};
            return std::nullopt;
        }
        return values;
    };
    json attributes = json::object();
    attributes["POSITION"] = float_accessor(
        ctx, stream_key(streams.positions.dense_bytes(), convert ? "pos-c" : "pos"), 3, count, true, [&] {
            const std::vector<float> values = streams.positions.copy();
            return convert ? mirror_x(values, 3.0) : values;
        });
    if (!geom.gltf_flat_normals) {
        if (const auto normals = stream(streams.normals, false, true, &ModelVertex::normal, 3, "normals"))
            attributes["NORMAL"] = float_accessor(
                ctx, stream_key(streams.normals.dense_bytes(), convert ? "norm-c" : "norm"), 3, count, false,
                [&] { return convert ? mirror_direction(*normals, 3.0) : repair_unit_length(*normals, 3.0); });
    }
    if (const auto tangents = stream(streams.tangents, geom.has_tangents, true, &ModelVertex::tangent, 4, "tangents"))
        attributes["TANGENT"] = float_accessor(
            ctx, stream_key(streams.tangents.dense_bytes(), convert ? "tan-c" : "tan"), 4, count, false,
            [&] { return convert ? mirror_tangent(*tangents, 4.0) : repair_unit_length(*tangents, 4.0); });
    if (const auto uvs = stream(streams.uvs, false, true, &ModelVertex::uv, 2, "UVs"))
        attributes["TEXCOORD_0"] =
            float_accessor(ctx, stream_key(streams.uvs.dense_bytes(), "uv0"), 2, count, false, [&] { return *uvs; });
    UvState uv_state = UvState::uv0;
    const bool has_uv2 = geom.cpu_uv2s || geom.gltf_uv2s;
    if (const auto uv2s = stream(streams.uvs2, has_uv2, retained || mesh.cpu_streams, &ModelVertex::uv2, 2, "a second UV set")) {
        if (!attributes.contains("TEXCOORD_0"))
            attributes["TEXCOORD_0"] = zero_uv_accessor(ctx, count);
        attributes["TEXCOORD_1"] =
            float_accessor(ctx, stream_key(streams.uvs2.dense_bytes(), "uv1"), 2, count, false, [&] { return *uv2s; });
        uv_state = UvState::uv1;
    } else if (has_uv2) {
        uv_state = UvState::lost;
    }
    if (const auto colors = stream(streams.colors, geom.has_vertex_colors, true, &ModelVertex::color, 4, "vertex colors"))
        attributes["COLOR_0"] = float_accessor(
            ctx, stream_key(streams.colors.dense_bytes(), "col0"), 4, count, false, [&] { return *colors; });
    if (mesh.skeleton_attached)
        ${warn("skinnedMesh", "mesh.name")};
    const bool with_normals = attributes.contains("NORMAL");

    json primitive = {{"attributes", std::move(attributes)}};
    const bool strip = flip && source_mode == 5;
    const auto* const retained_indices =
        mesh.cpu_streams && mesh.cpu_streams->indices ? typed_array_raw_bytes(*mesh.cpu_streams->indices) : nullptr;
    const std::string idx_key = stream_key(retained_indices, strip ? "idx-strip-rev" : flip ? "idx-rev" : "idx");
    auto indices = ctx.accessor_cache.find(idx_key);
    if (indices == ctx.accessor_cache.end()) {
        const std::vector<std::uint32_t> list = streams.indices.copy();
        indices = ctx.accessor_cache.emplace(idx_key, index_accessor(ctx, flip ? reversed_triangles(list, strip) : list)).first;
    }
    primitive["indices"] = indices->second;
    if (const int mode = strip ? 4 : source_mode; mode != 4)
        primitive["mode"] = mode;

    std::vector<double> weights;
    if (!geom.morph_positions.empty() && !morph_targets_fit(geom)) {
        ${warn("morphLength", "mesh.name")};
    } else if (!geom.morph_positions.empty()) {
        json targets = json::array();
        for (std::size_t ti = 0; ti < geom.morph_positions.size(); ++ti) {
            const auto deltas = [&](const char* lane, const std::vector<Vec3>& values, bool bounds) {
                return float_accessor(ctx, gkey + lane + std::to_string(ti) + (convert ? "-c" : ""), 3, count, bounds,
                                      [&] { return convert ? mirror_x(packed(values), 3.0) : packed(values); });
            };
            json target = {{"POSITION", deltas("mp", geom.morph_positions[ti], true)}};
            if (with_normals && ti < geom.morph_normals.size() && !geom.morph_normals[ti].empty()) {
                if (geom.morph_normals[ti].size() == count)
                    target["NORMAL"] = deltas("mn", geom.morph_normals[ti], false);
                else
                    ${warn("attributeLength", "mesh.name", '"morph-target normals"')};
            }
            targets.push_back(std::move(target));
            weights.push_back(ti < mesh.morph_storage_weights.size()
                                  ? static_cast<double>(mesh.morph_storage_weights[ti]) : 0.0);
        }
        primitive["targets"] = std::move(targets);
    }

    return ExportedPrimitive{std::move(primitive), uv_state, std::move(weights), count};
}

/** A node's rotation and translation, without the parts that are identity. */
json placed_node(const std::array<double, 4>& rotation, const std::array<double, 3>& translation) {
    json node = json::object();
    if (!is_identity_rotation(rotation))
        node["rotation"] = rotation;
    if (!nearly_equal(translation, std::array<double, 3>{}, kOmitEpsilon))
        node["translation"] = translation;
    return node;
}

void write_trs(json& out, bool convert, const std::array<double, 3>& t, const std::array<double, 4>& q,
               const std::array<double, 3>& scale) {
    // Pass-through keeps an already-unit rotation verbatim.
    out.update(placed_node(convert ? convert_rotation(q[0], q[1], q[2], q[3])
                                   : normalize_quat(q[0], q[1], q[2], q[3], 1e-6),
                           {convert ? -t[0] : t[0], t[1], t[2]}));
    if (!nearly_equal(scale, std::array<double, 3>{1.0, 1.0, 1.0}, kOmitEpsilon))
        out["scale"] = scale;
}

/** A node's local matrix, or the nearest TRS of one glTF cannot hold. */
void write_matrix(ExportContext& ctx, json& out, bool convert, const js::F32Array& local, const std::string& name) {
    std::array<float, 16> matrix{};
    std::array<double, 16> cells{};
    for (std::size_t cell = 0; cell < 16; ++cell)
        cells[cell] = static_cast<double>(matrix[cell] = local[cell]);
    const auto [t, q, s] = pinned_parent_mat4_decompose(matrix);
    const std::array<float, 16> recomposed = upstream::trs_matrix(upstream::TrsLanes64{
        .rotation = {}, .scaling = {s.x, s.y, s.z}, .position = {t.x, t.y, t.z},
        .has_rotation_quaternion = true, .rotation_quaternion = {q.x, q.y, q.z, q.w}});
    std::array<double, 16> round_trip{};
    std::copy(recomposed.begin(), recomposed.end(), round_trip.begin());
    if (nearly_equal(round_trip, cells)) {
        const auto written = convert ? convert_matrix(cells) : cells;
        if (!nearly_equal(written, {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1}, kOmitEpsilon))
            out["matrix"] = written;
        return;
    }
    ${warn("nodeShear", "name")};
    write_trs(out, convert, xyz(t), {q.x, q.y, q.z, q.w}, xyz(s));
}

std::optional<NodeKey> parent_of(const Engine& engine, NodeKey key) {
    if (key.is_mesh) {
        const MeshRecord& m = engine.meshes[key.index];
        if (m.transform_parent.value != invalid_handle &&
            m.transform_parent.value < engine.transform_nodes.size() &&
            !engine.transform_nodes[m.transform_parent.value].retired)
            return NodeKey{false, m.transform_parent.value};
        if (m.parent.value != invalid_handle && m.parent.value < engine.meshes.size() &&
            !engine.meshes[m.parent.value].retired)
            return NodeKey{true, m.parent.value};
        return std::nullopt;
    }
    const TransformNodeRecord& tn = engine.transform_nodes[key.index];
    if (tn.parent.value != invalid_handle && tn.parent.value < engine.transform_nodes.size() &&
        !engine.transform_nodes[tn.parent.value].retired)
        return NodeKey{false, tn.parent.value};
    return std::nullopt;
}
bool is_loader_root(const Engine& engine, NodeKey key) {
    if (key.is_mesh)
        return false;
    const TransformNodeRecord& tn = engine.transform_nodes[key.index];
    if (!tn.gltf_scaffolding_root || tn.local_matrix.has_value())
        return false;
    return nearly_equal(xyz(tn.position), std::array<double, 3>{}, kOmitEpsilon) &&
           nearly_equal(node_quaternion(tn), std::array<double, 4>{0.0, 0.0, 0.0, 1.0}, kOmitEpsilon) &&
           nearly_equal(xyz(tn.scaling), std::array<double, 3>{kRightHanded ? 1.0 : -1.0, 1.0, 1.0}, kOmitEpsilon);
}
bool is_identity_trs(const MeshRecord& mesh) {
    return nearly_equal(xyz(mesh.position), std::array<double, 3>{}, kOmitEpsilon) &&
           is_identity_rotation(node_quaternion(mesh)) &&
           nearly_equal(xyz(mesh.scaling), std::array<double, 3>{1.0, 1.0, 1.0}, kOmitEpsilon);
}

using ExtraChildrenMap = std::unordered_map<NodeKey, std::vector<NodeKey>, NodeKeyHash>;

std::vector<NodeKey> children_of(const Engine& engine, NodeKey key,
                                 const ExtraChildrenMap& extras) {
    std::vector<NodeKey> out;
    std::unordered_set<NodeKey, NodeKeyHash> seen;
    const auto push_child = [&](NodeKey child) {
        const auto p = parent_of(engine, child);
        if (p && *p == key && seen.insert(child).second)
            out.push_back(child);
    };
    if (key.is_mesh) {
        const MeshRecord& m = engine.meshes[key.index];
        for (const MeshHandle child : m.children) {
            if (child.value < engine.meshes.size() && !engine.meshes[child.value].retired)
                push_child(NodeKey{true, child.value});
        }
    } else {
        const TransformNodeRecord& tn = engine.transform_nodes[key.index];
        for (const TransformNodeChild& child : tn.children) {
            if (const auto* mh = std::get_if<MeshHandle>(&child)) {
                if (mh->value < engine.meshes.size() && !engine.meshes[mh->value].retired)
                    push_child(NodeKey{true, mh->value});
            } else if (const auto* th = std::get_if<TransformNodeHandle>(&child)) {
                if (th->value < engine.transform_nodes.size() &&
                    !engine.transform_nodes[th->value].retired)
                    push_child(NodeKey{false, th->value});
            }
        }
    }
    if (const auto it = extras.find(key); it != extras.end()) {
        for (const NodeKey child : it->second) {
            if (seen.insert(child).second)
                out.push_back(child);
        }
    }
    return out;
}
bool can_fold_mesh(const Engine& engine, NodeKey child, std::optional<NodeKey> first,
                   const ExtraChildrenMap& extras) {
    if (!child.is_mesh)
        return false;
    const MeshRecord& m = engine.meshes[child.index];
    if (!m.children.empty() || extras.contains(child) || !is_identity_trs(m))
        return false;
    if (!first)
        return true;
    const MeshRecord& fm = engine.meshes[first->index];
    const auto targets = [&](const MeshRecord& mesh) -> std::size_t {
        if (mesh.geometry >= engine.geometries.size() || !morph_targets_fit(engine.geometries[mesh.geometry]))
            return 0;
        return engine.geometries[mesh.geometry].morph_positions.size();
    };
    return targets(m) == targets(fm) && (targets(m) == 0 || m.morph_storage_weights == fm.morph_storage_weights);
}

/** The world a mesh composes under besides its exported nodes has no node to hold it. */
void refuse_unexported_placement(const MeshRecord& mesh) {
    if (mesh.provider_world || mesh.light_parent.value != invalid_handle)
        refuse_export("a mesh parented to a camera, a light or another non-node object (mesh \\"" + mesh.name + "\\")");
    if (mesh.parent_world || !upstream::outer_transform_is_identity(mesh))
        refuse_export("a loaded mesh whose node hierarchy the program does not keep (mesh \\"" + mesh.name + "\\")");
}

std::optional<std::size_t> export_node(ExportContext& ctx, NodeKey key, bool convert,
                                       const ExtraChildrenMap& extras) {
    if (ctx.node_index.contains(key))
        return std::nullopt;
    json out = json::object();
    const auto [node_name, node_extras] =
        key.is_mesh ? std::tie(ctx.engine.meshes[key.index].name, ctx.engine.meshes[key.index].gltf_extras_json)
                    : std::tie(ctx.engine.transform_nodes[key.index].name, ctx.engine.transform_nodes[key.index].gltf_extras_json);
    if (!node_name.empty())
        out["name"] = node_name;
    if (node_extras)
        out["extras"] = json::parse(*node_extras);
    const std::size_t index = ctx.nodes.size();
    ctx.nodes.push_back(json::object());
    ctx.node_index.emplace(key, index);
    ctx.node_convert.emplace(key, convert);

    const std::vector<NodeKey> children = children_of(ctx.engine, key, extras);
    std::vector<NodeKey> contributors;
    std::vector<NodeKey> rest;
    if (key.is_mesh) {
        contributors.push_back(key);
        rest = children;
    } else {
        for (const NodeKey child : children) {
            const std::optional<NodeKey> first =
                contributors.empty() ? std::nullopt : std::optional<NodeKey>(contributors.front());
            if (can_fold_mesh(ctx.engine, child, first, extras)) {
                contributors.push_back(child);
                ctx.node_index.emplace(child, index);
                ctx.node_convert.emplace(child, convert);
            } else {
                rest.push_back(child);
            }
        }
    }

    if (key.is_mesh) {
        const MeshRecord& m = ctx.engine.meshes[key.index];
        write_trs(out, convert, xyz(m.position), node_quaternion(m), xyz(m.scaling));
    } else {
        const TransformNodeRecord& tn = ctx.engine.transform_nodes[key.index];
        if (tn.local_matrix)
            write_matrix(ctx, out, convert, *tn.local_matrix, tn.name);
        else
            write_trs(out, convert, xyz(tn.position), node_quaternion(tn), xyz(tn.scaling));
    }

    json primitives = json::array();
    std::vector<double> weights;
    std::string mesh_name;
    json mesh_extras;
    for (const NodeKey contrib : contributors) {
        const MeshRecord& m = ctx.engine.meshes[contrib.index];
        refuse_unexported_placement(m);
        if (mesh_name.empty())
            mesh_name = m.name;
        // A mesh holding its node's extras got them from the node.
        if (mesh_extras.is_null() && m.gltf_extras_json && m.gltf_extras_json != node_extras)
            mesh_extras = json::parse(*m.gltf_extras_json);
        auto exported = export_primitive(ctx, m, convert);
        if (!exported)
            continue;
        if (const auto mat_idx = export_material(ctx, m.material, exported->uv_state)) {
            exported->primitive["material"] = *mat_idx;
            if (ctx.materials_using_uv0.contains(*mat_idx) &&
                !exported->primitive["attributes"].contains("TEXCOORD_0")) {
                exported->primitive["attributes"]["TEXCOORD_0"] =
                    zero_uv_accessor(ctx, exported->vertex_count);
            }
        }
        primitives.push_back(std::move(exported->primitive));
        if (weights.empty())
            weights = std::move(exported->weights);
    }
    if (!primitives.empty()) {
        json gltf_mesh = {{"primitives", std::move(primitives)}};
        if (!mesh_name.empty())
            gltf_mesh["name"] = mesh_name;
        if (!weights.empty())
            gltf_mesh["weights"] = weights;
        if (!mesh_extras.is_null())
            gltf_mesh["extras"] = std::move(mesh_extras);
        const auto [shared, added] = ctx.mesh_cache.try_emplace(gltf_mesh.dump(), ctx.meshes.size());
        if (added)
            ctx.meshes.push_back(std::move(gltf_mesh));
        out["mesh"] = shared->second;
    }

    json child_indices = json::array();
    for (const NodeKey child : rest) {
        if (const auto ci = export_node(ctx, child, convert, extras))
            child_indices.push_back(*ci);
    }
    if (!child_indices.empty())
        out["children"] = std::move(child_indices);

    ctx.nodes[index] = std::move(out);
    return index;
}

/** The scene node a light hangs under, none when it has no parent. */
std::optional<NodeKey> light_parent_of(const LightRecord& light) {
    if (const auto* mesh = std::get_if<MeshHandle>(&light.parent_node); mesh && mesh->value != invalid_handle)
        return NodeKey{true, mesh->value};
    if (const auto* node = std::get_if<TransformNodeHandle>(&light.parent_node); node && node->value != invalid_handle)
        return NodeKey{false, node->value};
    if (const auto* asset = std::get_if<AssetHandle>(&light.parent_node); asset && asset->value != invalid_handle)
        refuse_export("a light parented to a loaded asset");
    return std::nullopt;
}

// ${context.provenance("src/export-gltf/ext/export-ext-lights-punctual.ts", "buildLightBlock")}
json light_block(ExportContext& ctx, const LightRecord& light) {
    const std::string name;
    json block = {{"type", light.kind == LightKind::point ? "point" : light.kind == LightKind::spot ? "spot" : "directional"}};
    const Color3d& d = light.diffuse_color;
    const double peak = std::max({1.0, d.r, d.g, d.b});
    const std::array<double, 3> color = {std::max(d.r, 0.0) / peak, std::max(d.g, 0.0) / peak, std::max(d.b, 0.0) / peak};
    if (color != std::array<double, 3>{1.0, 1.0, 1.0})
        block["color"] = color;
    if (const double intensity = light.intensity * peak; intensity != 1.0)
        block["intensity"] = intensity;
    if (light.kind != LightKind::directional && std::isfinite(light.range) && light.range > 0.0f &&
        light.range != std::numeric_limits<float>::max())
        block["range"] = static_cast<double>(light.range);
    if (light.kind == LightKind::spot) {
        json spot = json::object();
        double outer = light.angle / 2.0;
        if (outer > ${Math.PI / 2}) {
            outer = ${Math.PI / 2};
            ${warn("wideSpot", "name")};
        } else if (!(outer >= ${minimumCone})) {
            outer = ${minimumCone};
            ${warn("emptySpot", "name")};
        }
        if (std::abs(outer - ${Math.PI / 4}) > 1e-9)
            spot["outerConeAngle"] = outer;
        block["spot"] = std::move(spot);
        if (light.exponent != 1.0f)
            ${warn("spotFalloff")};
    }
    return block;
}

// ${context.provenance("src/export-gltf/ext/export-ext-lights-punctual.ts", "exportLights")}
void export_lights(ExportContext& ctx, const std::vector<LightHandle>& lights) {
    constexpr const char* extension = "KHR_lights_punctual";
    json blocks = json::array();
    std::unordered_set<std::size_t> holders;
    for (const LightHandle handle : lights) {
        const LightRecord& light = handle_at(ctx.engine.lights, handle);
        if (light.kind == LightKind::hemispheric) {
            ${warn("hemisphericLight")};
            continue;
        }
        if (light.kind == LightKind::rect_area) {
            ${warn("unsupportedLight", '"rectArea"')};
            continue;
        }
        const std::size_t light_index = blocks.size();
        blocks.push_back(light_block(ctx, light));
        const bool directed = light.kind != LightKind::point;
        const std::array<double, 3> position = xyz(light.position);
        const std::array<double, 3> direction = xyz(light.direction);

        const auto parent = light_parent_of(light);
        if (const auto held = parent ? ctx.node_index.find(*parent) : ctx.node_index.end(); held != ctx.node_index.end()) {
            const std::size_t parent_index = held->second;
            const bool convert = ctx.node_convert.at(*parent);
            const std::array<double, 3> scale = xyz(light.scaling);
            const std::array<double, 3> aimed = {direction[0] * scale[0], direction[1] * scale[1], direction[2] * scale[2]};
            std::array<double, 4> q = node_quaternion(light);
            if (!holders.contains(parent_index) && nearly_equal(position, std::array<double, 3>{}, kOmitEpsilon) &&
                is_identity_rotation(q) && (!directed || nearly_equal(aimed, std::array<double, 3>{0.0, 0.0, -1.0}, kOmitEpsilon))) {
                ctx.attach_extension(ctx.nodes[parent_index], extension, {{"light", light_index}});
                holders.insert(parent_index);
                continue;
            }
            if (directed)
                q = multiply_quat(q, rotation_to_direction(aimed[0], aimed[1], aimed[2]));
            if (convert)
                q = convert_rotation(q[0], q[1], q[2], q[3]);
            json node = placed_node(normalize_quat(q[0], q[1], q[2], q[3]),
                                    {convert ? -position[0] : position[0], position[1], position[2]});
            ctx.attach_extension(node, extension, {{"light", light_index}});
            ctx.nodes[parent_index]["children"].push_back(ctx.nodes.size());
            ctx.nodes.push_back(std::move(node));
            continue;
        }

        const std::array<float, 16> w = upstream::light_world_matrix(light);
        const auto cell = [&](std::size_t at) { return static_cast<double>(w[at]); };
        constexpr double mirror = kRightHanded ? 1.0 : -1.0;
        std::array<double, 4> q = {0.0, 0.0, 0.0, 1.0};
        if (directed) {
            const auto axis = [&](std::size_t row) {
                return cell(row) * direction[0] + cell(4 + row) * direction[1] + cell(8 + row) * direction[2];
            };
            const double length = js::hypot_js({axis(0), axis(1), axis(2)});
            const double len = length == 0.0 ? 1.0 : length;
            q = rotation_to_direction(mirror * axis(0) / len, axis(1) / len, axis(2) / len);
        }
        json node = placed_node(q, {mirror * cell(12), cell(13), cell(14)});
        ctx.attach_extension(node, extension, {{"light", light_index}});
        ctx.scene_nodes.push_back(ctx.nodes.size());
        ctx.nodes.push_back(std::move(node));
    }
    if (!blocks.empty()) {
        ctx.extensions[extension] = {{"lights", std::move(blocks)}};
        ctx.use_extension(extension);
    }
}
${cameraSource}
void write_u32_le(std::vector<std::uint8_t>& out, std::uint32_t value) {
    out.push_back(static_cast<std::uint8_t>(value & 0xFFu));
    out.push_back(static_cast<std::uint8_t>((value >> 8u) & 0xFFu));
    out.push_back(static_cast<std::uint8_t>((value >> 16u) & 0xFFu));
    out.push_back(static_cast<std::uint8_t>((value >> 24u) & 0xFFu));
}

} // namespace

std::vector<std::uint8_t> export_scene_as_glb_bytes(Scene& scene) {
    if (!scene.engine)
        throw std::runtime_error("exportSceneAsGlb requires a live engine.");
    const Engine& engine = *scene.engine;
    ExportContext ctx(engine);
    for (const AnimationGroupHandle group : scene.animation_groups) {
        const AnimationGroupRecord& record = handle_at(engine.animation_groups, group);
        if (record.asset != invalid_handle)
            refuse_export("glTF animation groups (group \\"" + record.name + "\\")");
        ${warn("nonGltfAnimation", "record.name")};
    }

    // Collect roots & parent-only extras (export-nodes.ts#collectRoots).
    ExtraChildrenMap extras;
    std::vector<NodeKey> found;
    std::unordered_set<NodeKey, NodeKeyHash> seen_roots;
    std::unordered_set<NodeKey, NodeKeyHash> recorded_extras;

    const auto is_listed = [&](NodeKey parent, NodeKey child) -> bool {
        if (parent.is_mesh) {
            for (const MeshHandle mh : engine.meshes[parent.index].children)
                if (child.is_mesh && mh.value == child.index)
                    return true;
            return false;
        }
        for (const TransformNodeChild& ch : engine.transform_nodes[parent.index].children) {
            if (child.is_mesh) {
                if (const auto* mh = std::get_if<MeshHandle>(&ch); mh && mh->value == child.index)
                    return true;
            } else {
                if (const auto* th = std::get_if<TransformNodeHandle>(&ch);
                    th && th->value == child.index)
                    return true;
            }
        }
        return false;
    };

    const auto topmost = [&](NodeKey start) -> NodeKey {
        NodeKey node = start;
        std::unordered_set<NodeKey, NodeKeyHash> path;
        for (;;) {
            path.insert(node);
            const auto p = parent_of(engine, node);
            if (!p)
                return node;
            if (path.contains(*p)) {
                const std::string& name = node.is_mesh ? engine.meshes[node.index].name : engine.transform_nodes[node.index].name;
                ${warn("parentCycle", "name")};
                return node;
            }
            if (!recorded_extras.contains(node) && !is_listed(*p, node)) {
                recorded_extras.insert(node);
                extras[*p].push_back(node);
            }
            node = *p;
        }
    };
    const auto add_root = [&](NodeKey node) {
        const NodeKey root = topmost(node);
        if (seen_roots.insert(root).second)
            found.push_back(root);
    };

    for (const MeshHandle mh : scene.meshes) {
        if (mh.value < engine.meshes.size() && !engine.meshes[mh.value].retired)
            add_root(NodeKey{true, mh.value});
    }
    for (const LightHandle light : scene.lights) {
        if (const auto parent = light_parent_of(handle_at(engine.lights, light)))
            add_root(*parent);
    }

    struct RootEntry {
        NodeKey key;
        bool convert = false;
    };
    std::vector<RootEntry> roots;
    json asset = {{"version", "2.0"}, {"generator", ${JSON.stringify(generator)}}};
    for (const NodeKey node : found) {
        if (is_loader_root(engine, node)) {
            const auto& asset_extras = engine.transform_nodes[node.index].gltf_extras_json;
            if (asset_extras && !asset.contains("extras"))
                asset["extras"] = json::parse(*asset_extras);
            for (const NodeKey child : children_of(engine, node, extras))
                roots.push_back(RootEntry{child, false});
        } else {
            roots.push_back(RootEntry{node, !kRightHanded});
        }
    }

    for (const RootEntry& root : roots) {
        if (const auto idx = export_node(ctx, root.key, root.convert, extras))
            ctx.scene_nodes.push_back(*idx);
    }
    if (scene.camera.value != invalid_handle)
        ${options.cameras ? "export_camera(ctx, *scene.engine, handle_at(engine.cameras, scene.camera))" : 'refuse_export("a scene camera")'};
    export_lights(ctx, scene.lights);

    // Encode PNG images into BIN buffer views (export-images.ts#encodeImages).
    for (std::size_t i = 0; i < ctx.image_pixels.size(); ++i) {
        const auto& img = ctx.image_pixels[i];
        const pal::EncodedImage png =
            pal::encode_image(img.rgba, img.width, img.height, "image/png", std::nullopt);
        const std::size_t bv = ctx.buffers.add_buffer_view(png.bytes.data(), png.bytes.size());
        ctx.images[i]["bufferView"] = bv;
    }

    std::vector<std::uint8_t> bin = ctx.buffers.finalize();
    const std::size_t bin_bytes = bin.size();
    while ((bin.size() & 3u) != 0u)
        bin.push_back(0u);

    // Assemble glTF 2.0 JSON document (export-gltf.ts#assembleDocument).
    json doc = {{"asset", std::move(asset)}};
    if (!ctx.extensions_used.empty())
        doc["extensionsUsed"] = ctx.extensions_used;
    if (!ctx.scene_nodes.empty()) {
        doc["scene"] = 0;
        doc["scenes"] = json::array({json{{"nodes", ctx.scene_nodes}}});
    }
    const auto write_list = [&](const char* key, json& list) {
        if (!list.empty())
            doc[key] = std::move(list);
    };
    write_list("extensions", ctx.extensions);
    write_list("nodes", ctx.nodes);
    write_list("meshes", ctx.meshes);
    write_list("materials", ctx.materials);
    write_list("textures", ctx.textures);
    write_list("images", ctx.images);
    write_list("cameras", ctx.cameras);
    write_list("accessors", ctx.buffers.accessors);
    write_list("bufferViews", ctx.buffers.buffer_views);
    if (bin_bytes > 0)
        doc["buffers"] = json::array({json{{"byteLength", bin_bytes}}});

    std::string json_text = doc.dump();
    while ((json_text.size() & 3u) != 0u)
        json_text.push_back(' ');

    const std::uint32_t json_len = static_cast<std::uint32_t>(json_text.size());
    const std::uint32_t bin_len = static_cast<std::uint32_t>(bin.size());
    const std::uint32_t total_len = 12u + 8u + json_len + 8u + bin_len;

    std::vector<std::uint8_t> glb;
    glb.reserve(total_len);
    write_u32_le(glb, kGlbMagic);
    write_u32_le(glb, kGlbVersion);
    write_u32_le(glb, total_len);
    write_u32_le(glb, json_len);
    write_u32_le(glb, kChunkJson);
    glb.insert(glb.end(), json_text.begin(), json_text.end());
    write_u32_le(glb, bin_len);
    write_u32_le(glb, kChunkBin);
    glb.insert(glb.end(), bin.begin(), bin.end());
    return glb;
}

} // namespace bbl
`;
    return {
        modulePath: "src/export-gltf/export-gltf.ts",
        symbolName: "exportSceneAsGlb",
        header: "",
        source,
    };
}
