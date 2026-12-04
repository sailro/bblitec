import type { DataLowerer } from "./data-lowering.js";
import type { Value } from "./types.js";

export function gpuAdapterProperty(
    lowerer: DataLowerer,
    owner: Value,
    property: string,
): Value | undefined {
    if (owner.dataType?.kind === "gpu-adapter" && property === "info")
        return lowerer.leafValue(`(${owner.cpp})->info`, {
            kind: "gpu-adapter-info",
        });
    if (
        owner.dataType?.kind === "gpu-adapter-info" &&
        ["vendor", "architecture", "device", "description"].includes(property)
    )
        return lowerer.leafValue(`(${owner.cpp})->${property}`, {
            kind: "string",
        });
    return undefined;
}
