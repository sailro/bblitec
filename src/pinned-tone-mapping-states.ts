// Which `imageProcessing.toneMappingEnabled` states a program's scenes draw
// under, read off the pin's own writes.
//
// The state is a compile-time feature of a composed PBR shader, so every
// state a scene can reach is composed. The scene factory states the default
// and an environment loader either writes the state or leaves it alone.
import ts from "typescript";
import type { Feature } from "./compiler/types.js";
import type { LoweringContext } from "./lowering/context.js";

/** A reached state and what in the program reaches it. */
export interface ToneMappingState {
    readonly enabled: boolean;
    readonly reason: string;
}

const sceneFactory = {
    module: "src/scene/scene-core.ts",
    symbol: "createSceneContext",
};

const imageBasedLightExtension =
    "src/loader-gltf/gltf-ext-lights-image-based.ts";

/** The module holding each environment loader, by the feature reaching it. */
const environmentLoaders: readonly (readonly [Feature, string])[] = [
    ["environment:env", "src/loader-env/load-env.ts"],
    ["environment:hdr", "src/loader-hdr/load-hdr.ts"],
    ["environment:dds", "src/loader-env/load-dds-env.ts"],
    [
        "environment:procedural-sky",
        "src/loader-env/procedural-sky-environment.ts",
    ],
];

function booleanLiteral(
    context: LoweringContext,
    expression: ts.Expression,
): boolean {
    if (expression.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (expression.kind === ts.SyntaxKind.FalseKeyword) return false;
    return context.contractError(
        expression,
        "Expected a literal toneMappingEnabled state.",
    );
}

/** The `toneMappingEnabled` a scene is created with. */
function sceneDefault(context: LoweringContext): boolean {
    const { declaration } = context.functionDeclaration(
        sceneFactory.module,
        sceneFactory.symbol,
    );
    const [property, ...others] = context.findNodes(
        declaration,
        (node): node is ts.PropertyAssignment =>
            ts.isPropertyAssignment(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === "toneMappingEnabled",
    );
    if (!property || others.length > 0)
        return context.contractError(
            declaration,
            "Expected one toneMappingEnabled default.",
        );
    return booleanLiteral(context, property.initializer);
}

/** The state a loader module writes, or undefined when it writes none. */
function writtenState(
    context: LoweringContext,
    module: string,
): boolean | undefined {
    const file = context.sourceFile(module);
    const states = new Set(
        context
            .findNodes(
                file,
                (node): node is ts.BinaryExpression =>
                    ts.isBinaryExpression(node) &&
                    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                    context.propertyPath(node.left)?.at(-1) ===
                        "toneMappingEnabled",
            )
            .map((node) => booleanLiteral(context, node.right)),
    );
    if (states.size > 1)
        return context.contractError(
            file,
            "Expected one toneMappingEnabled state per environment loader.",
        );
    return [...states][0];
}

/** The states a program's scenes reach, each with every reason it is reached. */
export function reachedToneMappingStates(
    context: LoweringContext,
    program: {
        readonly features: readonly string[];
        /** An asset installs its own EXT_lights_image_based environment. */
        readonly imageBasedLight: boolean;
        /** A scene can draw without the environment the program loads. */
        readonly optionalEnvironment: boolean;
        /** Scene code assigns `toneMappingEnabled` at run time. */
        readonly mutable: boolean;
    },
): readonly ToneMappingState[] {
    const initial = sceneDefault(context);
    const word = (enabled: boolean): string => (enabled ? "on" : "off");
    const loaded = [
        ...environmentLoaders.filter(([feature]) =>
            program.features.includes(feature),
        ),
        ...(program.imageBasedLight
            ? [["EXT_lights_image_based", imageBasedLightExtension] as const]
            : []),
    ].map(([name, module]): ToneMappingState => {
        const written = writtenState(context, module);
        return written === undefined
            ? {
                  enabled: initial,
                  reason: `${name} leaves the scene default (${word(initial)})`,
              }
            : {
                  enabled: written,
                  reason: `${name} turns tone mapping ${word(written)} (${module})`,
              };
    });
    return [
        ...(loaded.length === 0 || program.optionalEnvironment
            ? [
                  {
                      enabled: initial,
                      reason: `a scene without an environment keeps the default (${word(initial)})`,
                  },
              ]
            : []),
        ...loaded,
        ...(program.mutable
            ? [false, true].map((enabled) => ({
                  enabled,
                  reason: "scene code assigns toneMappingEnabled at run time",
              }))
            : []),
    ];
}
