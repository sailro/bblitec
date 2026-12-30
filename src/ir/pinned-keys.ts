import ts from "typescript";
import { CONTAINER_METHOD_FACTS } from "../compiler/library-call-facts.js";
import { engineBodies } from "../compiler/engine-bodies.js";
import { resolvedSymbol, symbolPropertyKey } from "../compiler/symbols.js";
import {
    isAssignmentExpression,
    unwrapExpression,
} from "../compiler/syntax.js";
import { fieldNameOf } from "./model.js";

type Names = ReadonlySet<string>;

const answers = new WeakMap<ts.Expression, readonly string[] | null>();

/**
 * The names a key of the pinned source may be: the ones its type lists, or
 * the ones the source gives the variable or the parameter it reads.
 * Undefined where they are not all written there.
 */
export function pinnedKeyNames(
    key: ts.Expression,
): readonly string[] | undefined {
    let names = answers.get(key);
    if (names === undefined) {
        const found = keyNames(key, new Set());
        answers.set(key, (names = found ? [...found] : null));
    }
    return names ?? undefined;
}

/** `met`: the declarations being read, one that comes back adding no name. */
function keyNames(
    key: ts.Expression,
    met: Set<ts.Declaration>,
): Names | undefined {
    const { checker } = engineBodies();
    const node = unwrapExpression(key);
    const symbol = symbolPropertyKey(checker, node);
    if (symbol !== undefined) return new Set([fieldNameOf(symbol)]);
    return (
        writtenNames(node, met) ?? typeNames(checker.getTypeAtLocation(node))
    );
}

/** The names a type lists. */
function typeNames(type: ts.Type): Names | undefined {
    const constraint =
        engineBodies().checker.getBaseConstraintOfType(type) ?? type;
    const members = constraint.isUnion() ? constraint.types : [constraint];
    if (
        members.every(
            (member) => member.isStringLiteral() || member.isNumberLiteral(),
        )
    )
        return new Set(members.map((member) => String(member.value)));
    return undefined;
}

/** The names the source writes where a key gets its value. */
function writtenNames(
    node: ts.Expression,
    met: Set<ts.Declaration>,
): Names | undefined {
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
        return new Set([node.text]);
    if (ts.isConditionalExpression(node))
        return allNames(
            [node.whenTrue, node.whenFalse].map((each) => keyNames(each, met)),
        );
    if (ts.isElementAccessExpression(node))
        return declaredNames(unwrapExpression(node.expression), met, (table) =>
            tableNames(table, met),
        );
    return declaredNames(node, met, keyNames, (declaration) => {
        const list = declaration.parent;
        return ts.isVariableDeclarationList(list) &&
            ts.isForOfStatement(list.parent)
            ? elementNames(list.parent.expression, met)
            : undefined;
    });
}

/** The names each property of a table's literal may be. */
function tableNames(
    table: ts.Expression,
    met: Set<ts.Declaration>,
): Names | undefined {
    const node = unwrapExpression(table);
    return ts.isObjectLiteralExpression(node)
        ? allNames(
              node.properties.map((property) =>
                  ts.isPropertyAssignment(property)
                      ? keyNames(property.initializer, met)
                      : undefined,
              ),
          )
        : undefined;
}

/** The names each element of a list may be. */
function elementNames(
    list: ts.Expression,
    met: Set<ts.Declaration>,
): Names | undefined {
    const node = unwrapExpression(list);
    if (ts.isArrayLiteralExpression(node))
        return allNames(
            node.elements.map((element) =>
                ts.isSpreadElement(element)
                    ? elementNames(element.expression, met)
                    : keyNames(element, met),
            ),
        );
    return declaredNames(node, met, elementNames);
}

const READ_METHODS = new Set(
    [...CONTAINER_METHOD_FACTS].flatMap(([method, { receiver }]) =>
        method.startsWith("Array.prototype.") && receiver === "reads"
            ? [method.slice("Array.prototype.".length)]
            : [],
    ),
);

const isChanged = (element: ts.Expression): boolean =>
    ts.isDeleteExpression(element.parent) ||
    (isAssignmentExpression(element.parent) && element.parent.left === element);

/** Whether a list or a table keeps the elements its literal has: each use of its name reads one. */
function isOnlyRead(
    declaration: ts.VariableDeclaration | ts.ParameterDeclaration,
): boolean {
    const { checker } = engineBodies();
    const { name } = declaration;
    const symbol = ts.isIdentifier(name) && resolvedSymbol(checker, name);
    if (
        !symbol ||
        ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export
    )
        return false;
    const reads = (use: ts.Expression): boolean => {
        let read: ts.Node = use;
        while (
            ts.isExpression(read.parent) &&
            unwrapExpression(read.parent) === use
        )
            read = read.parent;
        const { parent } = read;
        if (ts.isPropertyAccessExpression(parent))
            return (
                parent.name.text === "length" ||
                READ_METHODS.has(parent.name.text)
            );
        if (ts.isElementAccessExpression(parent))
            return parent.expression === read && !isChanged(parent);
        return (
            ts.isSpreadElement(parent) ||
            (ts.isForOfStatement(parent) && parent.expression === read)
        );
    };
    const visit = (node: ts.Node): boolean =>
        ts.isIdentifier(node) &&
        node !== name &&
        node.text === symbol.name &&
        resolvedSymbol(checker, node) === symbol
            ? reads(node)
            : ts.forEachChild(node, (child) => !visit(child)) !== true;
    return visit(declaration.getSourceFile());
}

/** What `read` finds of all the values the source gives a constant or a parameter. */
function declaredNames(
    node: ts.Expression,
    met: Set<ts.Declaration>,
    read: (value: ts.Expression, met: Set<ts.Declaration>) => Names | undefined,
    otherwise?: (declaration: ts.VariableDeclaration) => Names | undefined,
): Names | undefined {
    const declaration = ts.isIdentifier(node)
        ? resolvedSymbol(engineBodies().checker, node)?.valueDeclaration
        : undefined;
    if (!declaration) return undefined;
    if (met.has(declaration)) return new Set();
    met.add(declaration);
    if (
        read !== keyNames &&
        (ts.isVariableDeclaration(declaration) ||
            ts.isParameter(declaration)) &&
        !isOnlyRead(declaration)
    )
        return undefined;
    if (ts.isVariableDeclaration(declaration)) {
        if (!(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const))
            return undefined;
        return declaration.initializer
            ? read(declaration.initializer, met)
            : otherwise?.(declaration);
    }
    if (
        !ts.isParameter(declaration) ||
        declaration.dotDotDotToken ||
        declaration.initializer ||
        !ts.isFunctionDeclaration(declaration.parent)
    )
        return undefined;
    const index = declaration.parent.parameters.indexOf(declaration);
    return allNames(
        engineBodies()
            .callsOf(declaration.parent)
            ?.map(({ arguments: given }) => {
                const value = given[index];
                return value && !given.some(ts.isSpreadElement)
                    ? read(value, met)
                    : undefined;
            }),
    );
}

function allNames(
    each: readonly (Names | undefined)[] | undefined,
): Names | undefined {
    if (!each) return undefined;
    const all = new Set<string>();
    for (const names of each) {
        if (!names) return undefined;
        for (const name of names) all.add(name);
    }
    return all;
}
