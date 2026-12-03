import { EmissionMap, writable } from "./emission-transaction.js";
import ts from "typescript";
import { doubleLiteral } from "../cpp-literals.js";
import type { AssignmentContext } from "./assignments.js";
import type { Value } from "./types.js";
import { compileStaticNumber } from "./option-helpers.js";
import { isGlobalUndefined } from "./symbols.js";
import {
    frozenParticleBuffer,
    requireParticleBakeWritable,
} from "./particle-buffer.js";
import { functionKind, propertyKey } from "./syntax.js";

/** What the sheet rule reads of a pipeline: unwrapping, the checker, refusal. */
export interface ParticleSheetContext {
    unwrap(expression: ts.Expression): ts.Expression;
    readonly checker: ts.TypeChecker;
    fail(node: ts.Node, message: string): never;
}

/**
 * `system._spriteSheet = { cellWidth, cellHeight, cellIndex, update }`:
 * the object literal's three value fields, after checking its shape and
 * its no-op `update` callback. The entry compiler and the IR's engine
 * reach read the sheet here.
 */
export function frozenParticleSheetFields(
    context: ParticleSheetContext,
    expression: ts.BinaryExpression,
): {
    cellWidth: ts.Expression;
    cellHeight: ts.Expression;
    cellIndex: ts.Expression;
} {
    if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
        context.fail(
            expression.operatorToken,
            "A frozen particle sprite sheet takes a plain assignment.",
        );
    }
    const object = context.unwrap(expression.right);
    if (!ts.isObjectLiteralExpression(object)) {
        context.fail(
            object,
            "A frozen particle sprite sheet is supplied as an object literal; replacing fields through a sheet-object alias is not lowered.",
        );
    }
    const fields = new EmissionMap<string, ts.Expression>();
    for (const property of object.properties) {
        if (
            (!ts.isPropertyAssignment(property) &&
                !ts.isShorthandPropertyAssignment(property)) ||
            ts.isComputedPropertyName(property.name)
        ) {
            context.fail(
                property,
                "A frozen particle sprite sheet requires named, non-computed fields.",
            );
        }
        const name = propertyKey(property.name);
        if (
            !name ||
            !["cellWidth", "cellHeight", "cellIndex", "update"].includes(name)
        ) {
            context.fail(
                property,
                "A frozen particle sprite sheet carries cellWidth, cellHeight, cellIndex and a no-op update callback.",
            );
        }
        if (fields.has(name)) {
            context.fail(
                property,
                `A frozen particle sprite sheet cannot repeat field '${name}'.`,
            );
        }
        fields.set(
            name,
            ts.isPropertyAssignment(property)
                ? property.initializer
                : property.name,
        );
    }
    const field = (name: string): ts.Expression => {
        const value = fields.get(name);
        if (!value)
            context.fail(
                object,
                `A frozen particle sprite sheet requires '${name}'.`,
            );
        return value;
    };
    const cellWidth = field("cellWidth");
    const cellHeight = field("cellHeight");
    const update = context.unwrap(field("update"));
    if (
        (!ts.isArrowFunction(update) && !ts.isFunctionExpression(update)) ||
        update.parameters.some(
            (parameter) =>
                parameter.initializer || !ts.isIdentifier(parameter.name),
        ) ||
        functionKind(update) !== "plain"
    ) {
        context.fail(
            update,
            "A frozen particle sprite sheet requires a no-op update callback.",
        );
    }
    const body = update.body;
    const result = ts.isBlock(body)
        ? body.statements.length === 0
            ? undefined
            : body.statements.length === 1 &&
                ts.isReturnStatement(body.statements[0]!)
              ? body.statements[0].expression
              : null
        : body;
    if (
        result === null ||
        (result !== undefined && !isGlobalUndefined(context.checker, result))
    ) {
        context.fail(
            update,
            "A frozen particle sprite sheet requires a no-op update callback.",
        );
    }
    return { cellWidth, cellHeight, cellIndex: field("cellIndex") };
}

/** What a sheet's static cell sizes are called where they are not static. */
export const PARTICLE_SHEET_SIZES = {
    cellWidth: "Sprite-sheet cell width",
    cellHeight: "Sprite-sheet cell height",
} as const;

/** A sheet's cellIndex that is not a Uint16Array. */
export const PARTICLE_SHEET_INDICES =
    "Particle sprite-sheet cellIndex requires shared Uint16Array storage.";

/**
 * The sheet joins its system's frozen buffer request (`sheet`), once; in
 * either pipeline.
 */
export function recordFrozenParticleSheet(
    context: Pick<AssignmentContext, "sceneManifest" | "fail">,
    owner: { set: number; system: number },
    expression: ts.BinaryExpression,
): void {
    const request = frozenParticleBuffer(context, owner, expression);
    if (request.sheet) {
        context.fail(
            expression,
            "Replacing a frozen particle sprite-sheet object is not lowered; its shared cellIndex elements remain writable.",
        );
    }
    writable(request).sheet = true;
}

/** The run's sheet store: shared Uint16Array cell indices over static cell sizes. */
export function frozenParticleSheetCpp(
    owner: { set: number; system: number },
    width: number,
    height: number,
    indices: string,
): string {
    return `bbl::upstream::set_frozen_node_particle_sheet(${owner.set}, ${owner.system}, ${doubleLiteral(width)}, ${doubleLiteral(height)}, ${indices});`;
}

/** The manually supplied sheet is native shared storage, independent of the baked graph. */
export function emitFrozenParticleSheetAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    target: Value,
): void {
    const owner = {
        set: target.nodeParticleSetIndex!,
        system: target.nodeParticleSystemIndex!,
    };
    requireParticleBakeWritable(context, owner, expression);
    const fields = frozenParticleSheetFields(context, expression);
    const width = compileStaticNumber(
        context,
        fields.cellWidth,
        PARTICLE_SHEET_SIZES.cellWidth,
    );
    const height = compileStaticNumber(
        context,
        fields.cellHeight,
        PARTICLE_SHEET_SIZES.cellHeight,
    );
    const indices = context.compileValue(fields.cellIndex);
    if (indices.dataType?.kind !== "u16array")
        context.fail(fields.cellIndex, PARTICLE_SHEET_INDICES);
    recordFrozenParticleSheet(context, owner, expression);
    context.emit({
        kind: "expression",
        code: frozenParticleSheetCpp(owner, width, height, indices.cpp),
    });
}
