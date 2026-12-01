/**
 * A lightmap walk over `scene.meshes` folded at generation: its mesh-name
 * filter as the closed predicate a document's meshes are matched against
 * (`SceneMeshNamePredicate`), for a `setPbrLightmap` on a loaded material,
 * in either pipeline.
 */
import ts from "typescript";
import { enclosingLoopControl } from "./loop-control.js";
import { namedMember } from "./symbols.js";
import {
    argumentAt,
    equalityOperator,
    truthinessSelection,
    unwrapExpression,
} from "./syntax.js";
import type { SceneMeshNamePredicate } from "./types.js";

/** What a walk's fold reads of its compiler. */
export interface LightmapMeshWalkContext {
    readonly checker: ts.TypeChecker;
    resolveStaticExpression(expression: ts.Expression): ts.Expression;
    fail(node: ts.Node, message: string): never;
    /** Whether `identifier` holds the scene whose `meshes` the walk iterates. */
    holdsScene(identifier: ts.Identifier): boolean;
}
/**
 * The mesh-name test a scene's own walk wrote, as the closed predicate
 * generation can evaluate against a document.
 *
 * Nothing here interprets a name: the grammar is equality, `startsWith`
 * and the three boolean operators, which is what the reached filter is
 * written in, and every other shape refuses naming itself. That is the
 * point - the selection decides which materials compose the lightmap arm,
 * and a filter this cannot represent has to fail rather than be
 * approximated into stamping the wrong set.
 */
function compileMeshNamePredicate(
    context: LightmapMeshWalkContext,
    binding: string,
    expression: ts.Expression,
): SceneMeshNamePredicate {
    const resolved = context.resolveStaticExpression(expression);
    const node = unwrapExpression(resolved);
    if (node !== resolved) {
        return compileMeshNamePredicate(context, binding, node);
    }
    if (
        ts.isPrefixUnaryExpression(node) &&
        node.operator === ts.SyntaxKind.ExclamationToken
    ) {
        return {
            kind: "not",
            operand: compileMeshNamePredicate(context, binding, node.operand),
        };
    }
    // `<binding>.name`, the only value the grammar reads.
    const readsName = (candidate: ts.Expression): boolean => {
        const inner = context.resolveStaticExpression(candidate);
        return (
            ts.isPropertyAccessExpression(inner) &&
            inner.name.text === "name" &&
            ts.isIdentifier(inner.expression) &&
            inner.expression.text === binding
        );
    };
    const literal = (candidate: ts.Expression): string | undefined => {
        const inner = context.resolveStaticExpression(candidate);
        return ts.isStringLiteralLike(inner) ? inner.text : undefined;
    };
    if (ts.isBinaryExpression(node)) {
        const selection = truthinessSelection(node);
        if (selection)
            return {
                kind: selection === "&&" ? "and" : "or",
                operands: [
                    compileMeshNamePredicate(context, binding, node.left),
                    compileMeshNamePredicate(context, binding, node.right),
                ],
            };
        const equality = equalityOperator(node.operatorToken.kind);
        if (equality && !equality.loose) {
            const value = readsName(node.left)
                ? literal(node.right)
                : readsName(node.right)
                  ? literal(node.left)
                  : undefined;
            if (value !== undefined) {
                const equals: SceneMeshNamePredicate = {
                    kind: "equals",
                    value,
                };
                return equality.negated
                    ? { kind: "not", operand: equals }
                    : equals;
            }
        }
    }
    const startsWith = ts.isCallExpression(node)
        ? namedMember(context.checker, node.expression)
        : undefined;
    if (
        ts.isCallExpression(node) &&
        startsWith?.name === "startsWith" &&
        node.arguments.length === 1 &&
        readsName(startsWith.expression)
    ) {
        const value = literal(argumentAt(node, 0));
        if (value !== undefined) return { kind: "startsWith", value };
    }
    context.fail(
        expression,
        "A lightmap walk's mesh filter is folded into a compile-time " +
            "material selection, so it is read in a closed grammar: " +
            '`mesh.name === "..."`, `mesh.name.startsWith("...")`, and ' +
            "`!`/`&&`/`||` over those. This test is outside it, and " +
            "approximating it would stamp the wrong materials.",
    );
}

/**
 * The statements a folded walk's body may hold after its filter.
 *
 * The filter is the only selector the fold represents, so a second one -
 * a `continue` further down, a `break`, an early `return` - would make the
 * runtime loop visit a set the fold cannot see. Each refuses by name.
 */
function assertNoSecondSelector(
    context: LightmapMeshWalkContext,
    statement: ts.Statement,
): void {
    // One traversal with the container walk's own guard: it stops at a
    // nested loop, at a function-like and - for an unqualified `break` - at
    // a nested `switch`, so a loop or switch inside the body is not
    // mistaken for a second exit from this one.
    const second = enclosingLoopControl(statement, { returns: true });
    if (second) {
        context.fail(
            second,
            "A lightmap walk's body selects with its leading mesh-name " +
                "filter alone: generation folds that filter into the " +
                "materials it composes, and a second exit would leave " +
                "the run-time loop visiting a different set.",
        );
    }
}

/** The `for...of` whose body a call sits in, no function between. */
export function enclosingWalk(call: ts.Node): ts.ForOfStatement | undefined {
    let node: ts.Node = call;
    while (node.parent && !ts.isForOfStatement(node.parent)) {
        node = node.parent;
        // A function boundary ends the climb: a `setPbrLightmap` factored
        // into a helper is not lexically inside the walk, so the walk's
        // own proof does not reach it.
        if (ts.isFunctionLike(node)) break;
    }
    const walk = node.parent;
    return walk && ts.isForOfStatement(walk) ? walk : undefined;
}

/** Whether a walk iterates `scene.meshes`, every renderable the scene holds. */
export function iteratesSceneMeshes(
    walk: ts.ForOfStatement,
    holdsScene: (identifier: ts.Identifier) => boolean,
): boolean {
    const subject = walk.expression;
    return (
        ts.isPropertyAccessExpression(subject) &&
        subject.name.text === "meshes" &&
        ts.isIdentifier(subject.expression) &&
        holdsScene(subject.expression)
    );
}

/**
 * The walk a `setPbrLightmap` on a LOADED material sits inside, folded.
 *
 * A loaded material has no scene-side record a setter could name, so the
 * only compile-time identity is the document its container composes - the
 * same position `setPbrUnlit` is in. What differs is the selection: this
 * walk stamps by mesh name, and PBR composition is settled per material at
 * generation, so the filter has to reach generation with it. Hence the
 * licence is minted by the loop itself: `for (const m of scene.meshes)`
 * demonstrably visits every renderable in the scene, and its own leading
 * filter is what narrows that to the materials this returns.
 */
export function foldedLightmapMeshWalk(
    context: LightmapMeshWalkContext,
    call: ts.CallExpression,
): SceneMeshNamePredicate {
    const walk = enclosingWalk(call);
    if (!walk) {
        context.fail(
            call,
            "setPbrLightmap on a loaded material is lowered only inside a " +
                "`for (const mesh of scene.meshes)` walk: a loaded material " +
                "has no compile-time identity of its own, and the walk is " +
                "the proof that the materials generation stamps are the " +
                "ones the run-time loop reaches.",
        );
    }
    if (
        !iteratesSceneMeshes(walk, (identifier) =>
            context.holdsScene(identifier),
        )
    ) {
        context.fail(
            walk.expression,
            "A lightmap walk iterates `scene.meshes`, which is what reaches " +
                "every renderable the scene holds; another collection " +
                "carries no such proof.",
        );
    }
    const declarations = ts.isVariableDeclarationList(walk.initializer)
        ? walk.initializer.declarations
        : [];
    const binding =
        declarations.length === 1 && ts.isIdentifier(declarations[0]!.name)
            ? declarations[0]!.name.text
            : undefined;
    if (binding === undefined) {
        context.fail(
            walk.initializer,
            "A lightmap walk binds each mesh to one identifier.",
        );
    }
    const statements = ts.isBlock(walk.statement)
        ? [...walk.statement.statements]
        : [walk.statement];
    // The filter: a leading `if (<test>) continue;` and nothing else that
    // decides membership. A walk without one stamps every renderable,
    // which is the same shape `setPbrUnlit` over a container takes.
    const head = statements[0];
    const guard =
        head !== undefined && ts.isIfStatement(head) && !head.elseStatement
            ? head
            : undefined;
    const thenBody =
        guard === undefined
            ? []
            : ts.isBlock(guard.thenStatement)
              ? [...guard.thenStatement.statements]
              : [guard.thenStatement];
    const filter =
        thenBody.length === 1 && ts.isContinueStatement(thenBody[0]!)
            ? guard
            : undefined;
    for (const statement of statements.slice(filter ? 1 : 0)) {
        assertNoSecondSelector(context, statement);
    }
    if (!filter) return { kind: "always" };
    return {
        kind: "not",
        operand: compileMeshNamePredicate(context, binding, filter.expression),
    };
}

