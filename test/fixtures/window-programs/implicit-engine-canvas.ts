import { createEngine } from "@babylonjs/lite";
async function expectedFailure(): Promise<void> {
    throw new Error("expected startup failure");
}
void expectedFailure().catch((error) => {
    document.body.dataset.caught = String(error);
});
async function main(): Promise<void> {
    document.body.dataset.started = "true";
    const before = document.createElement("canvas");
    before.id = "before";
    document.body.appendChild(before);
    const first = URL.createObjectURL(new Blob(["before"]));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const canvas = document.querySelector("canvas");
    if (!canvas) throw new Error("missing implicit canvas");
    if (canvas.id !== "renderCanvas" || canvas === before)
        throw new Error("host canvas identity");
    const engine = await createEngine(canvas);
    canvas.dataset.visibility = `${document.hidden} ${document.visibilityState}`;
    document.body.appendChild(document.createElement("canvas"));
    if (document.querySelector("canvas") !== canvas)
        throw new Error("later canvas identity");
    const second = URL.createObjectURL(new Blob(["after"]));
    if (first === second) throw new Error("URL identity");
    URL.revokeObjectURL(first);
    URL.revokeObjectURL(first);
    URL.revokeObjectURL(second);
    canvas.dataset.draws = String(engine.drawCallCount);
    canvas.dataset.ready = "true";
    globalThis.close();
}
void main().catch((error) => {
    document.body.dataset.failure = String(error);
    globalThis.close();
});
