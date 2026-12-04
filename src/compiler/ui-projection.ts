
import ts from "typescript";
import { type UiMarkupShape } from "./ui-markup-values.js";


type UiMarkupPart =
    | string
    | { kind: "text"; expression: ts.Expression }
    | UiStoredMarkup
    | UiMarkupBranching;

/**
 * A stored markup value: one of its authored shapes, chosen at run time by
 * the fixed fragments the string holds. `value` is the snapshot a branch
 * that settled the shape reads again.
 */
interface UiStoredMarkup {
    kind: "stored";
    expression: ts.Expression;
    shapes: readonly UiMarkupShape[];
    value?: string;
}

/** A condition's two continuations, or a runtime text equal to one of closed authored texts. */
type UiMarkupBranching =
    | {
          kind: "choice";
          condition: ts.Expression;
          yes: UiMarkupPart[];
          no: UiMarkupPart[];
      }
    | {
          kind: "selected";
          expression: ts.Expression;
          alternatives: readonly string[];
      };
















