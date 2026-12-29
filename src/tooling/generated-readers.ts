import { isRecord, isString } from "../json-fields.js";
/**
 * Readers over what generation writes per scene, for `scene -- show
 * <id> --activation|--adaptations|--provenance` and `scene -- status
 * <id>`: the feature census (`upstream/feature-activation.json`), the
 * adaptation record (`fidelity.json`), the lowered pinned symbols
 * (`upstream/provenance.json`), and the build identity the tree, the
 * deployed payload and the binary carry; and the manifest
 * (`manifest.json`) the measuring tools read.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Feature } from "../compiler/types.js";
import {
    binaryCarriesStamp,
    comparePayload,
    computeBuildStamp,
    deployedPayloads,
    readCacheConfiguration,
} from "../build-stamp.js";

function readJsonFile(path: string, what: string, sceneId?: string): unknown {
    if (!existsSync(path)) {
        const owner = sceneId === undefined ? "" : ` for ${sceneId}`;
        const target = sceneId === undefined ? "" : ` ${sceneId}`;
        throw new Error(
            `${what}${owner} does not exist (${path}); run 'scene -- compile${target}' first.`,
        );
    }
    return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * What the measuring tools read from a generated tree's `manifest.json`:
 * the runtime features the scene reached and the ids of the adaptations
 * generation applied.
 */
export interface CompiledSceneManifest {
    features: readonly string[];
    adaptations: readonly string[];
    canvasReadyGate?: true;
}

/** The generated tree's manifest; a tree without one refuses. */
export function readCompiledSceneManifest(
    outputDirectory: string,
    sceneId?: string,
): CompiledSceneManifest {
    const path = resolve(outputDirectory, "manifest.json");
    const value = readJsonFile(path, "The generated manifest", sceneId);
    if (
        !isRecord(value) ||
        !Array.isArray(value.features) ||
        !value.features.every(isString) ||
        !Array.isArray(value.adaptations) ||
        (value.canvasReadyGate !== undefined && value.canvasReadyGate !== true)
    )
        throw new Error(
            `${path} lacks valid features, adaptations or canvas readiness; run 'scene -- compile' again.`,
        );
    const adaptations = value.adaptations.map((entry: unknown) =>
        isRecord(entry) ? entry.id : undefined,
    );
    if (!adaptations.every(isString))
        throw new Error(`${path} holds an adaptation without a string id.`);
    return {
        features: value.features,
        adaptations,
        ...(value.canvasReadyGate ? { canvasReadyGate: true } : {}),
    };
}

/** The features a generated tree reaches; a tree not generated yet reaches none. */
function compiledSceneFeatures(outputDirectory: string): readonly string[] {
    return existsSync(resolve(outputDirectory, "manifest.json"))
        ? readCompiledSceneManifest(outputDirectory).features
        : [];
}

/** Whether a generated tree reaches `feature`. */
export function compiledSceneReaches(
    outputDirectory: string,
    feature: Feature,
): boolean {
    return compiledSceneFeatures(outputDirectory).includes(feature);
}

/** The prebuilt native libraries a generated tree links, for the preflight. */
export function compiledSceneLibraries(outputDirectory: string): {
    labSound: boolean;
    rmlUi: boolean;
} {
    const features = compiledSceneFeatures(outputDirectory);
    const reaches = (feature: Feature): boolean => features.includes(feature);
    return { labSound: reaches("audio:engine"), rmlUi: reaches("ui:rml") };
}

/** Where each asset of the generated tree came from (a URL or a corpus path), as packages credit them. */
export function readCompiledAssetSources(
    outputDirectory: string,
    sceneId?: string,
): string[] {
    const path = resolve(outputDirectory, "manifest.json");
    const value = readJsonFile(path, "The generated manifest", sceneId);
    const sources =
        isRecord(value) && Array.isArray(value.assets)
            ? value.assets.map((entry: unknown) =>
                  isRecord(entry) ? entry.source : undefined,
              )
            : undefined;
    if (!sources?.every(isString))
        throw new Error(
            `${path} lacks its assets and their sources; run 'scene -- compile' again.`,
        );
    return sources;
}

const text = (value: unknown): string =>
    typeof value === "string"
        ? value
        : value === undefined
          ? ""
          : JSON.stringify(value);

interface FeatureActivationRow {
    name: string;
    mechanism: string;
    active: boolean;
    activatedBy: string;
    consumers: string[];
    upstreamProvenance: string;
}

/** The feature census rows, active first. */
export function readFeatureActivation(
    outputDirectory: string,
    sceneId: string,
): FeatureActivationRow[] {
    const value = readJsonFile(
        resolve(outputDirectory, "upstream", "feature-activation.json"),
        "The feature activation census",
        sceneId,
    );
    if (!Array.isArray(value))
        throw new Error("feature-activation.json is not an array");
    return value.map((entry): FeatureActivationRow => {
        if (!isRecord(entry))
            throw new Error("feature-activation.json holds a non-object row");
        return {
            name: text(entry.name),
            mechanism: text(entry.mechanism),
            active: entry.active === true,
            activatedBy: text(entry.activatedBy),
            consumers: Array.isArray(entry.consumers)
                ? entry.consumers.map(text)
                : [],
            upstreamProvenance: text(entry.upstreamProvenance),
        };
    });
}

export function formatFeatureActivation(
    rows: readonly FeatureActivationRow[],
): string {
    const active = rows.filter((row) => row.active);
    const lines = [
        `${active.length} of ${rows.length} feature(s) active:`,
        ...active.map(
            (row) =>
                `  ${row.name} [${row.mechanism}] <- ${row.activatedBy}` +
                (row.consumers.length > 0
                    ? ` -> ${row.consumers.join(", ")}`
                    : "") +
                (row.upstreamProvenance
                    ? `\n      pin: ${row.upstreamProvenance}`
                    : ""),
        ),
    ];
    const refused = rows.filter(
        (row) => !row.active && row.activatedBy !== "not reached",
    );
    if (refused.length > 0) {
        lines.push(
            `${refused.length} inactive feature(s) with a stated reason:`,
        );
        for (const row of refused)
            lines.push(`  ${row.name}: ${row.activatedBy}`);
    }
    return lines.join("\n");
}

interface AdaptationRow {
    id: string;
    category: string;
    risk: string;
    sourceSemantics: string;
    nativeSemantics: string;
    validation: string[];
}

export function readAdaptations(
    outputDirectory: string,
    sceneId: string,
): AdaptationRow[] {
    const value = readJsonFile(
        resolve(outputDirectory, "fidelity.json"),
        "The adaptation record",
        sceneId,
    );
    if (!isRecord(value) || !Array.isArray(value.adaptations)) {
        throw new Error("fidelity.json carries no adaptations array");
    }
    return value.adaptations.map((entry): AdaptationRow => {
        if (!isRecord(entry))
            throw new Error("fidelity.json holds a non-object adaptation");
        return {
            id: text(entry.id),
            category: text(entry.category),
            risk: text(entry.risk),
            sourceSemantics: text(entry.sourceSemantics),
            nativeSemantics: text(entry.nativeSemantics),
            validation: Array.isArray(entry.validation)
                ? entry.validation.map(text)
                : [],
        };
    });
}

export function formatAdaptations(rows: readonly AdaptationRow[]): string {
    const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
    const sorted = [...rows].sort(
        (left, right) => (order[left.risk] ?? 3) - (order[right.risk] ?? 3),
    );
    return [
        `${rows.length} adaptation(s), by risk:`,
        ...sorted.map(
            (row) =>
                `  [${row.risk}] ${row.id} (${row.category})\n` +
                `      source: ${row.sourceSemantics}\n` +
                `      native: ${row.nativeSemantics}` +
                (row.validation.length > 0
                    ? `\n      validated by: ${row.validation.join("; ")}`
                    : ""),
        ),
    ].join("\n");
}

interface ProvenanceReport {
    package: { package: string; version: string; sourceVersion: string };
    generated: Array<{ modulePath: string; symbolName: string }>;
}

export function readProvenance(
    outputDirectory: string,
    sceneId: string,
): ProvenanceReport {
    const value = readJsonFile(
        resolve(outputDirectory, "upstream", "provenance.json"),
        "The pinned-symbol provenance",
        sceneId,
    );
    if (
        !isRecord(value) ||
        !isRecord(value.package) ||
        !Array.isArray(value.generated)
    ) {
        throw new Error("provenance.json carries no package/generated fields");
    }
    return {
        package: {
            package: text(value.package.package),
            version: text(value.package.version),
            sourceVersion: text(value.package.sourceVersion),
        },
        generated: value.generated.map((entry) => {
            if (!isRecord(entry))
                throw new Error("provenance.json holds a non-object row");
            return {
                modulePath: text(entry.modulePath),
                symbolName: text(entry.symbolName),
            };
        }),
    };
}

export function formatProvenance(report: ProvenanceReport): string {
    const symbols = report.generated.reduce(
        (count, row) => count + row.symbolName.split(",").length,
        0,
    );
    return [
        `${report.package.package} ${report.package.version} @ ${report.package.sourceVersion}`,
        `${symbols} pinned symbol(s) lowered from ${report.generated.length} module(s):`,
        ...report.generated.map(
            (row) => `  ${row.modulePath}: ${row.symbolName}`,
        ),
    ].join("\n");
}

interface SceneStatus {
    generatedTreeExists: boolean;
    generationCurrent: boolean;
    expectedStamp?: string;
    executable: string;
    executableExists: boolean;
    /** Payload mismatches beside the executable, per label. */
    payload: Array<{ label: string; mismatches: number }>;
    /** Whether the binary's bytes carry the tree's stamp. */
    binaryCarriesStamp: boolean | undefined;
    configuredBackend?: string;
    current: boolean;
}

/**
 * The three identities a measurement depends on, without a run: the
 * generation record, the deployed payload, and the build stamp compiled
 * into the executable (`build_stamp.hpp` defines it as a string literal,
 * so the current tree's stamp is present in the binary's bytes when the
 * binary was built from it).
 */
export function readSceneStatus(
    outputDirectory: string,
    buildDirectory: string,
    executable: string,
    generationCurrent: boolean,
): SceneStatus {
    const output = resolve(outputDirectory);
    const generatedTreeExists = existsSync(resolve(output, "main.cpp"));
    const expectedStamp = generatedTreeExists
        ? computeBuildStamp(output).stamp
        : undefined;
    const executableExists = existsSync(executable);
    const payload = executableExists
        ? deployedPayloads(resolve(executable, ".."), output).map((entry) => ({
              label: entry.label,
              mismatches: comparePayload(entry).length,
          }))
        : [];
    const carriesStamp =
        executableExists && expectedStamp !== undefined
            ? binaryCarriesStamp(executable, expectedStamp)
            : undefined;
    const configuredBackend =
        readCacheConfiguration(buildDirectory)?.BBLITE_BACKEND;
    return {
        generatedTreeExists,
        generationCurrent,
        ...(expectedStamp !== undefined ? { expectedStamp } : {}),
        executable,
        executableExists,
        payload,
        binaryCarriesStamp: carriesStamp,
        ...(configuredBackend !== undefined ? { configuredBackend } : {}),
        current:
            generatedTreeExists &&
            generationCurrent &&
            executableExists &&
            payload.every((entry) => entry.mismatches === 0) &&
            carriesStamp === true,
    };
}

export function formatSceneStatus(
    sceneId: string,
    status: SceneStatus,
): string {
    const mark = (ok: boolean | undefined): string =>
        ok === undefined ? "?" : ok ? "ok" : "STALE";
    const lines = [
        `status ${sceneId}: ${status.current ? "current" : "NOT current"}`,
        `  generated tree: ${status.generatedTreeExists ? "present" : "MISSING (scene -- compile)"}` +
            (status.expectedStamp !== undefined
                ? `, stamp ${status.expectedStamp.slice(0, 12)}`
                : ""),
        `  generation record: ${mark(status.generationCurrent)}` +
            (status.generationCurrent
                ? ""
                : " (inputs moved since the tree was generated; scene -- compile)"),
        `  executable: ${status.executableExists ? status.executable : `MISSING ${status.executable} (scene -- process)`}` +
            (status.configuredBackend !== undefined
                ? ` [BBLITE_BACKEND=${status.configuredBackend}]`
                : ""),
    ];
    for (const entry of status.payload) {
        lines.push(
            `  deployed ${entry.label}: ${entry.mismatches === 0 ? "ok" : `${entry.mismatches} file(s) differ from the generated tree (scene -- build)`}`,
        );
    }
    lines.push(
        `  binary carries the tree's stamp: ${mark(status.binaryCarriesStamp)}` +
            (status.binaryCarriesStamp === false
                ? " (built from other sources; scene -- process)"
                : ""),
    );
    return lines.join("\n");
}
