/**
 * What `createPropertyAnimationClip`, `createPropertyAnimationGroup` and the
 * weight fades of `animation-weight-fade.ts` decide, lowered from their
 * bodies over the native clip, group and manager records. The compiler
 * resolves the options and the tracks a scene writes before they reach here.
 */
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    type PinnedBinding,
    PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";
import { answered, bound, lowerPinnedArms } from "./pinned-statement-arms.js";

const PROPERTY_MODULE = "src/animation/property-animation.ts";
const FADE_MODULE = "src/animation/animation-weight-fade.ts";
const WEIGHT_MODULE = "src/animation/animation-weight.ts";

const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
const flag = (cpp: string): PinnedBinding => ({ cpp, type: "bool" });

/** The values of an object literal that has exactly the members `names`. */
function literalValues(
    context: LoweringContext,
    literal: ts.Node | undefined,
    site: ts.Node,
    names: readonly string[],
    lowerer: { expression(node: ts.Expression): string },
): string[] {
    if (!literal || !ts.isObjectLiteralExpression(literal))
        return context.contractError(site, "Expected an object literal.");
    if (literal.properties.length !== names.length)
        context.contractError(literal, `Expected ${names.join(", ")}.`);
    return names.map((name) =>
        lowerer.expression(context.propertyInitializer(literal, name)),
    );
}

/** `setAnimationWeight`'s range check, for each native group kind's setter. */
export function lowerSetAnimationWeight(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        WEIGHT_MODULE,
        "setAnimationWeight",
    );
    return `// ${context.provenance(WEIGHT_MODULE, "setAnimationWeight")}
void store_animation_weight(double& group_weight, double weight) {
${lowerPinnedBody(file, declaration.body!.statements, {
    bindings: new Map([
        ["group.weight", scalar("group_weight")],
        ["weight", scalar("weight")],
    ]),
    calls: new Map(),
})}
}
`;
}

/** `splice(index, 1)` over a manager's fades. */
export const removeFade =
    (context: LoweringContext, site: ts.Node) =>
    (receiver: string, args: readonly string[]): string =>
        args.length === 2 && args[1] === "1.0"
            ? `${receiver}.erase(${receiver}.begin() + static_cast<std::ptrdiff_t>(${args[0]}))`
            : context.contractError(site, "Expected a fade removed alone.");

/**
 * `runManagerWeightFades` and `installWeightFadeHook`. The record's
 * `pre_update` is the manager's `_preUpdate`, and its
 * `prior_weight_fade_pre_update` and `weight_fades` hold what the pin's weak
 * maps name by manager; a list with no fade updates none, as an absent one.
 */
export function lowerWeightFadeHook(context: LoweringContext): string {
    const run = context.functionDeclaration(
        FADE_MODULE,
        "runManagerWeightFades",
    ).declaration;
    const install = context.functionDeclaration(
        FADE_MODULE,
        "installWeightFadeHook",
    ).declaration;
    return `// ${context.provenance(FADE_MODULE, "runManagerWeightFades")}
void run_manager_weight_fades(Engine& engine, PropertyAnimationManagerRecord& manager, double delta_ms) {
${lowerPinnedArms(context, run, run.body!.statements, {
    bindings: [["deltaMs", scalar("delta_ms")]],
    calls: [
        [
            "updateFades",
            ([, delta]) =>
                `update_animation_weight_fades(engine, manager, ${delta})`,
        ],
    ],
    settled: { fades: true },
    arms: [
        answered(
            "priorPreUpdateByManager?.get(manager)?.(manager, deltaMs);",
            "if (manager.prior_weight_fade_pre_update) manager.prior_weight_fade_pre_update(engine, manager, delta_ms);",
        ),
        bound("const fades = fadesByManager?.get(manager);", [
            ["fades", { cpp: "manager.weight_fades", type: "opaque" }],
        ]),
    ],
})}
}

// ${context.provenance(FADE_MODULE, "installWeightFadeHook")}
void install_weight_fade_hook(PropertyAnimationManagerRecord& manager) {
${lowerPinnedArms(context, install, install.body!.statements, {
    bindings: [
        [
            "manager._preUpdate",
            {
                cpp: "manager.pre_update",
                type: "opaque",
                absentCpp: "!manager.pre_update",
            },
        ],
        [
            "runManagerWeightFades",
            { cpp: "&run_manager_weight_fades", type: "opaque" },
        ],
    ],
    expressions: {
        "manager._preUpdate === runManagerWeightFades":
            "manager.pre_update == &run_manager_weight_fades",
    },
    arms: [
        answered(
            "(priorPreUpdateByManager ??= new WeakMap()).set(manager, manager._preUpdate);",
            "manager.prior_weight_fade_pre_update = manager.pre_update;",
        ),
    ],
})}
}
`;
}

/** `fadeAnimationWeight` and `crossFadeAnimationGroups`. */
export function lowerWeightFades(context: LoweringContext): {
    schedule: string;
    crossFade: string;
} {
    const validate = context.functionDeclaration(FADE_MODULE, "validateWeight");
    const fade = context.functionDeclaration(
        FADE_MODULE,
        "fadeAnimationWeight",
    );
    const cross = context.functionDeclaration(
        FADE_MODULE,
        "crossFadeAnimationGroups",
    );
    const calls = new Map([
        [
            "validateWeight",
            ([weight]: readonly string[]) => `validate_fade_weight(${weight})`,
        ],
    ]);
    const callShapes = new Map([["validateWeight", "scalar" as const]]);
    const isCall = (
        statement: ts.Statement,
        callee: string,
    ): ts.CallExpression | undefined =>
        ts.isExpressionStatement(statement) &&
        ts.isCallExpression(statement.expression) &&
        context.expressionMatchesShape(statement.expression.expression, callee)
            ? statement.expression
            : undefined;

    const fades = "owner.weight_fades";
    const scheduleBody = lowerPinnedBody(
        fade.file,
        fade.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ["options.to", scalar("to_weight")],
                [
                    "options.from",
                    {
                        ...scalar("*from_weight"),
                        absentCpp: "!from_weight",
                    },
                ],
                ["options.durationMs", scalar("duration_ms")],
                [
                    "group.weight",
                    scalar(
                        "animation_weight_fade_target_weight(engine, group)",
                    ),
                ],
                ["group", { cpp: "group", type: "opaque" }],
                ["fades", { cpp: fades, type: "opaque" }],
                [
                    "fades.length",
                    scalar(`static_cast<double>(${fades}.size())`),
                ],
            ]),
            calls,
            callShapes,
            methods: new Map([
                ["splice", removeFade(context, fade.declaration)],
            ]),
            expression(node, lowerer) {
                if (
                    !context.expressionMatchesShape(
                        node,
                        "fades[i].group === group",
                    )
                )
                    return undefined;
                const index = context.findNodes(
                    node,
                    ts.isElementAccessExpression,
                )[0]!.argumentExpression;
                return `same_animation_weight_fade_target(${fades}[static_cast<std::size_t>(${lowerer.expression(index)})].target, group)`;
            },
            statement(statement, lowerer, indent) {
                if (ts.isVariableStatement(statement)) {
                    const [local] = statement.declarationList.declarations;
                    return local &&
                        local.initializer &&
                        context.expressionMatchesShape(
                            local.initializer,
                            "getFades(manager)",
                        )
                        ? []
                        : undefined;
                }
                const push = isCall(statement, "fades.push");
                if (push) {
                    const values = literalValues(
                        context,
                        push.arguments[0],
                        push,
                        ["group", "from", "to", "durationMs", "elapsedMs"],
                        lowerer,
                    );
                    return [
                        `${indent}${fades}.push_back(PropertyAnimationWeightFade{${values.join(", ")}});`,
                    ];
                }
                if (isCall(statement, "installWeightFadeHook"))
                    return [`${indent}install_weight_fade_hook(owner);`];
                return undefined;
            },
        },
    );
    const crossBody = lowerPinnedBody(
        cross.file,
        cross.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ["options.durationMs", scalar("duration_ms")],
                ["options.toWeight", scalar("to_weight")],
            ]),
            calls,
            callShapes,
            statement(statement, lowerer, indent) {
                const call = isCall(statement, "fadeAnimationWeight");
                if (!call) return undefined;
                const group = call.arguments[1]!;
                const native = context.expressionMatchesShape(
                    group,
                    "fromGroup",
                )
                    ? "from_group"
                    : context.expressionMatchesShape(group, "toGroup")
                      ? "to_group"
                      : context.contractError(group, "Expected a faded group.");
                const values = literalValues(
                    context,
                    call.arguments[2],
                    call,
                    ["to", "durationMs"],
                    lowerer,
                );
                return [
                    `${indent}fade_animation_weight(engine, manager, ${native}, ${values.join(", ")});`,
                ];
            },
        },
    );
    const validateBody = lowerPinnedBody(
        validate.file,
        validate.declaration.body!.statements,
        {
            bindings: new Map([["weight", scalar("weight")]]),
            calls: new Map(),
            returnValue: (expression, lowerer) =>
                lowerer.expression(expression!),
        },
    );
    return {
        schedule: `// ${context.provenance(FADE_MODULE, "validateWeight")}
double validate_fade_weight(double weight) {
${validateBody}
}

// ${context.provenance(FADE_MODULE, "fadeAnimationWeight")}
void fade_animation_weight(
    Engine& engine,
    const PropertyAnimationManager& manager,
    const AnimationWeightFadeTarget& group,
    double to_weight,
    double duration_ms,
    std::optional<double> from_weight = {}) {
    PropertyAnimationManagerRecord& owner = bind_manager_engine(manager, engine);
${scheduleBody}
}
`,
        crossFade: `
// ${context.provenance(FADE_MODULE, "crossFadeAnimationGroups")}
void cross_fade_animation_groups(
    PropertyAnimationManager manager,
    Engine& engine,
    AnimationWeightFadeTarget from_group,
    AnimationWeightFadeTarget to_group,
    double duration_ms,
    double to_weight) {
${crossBody}
}
`,
    };
}

/**
 * `createPropertyAnimationClip`: its track count, each track's key count and
 * frame rate (`createSampler`), and the longest track as its duration.
 */
export function lowerPropertyClip(context: LoweringContext): string {
    const clip = context.functionDeclaration(
        PROPERTY_MODULE,
        "createPropertyAnimationClip",
    );
    const sampler = context.functionDeclaration(
        PROPERTY_MODULE,
        "createSampler",
    );
    const [guard, , duration] = clip.declaration.body!.statements;
    const map = context.unwrapExpression(
        context.variableInitializer(clip.declaration, "builtTracks"),
    );
    const visit = ts.isCallExpression(map) ? map.arguments[0] : undefined;
    if (!visit || !ts.isArrowFunction(visit) || !ts.isBlock(visit.body))
        return context.contractError(
            clip.declaration,
            "Expected one body per track.",
        );
    const body = (
        file: ts.SourceFile,
        statements: readonly ts.Statement[],
        indent: string,
    ): string =>
        lowerPinnedBody(
            file,
            statements,
            {
                bindings: new Map<string, PinnedBinding>([
                    [
                        "tracks.length",
                        scalar("static_cast<double>(clip.tracks.size())"),
                    ],
                    ["duration", scalar("clip.duration")],
                    [
                        "track.keys.length",
                        scalar("static_cast<double>(track.keys.size())"),
                    ],
                    ["frameRate", scalar("clip.frame_rate")],
                    ["track.path", { cpp: "track.path", type: "opaque" }],
                ]),
                calls: new Map(),
                expression(node) {
                    // The last Float32Array input time, read as a number.
                    return context.expressionMatchesShape(
                        node,
                        "sampler.input[sampler.input.length - 1] ?? 0",
                    )
                        ? "static_cast<double>(track.keys.back().time)"
                        : undefined;
                },
            },
            indent,
        );
    context.assertStatementShapes(
        clip.declaration,
        [duration!],
        "let duration = 0;",
        "property clip duration",
    );
    return `// ${context.provenance(PROPERTY_MODULE, "createPropertyAnimationClip")}
PropertyAnimationClip create_property_animation_clip(
    std::string name,
    std::vector<PropertyAnimationTrack> tracks,
    double frame_rate) {
    PropertyAnimationClip clip{std::move(name), std::move(tracks), 0.0, frame_rate};
${body(clip.file, [guard!], "    ")}
    for (const PropertyAnimationTrack& track : clip.tracks) {
${body(sampler.file, sampler.declaration.body!.statements.slice(0, 2), "        ")}
${body(clip.file, visit.body.statements.slice(2, 4), "        ")}
    }
    return clip;
}
`;
}

/** The native field of each member a created group starts with. */
const GROUP_FIELDS = [
    ["isPlaying", "playing"],
    ["currentTime", "current_time"],
    ["speedRatio", "speed_ratio"],
    ["loopAnimation", "loop"],
    ["weight", "weight"],
    ["_stopped", "stopped"],
] as const;

/**
 * `createPropertyAnimationGroup` from its range check on: the fields a group
 * starts with, its options, and its play and registration, in the pin's
 * order. `group` is the native record and `options` the resolved range.
 */
export function lowerPropertyGroup(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        PROPERTY_MODULE,
        "createPropertyAnimationGroup",
    );
    const pointer = context.functionDeclaration(
        PROPERTY_MODULE,
        "createPointerAnimationGroup",
    );
    const initial = context.objectInitializer(pointer.declaration, "group");
    const statements = declaration.body!.statements;
    const first = statements.findIndex(ts.isIfStatement);
    const bindings = new Map<string, PinnedBinding>([
        ["fromTime", scalar("options.from_time")],
        ["toTime", scalar("options.to_time")],
        ["options.loop", flag("options.loop")],
        ["options.speedRatio", scalar("options.speed_ratio")],
        ["group.loopAnimation", flag("group->loop")],
        ["group.speedRatio", scalar("group->speed_ratio")],
    ]);
    const starting = new PinnedNumericLowerer(pointer.file, {
        bindings,
        calls: new Map(),
    });
    return lowerPinnedBody(file, statements.slice(first), {
        bindings,
        calls: new Map(),
        statement(statement, _lowerer, indent) {
            if (ts.isVariableStatement(statement)) {
                context.assertExpressionShape(
                    context.variableInitializer([statement], "group"),
                    "createPointerAnimationGroup(clip.name, clip.duration, clip.frameRate, runtimeTracks, fromTime, toTime, options)",
                    "property group construction",
                );
                return GROUP_FIELDS.map(
                    ([name, native]) =>
                        `${indent}group->${native} = ${starting.expression(context.propertyInitializer(initial, name))};`,
                );
            }
            if (ts.isReturnStatement(statement))
                return [`${indent}return group;`];
            if (!ts.isExpressionStatement(statement)) return undefined;
            const matches = (shape: string): boolean =>
                context.expressionMatchesShape(statement.expression, shape);
            // The native mixer reads the group's own targets, clip and range.
            if (
                matches(
                    "group._propertyMixer = [runtimeTracks, fromTime, toTime, clip.duration]",
                )
            )
                return [];
            if (matches("playAnimation(group)"))
                return [`${indent}property_playAnimation(*group);`];
            if (matches("addAnimationGroup(manager, group)"))
                return [
                    `${indent}add_property_animation_group(engine, manager, group);`,
                ];
            return undefined;
        },
    });
}
