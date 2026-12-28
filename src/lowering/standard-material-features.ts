/**
 * What a Standard draw derives from its material record, lowered from the
 * pin: the feature word (`_computeStandardMaterialFeatures`, with each
 * registered extension's `_detect` and `_meshFeatures`), the shared UV
 * transform's orientation and the material block's texture level.
 *
 * What this module owns is the correspondence between the pinned material's
 * properties and the record (`standardFeatureRecordSources`); every condition
 * and every bit is the pin's. A property with no record source refuses.
 */
import ts from "typescript";
import { snakeCase } from "../cpp-literals.js";
import { pinnedPluginPresenceBit } from "../pinned-material-plugins.js";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    lowerPinnedFunction,
    type PinnedFunctionParameter,
} from "./pinned-function-lowerer.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";
import { jsBitwiseCall, jsToUint32Call } from "./pinned-operators.js";
import {
    emissiveRenderTextureSource,
    standardFeatureRecordSources,
} from "./standard-material-record-sources.js";

const FLAGS_MODULE = "src/material/standard/standard-flags.ts";
const PIPELINE_MODULE = "src/material/standard/standard-pipeline.ts";
const RENDERABLE_MODULE = "src/material/standard/standard-renderable.ts";

/** The record sources that are numbers; every other one is a truth test. */
const numericSources: ReadonlySet<string> = new Set([
    "diffuseCoordIndex",
    "specularCoordIndex",
    "ambientCoordIndex",
    "lightmapCoordIndex",
    "alpha",
]);

/**
 * How a property is read: a texture is an object the pin tests for presence
 * and names again (`const tex = mat._lightmapTexture`).
 */
function propertyBinding(property: string, source: string): PinnedBinding {
    if (numericSources.has(property)) return { cpp: source, type: "scalar" };
    if (property.endsWith("Texture"))
        return { cpp: "material", type: "opaque", absentCpp: `!(${source})` };
    return { cpp: source, type: "bool" };
}

/** The pinned material's properties, read through a parameter named `name`. */
function materialBindings(name: string): Map<string, PinnedBinding> {
    return new Map<string, PinnedBinding>([
        ["Math.PI", { cpp: "std::numbers::pi", type: "scalar" }],
        [name, { cpp: "material", type: "opaque" }],
        ...Object.entries(standardFeatureRecordSources).map(
            ([property, source]): [string, PinnedBinding] => [
                `${name}.${property}`,
                propertyBinding(property, source),
            ],
        ),
        [
            `${name}._lightmapTexture.uAng`,
            {
                cpp: "material.lightmap_texture.uv_transform.u_ang",
                type: "scalar",
            },
        ],
    ]);
}

const materialParameter: PinnedFunctionParameter = {
    pinned: "material",
    kind: "record",
    annotation: "StandardMaterialProps",
    cpp: "material",
    cppType: "MaterialRecord",
    binding: { cpp: "material", type: "opaque" },
};

/** A registered Standard extension and the hook its feature bits come from. */
export interface StandardFeatureExtension {
    /** The extension's source module. */
    readonly module: string;
    readonly name: string;
    readonly hook: "_detect" | "_meshFeatures";
}

const hookFunction = ({ name, hook }: StandardFeatureExtension): string =>
    snakeCase(`${name}${hook}`);

/** One extension's hook, as a function of the material record. */
function lowerFeatureHook(
    context: LoweringContext,
    extension: StandardFeatureExtension,
): string {
    const { module, name, hook } = extension;
    const { file, declaration } = context.methodDeclaration(
        module,
        `${name}.${hook}`,
    );
    // `_meshFeatures` takes the mesh's word first. It is left unbound: the
    // material's own word is derived without a mesh, so a hook reading it
    // refuses.
    const parameter = declaration.parameters[hook === "_detect" ? 0 : 1];
    const body = declaration.body;
    if (!parameter || !ts.isIdentifier(parameter.name) || !body)
        return context.contractError(
            declaration,
            `Expected pinned ${name}.${hook} to name its material and have a body.`,
        );
    const scope = {
        bindings: materialBindings(parameter.name.text),
        calls: new Map(),
        expression(node: ts.Expression): string | undefined {
            // Of the two sources the emissive setter takes, only a render
            // target carries `_sampleType`: `rtt.ts` stamps it and
            // `loadTexture2D` leaves it unset.
            if (
                context.expressionMatchesShape(
                    node,
                    `${parameter.name.getText(file)}._emissiveTexture._sampleType === "depth"`,
                )
            )
                return emissiveRenderTextureSource;
            // The parallax extension's height getter, lowered beside its
            // uniform block (`parallax-occlusion.ts`).
            if (
                context.expressionMatchesShape(
                    node,
                    `_getStandardParallaxHeightTexture(${parameter.name.getText(file)})`,
                )
            )
                return "(standard_parallax_height_texture(material) != nullptr)";
            return undefined;
        },
    };
    let statements: string;
    if (ts.isBlock(body)) {
        statements = lowerPinnedBody(file, body.statements, {
            ...scope,
            returnValue: (expression, lowerer) =>
                expression
                    ? lowerer.expression(expression)
                    : context.contractError(
                          declaration,
                          `Expected pinned ${name}.${hook} to return its bits.`,
                      ),
        });
    } else {
        const lowerer = new PinnedNumericLowerer(file, scope);
        statements = `    return ${lowerer.expression(body)};`;
    }
    return `// ${context.provenance(module, `${name}.${hook}`)}
inline double ${hookFunction(extension)}(const MaterialRecord& material) {
${statements}
}`;
}

/**
 * `standard_material_features(material)`: the word a Standard draw keys its
 * variant by. `_computeStandardMaterialFeatures` loops over the registered
 * extensions' `_detect`; the renderable adds each `_meshFeatures`
 * (`rebuildSingle`), and the plugin bridge the presence bit it bakes into
 * the cached word. All are an OR, so their order does not matter.
 */
export function lowerStandardMaterialFeatures(
    context: LoweringContext,
    extensions: readonly StandardFeatureExtension[],
    plugins: boolean,
): string {
    const detecting = extensions.filter(({ hook }) => hook === "_detect");
    const contributions = [
        ...extensions
            .filter(({ hook }) => hook === "_meshFeatures")
            .map((extension) => `${hookFunction(extension)}(material)`),
        ...(plugins
            ? [
                  `(material.plugin_signature_index != 0 ? ${pinnedPluginPresenceBit(context)}.0 : 0.0)`,
              ]
            : []),
    ];
    let detect = "";
    const derivation = lowerPinnedFunction(
        context,
        FLAGS_MODULE,
        "_computeStandardMaterialFeatures",
        [materialParameter],
        {
            cppName: "standard_material_features",
            inline: true,
            memberBindings: materialBindings("material"),
            calls: new Map([
                ["extension._detect", ([material]) => `${detect}(${material})`],
            ]),
            statement(statement, lowerer, indent) {
                if (!ts.isForOfStatement(statement)) return undefined;
                context.assertStatementShapes(
                    statement,
                    [statement],
                    `for (const extension of _getStdExts().values()) {
                        if (extension._detect) {
                            features |= extension._detect(material);
                        }
                    }`,
                    "Standard extension detection",
                );
                const [store] = context.findNodes(
                    statement,
                    ts.isExpressionStatement,
                );
                return detecting.flatMap((extension) => {
                    detect = hookFunction(extension);
                    return lowerer.statement(store!, indent);
                });
            },
            returns: {
                type: "std::uint32_t",
                value: (lowerer, expression) =>
                    expression
                        ? jsToUint32Call(
                              contributions.reduce(
                                  (word, bits) =>
                                      jsBitwiseCall(
                                          ts.SyntaxKind.BarToken,
                                          word,
                                          bits,
                                      )!,
                                  lowerer.expression(expression),
                              ),
                          )
                        : context.contractError(
                              context.sourceFile(FLAGS_MODULE),
                              "Expected the Standard feature word.",
                          ),
            },
        },
    );
    return [
        ...extensions.map((extension) => lowerFeatureHook(context, extension)),
        derivation,
    ].join("\n\n");
}

/**
 * `standard_uv_inverted`: `isStandardUvInverted`. The property it reads is
 * the texture OBJECT's `invertY`, which `loadTexture2D` results never carry:
 * their `invertY` option only drives the flipped upload copy. The record
 * models it as `uv_invert_y`; `invert_y` is the upload flip.
 */
export function lowerStandardUvInverted(context: LoweringContext): string {
    const slots = {
        diffuseTexture: "base_color_texture",
        _opacityTexture: "opacity_texture",
        _bumpTexture: "bump_texture",
    };
    return lowerPinnedFunction(
        context,
        PIPELINE_MODULE,
        "isStandardUvInverted",
        [
            {
                pinned: "features",
                kind: "number",
                cpp: "features",
            },
            materialParameter,
        ],
        {
            cppName: "standard_uv_inverted",
            inline: true,
            memberBindings: new Map([
                ...materialBindings("material"),
                ...Object.entries(slots).map(
                    ([property, slot]): [string, PinnedBinding] => [
                        `material.${property}.invertY`,
                        { cpp: `material.${slot}.uv_invert_y`, type: "bool" },
                    ],
                ),
            ]),
            returns: {
                type: "bool",
                value: (lowerer, expression) =>
                    expression
                        ? lowerer.truthTest(expression)
                        : context.contractError(
                              context.sourceFile(PIPELINE_MODULE),
                              "Expected the UV orientation.",
                          ),
            },
        },
    );
}

/**
 * `standard_texture_level`: the renderable's `textureLevel`, which the
 * composed fragments read beside a diffuse sample alone. The geometry view
 * tests the diffuse bit instead, which agrees wherever the lane is read.
 */
export function lowerStandardTextureLevel(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        RENDERABLE_MODULE,
        "buildStandardMeshRenderables",
    );
    const level = context.variableInitializer(declaration, "textureLevel");
    const lowerer = new PinnedNumericLowerer(file, {
        bindings: new Map([["features", { cpp: "features", type: "scalar" }]]),
        calls: new Map(),
    });
    return `// ${context.provenance(RENDERABLE_MODULE, "buildStandardMeshRenderables", "textureLevel")}
inline double standard_texture_level(double features) {
    return ${lowerer.expression(level)};
}`;
}
