import { engineOperation } from "./engine-operations.js";
import type { ApiSnapshot } from "./api-surface.js";

export interface ApiBinding {
    name: string;
    owner: string;
    status: "route-found" | "no-route-observed";
}

/**
 * Name-level dispatch only: whether the compiler has an engine operation
 * for the export (`engineOperation`). Missing arguments never establish
 * overload support. `owners` restricts the probes to the functions a report
 * is about.
 */
export function inspectApiBindings(
    snapshot: ApiSnapshot,
    owners?: ReadonlySet<string>,
): ApiBinding[] {
    const functions = new Set(
        snapshot.items
            .filter((item) => item.kind === "function")
            .map((item) => item.owner),
    );
    return Object.entries(snapshot.exports)
        .filter(
            ([, owner]) =>
                functions.has(owner) &&
                (owners === undefined || owners.has(owner)),
        )
        .map(([name, owner]) => ({
            name,
            owner,
            status: engineOperation(name) ? "route-found" : "no-route-observed",
        }));
}
