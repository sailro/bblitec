import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import type { PinnedBinding } from "./pinned-numeric-lowerer.js";

/** The statements a scene operation runs for an AssetContainer. */
function containerArm(
    context: LoweringContext,
    module: string,
    name: string,
): { file: ts.SourceFile; statements: readonly ts.Statement[] } {
    const { file, declaration } = context.functionDeclaration(module, name);
    const branch = declaration.body?.statements.find(
        (statement) =>
            ts.isIfStatement(statement) &&
            context.expressionMatchesShape(
                statement.expression,
                '"entities" in entity',
            ),
    );
    if (
        !branch ||
        !ts.isIfStatement(branch) ||
        !ts.isBlock(branch.thenStatement)
    )
        context.contractError(
            declaration,
            `Expected ${name}'s source AssetContainer arm.`,
        );
    return { file, statements: branch.thenStatement.statements };
}

/** Requires a loop giving each entity of a container to its own operation. */
function assertEntityTraversal(
    context: LoweringContext,
    statement: ts.ForOfStatement,
    call: string,
): void {
    if (
        !ts.isVariableDeclarationList(statement.initializer) ||
        statement.initializer.declarations.length !== 1
    )
        context.contractError(
            statement,
            "Expected one container entity binding.",
        );
    const entity = statement.initializer.declarations[0]!;
    if (
        !ts.isIdentifier(entity.name) ||
        entity.name.text !== "e" ||
        entity.initializer
    )
        context.contractError(
            entity,
            "Unrepresented container entity binding.",
        );
    const calls = ts.isBlock(statement.statement)
        ? statement.statement.statements
        : [statement.statement];
    if (calls.length !== 1 || !ts.isExpressionStatement(calls[0]!))
        context.contractError(
            statement,
            "Unrepresented container entity traversal.",
        );
    context.assertExpressionShape(
        calls[0].expression,
        call,
        "Container entity traversal",
    );
}

/** The void return a container arm may end with. */
function voidReturn(
    context: LoweringContext,
): (expression: ts.Expression | undefined) => string {
    return (expression) => {
        if (expression)
            context.contractError(
                expression,
                "Expected a void container operation.",
            );
        return "";
    };
}

/** Container field order and guards come from addToScene; records supply native storage. */
export function lowerAssetSceneAttachment(context: LoweringContext): string {
    const module = "src/scene/scene-core.ts";
    const { file, statements } = containerArm(context, module, "addToScene");
    const bindings = new Map<string, PinnedBinding>([
        ["entity", { cpp: "record", type: "opaque" }],
        [
            "result.clearColor",
            {
                cpp: "record.clear_color",
                type: "opaque",
                absentCpp: "!record.has_clear_color",
            },
        ],
        ["ctx.clearColor", { cpp: "scene.clear_color", type: "opaque" }],
        [
            "result.camera",
            {
                cpp: "record.camera",
                type: "opaque",
                absentCpp: "!record.has_camera",
            },
        ],
        [
            "ctx.camera",
            {
                cpp: "scene.camera",
                type: "opaque",
                absentCpp: "scene.camera.value == invalid_handle",
            },
        ],
        [
            "result.animationGroups",
            { cpp: "record.animation_groups", type: "opaque" },
        ],
        [
            "result.animationGroups?.length",
            { cpp: "record.animation_groups.size()", type: "scalar" },
        ],
        [
            "result._beforeRenderHook",
            { cpp: "record.before_render_hook", type: "opaque" },
        ],
        ["hook", { cpp: "hook", type: "opaque" }],
    ]);
    const body = lowerPinnedBody(
        file,
        statements,
        {
            bindings,
            calls: new Map(),
            returnValue: voidReturn(context),
            statement(statement, lowerer, indent) {
                if (
                    ts.isForOfStatement(statement) &&
                    context.expressionMatchesShape(
                        statement.expression,
                        "result.entities",
                    )
                ) {
                    // The glTF root/light walks already execute during packaging.
                    assertEntityTraversal(
                        context,
                        statement,
                        "addToScene(scene, e)",
                    );
                    return [`${indent}add_entities();`];
                }
                if (
                    ts.isVariableStatement(statement) &&
                    statement.declarationList.declarations.length === 1
                ) {
                    const variable = statement.declarationList.declarations[0]!;
                    if (
                        !ts.isIdentifier(variable.name) ||
                        !variable.initializer
                    )
                        return undefined;
                    const name = variable.name.text;
                    if (name === "engine") {
                        context.assertExpressionShape(
                            variable.initializer,
                            "ctx.surface.engine",
                            "Container animation engine",
                        );
                        return [];
                    }
                    if (name === "groups") {
                        context.assertExpressionShape(
                            variable.initializer,
                            "result.animationGroups",
                            "Container animation groups",
                        );
                        lowerer.bindPorts(
                            [[name, { cpp: "groups", type: "opaque" }]],
                            statement,
                        );
                        return [
                            `${indent}const auto& groups = record.animation_groups;`,
                        ];
                    }
                    if (name === "hook") {
                        // The per-asset playback adapter still owns ticking (LW-1/L12).
                        // Refuse source changes inside that boundary until its per-group
                        // controller is lowered; surrounding publication/order is live.
                        context.assertExpressionShape(
                            variable.initializer,
                            "(deltaMs: number): void => { for (const g of groups) { tickAnimation(g, deltaMs, engine); } }",
                            "Unrepresented change to the asset animation tick adapter",
                        );
                        return [
                            `${indent}js::Callback<void(double)> hook = [tick = record.animation_tick](double delta_ms) { if (tick) tick(delta_ms); };`,
                        ];
                    }
                }
                if (!ts.isExpressionStatement(statement)) return undefined;
                const expression = context.unwrapExpression(
                    statement.expression,
                );
                if (!ts.isCallExpression(expression)) return undefined;
                if (
                    context.expressionMatchesShape(
                        expression,
                        '_notifySceneChange(ctx, entity, "added")',
                    )
                ) {
                    // onSceneChange is not admitted, so no subscriber can be installed.
                    return [];
                }
                if (
                    context.expressionMatchesShape(
                        expression.expression,
                        "ctx.animationGroups.push",
                    )
                ) {
                    const spread = expression.arguments[0];
                    if (
                        expression.arguments.length !== 1 ||
                        !spread ||
                        !ts.isSpreadElement(spread)
                    )
                        context.contractError(
                            expression,
                            "Expected a container animation-group spread.",
                        );
                    const groups = lowerer.expression(spread.expression);
                    return [
                        `${indent}scene.animation_groups.insert(scene.animation_groups.end(), ${groups}.begin(), ${groups}.end());`,
                    ];
                }
                if (
                    context.expressionMatchesShape(
                        expression.expression,
                        "ctx._beforeRender.push",
                    )
                ) {
                    if (expression.arguments.length !== 1)
                        context.contractError(
                            expression,
                            "Expected one before-render hook.",
                        );
                    return [
                        `${indent}scene.before_render.push_back(${lowerer.expression(expression.arguments[0]!)});`,
                    ];
                }
                if (
                    context.expressionMatchesShape(
                        expression.expression,
                        "result._sceneSetup",
                    )
                ) {
                    context.assertExpressionShape(
                        expression,
                        "result._sceneSetup?.(ctx, result)",
                        "Container scene setup call",
                    );
                    return [
                        `${indent}if (record.scene_setup) record.scene_setup(scene);`,
                    ];
                }
                return undefined;
            },
        },
        "    ",
    );
    return `// ${context.provenance(module, "addToScene")}\nvoid attach_container(Scene& scene, AssetRecord& record, const std::function<void()>& add_entities) {\n${body}\n}`;
}

/** What `removeFromScene` undoes for a container, over the record `attach_container` attached. */
export function lowerAssetSceneDetachment(context: LoweringContext): string {
    const module = "src/scene/scene-remove.ts";
    const { file, statements } = containerArm(
        context,
        module,
        "removeFromScene",
    );
    context.assertStatementShapes(
        context.functionDeclaration(module, "spliceOut").declaration,
        context.functionDeclaration(module, "spliceOut").declaration.body!
            .statements,
        "const i = arr.indexOf(item); if (i >= 0) { arr.splice(i, 1); }",
        "First-occurrence list removal",
    );
    const bindings = new Map<string, PinnedBinding>([
        [
            "container.camera",
            {
                cpp: "record.camera",
                type: "opaque",
                absentCpp: "!record.has_camera",
            },
        ],
        ["scene.camera", { cpp: "scene.camera", type: "opaque" }],
        [
            "container.animationGroups",
            { cpp: "record.animation_groups", type: "opaque" },
        ],
        [
            "groups?.length",
            {
                cpp: "static_cast<double>(groups.size())",
                type: "scalar",
            },
        ],
        ["scene._z", { cpp: "scene.state->disposed", type: "bool" }],
    ]);
    // A scene's list by the pin's name, and whether it holds functions, found by identity.
    const lists = new Map([
        [
            "scene.animationGroups",
            { cpp: "animation_groups", functions: false },
        ],
        ["scene._beforeRender", { cpp: "before_render", functions: true }],
        ["scene._disposables", { cpp: "disposables", functions: true }],
    ]);
    /** A local's initializer, checked, and its native storage. */
    const locals = new Map<
        string,
        { shape: string; cpp: string; binding: PinnedBinding }
    >([
        [
            "groups",
            {
                shape: "container.animationGroups",
                cpp: "const auto& groups = record.animation_groups;",
                binding: { cpp: "groups", type: "opaque" },
            },
        ],
        [
            "hook",
            {
                shape: "container._beforeRenderHook",
                cpp: "const js::Callback<void(double)> hook = record.before_render_hook;",
                binding: { cpp: "hook", type: "opaque", absentCpp: "!hook" },
            },
        ],
        [
            "cleanups",
            {
                shape: "container._sceneCleanups",
                cpp: "auto& cleanups = record.scene_cleanups;",
                binding: {
                    cpp: "cleanups",
                    type: "opaque",
                    absentCpp: "cleanups.empty()",
                },
            },
        ],
        [
            "cleanup",
            {
                shape: "cleanups.get(scene)",
                cpp: "const auto found = cleanups.find(scene.state);\nconst js::Callback<void()> cleanup = found == cleanups.end() ? js::Callback<void()>{} : found->second;",
                binding: {
                    cpp: "cleanup",
                    type: "opaque",
                    absentCpp: "!cleanup",
                },
            },
        ],
    ]);
    const body = lowerPinnedBody(
        file,
        statements,
        {
            bindings,
            calls: new Map(),
            returnValue: voidReturn(context),
            statement(statement, lowerer, indent) {
                if (
                    ts.isForOfStatement(statement) &&
                    context.expressionMatchesShape(
                        statement.expression,
                        "container.entities",
                    )
                ) {
                    assertEntityTraversal(
                        context,
                        statement,
                        "removeFromScene(scene, e)",
                    );
                    return [`${indent}remove_entities();`];
                }
                if (
                    ts.isForOfStatement(statement) &&
                    context.expressionMatchesShape(
                        statement.expression,
                        "groups",
                    ) &&
                    ts.isVariableDeclarationList(statement.initializer)
                ) {
                    const group = statement.initializer.declarations[0]!;
                    if (!ts.isIdentifier(group.name)) return undefined;
                    const name = group.name.text;
                    lowerer.bindPorts(
                        [[name, { cpp: name, type: "opaque" }]],
                        statement,
                    );
                    return [
                        `${indent}for (const AnimationGroupHandle ${name} : groups) {`,
                        ...lowerer.statements(
                            ts.isBlock(statement.statement)
                                ? statement.statement.statements
                                : [statement.statement],
                            `${indent}    `,
                        ),
                        `${indent}}`,
                    ];
                }
                if (
                    ts.isVariableStatement(statement) &&
                    statement.declarationList.declarations.length === 1
                ) {
                    const variable = statement.declarationList.declarations[0]!;
                    if (
                        !ts.isIdentifier(variable.name) ||
                        !variable.initializer
                    )
                        return undefined;
                    const name = variable.name.text;
                    if (name === "container") {
                        context.assertExpressionShape(
                            variable.initializer,
                            "entity",
                            "Removed container",
                        );
                        return [];
                    }
                    const local = locals.get(name);
                    if (!local) return undefined;
                    context.assertExpressionShape(
                        variable.initializer,
                        local.shape,
                        `Removed container ${name}`,
                    );
                    lowerer.bindPorts([[name, local.binding]], statement);
                    return local.cpp
                        .split("\n")
                        .map((line) => `${indent}${line}`);
                }
                if (!ts.isExpressionStatement(statement)) return undefined;
                const is = (shape: string): boolean =>
                    context.expressionMatchesShape(statement.expression, shape);
                // onSceneChange is not admitted, so no subscriber can be installed.
                if (is('_notifySceneChange(scene, entity, "removed")'))
                    return [];
                if (is("scene.camera = null"))
                    return [`${indent}scene.camera = {};`];
                if (is("container._beforeRenderHook = undefined"))
                    return [`${indent}record.before_render_hook = {};`];
                if (is("cleanups.delete(scene)"))
                    return [`${indent}cleanups.erase(found);`];
                if (is("cleanup()")) return [`${indent}cleanup();`];
                const call = context.unwrapExpression(statement.expression);
                if (
                    !ts.isCallExpression(call) ||
                    !context.expressionMatchesShape(
                        call.expression,
                        "spliceOut",
                    ) ||
                    call.arguments.length !== 2
                )
                    return undefined;
                const list = lists.get(call.arguments[0]!.getText(file));
                if (!list)
                    context.contractError(
                        call,
                        "Unrepresented list of a removed container's scene.",
                    );
                const item = lowerer.expression(call.arguments[1]!);
                return [
                    `${indent}if (const auto at = std::ranges::find(scene.${list.cpp}, ${item}${list.functions ? ".identity(), [](const auto& each) { return each.identity(); }" : ""}); at != scene.${list.cpp}.end())`,
                    `${indent}    scene.${list.cpp}.erase(at${list.cpp === "before_render" ? ", std::next(at)" : ""});`,
                ];
            },
        },
        "    ",
    );
    return `// ${context.provenance(module, "removeFromScene, spliceOut")}
void detach_container(Scene& scene, AssetRecord& record, const std::function<void()>& remove_entities) {
${body}
}
void remove_from_scene(Scene& scene, AssetHandle asset) {
    require_scene_engine(scene);
    AssetRecord& record = asset_record(*scene.engine, asset.value);
    detach_container(scene, record, [&] {
        for (const SceneNodeHandle& entity : loaded_entities(*scene.engine, asset)) {
            if (const auto* light = std::get_if<LightHandle>(&entity)) remove_from_scene(scene, *light);
            else remove_from_scene(scene, entity);
        }
    });
}
`;
}
