import ts from "typescript";
import { lowerPinnedBody } from "../lowering/pinned-body-lowerer.js";
import type { PinnedBinding } from "../lowering/pinned-numeric-lowerer.js";
import { contractError } from "../lowering/context.js";
import { pinnedMember } from "../pinned-program.js";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { argumentAt } from "./syntax.js";
import { namedMember } from "./symbols.js";

/**
 * The parameters (mesh, matrices, count) of an application's thin-instance
 * matrix upload helper: a pool's `GPUQueue.writeBuffer` of the whole
 * Float32Array byte range, falling back to the pin's dirty range
 * (`_version`, `_dirtyMin`, `_dirtyMax`) where the GPU buffer does not
 * exist yet; undefined for another function. Both pipelines lower its
 * calls (`lowerThinInstanceUploadBody`).
 */
export function thinInstanceUploadParameters(
    checker: ts.TypeChecker,
    declaration: ts.FunctionDeclaration,
): readonly [string, string, string] | undefined {
    if (!declaration.body || declaration.parameters.length !== 3)
        return undefined;
    const names = declaration.parameters.map(({ name }) => name);
    if (!names.every(ts.isIdentifier)) return undefined;
    const [meshParameter, bufferParameter, countParameter] = names.map(
        (name) => name.text,
    ) as [string, string, string];
    let thinInstancesRead = false;
    let directUpload = false;
    const dirtyFields = new Set<string>();
    forEachAnalysisNode(declaration.body, (node) => {
        if (
            ts.isPropertyAccessExpression(node) &&
            node.name.text === "thinInstances" &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === meshParameter
        )
            thinInstancesRead = true;
        if (
            ts.isCallExpression(node) &&
            namedMember(checker, node.expression)?.name === "writeBuffer" &&
            node.arguments.length === 5
        ) {
            const source = argumentAt(node, 2);
            const offset = argumentAt(node, 3);
            const size = argumentAt(node, 4);
            directUpload =
                ts.isPropertyAccessExpression(source) &&
                source.name.text === "buffer" &&
                ts.isIdentifier(source.expression) &&
                source.expression.text === bufferParameter &&
                ts.isPropertyAccessExpression(offset) &&
                offset.name.text === "byteOffset" &&
                ts.isIdentifier(offset.expression) &&
                offset.expression.text === bufferParameter &&
                ts.isBinaryExpression(size) &&
                size.operatorToken.kind === ts.SyntaxKind.AsteriskToken &&
                ts.isIdentifier(size.left) &&
                size.left.text === countParameter &&
                ts.isNumericLiteral(size.right) &&
                Number(size.right.text) === 64;
        }
        if (
            ts.isPropertyAccessExpression(node) &&
            ["_version", "_dirtyMin", "_dirtyMax"].includes(node.name.text)
        )
            dirtyFields.add(node.name.text);
    });
    return thinInstancesRead && directUpload && dirtyFields.size === 3
        ? [meshParameter, bufferParameter, countParameter]
        : undefined;
}

/** Preserve the application's complete upload helper; only its queue write is a PAL port. */
export function lowerThinInstanceUploadBody(
    declaration: ts.FunctionDeclaration,
    parameters: readonly [string, string, string],
    engine: string,
    mesh: string,
    matrices: string,
    count: string,
    pool: string,
): string {
    const [meshParameter, bufferParameter, countParameter] = parameters;
    const owner = `bbl::thin_instance_data(${pool})`;
    const bindings = new Map<string, PinnedBinding>([
        [`${meshParameter}.thinInstances`, { cpp: pool, type: "opaque" }],
        [countParameter, { cpp: count, type: "scalar" }],
        [
            `${bufferParameter}.buffer`,
            { cpp: `${matrices}.buffer()`, type: "opaque" },
        ],
        [
            `${bufferParameter}.byteOffset`,
            {
                cpp: `static_cast<double>(${matrices}.byte_offset())`,
                type: "scalar",
            },
        ],
        [
            `${meshParameter}.thinInstances._gpuBuffer`,
            {
                cpp: `${owner}.gpu_buffer`,
                type: "opaque",
                absentCpp: `!${owner}.gpu_buffer`,
            },
        ],
    ]);
    for (const [source, field] of [
        ["_version", "version"],
        ["_dirtyMin", "dirty_min"],
        ["_dirtyMax", "dirty_max"],
    ])
        bindings.set(`${meshParameter}.thinInstances.${source}`, {
            cpp: `${owner}.${field}`,
            type: "scalar",
        });
    const body = lowerPinnedBody(
        declaration.getSourceFile(),
        declaration.body!.statements,
        {
            bindings,
            calls: new Map(),
            expression(node, lowerer) {
                if (
                    !ts.isCallExpression(node) ||
                    pinnedMember(node.expression)?.name !== "writeBuffer"
                )
                    return undefined;
                const expected = [
                    `${owner}.gpu_buffer`,
                    "0.0",
                    `${matrices}.buffer()`,
                    `static_cast<double>(${matrices}.byte_offset())`,
                    `(${count} * 64.0)`,
                ];
                const actual = node.arguments.map((argument) =>
                    lowerer.expression(argument),
                );
                if (
                    actual.length !== expected.length ||
                    actual.some((value, index) => value !== expected[index])
                )
                    return contractError(
                        node,
                        "Direct thin-instance upload requires the pool buffer and the complete Float32Array byte range.",
                    );
                return `bbl::upload_thin_instance_matrices(${engine}, ${mesh}, ${matrices}, ${count})`;
            },
        },
    );
    return `([&]() {\n    const auto ${pool} = bbl::handle_at(${engine}.meshes, ${mesh}).thin_instances;\n${body}\n}())`;
}
