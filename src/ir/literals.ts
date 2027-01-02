/** Object literals of the IR: their layouts, their members and what they read. */
import type ts from "typescript";
import { fieldNameOf, isSymbolKey, unview } from "./model.js";
import type {
    IrExpression,
    IrField,
    IrLayout,
    IrLocal,
    IrObjectMember,
} from "./model.js";
import { walker } from "./walk.js";

/** A new literal layout of `fields`, created at `site`, added to `layouts`. */
export function addLiteralLayout(
    layouts: IrLayout[],
    site: ts.Node,
    fields: IrField[],
): IrLayout {
    const layout: IrLayout = {
        id: layouts.length,
        site,
        kind: "literal",
        fields,
    };
    layouts.push(layout);
    return layout;
}

/** The properties a type names that are fields, in the checker's order: one keyed by a symbol is none, but `Symbol.iterator`'s. */
export function typeProperties(
    checker: ts.TypeChecker,
    type: ts.Type,
): { readonly name: string; readonly property: ts.Symbol }[] {
    return checker.getPropertiesOfType(type).flatMap((property) => {
        const name = fieldNameOf(property.name);
        return isSymbolKey(name) ? [] : [{ name, property }];
    });
}

/** `typeProperties` as layout fields. */
export function typeFields(checker: ts.TypeChecker, type: ts.Type): IrField[] {
    return typeProperties(checker, type).map(({ name, property }) => ({
        name,
        type: checker.getTypeOfSymbol(property),
    }));
}

/** The field of `layout` named `name`, added with `type` where it has none. */
export function fieldSlot(
    { fields }: IrLayout,
    name: string,
    type: ts.Type,
): number {
    const known = fields.findIndex((each) => each.name === name);
    return known < 0 ? fields.push({ name, type }) - 1 : known;
}

/** A literal and its members, none for another expression. */
export function literalMembers(value: IrExpression):
    | {
          readonly layout: IrLayout;
          readonly members: readonly IrObjectMember[];
      }
    | undefined {
    const literal = unview(value);
    return literal.kind === "object"
        ? {
              layout: literal.layout,
              members: literal.fields.map((each, field) => ({
                  kind: "field",
                  field,
                  value: each,
              })),
          }
        : literal.kind === "object-members"
          ? literal
          : undefined;
}

/** A literal's fields by name, none where it has other members. */
export function namedFields(
    value: IrExpression,
): ReadonlyMap<string, IrExpression> | undefined {
    const literal = literalMembers(value);
    if (!literal) return undefined;
    const named = new Map<string, IrExpression>();
    for (const member of literal.members) {
        if (member.kind !== "field") return undefined;
        named.set(literal.layout.fields[member.field]!.name, member.value);
    }
    return named;
}

/** The arguments of a call of the library function `name`. */
export function libraryArguments(
    value: IrExpression | undefined,
    name: string,
): readonly IrExpression[] | undefined {
    const call = value && unview(value);
    return call?.kind === "call" &&
        call.callee.kind === "intrinsic" &&
        call.callee.name === name &&
        call.arguments.every((each) => !each.spread)
        ? call.arguments.map((each) => each.value)
        : undefined;
}

/** The object a call defines properties on, and the descriptor of each. */
export function definedProperties(value: IrExpression):
    | {
          readonly object: IrExpression;
          readonly descriptors: ReadonlyMap<string, IrExpression>;
      }
    | undefined {
    const one = libraryArguments(value, "Object.defineProperty");
    if (one) {
        const [object, key, descriptor] = one;
        const name = key && unview(key);
        return object &&
            descriptor &&
            name?.kind === "constant" &&
            typeof name.value === "string"
            ? { object, descriptors: new Map([[name.value, descriptor]]) }
            : undefined;
    }
    const [object, given] =
        libraryArguments(value, "Object.defineProperties") ?? [];
    const descriptors = given && namedFields(given);
    return object && descriptors ? { object, descriptors } : undefined;
}

/** A store on an object: of a name, unless only the run time knows it, and what it stores, where that is known. */
export interface NamedStore {
    readonly name?: string;
    readonly value?: IrExpression;
}

/** What copying a literal onto an object stores on it: anything where it is no literal. */
function copiedStores(source: IrExpression): readonly NamedStore[] {
    const literal = literalMembers(source);
    return (
        literal?.members.map((member) =>
            member.kind === "field" || member.kind === "accessor"
                ? {
                      name: literal.layout.fields[member.field]!.name,
                      ...(member.kind === "field" && { value: member.value }),
                  }
                : {},
        ) ?? [{}]
    );
}

/** The object a library call stores properties on, as an assignment to each would, and those stores; undefined for another expression. */
export function libraryStores(value: IrExpression):
    | {
          readonly object: IrExpression;
          readonly stores: readonly NamedStore[];
      }
    | undefined {
    if (value.kind !== "call" || value.callee.kind !== "intrinsic")
        return undefined;
    const object = value.arguments[0]?.value;
    if (!object) return undefined;
    switch (value.callee.name) {
        case "Object.assign":
            return {
                object,
                stores: value.arguments
                    .slice(1)
                    .flatMap((source) =>
                        source.spread ? [{}] : copiedStores(source.value),
                    ),
            };
        case "Object.defineProperty":
        case "Object.defineProperties":
        case "Reflect.defineProperty": {
            const defined = definedProperties(value);
            return {
                object,
                stores: defined
                    ? [...defined.descriptors].map(([name, descriptor]) => {
                          const stored = namedFields(descriptor)?.get("value");
                          return { name, ...(stored && { value: stored }) };
                      })
                    : [{}],
            };
        }
        default:
            return undefined;
    }
}

/** Whether an expression is, through views, a read of `local`. */
export function isReadOf(
    value: IrExpression | undefined,
    local: IrLocal | undefined,
): boolean {
    const read = value && unview(value);
    return read?.kind === "local" && read.local === local;
}

/** The locals an expression reads, those the closures it makes capture included. */
export function usedLocals(value: IrExpression): ReadonlySet<IrLocal> {
    const used = new Set<IrLocal>();
    walker((each) => {
        if (each.kind === "local") used.add(each.local);
        else if (each.kind === "closure")
            for (const local of each.function.captures) used.add(local);
    }).expression(value);
    return used;
}
