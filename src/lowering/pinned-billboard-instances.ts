import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    lowerPinnedBody,
    lowerPinnedStatements,
} from "./pinned-body-lowerer.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
    type PinnedNumericScope,
} from "./pinned-numeric-lowerer.js";

import {
    spriteFramesBinding,
    spritePropsBindings,
} from "./pinned-sprite-storage.js";

const modulePath = "src/sprite/billboard-sprite.ts";

/** Native record/view boundaries for the pin's complete instance writers. */
export function lowerBillboardInstances(context: LoweringContext): string {
    const scalar = (cpp: string): PinnedBinding => ({ cpp, type: "scalar" });
    const bindings = (): Map<string, PinnedBinding> =>
        new Map<string, PinnedBinding>([
            ["system", { cpp: "system", type: "opaque" }],
            ["system.atlas", { cpp: "atlas", type: "opaque" }],
            ["system.atlas.frames", spriteFramesBinding("atlas.frames")],
            [
                "system._instanceData",
                { cpp: "system.instance_data", type: "f32" },
            ],
            ["system._savedSize", { cpp: "system.saved_size", type: "f32" }],
            ["system._anchor", { cpp: "system.anchor", type: "f64-buffer" }],
            ["system.count", scalar("system.count")],
            ["system._capacity", scalar("system.capacity")],
        ]);
    const calls: PinnedNumericScope["calls"] = new Map([
        [
            "resolveSpriteFrame",
            (args) => `upstream::resolve_sprite_frame(${args.join(", ")})`,
        ],
        ["markDirty", (args) => `mark_billboard_dirty(${args[0]})`],
    ]);
    const lower = (
        name: string,
        inputs: Map<string, PinnedBinding>,
    ): string => {
        const { file, declaration } = context.functionDeclaration(
            modulePath,
            name,
        );
        return lowerPinnedBody(file, declaration.body!.statements, {
            bindings: inputs,
            calls,
        });
    };
    const writeBindings = bindings();
    for (const [name, binding] of spritePropsBindings("props", "billboard"))
        writeBindings.set(name, binding);
    writeBindings.set("slotIndex", scalar("index"));
    writeBindings.set("prev", {
        cpp: "(*prev)",
        type: "f32",
        absentCpp: "prev == nullptr",
        absentValue: "null",
    });
    const write = lower("writeInstance", writeBindings);
    const growthBindings = bindings();
    growthBindings.set("minCapacity", scalar("min_capacity"));
    const growth = context.functionDeclaration(modulePath, "growCapacity");
    const capacityStatements = growth.declaration.body!.statements;
    const allocation = capacityStatements.findIndex(
        (statement) =>
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(
                (entry) =>
                    entry.initializer && ts.isNewExpression(entry.initializer),
            ),
    );
    if (allocation < 0)
        context.contractError(
            growth.declaration,
            "Expected billboard buffer allocation.",
        );
    const growthLowerer = new PinnedNumericLowerer(growth.file, {
        bindings: growthBindings,
        calls,
        statement: (statement, lowerer, indent) => {
            if (
                ts.isExpressionStatement(statement) &&
                ts.isBinaryExpression(statement.expression) &&
                statement.expression.operatorToken.kind ===
                    ts.SyntaxKind.EqualsToken &&
                context.expressionMatchesShape(
                    statement.expression.left,
                    "system._capacity",
                )
            ) {
                return [
                    `${indent}system.capacity = gpu_u32(gpu_size(${lowerer.expression(statement.expression.right)}));`,
                ];
            }
            return undefined;
        },
    });
    const growPrefix = lowerPinnedStatements(
        growthLowerer,
        capacityStatements.slice(0, allocation),
    );
    const capacityValue = context.variableInitializer(
        growth.declaration,
        "capacity",
    ).parent;
    if (
        !ts.isVariableDeclaration(capacityValue) ||
        !ts.isIdentifier(capacityValue.name)
    )
        context.contractError(
            capacityValue,
            "Expected the billboard capacity local.",
        );
    const checkedCapacity = growthLowerer.expression(capacityValue.name);
    const grow = `${growPrefix}
    (void)gpu_u32(gpu_size(${checkedCapacity}));
${lowerPinnedStatements(growthLowerer, capacityStatements.slice(allocation))}`;
    const frameBindings = bindings();
    frameBindings.set("index", scalar("index"));
    frameBindings.set("frame", scalar("frame"));
    const frame = lower("setBillboardSpriteFrameIndex", frameBindings);
    return `// ${context.provenance(modulePath, "writeInstance, growCapacity, setBillboardSpriteFrameIndex")}
static void resize_billboard_storage(BillboardSystemRecord& system, double value) {
    const std::uint32_t capacity = gpu_u32(gpu_size(value));
    const std::size_t instance_stride = system.instance_floats_per_sprite;
    constexpr std::size_t anchor_stride = upstream::billboard_anchor_floats_per_sprite;
    constexpr std::size_t saved_stride = upstream::billboard_saved_size_floats_per_sprite;
    if (capacity > system.instance_data.max_size() / instance_stride ||
        capacity > system.anchor.max_size() / anchor_stride ||
        capacity > system.saved_size.max_size() / saved_stride) {
        throw std::length_error("Billboard capacity exceeds native storage.");
    }
    system.instance_data.resize(static_cast<std::size_t>(capacity) * instance_stride);
    system.anchor.resize(static_cast<std::size_t>(capacity) * anchor_stride);
    system.saved_size.resize(static_cast<std::size_t>(capacity) * saved_stride);
    system.capacity = capacity;
}
// \`markDirty\`: the native upload compares the version stamp and keeps no range.
static void mark_billboard_dirty(BillboardSystemRecord& system) { system.instance_version += 1u; }
static void grow_billboard_capacity(BillboardSystemRecord& system, double min_capacity) {
${grow}
}
static void write_billboard_instance(BillboardSystemRecord& system, const SpriteAtlasRecord& atlas,
    std::uint32_t index, const BillboardSpriteProps& props, bool is_add) {
    const auto previous = is_add ? std::span<const float>{}
        : std::span<const float>(system.instance_data)
              .subspan(static_cast<std::size_t>(index) * system.instance_floats_per_sprite, system.instance_floats_per_sprite);
    const auto* const prev = is_add ? nullptr : &previous;
${write}
}
static void set_billboard_instance_frame(BillboardSystemRecord& system, const SpriteAtlasRecord& atlas,
    std::uint32_t index, double frame) {
${frame}
}
`;
}
