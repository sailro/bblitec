// Screen-space effect task option lowering.
//
// `createScreenSpaceContactShadowsPostProcessTask`,
// `createScreenSpaceGlobalIlluminationPostProcessTask` and
// `createScreenSpaceAmbientOcclusionPostProcessTask` take one config each:
// the textures and camera the task reads, a light direction for the contact
// producer, and the effect's own settings. The textures, camera and light are
// spelled as handles at run time; every setting is resolved statically and
// forwarded whole to the pin's own factory, which clamps them at composition
// (`pinned-screen-space.ts`) -- so a default or a range the pin changes is
// the pin's answer, not this file's.
import { EmissionSet } from "../emission-transaction.js";
import ts from "typescript";
import { handleCppType } from "../data-types.js";
import {
    screenSpaceFacts,
    screenSpaceDeclaresOption,
} from "../../pinned-screen-space.js";
import { doubleLiteral } from "../../cpp-literals.js";
import type { ScreenSpaceTaskManifest } from "../types.js";
import type { EngineOptionContext } from "./engine-options.js";
import {
    compilerTaskDescriptor,
    compilerTaskSpellings,
    descriptorOptions,
    type DecidedTask,
    type TaskDescriptor,
    type TaskSpellings,
} from "./post-process-options.js";

interface CompiledScreenSpaceTask {
    /** The generated factory's arguments after the engine, in order. */
    argumentsCpp: string;
    manifest: ScreenSpaceTaskManifest;
}

/** The config members the task reads as handles rather than settings. */
const HANDLE_OPTIONS = new EmissionSet([
    "name",
    "sourceTexture",
    "depthTexture",
    "targetTexture",
    "camera",
    "lightDirection",
]);

/**
 * One screen-space task of `intrinsic`: its name, settings and which
 * optional textures it names, generation's; the generated factory's
 * arguments after the engine (`bbl::create_screen_space_task_<index>`),
 * the run's. Both pipelines decide it here.
 */
export function decideScreenSpaceTask(
    descriptor: TaskDescriptor,
    intrinsic: string,
    taskIndex: number,
): DecidedTask<ScreenSpaceTaskManifest> {
    const { module } = screenSpaceFacts(intrinsic);
    const name = descriptor.property("name")
        ? descriptor.knownString("name")
        : undefined;
    // The source is a render target rather than any render texture: the
    // pin reads its descriptor's sample count and depth format, sizes its
    // owned targets from it and, for GI, samples its colour at ray hits.
    if (!descriptor.property("sourceTexture"))
        descriptor.fail(
            descriptor.site,
            `${intrinsic} requires a sourceTexture.`,
        );
    if (!descriptor.property("camera"))
        descriptor.fail(descriptor.site, `${intrinsic} requires a camera.`);
    const hasDepthTexture = descriptor.namesTarget("depthTexture");
    const hasTarget = descriptor.namesTarget("targetTexture");
    const lightDirection = decideLightDirection(descriptor, intrinsic);
    const options = descriptorOptions(
        descriptor,
        { module, factory: intrinsic },
        HANDLE_OPTIONS,
    );
    return {
        manifest: {
            taskIndex,
            intrinsic,
            ...(name !== undefined ? { name } : {}),
            options,
            hasTarget,
            hasDepthTexture,
        },
        cpp: (spellings) =>
            `${spellings.target("sourceTexture")}, ` +
            `${spellings.target("depthTexture")}, ` +
            `${spellings.target("targetTexture")}, ` +
            `${spellings.camera("camera")}, ${lightDirection(spellings)}`,
    };
}

/** A screen-space task the entry compiler lowers (`decideScreenSpaceTask`). */
export function compileScreenSpaceTaskOptions(
    context: EngineOptionContext,
    intrinsic: string,
    expression: ts.Expression,
    taskIndex: number,
): CompiledScreenSpaceTask {
    const object = context.expectObjectLiteral(expression);
    const decided = decideScreenSpaceTask(
        compilerTaskDescriptor(context, object),
        intrinsic,
        taskIndex,
    );
    return {
        argumentsCpp: decided.cpp(compilerTaskSpellings(context, object)),
        manifest: decided.manifest,
    };
}

/**
 * The contact producer's `lightDirection`: the pin keeps the object it was
 * handed and normalizes it every frame. A light's own `direction` is that
 * light's record, read live; a literal is kept as the value it spells. An
 * effect whose config declares none reads none.
 */
function decideLightDirection(
    descriptor: TaskDescriptor,
    intrinsic: string,
): (spellings: TaskSpellings) => string {
    const site = descriptor.property("lightDirection");
    if (!screenSpaceDeclaresOption(intrinsic, "lightDirection")) {
        if (site)
            descriptor.fail(site, `${intrinsic} reads no lightDirection.`);
        return () => "bbl::ScreenSpaceLightDirection{}";
    }
    if (!site)
        descriptor.fail(
            descriptor.site,
            `${intrinsic} requires a lightDirection.`,
        );
    if (!descriptor.isObject("lightDirection"))
        return (spellings) =>
            `bbl::ScreenSpaceLightDirection{${spellings.light("lightDirection")}, bbl::Vec3d{}}`;
    const literal = descriptor.object("lightDirection");
    const component = (field: string): string => {
        if (!literal.property(field))
            literal.fail(literal.site, `lightDirection is missing '${field}'.`);
        return doubleLiteral(
            literal.knownNumber(field, `lightDirection.${field}`),
        );
    };
    const direction =
        `bbl::ScreenSpaceLightDirection{${handleCppType("light")}{}, bbl::Vec3d{` +
        `${component("x")}, ${component("y")}, ${component("z")}}}`;
    return () => direction;
}
