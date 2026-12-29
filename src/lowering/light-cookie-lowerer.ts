/**
 * `light-cookie.ts`, translated from its own bodies: the capacities, the
 * rectangle packer, the per-light range table and the validation
 * `enableLightCookie` and each frame's `update` run. The texture array, its
 * copies and the uniform buffer are the PAL's (`pal_gpu_light_cookie.hpp`
 * and each backend's `scene_light_cookie` unit).
 */
import ts from "typescript";
import { stringLiteral } from "../cpp-literals.js";
import { jsNamedError } from "../compiler/js-cpp-spelling.js";
import { recordAt } from "../compiler/record-access.js";
import { sameSource } from "../compiler/syntax.js";
import { lightKinds, nativeLightKind } from "../compiler/types.js";
import {
    soleDeclaration,
    type LoweredSource,
    type LoweringContext,
} from "./context.js";
import { pinnedErrorCode, pinnedErrorMessage } from "./pinned-error.js";
import {
    lowerPinnedFunction,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";
import { jsToUint32Call } from "./pinned-operators.js";
import type {
    PinnedBinding,
    PinnedNumericLowerer,
    PinnedRecordShape,
} from "./pinned-numeric-lowerer.js";

const modulePath = "src/light/light-cookie.ts";
const wgslModule = "src/light/light-cookie-wgsl.ts";

/** The pin's capacities, by the native constant each one is. */
const CAPACITIES = [
    ["LIGHT_COOKIE_MAX", "light_cookie_max"],
    ["LIGHT_COOKIE_MAX_LIGHTS", "light_cookie_max_lights"],
    ["LIGHT_COOKIE_RESOLUTION", "light_cookie_resolution"],
    ["LIGHT_COOKIE_FLOATS", "light_cookie_floats"],
    ["LIGHT_COOKIE_UBO_BYTES", "light_cookie_ubo_bytes"],
] as const;

/** A three-number member, as the lanes the pinned bodies index. */
const LANES = "std::array<double, 3>";
const lanes = (name: string): PinnedFunctionParameter => ({
    pinned: name,
    cpp: name,
    kind: "numberList",
    annotation: "readonly number[]",
    cppType: LANES,
});

const lanesOf = (member: string): PinnedBinding => ({
    cpp: `light_cookie_lanes(cookie.${member})`,
    type: "f64-buffer",
});

function packWriter(context: LoweringContext): string {
    return lowerPinnedFunction(
        context,
        modulePath,
        "_packLightCookie",
        [
            {
                pinned: "out",
                cpp: "out",
                kind: "f32Buffer",
                cppType: "std::span<float>",
            },
            { pinned: "offset", cpp: "offset", kind: "number" },
            lanes("position"),
            lanes("right"),
            lanes("up"),
            lanes("color"),
            { pinned: "layer", cpp: "layer", kind: "number" },
        ],
        {
            cppName: "pack_light_cookie",
            returns: "void",
            inline: true,
            memberBindings: new Map<string, PinnedBinding>([
                [
                    "LIGHT_COOKIE_RESOLUTION",
                    {
                        cpp: "static_cast<double>(light_cookie_resolution)",
                        type: "scalar",
                    },
                ],
            ]),
        },
    );
}

/** The generic entry of the pin's sort: `light` is all it reads. */
const ENTRY: PinnedRecordShape = {
    cpp: "Entry",
    members: [
        {
            name: "light",
            read: (owner) =>
                new Map<string, PinnedBinding>([
                    [
                        "",
                        {
                            cpp: `static_cast<double>(${owner}.light)`,
                            type: "scalar",
                        },
                    ],
                ]),
            store: (value) => value,
        },
    ],
};

function rangeWriter(context: LoweringContext): string {
    const statement = (
        node: ts.Statement,
        lowerer: PinnedNumericLowerer,
        indent: string,
    ): readonly string[] | undefined => {
        if (!ts.isExpressionStatement(node)) return undefined;
        if (sameSource(node.expression, "sorted.length = active.length"))
            return [`${indent}sorted.resize(active.size());`];
        const store = node.expression;
        if (
            !ts.isBinaryExpression(store) ||
            !ts.isElementAccessExpression(context.unwrapExpression(store.left))
        )
            return undefined;
        const place = context.unwrapExpression(
            store.left,
        ) as ts.ElementAccessExpression;
        const cell = (array: string): string =>
            `${array}[static_cast<std::size_t>(${lowerer.expression(place.argumentExpression)})]`;
        // The element an entry list stores is the caller's own native record.
        if (sameSource(store, "sorted[range & 65535] = entry"))
            return [`${indent}${cell("sorted")} = entry;`];
        // A compound store narrows its result to the element, as a plain one does.
        if (sameSource(store, "ranges[entry.light]! += 1 << 16"))
            return [
                `${indent}${cell("ranges")} = ${jsToUint32Call(`${lowerer.expression(place)} + ${lowerer.expression(store.right)}`)};`,
            ];
        return undefined;
    };
    return lowerPinnedFunction(
        context,
        modulePath,
        "_sortLightCookies",
        [
            {
                pinned: "active",
                cpp: "active",
                kind: "record",
                annotation: "readonly T[]",
                cppType: "std::vector<Entry>",
                binding: { cpp: "active", type: "record-list", record: ENTRY },
            },
            {
                pinned: "ranges",
                cpp: "ranges",
                kind: "u32Buffer",
                cppType: "std::span<std::uint32_t>",
            },
            {
                pinned: "sorted",
                cpp: "sorted",
                kind: "record",
                annotation: "T[]",
                cppType: "std::vector<Entry>",
                mutableRecord: true,
                binding: { cpp: "sorted", type: "record-list", record: ENTRY },
            },
        ],
        {
            cppName: "sort_light_cookies",
            templateParameters: ["typename Entry"],
            returns: {
                type: "std::vector<Entry>&",
                value: (_lowerer, expression) =>
                    expression && sameSource(expression, "sorted")
                        ? "sorted"
                        : context.contractError(
                              expression ??
                                  context.functionDeclaration(
                                      modulePath,
                                      "_sortLightCookies",
                                  ).declaration,
                              "Expected pinned _sortLightCookies to return its sorted list.",
                          ),
            },
            methods: new Map([
                [
                    "fill",
                    (receiver, args) =>
                        `std::fill(${receiver}.begin(), ${receiver}.end(), static_cast<std::uint32_t>(${args[0]!}))`,
                ],
            ]),
            statement,
        },
    );
}

function vectorCheck(context: LoweringContext): string {
    return lowerPinnedFunction(
        context,
        modulePath,
        "vector",
        [lanes("value"), { pinned: "name", cpp: "name", kind: "string" }],
        {
            cppName: "validate_light_cookie_vector",
            returns: "void",
            inline: true,
        },
    );
}

function unitCoordinate(context: LoweringContext): string {
    return lowerPinnedFunction(
        context,
        modulePath,
        "isUnitCoordinate",
        [{ pinned: "value", cpp: "value", kind: "number" }],
        {
            cppName: "is_unit_coordinate",
            returns: "bool",
            inline: true,
        },
    );
}

/**
 * `_validateLightCookie`. Its texture test and its boolean one read the
 * dynamic object the pin is handed: a native cookie's `gamma_space` is a
 * `bool`, and its texture is a stored one (`light_cookie_color_texture`).
 */
function cookieCheck(context: LoweringContext): string {
    const textureTest =
        '!texture || texture.dimension !== "2d" || texture.depthOrArrayLayers !== 1 || cookie.texture._sampleType === "depth"';
    return lowerPinnedFunction(
        context,
        modulePath,
        "_validateLightCookie",
        [
            {
                pinned: "cookie",
                cpp: "cookie",
                kind: "record",
                annotation: "LightCookie",
                cppType: "LightCookieRecord",
                binding: { cpp: "cookie", type: "opaque" },
            },
        ],
        {
            cppName: "validate_light_cookie",
            returns: "void",
            inline: true,
            memberBindings: new Map<string, PinnedBinding>([
                ...["position", "right", "up", "color"].map(
                    (member): [string, PinnedBinding] => [
                        `cookie.${member}`,
                        lanesOf(member),
                    ],
                ),
                [
                    "cookie.uvRect",
                    { cpp: "cookie.uv_rect", type: "f64-buffer" },
                ],
                [
                    "cookie.gammaSpace",
                    { cpp: "cookie.gamma_space", type: "bool" },
                ],
            ]),
            calls: new Map([
                [
                    "vector",
                    (args: readonly string[]) =>
                        `validate_light_cookie_vector(${args.join(", ")})`,
                ],
                [
                    "isUnitCoordinate",
                    (args: readonly string[]) =>
                        `is_unit_coordinate(${args.join(", ")})`,
                ],
            ]),
            statement: (node, lowerer, indent) => {
                if (
                    sameSource(
                        soleDeclaration(node)?.initializer,
                        "cookie.texture?.texture",
                    )
                )
                    return [];
                if (
                    ts.isIfStatement(node) &&
                    sameSource(node.expression, textureTest)
                )
                    return [
                        `${indent}if (!light_cookie_color_texture(cookie.texture)) {`,
                        ...lowerer.statement(
                            node.thenStatement,
                            `${indent}    `,
                        ),
                        `${indent}}`,
                    ];
                return undefined;
            },
        },
    );
}

/** The one `if (test)` of a pinned function. */
function pinnedGuard(
    context: LoweringContext,
    declaration: ts.FunctionDeclaration,
    test: string,
): ts.IfStatement {
    const guards = context.findNodes(
        declaration,
        (node): node is ts.IfStatement =>
            ts.isIfStatement(node) && sameSource(node.expression, test),
    );
    return guards.length === 1
        ? guards[0]!
        : context.contractError(
              declaration,
              `Expected one pinned '${test}' guard.`,
          );
}

/** The C++ throw of the pinned error a guard raises. */
function pinnedRefusal(
    context: LoweringContext,
    declaration: ts.FunctionDeclaration,
    test: string,
): string {
    const { thenStatement } = pinnedGuard(context, declaration, test);
    const message = pinnedErrorMessage(
        context,
        pinnedErrorCode(context, thenStatement),
    );
    return `throw std::runtime_error(${stringLiteral(message)});`;
}

/** The one `throw new <named error>(message)` a pinned node makes. */
function pinnedNamedThrow(context: LoweringContext, owner: ts.Node): string {
    const [statement, ...others] = context.findNodes(
        owner,
        ts.isThrowStatement,
    );
    const error =
        statement && others.length === 0
            ? context.unwrapExpression(statement.expression)
            : undefined;
    if (
        !error ||
        !ts.isNewExpression(error) ||
        !ts.isIdentifier(error.expression) ||
        !["RangeError", "TypeError"].includes(error.expression.text) ||
        error.arguments?.length !== 1
    )
        return context.contractError(
            owner,
            "Expected one pinned RangeError or TypeError with a message.",
        );
    const message = context.stringValue(
        error.arguments[0]!,
        owner.getSourceFile(),
    );
    return `throw ${jsNamedError(stringLiteral(error.expression.text), stringLiteral(message))};`;
}

/**
 * `enableLightCookie` around the lowered checks: the refusals the pin makes
 * before it creates the scene's state, in its order, with its messages.
 */
function enableCookie(
    context: LoweringContext,
    floatingOrigin: boolean,
): string {
    const { declaration } = context.functionDeclaration(
        modulePath,
        "enableLightCookie",
    );
    const lightError = context.functionDeclaration(
        modulePath,
        "_validateLightCookieLight",
    ).declaration;
    context.assertFunctionBodyShape(
        lightError,
        '{ if (!light || !LIGHT_TYPES.includes(light.lightType)) { throw new TypeError("Light cookies support directional, point and spot lights."); } }',
        "Light cookie owner check",
    );
    const file = context.sourceFile(modulePath);
    const lightTypes = context.variableInitializer(file, "LIGHT_TYPES");
    const otherKind = context
        .stringArrayValue(lightTypes, file)
        .map((name) => {
            const kind =
                lightKinds.find((candidate) => candidate === name) ??
                context.contractError(
                    lightTypes,
                    `Pinned LIGHT_TYPES names '${name}', which is no light kind of this port.`,
                );
            return `kind != LightKind::${nativeLightKind(kind)}`;
        })
        .join(" && ");
    const capacity = pinnedGuard(
        context,
        declaration,
        "(state?.cookies.length ?? 0) >= LIGHT_COOKIE_MAX",
    );
    const refusal = (test: string): string =>
        pinnedRefusal(context, declaration, test);
    return `// ${context.provenance(modulePath, "enableLightCookie")}
LightCookieHandle enable_light_cookie(Engine& engine, Scene& scene, LightHandle light,
                                      LightCookieOptions options) {
    const LightKind kind = ${recordAt("engine.lights", "light")}.kind;
    if (${otherKind})
        ${pinnedNamedThrow(context, lightError)}
    if (!scene.state->light_cookies_enabled) {
        if (scene.state->source_built)
            ${refusal("scene._built")}
${floatingOrigin ? `        ${refusal("(scene.surface.engine as EngineContext).useFloatingOrigin")}\n` : ""}    }
    if (std::find(scene.lights.begin(), scene.lights.end(), light) == scene.lights.end())
        ${refusal("!scene.lights.includes(light)")}
    if (scene.state->light_cookies.size() >= upstream::light_cookie_max)
        ${pinnedNamedThrow(context, capacity)}
    const LightCookieRecord cookie{std::move(options), light};
    upstream::validate_light_cookie(cookie);
    std::array<float, upstream::light_cookie_floats> packed{};
    upstream::pack_light_cookie(packed, 0.0, upstream::light_cookie_lanes(cookie.position),
                                upstream::light_cookie_lanes(cookie.right),
                                upstream::light_cookie_lanes(cookie.up),
                                upstream::light_cookie_lanes(cookie.color), 0.0);
    engine.light_cookies.push_back(cookie);
    const LightCookieHandle handle{static_cast<std::uint32_t>(engine.light_cookies.size() - 1)};
    scene.state->light_cookies_enabled = true;
    scene.state->light_cookies.push_back(handle);
    ++scene.state->light_cookie_structure;
    return handle;
}`;
}

/** The generated header and unit of a scene that reaches light cookies. */
export function lowerLightCookies(
    context: LoweringContext,
    floatingOrigin: boolean,
): LoweredSource {
    const header = pinnedHeader(
        [
            "<bblite/runtime.hpp>",
            "",
            "<algorithm>",
            "<array>",
            "<cmath>",
            "<cstdint>",
            "<span>",
            "<string>",
            "<variant>",
            "<vector>",
        ],
        `// ${context.provenance(wgslModule, "LIGHT_COOKIE_UBO_BYTES")}
${CAPACITIES.map(
    ([pinned, cpp]) =>
        `inline constexpr std::size_t ${cpp} = ${context.pinnedNumber(wgslModule, pinned)};`,
).join("\n")}

inline ${LANES} light_cookie_lanes(const Vec3d& value) { return {value.x, value.y, value.z}; }

${packWriter(context)}

${rangeWriter(context)}

${vectorCheck(context)}

${unitCoordinate(context)}

/** Whether a stored texture is one of the 2D colour kinds a cookie may sample. */
inline bool light_cookie_color_texture(const StoredTexture& texture) {
    if (const auto* render = std::get_if<RenderTexture>(&texture))
        return render->source != nullptr &&
               render->source->reference.source == RenderTextureSource::render_target;
    return std::holds_alternative<FileTexture>(texture) ||
           std::holds_alternative<PixelsTexture>(texture) ||
           std::holds_alternative<SolidTexture>(texture);
}

${cookieCheck(context)}
`,
    );
    return {
        modulePath,
        symbolName: "enableLightCookie",
        header,
        source: `#include <bblite/upstream/light_cookie.hpp>

#include <bblite/js_error.hpp>

#include <stdexcept>
#include <utility>

namespace bbl {

${enableCookie(context, floatingOrigin)}

${disableCookie(context)}

} // namespace bbl
`,
    };
}

/** `disableLightCookie`: the cookie leaves the scene's list, or the pin's refusal. */
function disableCookie(context: LoweringContext): string {
    const { declaration } = context.functionDeclaration(
        modulePath,
        "disableLightCookie",
    );
    return `// ${context.provenance(modulePath, "disableLightCookie")}
void disable_light_cookie(Scene& scene, LightCookieHandle cookie) {
    auto& cookies = scene.state->light_cookies;
    const auto listed = std::find(cookies.begin(), cookies.end(), cookie);
    if (listed == cookies.end())
        ${pinnedRefusal(context, declaration, "index < 0")}
    cookies.erase(listed);
    ++scene.state->light_cookie_structure;
}`;
}
