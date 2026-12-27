interface Info {
    readonly vendor?: string;
    readonly description?: string;
}
interface Source {
    requestAdapter(
        options?: GPURequestAdapterOptions,
    ): Promise<{ readonly info?: Info } | null>;
}
function vendor(info: Info | null | undefined): string {
    const name = info?.vendor;
    return typeof name === "string" ? name.trim().toLowerCase() : "";
}
async function inspect(
    gpu: Source | undefined = typeof navigator === "undefined"
        ? undefined
        : navigator.gpu,
): Promise<string> {
    if (!gpu) return "absent";
    try {
        const adapter = await gpu.requestAdapter({
            powerPreference: "high-performance",
        });
        return vendor(adapter?.info);
    } catch {
        return "unavailable";
    }
}
async function main(): Promise<void> {
    const gpu = window.navigator.gpu;
    let evaluations = 0;
    function options(): GPURequestAdapterOptions {
        ++evaluations;
        return { powerPreference: "high-performance" };
    }
    const pending = gpu.requestAdapter(options());
    const adapter = await pending;
    if (!adapter || evaluations !== 1) throw new Error("request result");
    const other = await globalThis.navigator.gpu.requestAdapter();
    if (!other) throw new Error("second adapter request");
    if (adapter !== (await pending) || adapter === other)
        throw new Error("adapter identity");
    if (adapter.info !== adapter.info || adapter.info === other.info)
        throw new Error("info identity");
    const info = adapter.info;
    if (
        typeof info.vendor !== "string" ||
        typeof info.architecture !== "string" ||
        typeof info.device !== "string" ||
        typeof info.description !== "string"
    )
        throw new Error("info storage");
    if ((await inspect()) !== vendor(info))
        throw new Error("structural metadata view");
    let rejected = 0;
    try {
        await gpu.requestAdapter({ powerPreference: "low-power" });
    } catch {
        ++rejected;
    }
    try {
        await gpu.requestAdapter({ forceFallbackAdapter: true });
    } catch {
        ++rejected;
    }
    if (rejected !== 2) throw new Error("unsupported selection policy");
    globalThis.close();
}
void main();

export {};
