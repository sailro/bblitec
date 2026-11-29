import type ts from "typescript";
import { featureRequiresApplicationRealm } from "../feature-activation.js";
import { thinInstanceOwnershipFailure } from "../thin-instance-admission.js";
import { sourceLocation } from "../source-location.js";
import { impliedFeatures } from "./output-projection.js";
import type { Feature } from "./types.js";
import { ApplicationRealmRequired } from "./worker-modules.js";

/** The features one compilation reached, and the first site reaching each. */
export interface FeatureReachState {
    readonly features: Set<Feature>;
    readonly featureSites: Map<Feature, string>;
}

/** What reaching a feature reads of its compilation. */
export interface FeatureReachHost {
    /** Whether the compilation runs in an application realm. */
    readonly workers: boolean;
    /** The entry file, which a site names by `entryName`. */
    readonly entry: ts.SourceFile;
    readonly entryName: string;
    /** Refuses at `site`, a node, or the compilation's own source. */
    fail(site: ts.Node | undefined, message: string): never;
}

/**
 * Reach `feature` (and what it implies), recording its first site: the one
 * owner of reaching a feature, for the entry compiler and the IR
 * pipeline's engine reach alike. Refuses a reach its compilation cannot
 * hold (thin-instance ownership, high-precision matrices beside scene
 * matrix intrinsics) and throws `ApplicationRealmRequired` for a feature
 * only an application realm holds.
 */
export function reachFeatureIn(
    state: FeatureReachState,
    host: FeatureReachHost,
    feature: Feature,
    site?: ts.Node | string,
    impliedBy?: Feature,
): void {
    const node = typeof site === "object" ? site : undefined;
    if (
        feature === "mesh:thin-instances" ||
        feature === "compute:frame-graph" ||
        feature === "engine:device-recovery"
    ) {
        const failure = thinInstanceOwnershipFailure(state.features, {
            reached: feature,
        });
        if (failure) host.fail(node, failure);
    }
    if (!host.workers && featureRequiresApplicationRealm(feature, impliedBy))
        throw new ApplicationRealmRequired();
    if (
        ((feature === "math:mat4-invert" ||
            feature === "math:mat4-create" ||
            feature === "camera:view-projection") &&
            state.features.has("renderer:high-precision-matrix")) ||
        (feature === "renderer:high-precision-matrix" &&
            (state.features.has("math:mat4-invert") ||
                state.features.has("math:mat4-create") ||
                state.features.has("camera:view-projection")))
    )
        host.fail(
            node,
            "Scene-code matrix intrinsics currently require Float32 Mat4 storage; high-precision matrix allocation is not supported.",
        );
    for (const implied of impliedFeatures(feature))
        reachFeatureIn(state, host, implied, site, feature);
    state.features.add(feature);
    if (site !== undefined && !state.featureSites.has(feature))
        state.featureSites.set(feature, featureSite(site, host));
}

/**
 * A site as the `featureSites` record spells it, `file:line`: the entry
 * by its option name, an imported file by its program name. A host page's
 * site comes already spelled.
 */
function featureSite(site: ts.Node | string, host: FeatureReachHost): string {
    if (typeof site === "string") return site;
    const { file, line } = sourceLocation(site);
    return `${file === host.entry ? host.entryName : file.fileName}:${line}`;
}
