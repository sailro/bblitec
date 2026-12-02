import ts from "typescript";
import { pinnedHandleKind } from "../compiler/data-types/pinned-handles.js";
import {
    declaredSymbol,
    nullishComparison,
    resolvedSymbol,
} from "../compiler/symbols.js";
import {
    isExpressionWrapper,
    valueConsumer,
    type MemberAccess,
} from "../compiler/syntax.js";
import { generationValue, unview } from "./engine.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import type { IrExpression, IrLocal, IrProgram } from "./model.js";
import { engineHandleKind } from "./storage.js";
import { walkFunction } from "./walk.js";

/** The array methods that change the array they are called on. */
const MUTATING_ARRAY_METHODS: readonly string[] = [
    "push",
    "pop",
    "shift",
    "unshift",
    "splice",
    "sort",
    "reverse",
    "fill",
    "copyWithin",
];

/**
 * `<node>.children`: the node, unviewed (the read views it as the
 * `SceneNode` declaring `children`), where `value` reads it; undefined
 * otherwise.
 */
function childrenOwner(value: IrExpression): IrExpression | undefined {
    const read = unview(value);
    return read.kind === "property" && read.name === "children" && !read.optional
        ? unview(read.object)
        : undefined;
}

/**
 * `node.children.push(child)` (`CHILD_PUSH`): the node and the one child,
 * where `value` is that call; undefined otherwise.
 */
export function childPush(
    value: IrExpression,
): { readonly node: IrExpression; readonly child: IrExpression } | undefined {
    if (
        value.kind !== "call" ||
        value.callee.kind !== "intrinsic" ||
        value.callee.name !== "Array.prototype.push" ||
        !value.callee.receiver ||
        value.arguments.length !== 1 ||
        value.arguments[0]!.spread
    )
        return undefined;
    const node = childrenOwner(value.callee.receiver);
    return node && { node, child: value.arguments[0]!.value };
}

/**
 * Where `value` changes a `children` list it reads, itself or through a
 * local `aliases` holds it in (`const list = node.children`): a mutating
 * array method called on it, or a store to one of its elements or its
 * length. The node whose list it is; undefined for another expression.
 */
export function childrenMutation(
    value: IrExpression,
    aliases: ReadonlyMap<IrLocal, IrExpression>,
): IrExpression | undefined {
    const listOwner = (list: IrExpression): IrExpression | undefined => {
        const read = unview(list);
        return read.kind === "local"
            ? aliases.get(read.local)
            : childrenOwner(read);
    };
    if (
        value.kind === "call" &&
        value.callee.kind === "intrinsic" &&
        value.callee.receiver &&
        /^Array\.prototype\./.test(value.callee.name) &&
        MUTATING_ARRAY_METHODS.includes(
            value.callee.name.slice("Array.prototype.".length),
        )
    )
        return listOwner(value.callee.receiver);
    const target =
        value.kind === "assign" || value.kind === "update"
            ? value.target
            : undefined;
    if (target?.kind === "element") return listOwner(target.object);
    if (target?.kind === "property" && target.name === "length")
        return listOwner(target.object);
    return undefined;
}

/** The keys of a scene node whose `in` test the IR runtime answers (`ir_engine.hpp`'s `scene_node_has_key`). */
const TESTED_KEYS: ReadonlySet<string> = new Set([
    "children",
    "_gpu",
    "material",
    "name",
    "rotationQuaternion",
]);

/** The handle kinds a `bbl::SceneNodeHandle` holds, whose `in` tests the IR runtime answers. */
const SCENE_NODE_HANDLES: readonly EngineObjectKind[] = [
    "mesh",
    "transform-node",
    "scene-node",
];

/**
 * Whether `key in node` on a scene node held as its handle is one the IR
 * runtime answers (`bbl::ir::scene_node_in`): `key` a string generation
 * knows among `TESTED_KEYS`.
 */
export function answersSceneNodeIn(
    handle: EngineObjectKind | undefined,
    key: unknown,
): key is string {
    return (
        handle !== undefined &&
        SCENE_NODE_HANDLES.includes(handle) &&
        typeof key === "string" &&
        TESTED_KEYS.has(key)
    );
}

/** Whether a program tests a key of a scene node held as its handle (`answersSceneNodeIn`). */
export function testsSceneNodeKeys(program: IrProgram): boolean {
    let tests = false;
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "binary" &&
                value.operator === "in" &&
                answersSceneNodeIn(
                    engineHandleKind(value.right.type),
                    generationValue(value.left),
                )
            )
                tests = true;
        });
    return tests;
}

/** The keys of a scene node the IR runtime reads (`ir_engine.hpp`). */
const READ_KEYS: ReadonlySet<string> = new Set([...TESTED_KEYS, "skeleton"]);

/**
 * Whether the scene nodes a container's `entities` read hands the program
 * reach only what the IR runtime answers of them (`ir_engine.hpp`): their
 * `children`, `name`, `_gpu`, `material` and `skeleton`, the `in` tests of
 * all but `skeleton`, `typeof`, a test against null, truthiness,
 * `Array.isArray` of their children; or a use where the checker holds the
 * node as an engine object type, which emission spells through the engine.
 * A node is followed through the locals it is bound or assigned to, the
 * loops over a list of them, and the parameters of the program functions it
 * is passed to. Where the loader appended `lights` to the entities, no
 * scene node handle, no use holds a node as an engine object.
 */
export function readsOnlyAnsweredSceneNodes(
    entities: ts.Expression,
    checker: ts.TypeChecker,
    lights = false,
): boolean {
    const nodes = new Set<ts.Symbol>();
    const lists = new Set<ts.Symbol>();
    const held = (expression: ts.Expression): boolean =>
        !lights &&
        pinnedHandleKind(checker.getTypeAtLocation(expression)) !== undefined;
    /** The expression an operand's value passes to, past its wrappers. */
    const outer = (expression: ts.Expression): ts.Expression => {
        let current: ts.Expression = expression;
        while (isExpressionWrapper(current.parent)) current = current.parent;
        return current;
    };
    const references = (symbol: ts.Symbol): ts.Identifier[] => {
        const declaration = symbol.valueDeclaration;
        if (!declaration) return [];
        const found: ts.Identifier[] = [];
        const visit = (node: ts.Node): void => {
            // A type predicate names the parameter, which is no read.
            if (
                ts.isIdentifier(node) &&
                node !== ts.getNameOfDeclaration(declaration) &&
                !ts.isTypePredicateNode(node.parent) &&
                declaredSymbol(checker, node) === symbol
            )
                found.push(node);
            ts.forEachChild(node, visit);
        };
        visit(declaration.getSourceFile());
        return found;
    };
    const follow = (
        name: ts.Node,
        into: Set<ts.Symbol>,
        use: (expression: ts.Expression) => boolean,
    ): boolean => {
        const symbol = declaredSymbol(checker, name);
        if (!symbol) return false;
        if (into.has(symbol)) return true;
        into.add(symbol);
        return references(symbol).every(
            (reference) =>
                valueConsumer(outer(reference)).kind === "written" ||
                use(reference),
        );
    };
    /** Where a node or a list of them is bound, assigned or passed: followed there. */
    const bound = (
        site: ts.Expression,
        into: Set<ts.Symbol>,
        use: (expression: ts.Expression) => boolean,
    ): boolean => {
        const consumer = valueConsumer(site);
        if (consumer.kind === "initializer")
            return (
                ts.isIdentifier(consumer.declaration.name) &&
                follow(consumer.declaration.name, into, use)
            );
        if (consumer.kind === "assigned")
            return (
                ts.isIdentifier(consumer.assignment.left) &&
                follow(consumer.assignment.left, into, use)
            );
        if (consumer.kind !== "argument") return false;
        const callee = resolvedSymbol(checker, consumer.call.expression);
        let declaration: ts.Node | undefined = callee?.valueDeclaration;
        if (
            declaration &&
            ts.isVariableDeclaration(declaration) &&
            declaration.initializer
        )
            declaration = declaration.initializer;
        if (
            !declaration ||
            !ts.isFunctionLike(declaration) ||
            !("body" in declaration) ||
            !declaration.body ||
            declaration.getSourceFile().isDeclarationFile
        )
            return false;
        const parameter = declaration.parameters[consumer.index];
        return (
            parameter !== undefined &&
            !parameter.dotDotDotToken &&
            ts.isIdentifier(parameter.name) &&
            follow(parameter.name, into, use)
        );
    };
    /**
     * A value the program only tests (`typeof`, `!`, a condition, against
     * null) or discards; an object is truthy, so `node && x` never yields
     * the node.
     */
    const tested = (site: ts.Expression): boolean => {
        const consumer = valueConsumer(site);
        switch (consumer.kind) {
            case "tested":
            case "discarded":
                return true;
            case "operand":
                return !consumer.yielded?.has("truthy");
            case "compared":
                return (
                    nullishComparison(checker, consumer.comparison) !==
                    undefined
                );
            default:
                return false;
        }
    };
    const isArrayTest = (site: ts.Expression): boolean => {
        const consumer = valueConsumer(site);
        if (consumer.kind !== "argument") return false;
        const callee = resolvedSymbol(checker, consumer.call.expression);
        return (
            callee?.name === "isArray" &&
            callee.declarations?.some(
                (each) => each.getSourceFile().isDeclarationFile,
            ) === true
        );
    };
    /** The literal key a member access names. */
    const keyOf = (access: MemberAccess): string | undefined =>
        ts.isPropertyAccessExpression(access)
            ? access.name.text
            : ts.isStringLiteralLike(access.argumentExpression)
              ? access.argumentExpression.text
              : undefined;
    const nodeUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        if (held(site) || tested(site)) return true;
        const consumer = valueConsumer(site);
        if (consumer.kind === "operator")
            return (
                consumer.operator.operatorToken.kind ===
                    ts.SyntaxKind.InKeyword &&
                consumer.operator.right === site &&
                ts.isStringLiteralLike(consumer.operator.left) &&
                TESTED_KEYS.has(consumer.operator.left.text)
            );
        if (consumer.kind === "member") {
            const key = keyOf(consumer.access);
            if (key === "children") return listUse(consumer.access);
            if (key === "name") return true;
            return (
                key !== undefined &&
                READ_KEYS.has(key) &&
                opaqueUse(consumer.access)
            );
        }
        return bound(site, nodes, nodeUse);
    };
    /** A value the runtime answers whose own members it does not: `_gpu`, `material`, `skeleton`. */
    const opaqueUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        return held(site) || tested(site);
    };
    const listUse = (expression: ts.Expression): boolean => {
        const site = outer(expression);
        if (held(site) || tested(site) || isArrayTest(site)) return true;
        const consumer = valueConsumer(site);
        if (consumer.kind === "iterated") {
            const list = consumer.loop.initializer;
            const declaration =
                ts.isVariableDeclarationList(list) &&
                list.declarations.length === 1
                    ? list.declarations[0]!
                    : undefined;
            return (
                declaration !== undefined &&
                ts.isIdentifier(declaration.name) &&
                follow(declaration.name, nodes, nodeUse)
            );
        }
        if (consumer.kind === "member") {
            if (ts.isElementAccessExpression(consumer.access))
                return nodeUse(consumer.access);
            return keyOf(consumer.access) === "length";
        }
        return bound(site, lists, listUse);
    };
    return listUse(entities);
}
