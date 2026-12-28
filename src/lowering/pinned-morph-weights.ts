import ts from "typescript";
import type { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import { pinnedHeader } from "./pinned-header.js";

const modulePath = "src/morph/create-morph-targets.ts";
const symbolName = "setMorphTargetWeights";

/**
 * The pinned weight update, written over a mesh record. Morph attachment,
 * `setMorphTargetWeights` and both glTF loaders publish their weights here.
 */
export function pinnedMorphWeightsHeader(context: LoweringContext): string {
    const { file, declaration } = context.functionDeclaration(
        modulePath,
        symbolName,
    );
    const statements = declaration.body!.statements;
    const update = statements.slice(1, -1);
    // The record's lifetime and the renderer's upload take the place of the
    // disposed check and the queue write.
    context.assertStatementShapes(
        declaration,
        [statements[0]!, statements.at(-1)!],
        `if (morphTargets._disposed) { ThrowLiteError(758); }
        engine._device.queue.writeBuffer(morphTargets.weightsBuffer, MORPH_WEIGHTS_HEADER_BYTES, morphTargets.weights);`,
        "Morph weight update boundary",
    );
    const body = lowerPinnedBody(file, update, {
        bindings: new Map([
            ["morphTargets.count", { cpp: "target_count", type: "scalar" }],
            ["morphTargets.weights", { cpp: "stored", type: "f32" }],
            ["weights", { cpp: "weights", type: "f32" }],
        ]),
        calls: new Map(),
        // The loop stays inside the weights, whose elements are never absent.
        expression: (node, lowerer) =>
            ts.isBinaryExpression(node) &&
            context.expressionMatchesShape(node, "weights[i] ?? 0")
                ? lowerer.expression(node.left)
                : undefined,
        methods: new Map([
            [
                "fill",
                (receiver, args) =>
                    `std::fill(${receiver}.begin(), ${receiver}.end(), static_cast<float>(${args.join(", ")}))`,
            ],
        ]),
    });
    return pinnedHeader(
        [
            "<bblite/runtime.hpp>",
            "",
            "<algorithm>",
            "<cstddef>",
            "<utility>",
            "<vector>",
        ],
        `
// ${context.provenance(modulePath, symbolName)}
inline std::vector<float> morph_target_weights(double target_count, const std::vector<float>& weights) {
    std::vector<float> stored(static_cast<std::size_t>(target_count));
${body}
    return stored;
}

/** Gives a record the weights of its targets. */
inline void store_morph_target_weights(MeshRecord& record, std::size_t target_count, const std::vector<float>& weights) {
    std::vector<float> stored = morph_target_weights(static_cast<double>(target_count), weights);
    if (record.morph_storage_weights == stored) return;
    record.morph_storage_weights = std::move(stored);
    ++record.morph_weights_version;
}
`,
    );
}
