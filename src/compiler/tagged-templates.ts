// Tagged templates: `tag\`a${x}b\`` calls `tag` with the site's strings
// array -- frozen, created once per site and realm, its `raw` array beside
// it -- followed by the substitutions, evaluated left to right.
// `String.raw` is the concatenation of the raw strings and substitutions.
import ts from "typescript";
import { libraryName } from "./symbols.js";

/** Whether an expression is typed as a tagged template's strings array. */
export function isTemplateStringsArray(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    const { symbol } = checker.getTypeAtLocation(expression);
    return libraryName(symbol) === "TemplateStringsArray";
}
