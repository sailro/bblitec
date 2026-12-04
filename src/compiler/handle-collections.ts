// Handle collections carry engine identity, generation-known members and asset traversal contracts.
import { writable } from "./emission-transaction.js";
import ts from "typescript";
import {
    resolveFunctionDeclaration,
} from "./user-functions.js";
import {
    isLibraryStatic,
} from "./symbols.js";
import { argumentAt, unwrapExpression as unwrapWalkExpression, equalityOperator, functionKind, isSuspensionPoint, variableKind } from "./syntax.js";
import type {
    CompileAsset,
} from "./types.js";

import type { CompiledMeshWalk } from "../gltf-mesh-walks.js";
















/** A loop body's statements, whether or not it was written as a block. */
function walkBodyStatements(
    statement: ts.IterationStatement,
): readonly ts.Statement[] {
    return ts.isBlock(statement.statement)
        ? statement.statement.statements
        : [statement.statement];
}

function logicalAndOperands(expression: ts.Expression): ts.Expression[] {
    const current = unwrapWalkExpression(expression);
    if (
        ts.isBinaryExpression(current) &&
        current.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
        return [
            ...logicalAndOperands(current.left),
            ...logicalAndOperands(current.right),
        ];
    }
    return [current];
}

function isPropertyPresenceProbe(
    expression: ts.Expression,
    binding: ts.Identifier,
    property: string,
): boolean {
    const current = unwrapWalkExpression(expression);
    const right = ts.isBinaryExpression(current)
        ? unwrapWalkExpression(current.right)
        : undefined;
    return (
        ts.isBinaryExpression(current) &&
        current.operatorToken.kind === ts.SyntaxKind.InKeyword &&
        ts.isStringLiteral(current.left) &&
        current.left.text === property &&
        !!right &&
        ts.isIdentifier(right) &&
        right.text === binding.text
    );
}

/** The one statement a block-wrapped or bare arm holds, when it is of the asked shape. */
function singleStatement<T extends ts.Statement>(
    statement: ts.Statement,
    is: (node: ts.Node) => node is T,
): T | undefined {
    const statements = ts.isBlock(statement)
        ? statement.statements
        : [statement];
    const only = statements.length === 1 ? statements[0] : undefined;
    return only && is(only) ? only : undefined;
}

/** A block-wrapped or bare expression-statement arm's expression. */
function singleExpressionStatement(
    statement: ts.Statement,
): ts.Expression | undefined {
    return singleStatement(statement, ts.isExpressionStatement)?.expression;
}




/**
 * Proves the exact Scene 12 hierarchy visitor that flattening preserves:
 * the function contains only this loop, the transform arm only recurses into
 * that function with the material parameter unchanged, and the mesh arm only
 * assigns that material. The assignment is order-independent, so the native
 * loader's flat mesh order need not claim to be the hierarchy's DFS order.
 */
export function isRecursiveImportedMeshWalk(
    statement: ts.ForOfStatement,
    binding: ts.Identifier,
): ts.BinaryExpression | undefined {
    const statements = walkBodyStatements(statement);
    if (
        statements.length !== 1 ||
        !ts.isIfStatement(statements[0]!) ||
        !statements[0].elseStatement
    ) {
        return undefined;
    }
    const branch = statements[0];
    const operands = logicalAndOperands(branch.expression);
    if (operands.length !== 3) {
        return undefined;
    }
    let children = false;
    let rotationQuaternion = false;
    let gpuNegated = false;
    for (const operand of operands) {
        if (isPropertyPresenceProbe(operand, binding, "children")) {
            children = true;
            continue;
        }
        if (isPropertyPresenceProbe(operand, binding, "rotationQuaternion")) {
            rotationQuaternion = true;
            continue;
        }
        const current = unwrapWalkExpression(operand);
        if (
            ts.isPrefixUnaryExpression(current) &&
            current.operator === ts.SyntaxKind.ExclamationToken &&
            isPropertyPresenceProbe(current.operand, binding, "_gpu")
        ) {
            gpuNegated = true;
            continue;
        }
        return undefined;
    }
    if (!children || !rotationQuaternion || !gpuNegated) {
        return undefined;
    }

    let owner: ts.Node | undefined = statement.parent;
    while (owner && !ts.isFunctionLike(owner)) {
        owner = owner.parent;
    }
    if (
        !owner ||
        !ts.isFunctionDeclaration(owner) ||
        !owner.name ||
        !owner.body ||
        owner.body.statements.length !== 1 ||
        owner.body.statements[0] !== statement ||
        owner.parameters.length !== 2 ||
        owner.parameters.some((parameter) => !ts.isIdentifier(parameter.name))
    ) {
        return undefined;
    }
    const nodeParameter = owner.parameters[0]!.name;
    const materialParameter = owner.parameters[1]!.name;
    if (!ts.isIdentifier(nodeParameter) || !ts.isIdentifier(materialParameter))
        return undefined;
    if (
        [binding, nodeParameter, materialParameter].some(
            (identifier) => identifier.text === owner.name!.text,
        )
    ) {
        return undefined;
    }
    if (!isPropertyReadOf(statement.expression, nodeParameter, "children")) {
        return undefined;
    }
    const recursive = singleExpressionStatement(branch.thenStatement);
    if (
        !recursive ||
        !ts.isCallExpression(recursive) ||
        !ts.isIdentifier(recursive.expression) ||
        recursive.expression.text !== owner.name.text ||
        recursive.arguments.length !== owner.parameters.length
    ) {
        return undefined;
    }
    const first = unwrapWalkExpression(argumentAt(recursive, 0));
    if (!ts.isIdentifier(first) || first.text !== binding.text) {
        return undefined;
    }
    const recursiveMaterial = unwrapWalkExpression(argumentAt(recursive, 1));
    if (
        !ts.isIdentifier(recursiveMaterial) ||
        recursiveMaterial.text !== materialParameter.text
    ) {
        return undefined;
    }
    const leaf = singleExpressionStatement(branch.elseStatement!);
    const assignment = leaf && unwrapWalkExpression(leaf);
    if (
        !assignment ||
        !ts.isBinaryExpression(assignment) ||
        assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken
    ) {
        return undefined;
    }
    if (
        !isPropertyReadOf(assignment.left, binding, "material") ||
        !isIdentifierRead(assignment.right, materialParameter)
    ) {
        return undefined;
    }
    return assignment;
}

/** Whether an expression reads the binding `name`, through any wrapper. */
function isIdentifierRead(
    expression: ts.Expression | undefined,
    name: ts.Identifier,
): boolean {
    const current = expression && unwrapWalkExpression(expression);
    return !!current && ts.isIdentifier(current) && current.text === name.text;
}

/** Whether an expression is the read `<name>.<property>`. */
function isPropertyReadOf(
    expression: ts.Expression,
    name: ts.Identifier,
    property: string,
): boolean {
    const current = unwrapWalkExpression(expression);
    return (
        ts.isPropertyAccessExpression(current) &&
        current.name.text === property &&
        isIdentifierRead(current.expression, name)
    );
}

/** A `const <name> = <initializer>;` statement, as its two halves. */
function singleConstDeclaration(
    statement: ts.Statement,
): { name: ts.Identifier; initializer: ts.Expression } | undefined {
    if (
        !ts.isVariableStatement(statement) ||
        statement.declarationList.declarations.length !== 1
    ) {
        return undefined;
    }
    const declaration = statement.declarationList.declarations[0]!;
    return ts.isIdentifier(declaration.name) && declaration.initializer
        ? {
              name: declaration.name,
              initializer: declaration.initializer,
          }
        : undefined;
}

/**
 * The single argument of `<collection>.push(...)`, when the call spreads
 * or does not spread it as asked.
 */
function pushedArgument(
    expression: ts.Expression | undefined,
    collection: ts.Identifier,
    spread: boolean,
): ts.Expression | undefined {
    const current = expression && unwrapWalkExpression(expression);
    if (
        !current ||
        !ts.isCallExpression(current) ||
        current.arguments.length !== 1 ||
        !isPropertyReadOf(current.expression, collection, "push")
    ) {
        return undefined;
    }
    const argument = argumentAt(current, 0);
    if (ts.isSpreadElement(argument) !== spread) {
        return undefined;
    }
    return unwrapWalkExpression(
        ts.isSpreadElement(argument) ? argument.expression : argument,
    );
}

/** The `if (<test>) <body>` one walk arm is, with no `else`. */
function guardedArm(
    statement: ts.Statement,
): { test: ts.Expression; body: ts.Statement } | undefined {
    return ts.isIfStatement(statement) && !statement.elseStatement
        ? {
              test: statement.expression,
              body: statement.thenStatement,
          }
        : undefined;
}

/**
 * `if ("_gpu" in node && "material" in node) meshes.push(node)` — the
 * renderable test, written identically by every spelling of the walk.
 *
 * The pair IS this port's statement of what a renderable is: a loaded mesh
 * carries both fields and a transform node carries neither. Three
 * recognizers and the presence guard ask it, so it is asked once here — a
 * pin that renames either field then moves one predicate rather than four
 * copies of it.
 */
function provesRenderableCollectArm(
    statement: ts.Statement,
    node: ts.Identifier,
    result: ts.Identifier,
): boolean {
    const arm = guardedArm(statement);
    if (!arm) return false;
    const probes = logicalAndOperands(arm.test);
    return (
        probes.length === 2 &&
        probes.some((probe) => isPropertyPresenceProbe(probe, node, "_gpu")) &&
        probes.some((probe) =>
            isPropertyPresenceProbe(probe, node, "material"),
        ) &&
        isIdentifierRead(
            pushedArgument(singleExpressionStatement(arm.body), result, false),
            node,
        )
    );
}

/** Whether a statement is `continue;`, block-wrapped or bare. */
function isContinueArm(statement: ts.Statement): boolean {
    return ts.isBlock(statement)
        ? statement.statements.length === 1 &&
              ts.isContinueStatement(statement.statements[0]!)
        : ts.isContinueStatement(statement);
}

/**
 * `<node>.children?.length`, the descent guard the walk tests. The `?.`
 * binds to the `length` read, not to `children`, so the optional token
 * sits on the outer access and the inner one is a plain read.
 */
function isOptionalChildrenLength(
    expression: ts.Expression,
    node: ts.Identifier,
): boolean {
    const current = unwrapWalkExpression(expression);
    if (
        !ts.isPropertyAccessExpression(current) ||
        current.name.text !== "length" ||
        !current.questionDotToken
    ) {
        return false;
    }
    return isPropertyReadOf(current.expression, node, "children");
}

/**
 * The source walk a container-flatten helper is (`<walk>(container)`), when
 * its body is proven a closed, total collector: the worklist spelling or the
 * closure one. Packaging executes it over the pinned hierarchy
 * (`evaluateMeshWalks`), which refuses one that misses or repeats a mesh.
 */
export function sourceMeshFlattenWalk(
    declaration: ts.FunctionDeclaration,
): CompiledMeshWalk | undefined {
    return isImportedMeshFlattenWalk(declaration) ||
        isClosureMeshFlattenCollector(declaration)
        ? {
              kind: "source",
              parameter: declaration.parameters[0]!.name.getText(),
              body: declaration.body!.getText(),
          }
        : undefined;
}

/**
 * The recursive-visitor fill of an empty mesh list (`assetRecursiveFlattenDeclaration`):
 * the declaration, then the loop over a container's `entities` whose body is
 * the one call of a proven visitor (`isRecursiveMeshFlattenVisitor`) with
 * each entity and the list. Its driver loop and the `entities` read.
 */
export function recursiveMeshFlattenFill(
    declaration: ts.VariableDeclaration,
    checker: ts.TypeChecker,
    fail: (node: ts.Node, message: string) => never,
):
    | {
          readonly loop: ts.ForOfStatement;
          readonly entities: ts.PropertyAccessExpression;
          readonly visit: ts.CallExpression;
      }
    | undefined {
    const statement = declaration.parent?.parent;
    if (
        !ts.isIdentifier(declaration.name) ||
        !statement ||
        !ts.isVariableStatement(statement) ||
        statement.declarationList.declarations.length !== 1
    ) {
        return undefined;
    }
    const loop = nextSibling(statement);
    if (
        !loop ||
        !ts.isForOfStatement(loop) ||
        isSuspensionPoint(loop) ||
        !ts.isVariableDeclarationList(loop.initializer) ||
        loop.initializer.declarations.length !== 1
    ) {
        return undefined;
    }
    const entity = loop.initializer.declarations[0]!.name;
    const entities = unwrapWalkExpression(loop.expression);
    if (
        !ts.isIdentifier(entity) ||
        !ts.isPropertyAccessExpression(entities) ||
        entities.name.text !== "entities"
    ) {
        return undefined;
    }
    const body = singleExpressionStatement(loop.statement);
    const visit = body && unwrapWalkExpression(body);
    if (
        !visit ||
        !ts.isCallExpression(visit) ||
        !ts.isIdentifier(visit.expression) ||
        visit.arguments.length !== 2 ||
        !isIdentifierRead(argumentAt(visit, 0), entity) ||
        !isIdentifierRead(argumentAt(visit, 1), declaration.name)
    ) {
        return undefined;
    }
    const resolve = (
        identifier: ts.Identifier,
    ): ts.FunctionDeclaration | undefined => {
        const found = resolveFunctionDeclaration(checker, identifier, fail);
        return found && ts.isFunctionDeclaration(found) ? found : undefined;
    };
    const walk = resolve(visit.expression);
    return walk && isRecursiveMeshFlattenVisitor(walk, resolve, checker)
        ? { loop, entities, visit }
        : undefined;
}

/** A packaged walk's meshes of a container (`demandMeshWalk`), in its order. */
export function assetMeshWalkCpp(
    engine: string,
    asset: string,
    walk: number,
): string {
    return `bbl::asset_mesh_walk(${engine}, ${asset}, ${walk})`;
}

/**
 * Why a container's entities do not flatten into a packaged walk: only a
 * glTF or .babylon loader records every renderable it creates.
 */
export function loaderFlattenedContainerRefusal(
    asset: CompileAsset,
): string | undefined {
    return asset.kind === "gltf" || asset.kind === "babylon"
        ? undefined
        : `Flattening a container's entities is lowered for a glTF or .babylon document, whose loader records every renderable it creates; '${asset.output}' is neither.`;
}

/**
 * A proven walk's index in the manifest's walks (`known`, else the one
 * serialized alike, else a new one), demanded of its asset: packaging
 * observes it over the asset's hierarchy (`packageMeshWalks`).
 */
export function demandMeshWalk(
    manifest: { readonly meshWalks: CompiledMeshWalk[] },
    asset: CompileAsset,
    walk: CompiledMeshWalk,
    known?: number,
): number {
    let index = known ?? -1;
    if (index < 0) {
        const serialized = JSON.stringify(walk);
        index = manifest.meshWalks.findIndex(
            (candidate) => JSON.stringify(candidate) === serialized,
        );
    }
    if (index < 0) index = manifest.meshWalks.push(walk) - 1;
    const demanded = (writable(asset).meshWalks ??= []);
    if (!demanded.includes(index)) writable(demanded).push(index);
    return index;
}

/**
 * Proves the worklist spelling of a container flatten: a stack seeded from
 * the container's entities, an arm collecting the nodes carrying renderable
 * fields, and an arm pushing their children.
 *
 * The pin ships the same flatten as `getContainerMeshes`, and the generated
 * loader has already performed it into `AssetRecord::meshes`. What is proven
 * here is not that this walk IS the pin's — it is not, quite: the pin tests
 * `_gpu` for truth where this tests both renderable fields for presence, and
 * keeps a `seen` set this has no need of. What is proven is that the walk
 * reaches every node under the container's entities and collects exactly the
 * ones the loader made mesh records for.
 *
 * This closed body is executed at packaging over the pin's actual glTF
 * hierarchy. Its observed order becomes a separate native mesh permutation;
 * it cannot be replaced by either document order or its reverse.
 */
function isImportedMeshFlattenWalk(
    declaration: ts.FunctionDeclaration,
): boolean {
    if (
        !declaration.body ||
        declaration.parameters.length !== 1 ||
        !ts.isIdentifier(declaration.parameters[0]!.name) ||
        declaration.parameters[0]!.dotDotDotToken ||
        declaration.parameters[0]!.initializer ||
        declaration.parameters[0]!.questionToken ||
        declaration.body.statements.length !== 4
    ) {
        return false;
    }
    const container = declaration.parameters[0]!.name;
    const [collected, worklist, loop, returned] = declaration.body.statements;

    // `const meshes: Mesh[] = []` — the result, empty before the walk.
    const result = singleConstDeclaration(collected!);
    if (!result) return false;
    const empty = unwrapWalkExpression(result.initializer);
    if (!ts.isArrayLiteralExpression(empty) || empty.elements.length !== 0) {
        return false;
    }

    // `const stack = [...container.entities]` — seeded from every root, so
    // the walk covers the whole container and not one entity's subtree.
    const stack = singleConstDeclaration(worklist!);
    if (!stack) return false;
    const seed = unwrapWalkExpression(stack.initializer);
    if (
        !ts.isArrayLiteralExpression(seed) ||
        seed.elements.length !== 1 ||
        !ts.isSpreadElement(seed.elements[0]!) ||
        !isPropertyReadOf(seed.elements[0].expression, container, "entities")
    ) {
        return false;
    }

    // `while (stack.length > 0)` — drained, so no reachable node is left.
    if (!ts.isWhileStatement(loop!)) return false;
    const test = unwrapWalkExpression(loop.expression);
    if (
        !ts.isBinaryExpression(test) ||
        test.operatorToken.kind !== ts.SyntaxKind.GreaterThanToken ||
        !isPropertyReadOf(test.left, stack.name, "length")
    ) {
        return false;
    }
    const bound = unwrapWalkExpression(test.right);
    if (!ts.isNumericLiteral(bound) || bound.text !== "0") {
        return false;
    }

    // `return meshes` — the collected list, unfiltered and unsorted.
    if (
        !ts.isReturnStatement(returned!) ||
        !isIdentifierRead(returned.expression, result.name)
    ) {
        return false;
    }

    const body = walkBodyStatements(loop);
    if (body.length !== 4) return false;

    // `const node = stack.pop()` — the worklist is consumed, never re-read.
    const popped = singleConstDeclaration(body[0]!);
    if (!popped) return false;
    const pop = unwrapWalkExpression(popped.initializer);
    if (
        !ts.isCallExpression(pop) ||
        pop.arguments.length !== 0 ||
        !isPropertyReadOf(pop.expression, stack.name, "pop")
    ) {
        return false;
    }
    const node = popped.name;

    // `if (!node) { continue; }` — the hole a `pop()` past the end would
    // yield, skipped rather than collected.
    const emptyArm = guardedArm(body[1]!);
    if (!emptyArm || !isContinueArm(emptyArm.body)) return false;
    const emptyTest = unwrapWalkExpression(emptyArm.test);
    if (
        !ts.isPrefixUnaryExpression(emptyTest) ||
        emptyTest.operator !== ts.SyntaxKind.ExclamationToken ||
        !isIdentifierRead(emptyTest.operand, node)
    ) {
        return false;
    }

    if (!provesRenderableCollectArm(body[2]!, node, result.name)) {
        return false;
    }

    // `if (node.children?.length) stack.push(...node.children)` — the
    // descent, through the same property the pin's visitor recurses.
    const descendArm = guardedArm(body[3]!);
    if (!descendArm || !isOptionalChildrenLength(descendArm.test, node)) {
        return false;
    }
    const descend = pushedArgument(
        singleExpressionStatement(descendArm.body),
        stack.name,
        true,
    );
    return !!descend && isPropertyReadOf(descend, node, "children");
}

/**
 * Proves the CLOSURE arrangement of the same container flatten the worklist
 * above proves:
 *
 *     function collectMeshes(container: AssetContainer): Mesh[] {
 *         const meshes: Mesh[] = [];
 *         const visit = (node: unknown): void => {
 *             if (node && typeof node === "object") {
 *                 if ("_gpu" in node && "material" in node) {
 *                     meshes.push(node as unknown as Mesh);
 *                 }
 *                 const children = (node as { children?: readonly unknown[] }).children;
 *                 if (children) {
 *                     for (const child of children) {
 *                         visit(child);
 *                     }
 *                 }
 *             }
 *         };
 *         for (const entity of container.entities) {
 *             visit(entity);
 *         }
 *         return meshes;
 *     }
 *
 * It is the recursive visitor with its two type guards written inline and
 * its result list closed over rather than passed, which is why the visitor
 * recognizer above does not see it: that one proves a two-parameter
 * FUNCTION DECLARATION, and this is a one-parameter arrow bound to a local.
 *
 * What is proven is what was proven there, and for the same reasons: the
 * walk is seeded from every entity, the descent runs on every node the
 * object probe passes, the collect arm is the renderable-field presence
 * test the loader's mesh records answer, and the body does nothing else --
 * one push, one recursive call, no other effect. Packaging executes this
 * closed body over the pin's hierarchy to retain its actual order.
 */
function isClosureMeshFlattenCollector(
    declaration: ts.FunctionDeclaration,
): boolean {
    if (
        !declaration.body ||
        functionKind(declaration) !== "plain" ||
        declaration.typeParameters?.length ||
        declaration.parameters.length !== 1 ||
        !ts.isIdentifier(declaration.parameters[0]!.name) ||
        declaration.parameters[0]!.dotDotDotToken ||
        declaration.parameters[0]!.initializer ||
        declaration.parameters[0]!.questionToken ||
        declaration.body.statements.length !== 4
    ) {
        return false;
    }
    const container = declaration.parameters[0]!.name;
    const [collected, visitor, loop, returned] = declaration.body.statements;

    // `const meshes: Mesh[] = []` -- the result, empty before the walk.
    const result = singleConstDeclaration(collected!);
    if (!result) return false;
    const empty = unwrapWalkExpression(result.initializer);
    if (!ts.isArrayLiteralExpression(empty) || empty.elements.length !== 0) {
        return false;
    }

    // `const visit = (node) => { ... }` -- the one-parameter arrow.
    const bound = singleConstDeclaration(visitor!);
    if (!bound) return false;
    const arrow = unwrapWalkExpression(bound.initializer);
    if (
        !ts.isArrowFunction(arrow) ||
        arrow.typeParameters?.length ||
        arrow.parameters.length !== 1 ||
        !ts.isIdentifier(arrow.parameters[0]!.name) ||
        arrow.parameters[0]!.dotDotDotToken ||
        arrow.parameters[0]!.initializer ||
        arrow.parameters[0]!.questionToken ||
        !ts.isBlock(arrow.body) ||
        arrow.body.statements.length !== 1
    ) {
        return false;
    }
    const node = arrow.parameters[0]!.name;

    // `return meshes` -- the collected list, unfiltered and unsorted.
    if (
        !ts.isReturnStatement(returned!) ||
        !isIdentifierRead(returned.expression, result.name)
    ) {
        return false;
    }

    // `for (const entity of container.entities) visit(entity)` -- seeded
    // from every root, so the walk covers the whole container.
    if (
        !ts.isForOfStatement(loop!) ||
        isSuspensionPoint(loop) ||
        !ts.isVariableDeclarationList(loop.initializer) ||
        loop.initializer.declarations.length !== 1
    ) {
        return false;
    }
    const entity = loop.initializer.declarations[0]!.name;
    if (
        !ts.isIdentifier(entity) ||
        !isPropertyReadOf(loop.expression, container, "entities")
    ) {
        return false;
    }
    const seeded = singleExpressionStatement(loop.statement);
    const seedCall = seeded && unwrapWalkExpression(seeded);
    if (
        !seedCall ||
        !ts.isCallExpression(seedCall) ||
        seedCall.arguments.length !== 1 ||
        !isIdentifierRead(seedCall.expression, bound.name) ||
        !isIdentifierRead(argumentAt(seedCall, 0), entity)
    ) {
        return false;
    }

    // `if (node && typeof node === "object") { ... }` -- the object probe
    // the two hand-written type guards each open with, written once here.
    const objectArm = guardedArm(arrow.body.statements[0]!);
    if (!objectArm) return false;
    const probes = logicalAndOperands(objectArm.test);
    if (
        probes.length !== 2 ||
        !probes.some((probe) => isIdentifierRead(probe, node)) ||
        !probes.some((probe) => isTypeofObjectProbe(probe, node))
    ) {
        return false;
    }
    if (!ts.isBlock(objectArm.body) || objectArm.body.statements.length !== 3) {
        return false;
    }
    const [collect, childrenRead, descend] = objectArm.body.statements;

    if (!provesRenderableCollectArm(collect!, node, result.name)) {
        return false;
    }

    // `const children = node.children` -- read once, through whatever cast
    // the scene widens the node with.
    const childrenBinding = singleConstDeclaration(childrenRead!);
    if (
        !childrenBinding ||
        !isPropertyReadOf(childrenBinding.initializer, node, "children")
    ) {
        return false;
    }

    // `if (children) for (const child of children) visit(child)` -- the
    // descent, on every node, through the same property the pin's own
    // visitor recurses.
    const descendArm = guardedArm(descend!);
    if (
        !descendArm ||
        !isIdentifierRead(descendArm.test, childrenBinding.name)
    ) {
        return false;
    }
    const inner = ts.isBlock(descendArm.body)
        ? descendArm.body.statements
        : [descendArm.body];
    if (inner.length !== 1) return false;
    const recursion = inner[0]!;
    if (
        !ts.isForOfStatement(recursion) ||
        isSuspensionPoint(recursion) ||
        !ts.isVariableDeclarationList(recursion.initializer) ||
        recursion.initializer.declarations.length !== 1
    ) {
        return false;
    }
    const child = recursion.initializer.declarations[0]!.name;
    if (
        !ts.isIdentifier(child) ||
        !isIdentifierRead(recursion.expression, childrenBinding.name)
    ) {
        return false;
    }
    const recursed = singleExpressionStatement(recursion.statement);
    const call = recursed && unwrapWalkExpression(recursed);
    return (
        !!call &&
        ts.isCallExpression(call) &&
        call.arguments.length === 1 &&
        isIdentifierRead(call.expression, bound.name) &&
        isIdentifierRead(argumentAt(call, 0), child)
    );
}

/**
 * `typeof <parameter> === "object"`, the first half of the object probe a
 * hand-written type guard opens with.
 */
function isTypeofObjectProbe(
    expression: ts.Expression,
    parameter: ts.Identifier,
): boolean {
    const current = unwrapWalkExpression(expression);
    if (
        !ts.isBinaryExpression(current) ||
        current.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken
    ) {
        return false;
    }
    const operand = unwrapWalkExpression(current.left);
    const literal = unwrapWalkExpression(current.right);
    return (
        ts.isTypeOfExpression(operand) &&
        isIdentifierRead(operand.expression, parameter) &&
        ts.isStringLiteral(literal) &&
        literal.text === "object"
    );
}

/** `<parameter> !== null`, the probe's second half. */
function isNotNullProbe(
    expression: ts.Expression,
    parameter: ts.Identifier,
): boolean {
    const current = unwrapWalkExpression(expression);
    if (!ts.isBinaryExpression(current)) return false;
    const equality = equalityOperator(current.operatorToken.kind);
    return (
        equality?.loose === false &&
        equality.negated &&
        isIdentifierRead(current.left, parameter) &&
        unwrapWalkExpression(current.right).kind === ts.SyntaxKind.NullKeyword
    );
}

/**
 * `Array.isArray(<parameter>.children)`, through whatever cast the guard
 * writes to reach the property off an `unknown`.
 *
 * `Array` must be the library global: a scene binding that name itself
 * would be calling something else entirely.
 */
function isChildrenArrayProbe(
    expression: ts.Expression,
    parameter: ts.Identifier,
    checker: ts.TypeChecker,
): boolean {
    const current = unwrapWalkExpression(expression);
    if (!ts.isCallExpression(current) || current.arguments.length !== 1) {
        return false;
    }
    if (
        !isLibraryStatic(
            checker,
            unwrapWalkExpression(current.expression),
            "Array",
            "isArray",
        )
    ) {
        return false;
    }
    return isPropertyReadOf(argumentAt(current, 0), parameter, "children");
}

/** The single `return <conjunction>` a one-parameter type guard is. */
function typeGuardConjunction(
    declaration: ts.FunctionDeclaration,
): { parameter: ts.Identifier; operands: ts.Expression[] } | undefined {
    if (
        !declaration.body ||
        functionKind(declaration) !== "plain" ||
        declaration.typeParameters?.length ||
        declaration.parameters.length !== 1 ||
        declaration.body.statements.length !== 1
    ) {
        return undefined;
    }
    const parameter = declaration.parameters[0]!;
    if (
        !ts.isIdentifier(parameter.name) ||
        parameter.dotDotDotToken ||
        parameter.initializer ||
        parameter.questionToken
    ) {
        return undefined;
    }
    const returned = declaration.body.statements[0]!;
    if (!ts.isReturnStatement(returned) || !returned.expression) {
        return undefined;
    }
    return {
        parameter: parameter.name,
        operands: logicalAndOperands(returned.expression),
    };
}

/**
 * `node is Mesh` written as the renderable-field presence probe:
 *
 *     typeof node === "object" && node !== null && "_gpu" in node
 *
 * The pin tests `_gpu` for truth where this tests it for presence, and a
 * loaded mesh carries the field while a transform node does not, so the
 * two select the same nodes. `"material" in node` beside it is the same
 * claim written twice, which the worklist spelling also accepts.
 */
function isRenderablePresenceGuard(
    declaration: ts.FunctionDeclaration,
): boolean {
    const conjunction = typeGuardConjunction(declaration);
    if (!conjunction) return false;
    const { parameter, operands } = conjunction;
    let gpu = false;
    let typeofObject = false;
    let notNull = false;
    for (const operand of operands) {
        if (isPropertyPresenceProbe(operand, parameter, "_gpu")) {
            gpu = true;
            continue;
        }
        if (isPropertyPresenceProbe(operand, parameter, "material")) {
            continue;
        }
        if (isTypeofObjectProbe(operand, parameter)) {
            typeofObject = true;
            continue;
        }
        if (isNotNullProbe(operand, parameter)) {
            notNull = true;
            continue;
        }
        return false;
    }
    return gpu && typeofObject && notNull;
}

/**
 * `node is SceneNode` written as the descent probe:
 *
 *     typeof node === "object" && node !== null &&
 *         "children" in node && Array.isArray((node as {...}).children)
 *
 * The same descent the worklist spelling writes as
 * `node.children?.length`, asked before the read rather than after it.
 */
function isChildrenPresenceGuard(
    declaration: ts.FunctionDeclaration,
    checker: ts.TypeChecker,
): boolean {
    const conjunction = typeGuardConjunction(declaration);
    if (!conjunction) return false;
    const { parameter, operands } = conjunction;
    let children = false;
    let array = false;
    let typeofObject = false;
    let notNull = false;
    for (const operand of operands) {
        if (isPropertyPresenceProbe(operand, parameter, "children")) {
            children = true;
            continue;
        }
        if (isChildrenArrayProbe(operand, parameter, checker)) {
            array = true;
            continue;
        }
        if (isTypeofObjectProbe(operand, parameter)) {
            typeofObject = true;
            continue;
        }
        if (isNotNullProbe(operand, parameter)) {
            notNull = true;
            continue;
        }
        return false;
    }
    return children && array && typeofObject && notNull;
}

/** `<guard>(<node>)`, resolved to the guard's own declaration. */
function guardedBy(
    test: ts.Expression,
    node: ts.Identifier,
    resolve: (identifier: ts.Identifier) => ts.FunctionDeclaration | undefined,
    proves: (declaration: ts.FunctionDeclaration) => boolean,
): boolean {
    const current = unwrapWalkExpression(test);
    if (
        !ts.isCallExpression(current) ||
        current.arguments.length !== 1 ||
        !ts.isIdentifier(current.expression) ||
        !isIdentifierRead(argumentAt(current, 0), node)
    ) {
        return false;
    }
    const declaration = resolve(current.expression);
    return !!declaration && proves(declaration);
}

/**
 * Proves the recursive-visitor spelling of the same container flatten the
 * worklist above proves:
 *
 *     function collectMeshes(node: unknown, meshes: Mesh[]): void {
 *         if (isMeshNode(node)) {
 *             meshes.push(node);
 *         }
 *         if (hasChildren(node)) {
 *             for (const child of node.children) {
 *                 collectMeshes(child, meshes);
 *             }
 *         }
 *     }
 *
 * Corpus scenes write the flatten this way rather than as a worklist, and
 * the difference is only the arrangement: the same `_gpu` probe selects the
 * same nodes, and the same `children` descent reaches the same subtrees.
 * What has to be proven is what it was there -- that the walk is total
 * (nothing filters a child, and the descent runs on every node the guard
 * passes), that it collects exactly the loader's mesh records, and that it
 * does nothing else: one push, one recursive call, no other effect.
 *
 * Two arrangements of each half are proven. The collection is guarded by a
 * renderable type guard, or by the pin's own `_gpu` truth probe; the descent
 * by a children type guard, or written as the pin writes a nullable list,
 * `for (const child of node.children ?? [])`. Either may read the node
 * through one asserted view declared first, `const n = node as {...}`,
 * which is the node itself.
 *
 * The proven traversal is the pin's preorder `getContainerMeshes`. Packaging
 * executes that function on the pin's hierarchy and retains its permutation
 * separately from the native node-array table.
 */
function isRecursiveMeshFlattenVisitor(
    declaration: ts.FunctionDeclaration,
    resolve: (identifier: ts.Identifier) => ts.FunctionDeclaration | undefined,
    checker: ts.TypeChecker,
): boolean {
    if (
        !declaration.name ||
        !declaration.body ||
        functionKind(declaration) !== "plain" ||
        declaration.typeParameters?.length ||
        declaration.parameters.length !== 2 ||
        declaration.parameters.some(
            (parameter) =>
                !ts.isIdentifier(parameter.name) ||
                !!parameter.dotDotDotToken ||
                !!parameter.initializer ||
                !!parameter.questionToken,
        )
    ) {
        return false;
    }
    const node = declaration.parameters[0]!.name;
    const out = declaration.parameters[1]!.name;
    if (!ts.isIdentifier(node) || !ts.isIdentifier(out)) return false;
    const statements = declaration.body.statements;
    const view =
        statements.length === 3
            ? constAliasOf(statements[0]!, node)
            : undefined;
    if (statements.length !== (view ? 3 : 2)) return false;
    const names = view ? [node, view] : [node];
    const [collectStatement, descendStatement] = statements.slice(view ? 1 : 0);

    // `if (<renderable probe>) meshes.push(node)` -- the collection.
    const collect = guardedArm(collectStatement!);
    if (
        !collect ||
        !names.some(
            (name) =>
                guardedBy(
                    collect.test,
                    name,
                    resolve,
                    isRenderablePresenceGuard,
                ) || isPropertyReadOf(collect.test, name, "_gpu"),
        ) ||
        !names.some((name) =>
            isIdentifierRead(
                pushedArgument(
                    singleExpressionStatement(collect.body),
                    out,
                    false,
                ),
                name,
            ),
        )
    ) {
        return false;
    }

    // The descent, over every child: `if (<children guard>(node)) for (const
    // child of node.children) collectMeshes(child, meshes)`, or the same loop
    // over `node.children ?? []` with no guard.
    const descend = guardedArm(descendStatement!);
    const loop = descend
        ? names.some((name) =>
              guardedBy(descend.test, name, resolve, (candidate) =>
                  isChildrenPresenceGuard(candidate, checker),
              ),
          )
            ? singleStatement(descend.body, ts.isForOfStatement)
            : undefined
        : ts.isForOfStatement(descendStatement!)
          ? descendStatement
          : undefined;
    const children =
        loop &&
        (descend ? loop.expression : emptyListFallbackOperand(loop.expression));
    if (
        !loop ||
        !children ||
        !names.some((name) => isPropertyReadOf(children, name, "children")) ||
        isSuspensionPoint(loop) ||
        !ts.isVariableDeclarationList(loop.initializer) ||
        loop.initializer.declarations.length !== 1
    ) {
        return false;
    }
    const child = loop.initializer.declarations[0]!.name;
    if (!ts.isIdentifier(child)) return false;
    const recursion = singleExpressionStatement(loop.statement);
    const call = recursion && unwrapWalkExpression(recursion);
    return (
        !!call &&
        ts.isCallExpression(call) &&
        ts.isIdentifier(call.expression) &&
        call.expression.text === declaration.name.text &&
        call.arguments.length === 2 &&
        isIdentifierRead(argumentAt(call, 0), child) &&
        isIdentifierRead(argumentAt(call, 1), out)
    );
}

/**
 * `const n = node as T`: one constant alias of `node`, through any type
 * assertion. It names the same object, so a read of the alias is a read of
 * the node.
 */
function constAliasOf(
    statement: ts.Statement,
    node: ts.Identifier,
): ts.Identifier | undefined {
    const declaration = singleConstDeclaration(statement);
    return declaration &&
        ts.isVariableStatement(statement) &&
        variableKind(statement.declarationList) === "const" &&
        isIdentifierRead(declaration.initializer, node)
        ? declaration.name
        : undefined;
}

/** The list `<list> ?? []` reads whole, absent reading as empty. */
function emptyListFallbackOperand(
    expression: ts.Expression,
): ts.Expression | undefined {
    const current = unwrapWalkExpression(expression);
    if (
        !ts.isBinaryExpression(current) ||
        current.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken
    ) {
        return undefined;
    }
    const fallback = unwrapWalkExpression(current.right);
    return ts.isArrayLiteralExpression(fallback) &&
        fallback.elements.length === 0
        ? unwrapWalkExpression(current.left)
        : undefined;
}

/**
 * The statement following one among its siblings, when it has one. A walk
 * written as an empty declaration plus its driver loop is two statements
 * of one construct, so the pair has to be read together.
 */
function nextSibling(statement: ts.Statement): ts.Statement | undefined {
    const parent = statement.parent;
    const siblings =
        parent && (ts.isBlock(parent) || ts.isSourceFile(parent))
            ? parent.statements
            : undefined;
    if (!siblings) return undefined;
    const index = siblings.indexOf(statement);
    return index >= 0 ? siblings[index + 1] : undefined;
}
