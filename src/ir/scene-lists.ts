/**
 * A scene's lists (`scene.meshes`, `scene.lights`) are what its operations
 * made renderables and light slots of: a program reads them as they are, and
 * changes them through those operations alone.
 */
import type ts from "typescript";
import { CONTAINER_METHOD_FACTS } from "../compiler/library-call-facts.js";
import {
    localInitializer,
    unview,
    type IrExpression,
    type IrProgram,
} from "./model.js";
import { refusalUnit, refuse } from "./refusal.js";
import { engineHandleKind } from "./storage-types.js";
import { walkFunction } from "./walk.js";

/** The scene list an expression reads, itself or through a local that holds it from its start. */
function sceneList(expression: IrExpression): string | undefined {
    const read = unview(expression);
    if (read.kind === "local") {
        const held = localInitializer(read.local);
        return held && sceneList(held);
    }
    return read.kind === "property" &&
        (read.name === "meshes" || read.name === "lights") &&
        engineHandleKind(read.object.type) === "scene"
        ? read.name
        : undefined;
}

/** Refuses each write of a scene's list the source shows; the list refuses another one where it runs. */
export function refuseSceneListWrites(program: IrProgram): void {
    const check = (node: ts.Node, list: IrExpression): void => {
        const name = sceneList(list);
        if (name !== undefined)
            refusalUnit(
                node,
                () =>
                    refuse(
                        node,
                        `A write to scene.${name}, which addToScene and removeFromScene alone change, is not spelled.`,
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
                    if (target.kind === "element")
                        check(expression.node, target.object);
                    // `scene.lights.length = 0` has its own spelling.
                    else if (
                        target.kind === "property" &&
                        target.name === "length" &&
                        !(
                            unview(target.object).kind === "property" &&
                            sceneList(target.object) === "lights"
                        )
                    )
                        check(expression.node, target.object);
                    return;
                }
                case "call": {
                    const { callee } = expression;
                    if (
                        callee.kind === "intrinsic" &&
                        callee.receiver &&
                        (CONTAINER_METHOD_FACTS.get(callee.name)?.receiver ??
                            "reads") !== "reads"
                    )
                        check(expression.node, callee.receiver);
                }
            }
        });
}
