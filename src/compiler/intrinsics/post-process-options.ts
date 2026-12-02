// Post-process pass option lowering.
//
// Every effect Babylon Lite ships calls one `createPostProcessTask` with the
// same settings — a source texture, an optional target, a sampling mode, an
// alpha mode, a viewport and a clear flag — plus its own `_shader` record. So
// this compiles the shared half once, reads the record half out of
// `POST_PROCESS_EFFECTS`, and forwards every remaining option to the pin's own
// factory rather than deciding which of them its text reads. A property that
// does not resolve statically is refused; one that does reaches the composer,
// so an option the pin starts branching on needs no compiler change.
import { EmissionSet } from "../emission-transaction.js";
import ts from "typescript";
import { handleCppType } from "../data-types.js";
import {
    pinnedOptionDeclares,
    pinnedOptionKind,
    pinnedOptionNames,
    type PinnedFactory,
    type PinnedOptionKind,
} from "./pinned-options.js";
import {
    COMPOSITE_PASS_SETTINGS,
    POST_PROCESS_PASS_SETTINGS,
    postProcessComposite,
    postProcessEffect,
    slotOption,
    type PostProcessComposite,
    type PostProcessEffect,
} from "../../post-process-effects.js";
import { doubleLiteral, stringLiteral } from "../../cpp-literals.js";
import type { LoweringServices } from "../lowering-services.js";
import {
    compileRenderTargetSampleCount,
    compileStaticNumber,
    pinnedEnumMemberName,
    staticNumberValue,
} from "../option-helpers.js";
import { tableEntry, type TableOption } from "../table-options.js";
import type {
    PostProcessCompositeManifest,
    PostProcessOptionValue,
    PostProcessTaskManifest,
    Value,
} from "../types.js";
import {
    compileTextureReference,
    noteSampledTextureSamples,
    optionalRenderTarget,
    requiredObjectNumber,
    type EngineOptionContext,
} from "./engine-options.js";

const postProcessSampling: TableOption = {
    table: {
        nearest: "bbl::PostProcessSampling::nearest",
        linear: "bbl::PostProcessSampling::linear",
    },
    refusal: (mode) =>
        `Post-process sourceSamplingMode must be 'nearest' or 'linear', received '${mode}'.`,
    name: "post-process sampling mode",
    label: "sampling",
};

/**
 * A frame-graph task's descriptor (an object literal) as a pipeline reads
 * it: its named properties and what generation knows of each, which the
 * composed pass and its manifest record take; `fail` refuses at a node of
 * it.
 */
export interface TaskDescriptor extends Pick<LoweringServices, "fail"> {
    /** The descriptor's own site. */
    readonly site: ts.Node;
    /** Its named properties, in source order. */
    readonly names: readonly string[];
    /** The value of the property `name`, where the descriptor names it. */
    property(name: string): ts.Node | undefined;
    /** The string generation knows of the property `name`. */
    knownString(name: string): string;
    /** The number generation knows of the property `name`. */
    knownNumber(name: string, label: string): number;
    /** The number generation knows of the property `name`, or undefined where run time alone knows it. */
    generationNumber(name: string): number | undefined;
    /** Whether the property `name` is an object literal (`object`'s descriptor). */
    isObject(name: string): boolean;
    /** The property `name` as the pinned option of `kind` a factory receives, as generation knows it. */
    optionValue(
        name: string,
        label: string,
        kind: PinnedOptionKind,
    ): PostProcessOptionValue;
    /** Whether the render-target property `name` names a target: one written `undefined` or `null` names none. */
    namesTarget(name: string): boolean;
    /** The member of the pin's `enumName` the property `name` names. */
    enumMember(name: string, enumName: string): string;
    /** The property `name`, an object literal, as a descriptor of its own. */
    object(name: string): TaskDescriptor;
    /** The property `name`, an array literal of object literals, as their descriptors. */
    elements(name: string): readonly TaskDescriptor[];
}

/**
 * How a task takes a texture: a pass's source or another texture it
 * samples, both as colour, or the source a copy reads in any aspect.
 */
export type TextureUse = "pass-source" | "sampled" | "copied";

/** What a task descriptor's properties spell at run time. */
export interface TaskSpellings {
    /** A texture property, as the render-texture reference the frame graph carries, for its `use`. */
    texture(name: string, use: TextureUse): string;
    /** A render-target property's handle; the invalid handle where it names none. */
    target(name: string): string;
    /** A composite's source, the render target it sizes its intermediates from. */
    sourceTarget(name: string): string;
    /** A camera property's handle. */
    camera(name: string): string;
    /** A property reading a light's own `direction`, as the light's handle: the task reads it live. */
    light(name: string): string;
    /** A task property's handle: a scene render task's. */
    task(name: string): string;
    /** A boolean property's condition. */
    condition(name: string): string;
    /** A string property's value at run time, which generation folds to `known` on the path it walks. */
    string(name: string, known: string): string;
    /** The number `field` of an object property, as a `double`. */
    number(name: string, field: string): string;
    /** A render attachment's sample count property, as the native count (`4u`). */
    sampleCount(name: string): string;
    /** A colour property, as a `bbl::Color4`. */
    color4(name: string): string;
}

/** A pass or a composite: what generation records of it, and its creation's options from what the run spells. */
export interface DecidedTask<Manifest> {
    readonly manifest: Manifest;
    readonly cpp: (spellings: TaskSpellings) => string;
}

/** The descriptor's property `name`, which the pass requires. */
function requiredProperty(
    descriptor: TaskDescriptor,
    name: string,
    message = `Frame-graph task requires ${name}.`,
): void {
    if (!descriptor.property(name)) descriptor.fail(descriptor.site, message);
}

/**
 * One post-process pass of `intrinsic`'s effect row: its name, sampling,
 * alpha mode, viewport and the options its factory receives, generation's;
 * its textures, target, viewport lanes, clear flag and camera, the run's.
 */
export function decidePostProcessTask(
    descriptor: TaskDescriptor,
    intrinsic: string,
    shaderIndex: number,
): DecidedTask<PostProcessTaskManifest> {
    const effect = postProcessEffect(intrinsic);
    if (!effect) {
        descriptor.fail(
            descriptor.site,
            `Post-process effect '${intrinsic}' has no reached descriptor.`,
        );
    }
    const name = descriptor.property("name")
        ? descriptor.knownString("name")
        : defaultTaskName(effect);
    // Every texture a pass binds — the source and each of the effect's own —
    // is a sampled `texture_2d<f32>` in the composed WGSL, depth values
    // included: the pin reads those out of a geometry task's colour output.
    for (const texture of ["sourceTexture", ...effect.extraTextures])
        requiredProperty(descriptor, texture);
    const samplingSite = descriptor.property("sourceSamplingMode");
    const sampling = tableEntry(
        descriptor,
        postProcessSampling,
        samplingSite ? descriptor.knownString("sourceSamplingMode") : "linear",
        samplingSite ?? descriptor.site,
    );
    const alphaMode = descriptor.property("alphaMode")
        ? descriptor.knownNumber("alphaMode", "Post-process alphaMode")
        : 0;
    const hasViewport = descriptor.property("viewport") !== undefined;
    if (effect.usesCamera)
        requiredProperty(
            descriptor,
            "camera",
            `${intrinsic} requires a camera.`,
        );
    const options = effectOptions(
        descriptor,
        effect,
        POST_PROCESS_PASS_SETTINGS,
    );
    const params = effect.params.map((slot) =>
        paramValue(descriptor, options, slot),
    );
    return {
        manifest: { shaderIndex, intrinsic: effect.intrinsic, options },
        cpp: (spellings) => {
            const source = spellings.texture("sourceTexture", "pass-source");
            const target = spellings.target("targetTexture");
            const viewport = hasViewport
                ? `bbl::NormalizedViewport{${["x", "y", "width", "height"]
                      .map((field) => spellings.number("viewport", field))
                      .join(", ")}}`
                : "bbl::NormalizedViewport{}";
            const clear = descriptor.property("clear")
                ? spellings.condition("clear")
                : "true";
            const extraTextures = effect.extraTextures.map((option) =>
                spellings.texture(option, "sampled"),
            );
            const camera = effect.usesCamera
                ? spellings.camera("camera")
                : `${handleCppType("camera")}{}`;
            // One pass, in the list a task records: the composites put
            // several there and the caller sees the same task either way.
            return (
                `bbl::PostProcessTaskOptions{${stringLiteral(name)}, ` +
                `{bbl::PostProcessPassOptions{${stringLiteral(name)}, ` +
                `${shaderIndex}u, ${source}, ${target}, ${sampling}, ` +
                `${alphaMode}u, ${hasViewport ? "true" : "false"}, ` +
                `${viewport}, ${clear}, {${extraTextures.join(", ")}}, ` +
                `${camera}, {${params
                    .map((value) => doubleLiteral(value))
                    .join(", ")}}}}}`
            );
        },
    };
}

/**
 * A composite pass, as the inputs its generated factory takes.
 *
 * What the composite does with them — how many passes, over which
 * intermediates, at which sizes — is decided by running the pin's own factory
 * at generation, so nothing about the chain is compiled here. What is compiled
 * is only what the chain reads from the scene: the textures it samples, the
 * target it writes, and the camera its lens model reads.
 *
 * The source must be a render target rather than any render texture, because
 * the composite sizes its own intermediates from it and reads its format. The
 * pin refuses a source without one for the same reason.
 */
export function decidePostProcessComposite(
    descriptor: TaskDescriptor,
    intrinsic: string,
    compositeIndex: number,
): DecidedTask<PostProcessCompositeManifest> {
    const composite = postProcessComposite(intrinsic);
    if (!composite) {
        descriptor.fail(
            descriptor.site,
            `Post-process composite '${intrinsic}' has no reached descriptor.`,
        );
    }
    const name = descriptor.property("name")
        ? descriptor.knownString("name")
        : defaultTaskName(composite);
    requiredProperty(
        descriptor,
        "sourceTexture",
        `${intrinsic} requires a sourceTexture.`,
    );
    for (const option of composite.sourceTasks ?? [])
        requiredProperty(
            descriptor,
            option,
            `${intrinsic} requires '${option}'.`,
        );
    for (const option of composite.extraTextures)
        requiredProperty(descriptor, option);
    if (composite.usesCamera)
        requiredProperty(
            descriptor,
            "camera",
            `${intrinsic} requires a camera.`,
        );
    // A composite reads the pass settings itself and forwards them to the
    // pass it ends on, so they are its options rather than the framework's:
    // only the name and the textures are consumed here. A `clear: false` that
    // stopped at this boundary would compose the pin's default instead.
    const options = effectOptions(descriptor, composite, [
        ...COMPOSITE_PASS_SETTINGS,
        ...(composite.sourceTasks ?? []),
    ]);
    return {
        manifest: {
            compositeIndex,
            intrinsic,
            options,
            hasTarget: descriptor.namesTarget("targetTexture"),
        },
        cpp: (spellings) => {
            const source = spellings.sourceTarget("sourceTexture");
            const target = spellings.target("targetTexture");
            const sourceTasks = (composite.sourceTasks ?? []).map((option) =>
                spellings.task(option),
            );
            const extraTextures = composite.extraTextures.map((option) =>
                spellings.texture(option, "sampled"),
            );
            const camera = composite.usesCamera
                ? spellings.camera("camera")
                : `${handleCppType("camera")}{}`;
            return (
                `bbl::PostProcessCompositeInputs{${stringLiteral(name)}, ` +
                `${source}, {${extraTextures.join(", ")}}, ${target}, ` +
                `${camera}, {${sourceTasks.join(", ")}}}`
            );
        },
    };
}

/** Everything on the descriptor the pass itself does not read. */
function effectOptions(
    descriptor: TaskDescriptor,
    effect: PostProcessEffect | PostProcessComposite,
    handledSettings: readonly string[],
): Record<string, PostProcessOptionValue> {
    const handled = new EmissionSet([
        ...handledSettings,
        ...effect.extraTextures,
        ...(effect.usesCamera ? ["camera"] : []),
    ]);
    return descriptorOptions(
        descriptor,
        { module: effect.module, factory: effect.intrinsic },
        handled,
    );
}

/**
 * Every named property of a task descriptor the caller did not read
 * itself, statically resolved: the settings a pinned factory receives
 * whole. Each is compiled as the shape the factory's config interface
 * declares for it, and a key the config does not declare is refused by
 * name — the factory would take its default for it silently.
 */
export function descriptorOptions(
    descriptor: TaskDescriptor,
    factory: PinnedFactory,
    handled: ReadonlySet<string>,
): Record<string, PostProcessOptionValue> {
    const options: Record<string, PostProcessOptionValue> = {};
    for (const key of descriptor.names) {
        if (handled.has(key)) continue;
        const site = descriptor.property(key) ?? descriptor.site;
        if (key === "resolveTexture" && pinnedOptionDeclares(factory, key)) {
            // Native fullscreen passes have no resolve attachment. An absent
            // resolve is the pin's ordinary single-output pass.
            if (descriptor.namesTarget(key))
                descriptor.fail(
                    site,
                    `${factory.factory} option 'resolveTexture' requires a native post-process resolve attachment.`,
                );
            continue;
        }
        const kind = pinnedOptionKind(factory, key);
        if (!kind) {
            descriptor.fail(
                site,
                `${factory.factory} does not declare option '${key}'; its ` +
                    `config declares [${pinnedOptionNames(factory).join(", ")}].`,
            );
        }
        options[key] = descriptor.optionValue(
            key,
            `${factory.factory} option '${key}'`,
            kind,
        );
    }
    return options;
}

interface CompiledPostProcessTask {
    cpp: string;
    manifest: PostProcessTaskManifest;
}

/** A post-process pass the entry compiler lowers (`decidePostProcessTask`). */
export function compilePostProcessTaskOptions(
    context: EngineOptionContext,
    intrinsic: string,
    expression: ts.Expression,
    shaderIndex: number,
): CompiledPostProcessTask {
    const object = context.expectObjectLiteral(expression);
    const descriptor = compilerTaskDescriptor(context, object);
    const decided = decidePostProcessTask(descriptor, intrinsic, shaderIndex);
    return {
        manifest: decided.manifest,
        cpp: decided.cpp(compilerTaskSpellings(context, object)),
    };
}

interface CompiledPostProcessComposite {
    cpp: string;
    manifest: PostProcessCompositeManifest;
    sourceTasks: readonly Value[];
}

/** A composite the entry compiler lowers (`decidePostProcessComposite`), with the source tasks it reads. */
export function compilePostProcessCompositeOptions(
    context: EngineOptionContext,
    intrinsic: string,
    expression: ts.Expression,
    compositeIndex: number,
): CompiledPostProcessComposite {
    const object = context.expectObjectLiteral(expression);
    const descriptor = compilerTaskDescriptor(context, object);
    const decided = decidePostProcessComposite(
        descriptor,
        intrinsic,
        compositeIndex,
    );
    const sourceTasks: Value[] = [];
    const spellings = compilerTaskSpellings(context, object);
    const cpp = decided.cpp({
        ...spellings,
        task: (name) => {
            const expression = context.objectProperty(object, name)!;
            const value = context.compileValue(expression);
            context.expectKind(value, "task", expression);
            if (!value.renderTask) {
                context.fail(
                    expression,
                    `${intrinsic} '${name}' requires a proven scene render task.`,
                );
            }
            sourceTasks.push(value);
            return value.cpp;
        },
    });
    return { cpp, manifest: decided.manifest, sourceTasks };
}

/** The descriptor options the entry compiler reads (`descriptorOptions`). */
export function compileDescriptorOptions(
    context: EngineOptionContext,
    object: ts.ObjectLiteralExpression,
    factory: PinnedFactory,
    handled: ReadonlySet<string>,
): Record<string, PostProcessOptionValue> {
    return descriptorOptions(
        compilerTaskDescriptor(context, object),
        factory,
        handled,
    );
}

/** A descriptor literal as the entry compiler reads it at generation. */
export function compilerTaskDescriptor(
    context: EngineOptionContext,
    object: ts.ObjectLiteralExpression,
): TaskDescriptor {
    const property = (name: string) => context.objectProperty(object, name);
    const value = (name: string) =>
        property(name) ??
        context.fail(object, `Frame-graph task requires ${name}.`);
    const targets = new Map<string, ReturnType<typeof optionalRenderTarget>>();
    return {
        fail: (node, message, reason) => context.fail(node, message, reason),
        site: object,
        get names() {
            return object.properties.map((member) => {
                const key =
                    ts.isPropertyAssignment(member) ||
                    ts.isShorthandPropertyAssignment(member)
                        ? context.propertyName(member.name)
                        : undefined;
                return (
                    key ??
                    context.fail(
                        member,
                        "Reached task descriptors support named properties only.",
                    )
                );
            });
        },
        property,
        knownString: (name) => context.compileStringLiteral(value(name)),
        knownNumber: (name, label) =>
            compileStaticNumber(context, value(name), label),
        generationNumber: (name) => staticNumberValue(context, value(name)),
        isObject: (name) =>
            ts.isObjectLiteralExpression(context.unwrap(value(name))),
        optionValue: (name, label, kind) =>
            compileOptionValue(context, value(name), label, kind),
        namesTarget: (name) => {
            const target =
                targets.get(name) ??
                optionalRenderTarget(context, object, name, true);
            targets.set(name, target);
            return target.value !== undefined;
        },
        enumMember: (name, enumName) =>
            pinnedEnumMemberName(
                context,
                context.unwrap(value(name)),
                enumName,
            ),
        object: (name) =>
            compilerTaskDescriptor(
                context,
                context.expectObjectLiteral(value(name)),
            ),
        elements: (name) => {
            const array = context.unwrap(value(name));
            if (!ts.isArrayLiteralExpression(array))
                return context.fail(
                    array,
                    `A frame-graph task's ${name} must be an array literal.`,
                );
            return array.elements.map((element) =>
                compilerTaskDescriptor(
                    context,
                    context.expectObjectLiteral(element),
                ),
            );
        },
    };
}

/** A descriptor literal's run-time spellings, as the entry compiler compiles them. */
export function compilerTaskSpellings(
    context: EngineOptionContext,
    object: ts.ObjectLiteralExpression,
): TaskSpellings {
    const value = (name: string) => context.objectProperty(object, name)!;
    return {
        texture: (name, use) =>
            compileTextureReference(
                context,
                object,
                name,
                use === "copied" ? "any" : "color",
                use === "pass-source",
            ),
        target: (name) => optionalRenderTarget(context, object, name, true).cpp,
        sourceTarget: (name) => {
            const expression = value(name);
            const source = context.compileValue(expression);
            context.expectKind(source, "render-target", expression);
            noteSampledTextureSamples(context, expression, source, true);
            return source.cpp;
        },
        camera: (name) => {
            const expression = value(name);
            const camera = context.compileValue(expression);
            context.expectKind(camera, "camera", expression);
            return camera.cpp;
        },
        light: (name) => {
            const read = context.unwrap(value(name));
            const owner =
                ts.isPropertyAccessExpression(read) &&
                read.name.text === "direction"
                    ? context.compileValue(read.expression)
                    : undefined;
            return owner?.kind === "light"
                ? owner.cpp
                : context.fail(
                      read,
                      `${name} must be a light's own direction or an {x, y, z} literal.`,
                  );
        },
        task: (name) => context.compileValue(value(name)).cpp,
        condition: (name) => context.compileBoolean(value(name)),
        // The entry compiler spells each call it folds on its own.
        string: (_name, known) => stringLiteral(known),
        number: (name, field) =>
            requiredObjectNumber(
                context,
                context.expectObjectLiteral(value(name)),
                field,
                "double",
            ),
        sampleCount: (name) =>
            compileRenderTargetSampleCount(context, value(name)).cpp,
        color4: (name) => context.compileColor4(value(name)),
    };
}

/**
 * One parameter slot, from the forwarded options or the pin's fallback.
 *
 * The vector is numeric whatever the pinned type is: a flag travels as 0 or
 * 1 and the effect's own lowered writer spends it through the conditional
 * the pin wrote. What the row's default settles is which type the scene may
 * write, so a number handed to a flag is refused rather than stored.
 */
function paramValue(
    descriptor: TaskDescriptor,
    options: Readonly<Record<string, PostProcessOptionValue>>,
    slot: PostProcessEffect["params"][number],
): number {
    if (slot.runtime) {
        return Number(slot.fallback);
    }
    const { option, component } = slotOption(slot);
    const value = options[option];
    if (value === undefined) {
        return Number(slot.fallback);
    }
    if (!component) {
        if (typeof value !== typeof slot.fallback) {
            descriptor.fail(
                descriptor.site,
                `Post-process '${option}' must be a ${typeof slot.fallback}.`,
            );
        }
        return Number(value);
    }
    if (typeof value !== "object" || !(component in value)) {
        descriptor.fail(
            descriptor.site,
            `Post-process '${option}' must be a vector.`,
        );
    }
    return (value as { x: number; y: number })[component];
}

/**
 * One effect option, as the pin's own factory would receive it: a number, a
 * boolean, a string, the `{x, y}` pair its vector options are written as,
 * the four-field normalized viewport a composite forwards to its last pass,
 * a numeric triple, or a member of one of the pin's enums.
 *
 * Which of those the option IS comes from the pin's config interface
 * (`pinnedOptionKind`), never from the literal's shape: a viewport read as
 * the vector its first two fields spell would cover the whole target
 * instead of the half the scene asked for, with nothing said, so a literal
 * that does not spell the declared shape is refused by name.
 */
function compileOptionValue(
    context: EngineOptionContext,
    expression: ts.Expression,
    label: string,
    kind: PinnedOptionKind,
): PostProcessOptionValue {
    const unwrapped = context.unwrap(expression);
    switch (kind.kind) {
        case "triple": {
            // The contact shadows' `tint`: a numeric array forwarded whole.
            if (!ts.isArrayLiteralExpression(unwrapped)) {
                context.fail(unwrapped, `${label} is a numeric triple.`);
            }
            return unwrapped.elements.map((element) =>
                compileStaticNumber(context, element, label),
            );
        }
        case "vector":
        case "viewport": {
            const fields =
                kind.kind === "vector"
                    ? ["x", "y"]
                    : ["x", "y", "width", "height"];
            const spelled = fields.map((field) => `'${field}'`).join(", ");
            if (
                !ts.isObjectLiteralExpression(unwrapped) ||
                unwrapped.properties.length !== fields.length
            ) {
                context.fail(
                    unwrapped,
                    `${label} names a ${kind.kind}, which is exactly ${spelled}.`,
                );
            }
            const component = (field: string): number => {
                const value = context.objectProperty(unwrapped, field);
                if (!value) {
                    context.fail(unwrapped, `${label} is missing '${field}'.`);
                }
                return compileStaticNumber(context, value, label);
            };
            return kind.kind === "vector"
                ? { x: component("x"), y: component("y") }
                : {
                      x: component("x"),
                      y: component("y"),
                      width: component("width"),
                      height: component("height"),
                  };
        }
        case "boolean":
            if (unwrapped.kind === ts.SyntaxKind.TrueKeyword) return true;
            if (unwrapped.kind === ts.SyntaxKind.FalseKeyword) return false;
            return context.fail(unwrapped, `${label} is a boolean.`);
        case "string":
            // A composite forwards its own pass settings to the pass it ends
            // on, and `sourceSamplingMode` is a string among them. It reaches
            // the factory unread: which of its options the composed text
            // branches on is the pin's question, not this table's. The
            // evaluator resolves a bound constant and a concatenation too,
            // which is what every other string this file reads goes through.
            return context.compileStringLiteral(unwrapped);
        case "enum": {
            // `DepthOfFieldBlurLevel.High`: an enum the scene imported from
            // Babylon Lite, whose value the pinned module decides at
            // composition.
            const access = ts.isPropertyAccessExpression(unwrapped)
                ? unwrapped
                : undefined;
            const owner =
                access && ts.isIdentifier(access.expression)
                    ? access.expression
                    : undefined;
            const imported = owner
                ? context.symbols.importedName(owner)
                : undefined;
            if (!access || imported !== kind.name) {
                context.fail(
                    unwrapped,
                    `${label} is a member of the pin's ${kind.name}.`,
                );
            }
            return { pinnedEnum: imported, member: access.name.text };
        }
        case "number":
            return compileStaticNumber(context, unwrapped, label);
    }
}

/**
 * The pin's own default name for a pass, which is the effect's own kebab-case
 * label: `config.name ?? "blur"`. Derived from the entry point rather than
 * listed, so a renamed factory renames its passes with it.
 */
function defaultTaskName(effect: Pick<PostProcessEffect, "intrinsic">): string {
    return effect.intrinsic
        .replace(/^create/, "")
        .replace(/PostProcessTask$/, "")
        .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
        .toLowerCase();
}
