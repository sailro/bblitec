import { createEngine } from "@babylonjs/lite";

const events: string[] = [];
let label: string | null = null;
let limits = "";
const devices: GPUDevice[] = [];

/** What a page records of the adapter whose device its engine takes. */
function record(name: string, reads: boolean): void {
    if (typeof navigator === "undefined" || typeof GPUAdapter === "undefined")
        throw new Error("no GPUAdapter");
    const original = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (
        this: GPUAdapter,
        ...args: Parameters<GPUAdapter["requestDevice"]>
    ): Promise<GPUDevice> {
        events.push(`${name} asks`);
        const device = await original.apply(this, args);
        events.push(`${name} has`);
        devices.push(device);
        if (reads) {
            label = this.info.description;
            limits = (["maxBufferSize", "maxTextureDimension2D"] as const)
                .map((key) => `${key} ${device.limits[key]}`)
                .join(", ");
        }
        return device;
    };
}

async function main(): Promise<void> {
    record("inner", true);
    record("outer", false);
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("no adapter");
    if (events.length !== 0) throw new Error("asked before the engine");
    const canvas = document.querySelector("canvas");
    if (!canvas) throw new Error("no canvas");
    const engine = await createEngine(canvas);
    canvas.dataset.draws = String(engine.drawCallCount);
    canvas.dataset.ready = "true";
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (events.join() !== "outer asks,inner asks,inner has,outer has")
        throw new Error(events.join());
    if (label !== adapter.info.description) throw new Error(`label ${label}`);
    if (limits !== "maxBufferSize 268435456, maxTextureDimension2D 8192")
        throw new Error(limits);
    const { _device } = engine as unknown as { readonly _device: GPUDevice };
    if (devices[0] !== _device) throw new Error("another device");
    // The native host makes no device beside its engine's.
    const refused = await adapter.requestDevice().then(
        () => "",
        (error: Error) => error.name,
    );
    if (refused !== "OperationError" || Number(events.length) !== 6)
        throw new Error(`own request: ${refused} ${events.length}`);
    document.body.dataset.ready = "true";
    globalThis.close();
}
void main().catch((error) => {
    document.body.dataset.failure = String(error);
    globalThis.close();
});
