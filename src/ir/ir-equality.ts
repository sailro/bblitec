/**
 * Whether two expressions of the IR are one expression (`sameIrExpr`).
 */
import type { IrClosedMethodTarget, IrExpression } from "./model.js";
import { unview } from "./engine.js";

export function sameClosedTargets(
    a: readonly IrClosedMethodTarget[] | undefined,
    b: readonly IrClosedMethodTarget[] | undefined,
): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    return a.every(
        (target, index) =>
            target.kind === b[index]!.kind && target.fn === b[index]!.fn,
    );
}

export function sameIrExpr(
    a: IrExpression,
    b: IrExpression,
    depth = 0,
    extra?: (a: IrExpression, b: IrExpression) => boolean,
): boolean {
    if (a === b) return true;
    if (depth > 32) return false;
    if (extra && !extra(a, b)) return false;
    const x = unview(a);
    const y = unview(b);
    if (x === y) return true;
    if (x.kind !== y.kind) return false;
    if (extra && (x !== a || y !== b) && !extra(x, y)) return false;
    const next = depth + 1;
    switch (x.kind) {
        case "constant":
            return Object.is(x.value, (y as typeof x).value);
        case "local":
            return x.local === (y as typeof x).local;
        case "global":
        case "unbound":
            return x.name === (y as typeof x).name;
        case "this":
            return true;
        case "property": {
            const py = y as typeof x;
            return (
                x.name === py.name &&
                x.optional === py.optional &&
                sameIrExpr(x.object, py.object, next, extra)
            );
        }
        case "element": {
            const ey = y as typeof x;
            return (
                x.optional === ey.optional &&
                sameIrExpr(x.object, ey.object, next, extra) &&
                sameIrExpr(x.index, ey.index, next, extra)
            );
        }
        case "optional-chain":
            return sameIrExpr(x.value, (y as typeof x).value, next, extra);
        case "unary": {
            const uy = y as typeof x;
            return (
                x.operator === uy.operator &&
                sameIrExpr(x.operand, uy.operand, next, extra)
            );
        }
        case "binary": {
            const by = y as typeof x;
            return (
                x.operator === by.operator &&
                sameIrExpr(x.left, by.left, next, extra) &&
                sameIrExpr(x.right, by.right, next, extra)
            );
        }
        case "logical": {
            const ly = y as typeof x;
            return (
                x.operator === ly.operator &&
                sameIrExpr(x.left, ly.left, next, extra) &&
                sameIrExpr(x.right, ly.right, next, extra)
            );
        }
        case "conditional": {
            const cy = y as typeof x;
            return (
                sameIrExpr(x.test, cy.test, next, extra) &&
                sameIrExpr(x.then, cy.then, next, extra) &&
                sameIrExpr(x.otherwise, cy.otherwise, next, extra)
            );
        }
        case "array": {
            const ay = y as typeof x;
            return (
                x.elements.length === ay.elements.length &&
                x.elements.every(
                    (el, i) =>
                        el.spread === ay.elements[i]!.spread &&
                        sameIrExpr(
                            el.value,
                            ay.elements[i]!.value,
                            next,
                            extra,
                        ),
                )
            );
        }
        case "object": {
            const oy = y as typeof x;
            return (
                x.layout.fields.length === oy.layout.fields.length &&
                x.layout.fields.every(
                    (f, i) => f.name === oy.layout.fields[i]!.name,
                ) &&
                x.fields.length === oy.fields.length &&
                x.fields.every((f, i) =>
                    sameIrExpr(f, oy.fields[i]!, next, extra),
                )
            );
        }
        case "object-members": {
            const my = y as typeof x;
            return (
                x.members.length === my.members.length &&
                x.members.every((m, i) => {
                    const bm = my.members[i]!;
                    if (m.kind !== bm.kind) return false;
                    if (m.kind === "field" && bm.kind === "field")
                        return (
                            x.layout.fields[m.field]!.name ===
                                my.layout.fields[bm.field]!.name &&
                            sameIrExpr(m.value, bm.value, next, extra)
                        );
                    if (m.kind === "spread" && bm.kind === "spread")
                        return sameIrExpr(m.value, bm.value, next, extra);
                    return false;
                })
            );
        }
        case "call": {
            const cy = y as typeof x;
            if (x.callee.kind !== cy.callee.kind || x.optional !== cy.optional)
                return false;
            let sameCallee = false;
            if (x.callee.kind === "intrinsic" && cy.callee.kind === "intrinsic")
                sameCallee =
                    x.callee.name === cy.callee.name &&
                    x.callee.optional === cy.callee.optional &&
                    ((x.callee.receiver === undefined &&
                        cy.callee.receiver === undefined) ||
                        (x.callee.receiver !== undefined &&
                            cy.callee.receiver !== undefined &&
                            sameIrExpr(
                                x.callee.receiver,
                                cy.callee.receiver,
                                next,
                                extra,
                            )));
            else if (
                x.callee.kind === "function" &&
                cy.callee.kind === "function"
            )
                sameCallee = x.callee.function === cy.callee.function;
            else if (x.callee.kind === "value" && cy.callee.kind === "value")
                sameCallee = sameIrExpr(
                    x.callee.value,
                    cy.callee.value,
                    next,
                    extra,
                );
            else if (x.callee.kind === "method" && cy.callee.kind === "method")
                sameCallee =
                    x.callee.name === cy.callee.name &&
                    x.callee.optional === cy.callee.optional &&
                    sameIrExpr(
                        x.callee.receiver,
                        cy.callee.receiver,
                        next,
                        extra,
                    );
            return (
                sameCallee &&
                x.arguments.length === cy.arguments.length &&
                x.arguments.every(
                    (arg, i) =>
                        arg.spread === cy.arguments[i]!.spread &&
                        sameIrExpr(
                            arg.value,
                            cy.arguments[i]!.value,
                            next,
                            extra,
                        ),
                )
            );
        }
        default:
            return false;
    }
}
