// Geometry renderer tasks: `createGeometryRendererTask`'s descriptor,
// decided once for both pipelines, and the render textures a geometry task
// publishes.
//
// The descriptor's names, attachment types, formats and clear values are
// generation's (`TaskDescriptor`); the sample count, target and target clear
// colour are spelled from what the run holds (`TaskSpellings`). The manifest
// entry indexes the generated geometry shader table by reach order.
import { stringLiteral } from "../../cpp-literals.js";
import { geometryAttachmentDefaultFormat } from "../../pinned-shader-composer.js";
import { tableEntry, type TableOption } from "../table-options.js";
import type {
    GeometryOutputTaskManifest,
    GeometryTextureTypeName,
    Value,
} from "../types.js";
import {
    compilerTaskDescriptor,
    compilerTaskSpellings,
    type DecidedTask,
    type TaskDescriptor,
} from "./post-process-options.js";
import type { EngineOptionContext } from "./engine-options.js";
import type ts from "typescript";

const GEOMETRY_TASK_OPTIONS = [
    "name",
    "samples",
    "textureDescriptions",
    "targetTexture",
    "targetTextureClearColor",
];

const GEOMETRY_DESCRIPTION_OPTIONS = ["type", "format", "clearValue"];

/** The attachments a geometry task writes, by the pin's `GeometryTextureType` member. */
const GEOMETRY_TEXTURE_TYPES: readonly GeometryTextureTypeName[] = [
    "IRRADIANCE",
    "WORLD_POSITION",
    "LOCAL_POSITION",
    "REFLECTIVITY",
    "VIEW_DEPTH",
    "NORMALIZED_VIEW_DEPTH",
    "SCREENSPACE_DEPTH",
    "VIEW_NORMAL",
    "WORLD_NORMAL",
    "ALBEDO",
    "LINEAR_VELOCITY",
];

function isGeometryTextureType(name: string): name is GeometryTextureTypeName {
    return GEOMETRY_TEXTURE_TYPES.some((type) => type === name);
}

/** The task property publishing each attachment (`geometryViewDepthTexture`). */
const GEOMETRY_TEXTURE_PROPERTIES: Readonly<
    Record<string, GeometryTextureTypeName>
> = {
    geometryIrradianceTexture: "IRRADIANCE",
    geometryWorldPositionTexture: "WORLD_POSITION",
    geometryLocalPositionTexture: "LOCAL_POSITION",
    geometryReflectivityTexture: "REFLECTIVITY",
    geometryViewDepthTexture: "VIEW_DEPTH",
    geometryNormalizedViewDepthTexture: "NORMALIZED_VIEW_DEPTH",
    geometryScreenspaceDepthTexture: "SCREENSPACE_DEPTH",
    geometryViewNormalTexture: "VIEW_NORMAL",
    geometryWorldNormalTexture: "WORLD_NORMAL",
    geometryAlbedoTexture: "ALBEDO",
    geometryLinearVelocityTexture: "LINEAR_VELOCITY",
};

const geometryTextureFormat: TableOption = {
    table: { r16float: "bbl::GeometryTextureFormat::r16_float" },
    refusal: (format) =>
        `Unsupported geometry texture format override '${format}'.`,
    name: "geometry texture format",
    label: "geometry_format",
};

export function geometryEnumMember(type: GeometryTextureTypeName): string {
    return type.toLowerCase();
}

/**
 * What Babylon Lite clears one geometry attachment to.
 *
 * The pin's own per-lane table: every attachment clears to zero except the
 * normalized view depth, whose zero is the near plane under reverse-Z, so it
 * clears to one. The runtime carries the same table; this is only what a
 * descriptor's `clearValue` is checked against.
 */
function pinnedGeometryClearValue(type: GeometryTextureTypeName): number {
    return type === "NORMALIZED_VIEW_DEPTH" ? 1 : 0;
}

/** Refuses at the descriptor's site a property `supported` does not name. */
function supportedNames(
    descriptor: TaskDescriptor,
    supported: readonly string[],
    message: string,
): void {
    for (const name of descriptor.names)
        if (!supported.includes(name))
            descriptor.fail(
                descriptor.property(name) ?? descriptor.site,
                message,
            );
}

/**
 * One texture description: its attachment's pinned type, its format (the
 * attachment's own pinned default, `GEOMETRY_TEXTURE_DESCRIPTIONS[type]
 * .defaultFormat`, which the pin's `format ?? defaultFormat` lands on either
 * way, is the automatic format; another is an override the native table
 * carries or refuses), and a clear value, which must restate the pin's.
 */
function geometryTextureDescription(description: TaskDescriptor): {
    type: GeometryTextureTypeName;
    format: string | undefined;
    cpp: string;
} {
    supportedNames(
        description,
        GEOMETRY_DESCRIPTION_OPTIONS,
        "Geometry texture descriptions support type, format, and clearValue.",
    );
    const typeSite =
        description.property("type") ??
        description.fail(
            description.site,
            "Geometry texture description requires type.",
        );
    const member = description.enumMember("type", "GeometryTextureType");
    const type = isGeometryTextureType(member)
        ? member
        : description.fail(
              typeSite,
              `Unsupported geometry texture type '${member}'.`,
          );
    const formatSite = description.property("format");
    const format = formatSite ? description.knownString("format") : undefined;
    const formatCpp =
        format === undefined || !formatSite
            ? "bbl::GeometryTextureFormat::automatic"
            : tableEntry(
                  description,
                  {
                      ...geometryTextureFormat,
                      table: {
                          ...geometryTextureFormat.table,
                          [geometryAttachmentDefaultFormat(type)]:
                              "bbl::GeometryTextureFormat::automatic",
                      },
                  },
                  format,
                  formatSite,
              );
    // An attachment's clear value is the pin's own, per lane, and the
    // runtime already carries that table. A descriptor may restate it --
    // scene 148 spells out VIEW_DEPTH's zero -- but a genuine override has
    // nowhere to go yet, so it is refused rather than dropped.
    if (description.property("clearValue")) {
        const clear = description.object("clearValue");
        const pinned = pinnedGeometryClearValue(type);
        for (const channel of ["r", "g", "b", "a"] as const) {
            const written = clear.property(channel)
                ? clear.knownNumber(channel, "clearValue")
                : 0;
            if (written !== pinned)
                clear.fail(
                    clear.site,
                    `Geometry ${type} clears to ${pinned} in Babylon Lite; ` +
                        `this descriptor asks for ${written}, which this ` +
                        "port does not carry per attachment.",
                );
        }
    }
    return {
        type,
        format,
        cpp: `bbl::GeometryTextureDescription{bbl::GeometryTextureType::${geometryEnumMember(type)}, ${formatCpp}}`,
    };
}

/**
 * `createGeometryRendererTask`'s descriptor: its name, attachments (1-8,
 * each once) and whether it also writes a colour target, generation's; its
 * sample count, target and target clear colour, the run's.
 */
export function decideGeometryRendererTask(
    descriptor: TaskDescriptor,
    shaderIndex: number,
): DecidedTask<GeometryOutputTaskManifest> {
    supportedNames(
        descriptor,
        GEOMETRY_TASK_OPTIONS,
        "Reached geometry renderer tasks support name, samples, textureDescriptions, targetTexture, and targetTextureClearColor.",
    );
    const descriptionsSite =
        descriptor.property("textureDescriptions") ??
        descriptor.fail(
            descriptor.site,
            "Geometry renderer task requires textureDescriptions.",
        );
    const descriptions = descriptor.elements("textureDescriptions");
    if (descriptions.length === 0 || descriptions.length > 8)
        descriptor.fail(
            descriptionsSite,
            "Geometry textureDescriptions must contain 1-8 entries.",
        );
    const attachments: GeometryTextureTypeName[] = [];
    let velocityFormat: string | undefined;
    const described = descriptions.map((description) => {
        const { type, format, cpp } = geometryTextureDescription(description);
        if (attachments.includes(type))
            description.fail(
                description.property("type") ?? description.site,
                `Duplicate geometry texture type ${type}.`,
            );
        attachments.push(type);
        if (type === "LINEAR_VELOCITY")
            velocityFormat = format ?? geometryAttachmentDefaultFormat(type);
        return cpp;
    });
    const hasTarget = descriptor.property("targetTexture") !== undefined;
    const clearColorSite = descriptor.property("targetTextureClearColor");
    if (clearColorSite && !hasTarget)
        descriptor.fail(
            clearColorSite,
            "targetTextureClearColor requires targetTexture.",
        );
    const manifest: GeometryOutputTaskManifest = {
        shaderIndex,
        attachments,
        emitColor: hasTarget,
        ...(velocityFormat !== undefined ? { velocityFormat } : {}),
    };
    const name = descriptor.property("name")
        ? descriptor.knownString("name")
        : `geometry-${shaderIndex}`;
    const hasSamples = descriptor.property("samples") !== undefined;
    return {
        manifest,
        cpp: (spellings) =>
            `bbl::GeometryTaskOptions{${stringLiteral(name)}, ${shaderIndex}u, ` +
            `${hasSamples ? spellings.sampleCount("samples") : "1u"}, ` +
            `{${described.join(", ")}}, ` +
            `${hasTarget ? spellings.target("targetTexture") : "bbl::RenderTargetHandle{}"}, ` +
            `${clearColorSite ? "true" : "false"}, ` +
            `${clearColorSite ? spellings.color4("targetTextureClearColor") : "bbl::Color4{}"}, {}}`,
    };
}

/** `createGeometryRendererTask`'s descriptor literal, as the entry compiler compiles it. */
export function compileGeometryTaskOptions(
    context: EngineOptionContext,
    expression: ts.Expression,
): { cpp: string; manifest: GeometryOutputTaskManifest } {
    const object = context.expectObjectLiteral(expression);
    const decided = decideGeometryRendererTask(
        compilerTaskDescriptor(context, object),
        context.sceneManifest.geometryOutputTasks.length,
    );
    return {
        cpp: decided.cpp(compilerTaskSpellings(context, object)),
        manifest: decided.manifest,
    };
}

/** A render texture a geometry task publishes: its spelling over the task's handle, and what a slot it fills checks. */
export interface GeometryTaskTexture {
    readonly cpp: (task: string) => string;
    readonly facts: Pick<
        Value,
        "renderTextureSource" | "isDepthTexture" | "geometryAttachment"
    >;
}

/**
 * The render texture a geometry task's property publishes, gated on what
 * the task was asked to write rather than on the property name alone;
 * undefined for a property that publishes none.
 */
export function geometryTaskTexture(
    task: GeometryOutputTaskManifest,
    property: string,
    fail: (message: string) => never,
): GeometryTaskTexture | undefined {
    if (property === "outputTexture") {
        if (!task.emitColor) fail("Geometry task has no targetTexture output.");
        return {
            cpp: (owner) => `bbl::geometry_task_output_texture(${owner})`,
            facts: { renderTextureSource: "geometry-output" },
        };
    }
    if (property === "geometryDepthTexture")
        // The pin's eager depth wrapper over the task's MRT depth: a later
        // render task binds and loads it, and owns none of it.
        return {
            cpp: (owner) => `bbl::geometry_task_depth_texture(${owner})`,
            facts: {
                isDepthTexture: true,
                renderTextureSource: "geometry-depth",
            },
        };
    const type = GEOMETRY_TEXTURE_PROPERTIES[property];
    if (!type) return undefined;
    if (!task.attachments.includes(type))
        fail(`Geometry task did not request ${type}.`);
    return {
        cpp: (owner) =>
            `bbl::geometry_task_texture(${owner}, bbl::GeometryTextureType::${geometryEnumMember(type)})`,
        facts: { renderTextureSource: "geometry", geometryAttachment: type },
    };
}
