/**
 * A linear-depth material's variant, registered the way every other reached
 * shader program is.
 *
 * The program itself is not written here: `LinearDepthLowerer` folds it out
 * of the pin's own `createLinearDepthMaterial` — the two stages from the
 * module constants it references, the declarations and fixed-function state
 * from the `createShaderMaterial` call it makes — so this module is only the
 * reach. What it adds is the identity rule: the pin names every one of these
 * materials `"linearDepth"` while giving each its own near/far pair, and
 * this port carries a uniform default on the variant, so the planes are part
 * of the variant's name.
 */
import type ts from "typescript";
import { sharedPinnedContext } from "../lowering/context.js";
import {
    LinearDepthLowerer,
    linearDepthVariantName,
    type LinearDepthMaterialOptions,
} from "../lowering/linear-depth-lowerer.js";
import {
    reachFoldedShaderProgram,
    type ShaderMaterialContext,
} from "./shader-material.js";

/**
 * One lowerer per process, for the reason the line family keeps one: the pin
 * does not change between compiles and reconstructing its sources is the
 * expensive half.
 */
let cached: LinearDepthLowerer | undefined;

function linearDepthLowerer(): LinearDepthLowerer {
    if (!cached) {
        cached = new LinearDepthLowerer(sharedPinnedContext());
    }
    return cached;
}

/**
 * The options a reached call takes. `name` refuses rather than being
 * accepted and dropped: the pin names every one of these materials
 * `linearDepth` and this port's variant identity is the plane pair, so a
 * caller's name could not reach anything.
 */
export const LINEAR_DEPTH_OPTIONS: readonly string[] = ["near", "far"];

/**
 * A call's plane pair: each plane the option `plane` finds, a number
 * generation knows (`known`), or the pin's own default where the call
 * names none. The entry compiler's and the IR's engine reach alike.
 */
export function linearDepthPlanes(
    plane: (name: "near" | "far") =>
        | {
              readonly known: number | undefined;
              readonly fail: (message: string) => never;
          }
        | undefined,
): LinearDepthMaterialOptions {
    const lowerer = linearDepthLowerer();
    const read = (name: "near" | "far"): number => {
        const option = plane(name);
        if (!option) return lowerer.defaultPlane(name);
        return (
            option.known ??
            option.fail(
                `A linear-depth material's ${name} plane is a ` +
                    "compile-time number: it is the uniform default " +
                    "the composed variant carries.",
            )
        );
    };
    return { near: read("near"), far: read("far") };
}

export function reachLinearDepthMaterialProgram(
    context: Pick<ShaderMaterialContext, "sceneManifest" | "fail">,
    node: ts.Node,
    options: LinearDepthMaterialOptions,
): { name: string; id: number } {
    return reachFoldedShaderProgram(
        context,
        node,
        linearDepthVariantName(options),
        "linear-depth",
        () => linearDepthLowerer().materialProgram(options),
    );
}
