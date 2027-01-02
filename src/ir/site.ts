import { basename } from "node:path";
import type ts from "typescript";

const sites = new WeakMap<ts.Node, string>();

/** A node's source position: file, line, column. */
export function site(node: ts.Node): string {
    let known = sites.get(node);
    if (known === undefined) sites.set(node, (known = position(node)));
    return known;
}

function position(node: ts.Node): string {
    const file = node.getSourceFile();
    const { line, character } = file.getLineAndCharacterOfPosition(
        node.getStart(file),
    );
    return `${basename(file.fileName)}:${line + 1}:${character + 1}`;
}
