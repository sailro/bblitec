import ts from "typescript";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { KEYED_COLLECTIONS } from "./receiver-methods.js";
import { libraryName, programChecker } from "./symbols.js";
import { isTypeAssertion, unwrapTypePreserving } from "./syntax.js";

/** An assertion or an initialized declaration whose type node names a keyed collection. */
type CollectionSite =
    | ts.AsExpression
    | ts.TypeAssertion
    | ((
          | ts.VariableDeclaration
          | ts.ParameterDeclaration
          | ts.PropertyDeclaration
      ) & {
          readonly type: ts.TypeNode;
          readonly initializer: ts.Expression;
      });

/** Whether a type node names a keyed collection (`Map`, `ReadonlySet`, ...). */
function namesCollection(type: ts.TypeNode | undefined): boolean {
    return (
        type !== undefined &&
        ts.isTypeReferenceNode(type) &&
        KEYED_COLLECTIONS.has(
            (ts.isIdentifier(type.typeName)
                ? type.typeName
                : type.typeName.right
            ).text,
        )
    );
}

/** Whether a node is a {@link CollectionSite}: syntax only, nothing typed. */
function isCollectionSite(node: ts.Node): node is CollectionSite {
    return isTypeAssertion(node)
        ? namesCollection(node.type)
        : (ts.isVariableDeclaration(node) ||
              ts.isParameter(node) ||
              ts.isPropertyDeclaration(node)) &&
              node.initializer !== undefined &&
              namesCollection(node.type);
}

/**
 * The operand an assertion retypes: `x as unknown as T` retypes the value
 * `x` holds, past the assertions to an untyped type between them.
 */
function assertedOperand(
    checker: ts.TypeChecker,
    assertion: ts.AsExpression | ts.TypeAssertion,
): ts.Expression {
    let operand = unwrapTypePreserving(assertion.expression);
    while (
        isTypeAssertion(operand) &&
        (checker.getTypeAtLocation(operand).flags &
            (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !==
            0
    )
        operand = unwrapTypePreserving(operand.expression);
    return operand;
}

/** The program's collection sites, in source order. */
function collectionSites(program: ts.Program): readonly CollectionSite[] {
    const sites: CollectionSite[] = [];
    for (const source of program.getSourceFiles())
        if (!source.isDeclarationFile)
            forEachAnalysisNode(
                source,
                (node) => {
                    if (isCollectionSite(node)) sites.push(node);
                },
                { types: "skip" },
            );
    return sites;
}

/** A pure function of the checked program. */
const views = new WeakMap<ts.Program, ReadonlySet<ts.Type>>();

/**
 * The keyed collection types (`Map`, `ReadonlyMap`, `Set`, ...) naming an
 * object the program implements itself, by a cast (`view as ReadonlyMap<K,
 * V>`) or an annotated declaration's initializer. Only a type node naming a
 * keyed collection is typed: creating other types earlier would reorder the
 * checker's unions, and the properties mapped over them.
 */
export function collectionViews(program: ts.Program): ReadonlySet<ts.Type> {
    const known = views.get(program);
    if (known) return known;
    const checker = programChecker(program);
    const found = new Set<ts.Type>();
    for (const site of collectionSites(program)) {
        const named = checker.getTypeAtLocation(site.type);
        const own = checker.getTypeAtLocation(
            isTypeAssertion(site)
                ? assertedOperand(checker, site)
                : site.initializer,
        );
        if (
            KEYED_COLLECTIONS.has(libraryName(named) ?? "") &&
            (own.flags & ts.TypeFlags.Object) !== 0 &&
            !KEYED_COLLECTIONS.has(libraryName(own) ?? "")
        )
            found.add(named);
    }
    views.set(program, found);
    return found;
}
