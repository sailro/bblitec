/**
 * The Window's own properties, which the host answers (`innerWidth`,
 * `onresize`). The native Window object holds the program's properties alone
 * (`window.hook = ...`), so a store to one of the host's would be lost.
 */
import type ts from "typescript";
import { isHostProperty, isTopLevelWindow } from "../compiler/symbols.js";
import { definedProperties, libraryArguments } from "./literals.js";
import { generationValue, unview } from "./engine.js";
import {
    localInitializer,
    type IrExpression,
    type IrProgram,
} from "./model.js";
import { refusalUnit, refuse } from "./refusal.js";
import { walkFunction } from "./walk.js";

/** Whether an expression is the Window, by one of its names or a local that holds it from its start. */
function readsWindow(expression: IrExpression): boolean {
    const read = unview(expression);
    if (read.kind === "global") return isTopLevelWindow(read.name);
    const held =
        read.kind === "local" ? localInitializer(read.local) : undefined;
    return held !== undefined && readsWindow(held);
}

/** Refuses each write, delete or definition of a host property (`isHostProperty`) of the Window. */
export function refuseHostPropertyWrites(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const check = (
        node: ts.Node,
        object: IrExpression,
        names: () => readonly unknown[],
    ): void => {
        if (!readsWindow(object)) return;
        const name = names().find(
            (each): each is string =>
                typeof each === "string" && isHostProperty(checker, each),
        );
        if (name !== undefined)
            refusalUnit(
                node,
                () =>
                    refuse(
                        node,
                        `A write to the Window's own property ${name}, which the host answers, is not spelled yet.`,
                    ),
                () => undefined,
            );
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            switch (expression.kind) {
                case "assign":
                case "update":
                case "delete": {
                    const { target } = expression;
                    if (target.kind === "property")
                        check(expression.node, target.object, () => [
                            target.name,
                        ]);
                    else if (target.kind === "element")
                        check(expression.node, target.object, () => [
                            generationValue(target.index),
                        ]);
                    return;
                }
                case "call": {
                    const defined = definedProperties(expression);
                    if (defined)
                        check(expression.node, defined.object, () => [
                            ...defined.descriptors.keys(),
                        ]);
                    const [object, ...sources] =
                        libraryArguments(expression, "Object.assign") ?? [];
                    if (object)
                        for (const source of sources)
                            check(expression.node, object, () =>
                                checker
                                    .getPropertiesOfType(source.type)
                                    .map((each) => each.name),
                            );
                }
            }
        });
}
