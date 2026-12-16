import {
    addToScene,
    attachVat,
    bakeVat,
    createArcRotateCamera,
    createEngine,
    createGpuPicker,
    createHemisphericLight,
    createSceneContext,
    createStorageBuffer,
    enableDetailedPicking,
    goToFrame,
    loadGltf,
    pauseAnimation,
    pickAsync,
    registerScene,
    setThinInstances,
    setVatInstanceStorage,
    startEngine,
    stopAnimation,
} from "@babylonjs/lite";
import type { Mesh, TransformNode } from "@babylonjs/lite";

// Four scene 218 sharks on one transform, frozen at the same swimming frame:
// a baked one (VAT), a baked one thin-instanced at identity reading its clip
// from the instance texture, another reading it from instance storage, and
// one on its live skeleton. At every grid point each VAT pick must agree with
// the deformation pick of the live pose, and the VAT hits must move from one
// frame to the other.
function findSkinned(node: TransformNode): Mesh | null {
    const m = node as unknown as Mesh;
    if (m.skeleton) return m;
    for (const c of (node.children ?? []) as TransformNode[]) {
        const hit = findSkinned(c);
        if (hit) return hit;
    }
    return null;
}

async function waitFrames(count: number): Promise<void> {
    for (let i = 0; i < count; i++) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

const url = "https://models.babylonjs.com/shark.glb";
const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement;
const engine = await createEngine(canvas);
const scene = createSceneContext(engine);
scene.clearColor = { r: 0.14, g: 0.14, b: 0.16, a: 1.0 };
const baked = await loadGltf(engine, url);
addToScene(scene, baked);
const texture = await loadGltf(engine, url);
addToScene(scene, texture);
const storage = await loadGltf(engine, url);
addToScene(scene, storage);
const live = await loadGltf(engine, url);
addToScene(scene, live);
const vatMesh = findSkinned(baked.entities[0] as TransformNode);
const textureMesh = findSkinned(texture.entities[0] as TransformNode);
const storageMesh = findSkinned(storage.entities[0] as TransformNode);
const liveMesh = findSkinned(live.entities[0] as TransformNode);
if (!vatMesh || !textureMesh || !storageMesh || !liveMesh) throw new Error("the shark carries a skinned mesh");
const bake = bakeVat(engine, vatMesh, baked.animationGroups ?? []);
const clip = bake.clips["swimming"];
if (!clip) throw new Error("the shark has a swimming clip");
const handle = attachVat(engine, vatMesh, bake, "swimming");
const textureHandle = attachVat(engine, textureMesh, bakeVat(engine, textureMesh, texture.animationGroups ?? []), "swimming");
const storageHandle = attachVat(engine, storageMesh, bakeVat(engine, storageMesh, storage.animationGroups ?? []), "swimming");
setThinInstances(textureMesh, identity, 1);
setThinInstances(storageMesh, identity, 1);
const last = clip.fromRow + clip.frameCount - 1;
textureHandle.setInstances(new Float32Array([clip.fromRow, last, 0, 0]));
storageHandle.setInstances(new Float32Array([clip.fromRow, last, 0, 0]));
const swimming = (live.animationGroups ?? []).find((group) => group.name === "swimming");
if (!swimming) throw new Error("the live shark has a swimming clip");
for (const group of live.animationGroups ?? []) if (group !== swimming) stopAnimation(group);
scene.camera = createArcRotateCamera(0, Math.PI / 2.2, 28.816, { x: 0, y: 2.36936, z: -0.65368 });
addToScene(scene, createHemisphericLight([0, 1, 0], 1.0));
await registerScene(scene);
await startEngine(engine);
const picker = createGpuPicker(scene);

async function hits(target: Mesh): Promise<boolean[]> {
    for (const mesh of scene.meshes) mesh.pickable = false;
    target.pickable = true;
    const found: boolean[] = [];
    for (let y = 0; y <= 16; y++) {
        for (let x = 0; x <= 32; x++) {
            const info = await pickAsync(picker, canvas.clientWidth * (0.05 + x * 0.028125), canvas.clientHeight * (0.2 + y * 0.0375));
            found.push(info.hit);
        }
    }
    return found;
}

function disagreements(frame: number, name: string, picked: boolean[], skeletal: boolean[]): void {
    let differ = 0;
    let count = 0;
    for (let i = 0; i < picked.length; i++) {
        if (picked[i] !== skeletal[i]) differ++;
        if (picked[i]) count++;
    }
    if (differ !== 0 || count < 20) throw new Error(`frame ${frame}: ${differ} of ${count} ${name} hits disagree`);
}

async function pose(frame: number): Promise<boolean[]> {
    handle.play("swimming", { offset: frame, fps: 0 });
    handle.update(0);
    textureHandle.setInstances(new Float32Array([clip!.fromRow, last, frame, 0]));
    // The dual-clip row pair setInstances expands a single clip into.
    setVatInstanceStorage(engine, storageMesh!, createStorageBuffer(engine, new Float32Array([clip!.fromRow, last, frame, 0, clip!.fromRow, last, 0, 0]), "vat-pick"));
    goToFrame(swimming!, frame);
    pauseAnimation(swimming!);
    await waitFrames(3);
    const skeletal = await hits(liveMesh!);
    const vat = await hits(vatMesh!);
    disagreements(frame, "VAT", vat, skeletal);
    disagreements(frame, "thin texture VAT", await hits(textureMesh!), skeletal);
    disagreements(frame, "thin storage VAT", await hits(storageMesh!), skeletal);
    return vat;
}

const first = await pose(0);
const second = await pose(20);
let moved = 0;
for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) moved++;
if (moved === 0) throw new Error("VAT picks must follow the baked pose");

// The advanced mesh, texture-instance and storage-instance pipelines must
// combine the baked pose with both live shader stages, not select one or the other.
const detailed = createGpuPicker(scene);
enableDetailedPicking(detailed);
const offsets = new Float32Array([1, 0, 0, 0, 0]);
const shift = offsets.subarray(1);
const mask = new Uint32Array([1, 0]);
const view = new DataView(mask.buffer, 4, 4);
let calls = 0;
let apply = true;
const rule = {
    key: "stage-mask",
    vertexData: "uv" as const,
    wgsl: "fn shouldDiscardPick(input: PickDiscardInput) -> bool { return mask[0] != 0u; }",
    worldAdjustWgsl: "fn adjustPickWorld(input: PickWorldInput) -> vec3f { return input.worldPos + select(offset[0].xyz, -offset[0].xyz, input.thinInstanceIndex == 1u); }",
    storage: [
        { name: "offset", type: "array<vec4f>", vertex: true, data: () => { calls++; return apply ? shift : null; } },
        { name: "mask", type: "array<u32>", data: () => { calls++; return view; } },
    ],
};

async function checkRule(target: Mesh, thin: boolean): Promise<[number, number]> {
    for (const mesh of scene.meshes) mesh.pickable = mesh === target;
    for (let i = 0; i < 9; i++) {
        const x = canvas.clientWidth * (0.5 + ((i % 3) - 1) * 0.07);
        const y = canvas.clientHeight * (0.5 + (Math.floor(i / 3) - 1) * 0.07);
        const first = await pickAsync(picker, x, y);
        if (!first.hit) continue;
        if (first.pickedMesh !== target || (thin && first.thinInstanceIndex !== 0)) throw new Error("baseline identity");
        const start = calls;
        apply = true;
        const shown = await pickAsync(picker, x, y, { discard: rule });
        if (!shown.hit || shown.pickedMesh !== target || (thin && shown.thinInstanceIndex !== 0)) throw new Error("ruled identity");
        const full = await pickAsync(detailed, x, y, { discard: rule });
        if (!full.hit || full.pickedMesh !== target || full.faceId < 0) throw new Error("ruled detail");
        mask[1] = 1;
        if ((await pickAsync(picker, x, y, { discard: rule })).hit) throw new Error("fragment mask");
        mask[1] = 0;
        shift[1] = 100;
        if ((await pickAsync(detailed, x, y, { discard: rule })).hit) throw new Error("displacement");
        apply = false;
        if (!(await pickAsync(picker, x, y, { discard: rule })).hit) throw new Error("default fallback");
        if (calls - start !== 9) throw new Error("null must skip the remaining storage entries");
        shift[1] = 0;
        return [x, y];
    }
    throw new Error("no baseline hit");
}

await checkRule(vatMesh, false);
await checkRule(storageMesh, true);
const [px, py] = await checkRule(textureMesh, true);
// Equal read-only bindings on two meshes still call both providers for each mesh.
// A later pick must see the mutation through the same view.
vatMesh.pickable = true;
apply = true;
const sharedStart = calls;
if (!(await pickAsync(picker, px, py, { discard: rule })).hit || calls - sharedStart !== 4) throw new Error("shared storage");
mask[1] = 1;
if ((await pickAsync(detailed, px, py, { discard: rule })).hit || calls - sharedStart !== 8) throw new Error("stale shared mask");
mask[1] = 0;
vatMesh.pickable = false;

// The adjustment swaps which row covers the same pixel. A named range
// hides only the rows it names; an empty range must not hide the mesh.
const pair = new Float32Array(32);
pair.set(identity);
pair.set(identity, 16);
pair[29] = 100;
setThinInstances(textureMesh, pair, 2);
textureHandle.setInstances(new Float32Array([clip.fromRow, last, 20, 0, clip.fromRow, last, 20, 0]));
await waitFrames(3);
apply = true;
shift[1] = 100;
const visible = await pickAsync(detailed, px, py, {
    discard: rule, ignore: [{ mesh: textureMesh, thinInstanceRange: { start: 0, count: 1 } }],
});
if (!visible.hit || visible.thinInstanceIndex !== 1) throw new Error("expected the adjusted second instance");
const empty = await pickAsync(picker, px, py, {
    discard: rule, ignore: { mesh: textureMesh, thinInstanceRange: { start: 1, count: 0 } },
});
if (!empty.hit || empty.thinInstanceIndex !== 1) throw new Error("empty range");
const hidden = await pickAsync(picker, px, py, {
    discard: rule, ignore: { mesh: textureMesh, thinInstanceRange: { start: 1, count: 1 } },
});
if (hidden.hit) throw new Error("excluded second instance still hit");

// A green clear marks a run that passed every check.
scene.clearColor = { r: 0, g: 1, b: 0, a: 1 };
canvas.dataset.ready = "true";
