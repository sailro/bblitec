import type { CompileManifest, CompileResult, Feature } from "./types.js";
import { featureOrder, projectFeatures } from "./output-projection.js";
import type { ApplicationCpp } from "./source-units.js";
import type { SceneManifestRecords } from "./scene-manifest.js";

/** What a finished compilation hands its result's projection. */
export interface CompileResultParts {
    readonly features: ReadonlySet<Feature>;
    readonly featureSites: ReadonlyMap<Feature, string>;
    /** The application C++ for the ordered features. */
    readonly render: (features: readonly Feature[]) => ApplicationCpp;
    /** The scene composition records and adaptations for the ordered features. */
    readonly records: (features: readonly Feature[]) => SceneManifestRecords;
    readonly source: string;
    readonly assets: CompileManifest["assets"];
    readonly assetPayloads: CompileResult["assetPayloads"];
    readonly deferredCapabilities?: CompileManifest["deferredCapabilities"];
    readonly canvasReadyGate?: true;
    readonly engineMsaaSamples?: CompileManifest["engineMsaaSamples"];
    readonly assetDecoders?: CompileManifest["assetDecoders"];
    readonly nodeParticles?: CompileResult["nodeParticles"];
    readonly sourceProfileScopes?: CompileResult["sourceProfileScopes"];
}

/**
 * A compilation's result: its features in feature order, their first
 * sites, the runtime and generated sources they reach, the application C++
 * and the manifest, in `manifest.json`'s key order. The one projection of
 * the entry compiler and the IR pipeline alike.
 */
export function projectCompileResult(parts: CompileResultParts): CompileResult {
    const features = featureOrder.filter((feature) =>
        parts.features.has(feature),
    );
    // Emitted in `features` order so the parallel record serializes
    // deterministically beside the array it annotates.
    const featureSites: Record<string, string> = {};
    for (const feature of features) {
        const site = parts.featureSites.get(feature);
        if (site !== undefined) featureSites[feature] = site;
    }
    const application = parts.render(features);
    const { runtimeSources, generatedSources, cmake } = projectFeatures(
        features,
        application.sourceUnits.map(({ path }) => path),
    );
    return {
        cpp: application.cpp,
        cppFiles: application.files,
        cmake,
        assetPayloads: parts.assetPayloads,
        ...(parts.nodeParticles ? { nodeParticles: parts.nodeParticles } : {}),
        ...(parts.sourceProfileScopes
            ? { sourceProfileScopes: parts.sourceProfileScopes }
            : {}),
        manifest: {
            ...(parts.deferredCapabilities
                ? { deferredCapabilities: parts.deferredCapabilities }
                : {}),
            source: parts.source,
            // The compiler's half of the reached-file list is the
            // program's, filled in by its caller; generation appends the
            // files it reads beside the program.
            inputs: [],
            features,
            ...(parts.canvasReadyGate
                ? { canvasReadyGate: true as const }
                : {}),
            ...(parts.engineMsaaSamples !== undefined
                ? { engineMsaaSamples: parts.engineMsaaSamples }
                : {}),
            featureSites,
            runtimeSources,
            generatedSources,
            sourceUnits: application.sourceUnits,
            assets: parts.assets,
            ...(parts.assetDecoders
                ? { assetDecoders: parts.assetDecoders }
                : {}),
            ...parts.records(features),
        },
    };
}
