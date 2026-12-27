import { createEngine, startEngine } from "@babylonjs/lite";
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
async function main(): Promise<void> {
    const engine = await createEngine(canvas);
    if (document.body.dataset.mode === "setup") throw new Error("setup failed");
    await startEngine(engine);
    document.body.dataset.started = "true";
    throw new Error("continuation failed");
}
async function recover(): Promise<void> {
    await startEngine(await createEngine(canvas));
    canvas.dataset.ready = "true";
    globalThis.close();
}
void main().catch((error) => {
    document.body.dataset.failure =
        error instanceof Error ? error.message : String(error);
    void recover();
});
