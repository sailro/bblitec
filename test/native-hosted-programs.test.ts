import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { compileIrSource } from "../src/ir/compile.js";
import { buildGlb } from "./glb-fixture.js";
import { AnimationLowerer } from "../src/lowering/animation-lowerer.js";
import { LoweringContext } from "../src/lowering/context.js";
import { lowerMeshMaterialSetter } from "../src/lowering/mesh-material-setter.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import { lowerAssetSceneDetachment } from "../src/lowering/asset-scene-attachment.js";
import { lowerSceneNodeRemoval } from "../src/lowering/scene-node-removal.js";
import { sceneNodeTraversalSource } from "../src/lowering/scene-node-transforms.js";
import { SpriteLowerer } from "../src/lowering/sprite-lowerer.js";
import {
    cppFunction,
    irRuntimeMacroFlags,
    optionalNativeFixtureTools,
    runNativeFixture,
    sharedGpuSource,
    type NativeFixtureOptions,
} from "./native-fixture.js";

const tools = optionalNativeFixtureTools();

const DATA_ANIMATION = `
        import { createEngine, createAnimationManager, createPropertyAnimationClip,
            createPropertyAnimationGroup, goToFrame, playAnimation, updateAnimationManager,
            enablePropertyAnimationBlending, setAnimationWeight, createBox,
            type AnimationManager } from "@babylonjs/lite";
        interface Target { position: { x: number }; value: number }
        
    function observe(target: Target): number { return target.position.x; }
    function createPosition(): { x: number } {
        let current = -2;
        return {
            get x() { return current; },
            set x(next: number) { current = next; },
        };
    }
    function bind(manager: AnimationManager, target: { value: number }) {
        const forwardedClip = createPropertyAnimationClip("value", [{ path: "value",
            keys: [{ frame: 0, value: 0 }, { frame: 10, value: 10 }] }], { frameRate: 10 });
        goToFrame(createPropertyAnimationGroup(manager, target, forwardedClip), 5);
    }

        async function main() {
            const engine = await createEngine({});
            const manager = createAnimationManager({ engine });
            const clip = createPropertyAnimationClip("slide", [{ path: "position.x",
    keys: [{ frame: 0, value: -2 }, { frame: 10, value: 2 }] }], { frameRate: 10 });
    const target: Target = { position: { x: -2 }, value: 0 };
    const original = target.position;
    const group = createPropertyAnimationGroup(manager, target, clip, { loop: false });
    goToFrame(group, 5);
    if (observe(target) !== 0 || original.x !== 0) throw new Error("Seeking did not update the caller's object");
    playAnimation(group);
    updateAnimationManager(manager, 250);
    if (observe(target) !== 1) throw new Error("Live update did not update the caller's object");
    target.position = { x: 42 };
    goToFrame(group, 10);
    if (original.x !== 1 || observe(target) !== 2) throw new Error("Replacing a nested object did not retarget the group");
    const scalar = createPropertyAnimationClip("value", [{ path: "value",
        keys: [{ frame: 0, value: 0 }, { frame: 10, value: 10 }] }], { frameRate: 10 });
    const scalarGroup = createPropertyAnimationGroup(manager, target, scalar, { loop: false });
    goToFrame(scalarGroup, 5);
    if (target.value !== 5) throw new Error("Direct scalar path did not bind");

    const literal = { value: 0 };
    const alias = literal;
    const typedAlias: { value: number } = literal;
    const literalGroup = createPropertyAnimationGroup(manager, literal, scalar, { loop: false });
    goToFrame(literalGroup, 5);
    if (alias.value !== 5 || typedAlias.value !== 5) throw new Error("Untyped record alias lost its scalar storage");

    const forwarded = { value: 0 };
    const forwardedAlias: { value: number } = forwarded;
    bind(manager, forwarded);
    if (forwardedAlias.value !== 5) throw new Error("Helper-forwarded target lost its shared object home");

    const retainedManager = createAnimationManager({ engine });
    let readRetained: () => number = () => -1;
    {
        const retained: { value: number } = { value: 0 };
        readRetained = () => retained.value;
        createPropertyAnimationGroup(retainedManager, retained, scalar, { loop: false });
    }
    updateAnimationManager(retainedManager, 500);
    if (readRetained() !== 5) throw new Error("Target did not survive its setup scope");

    const mixer = createAnimationManager({ engine });
    enablePropertyAnimationBlending(mixer);
    const mixed: Target = { position: { x: 0 }, value: 0 };
    const separate: Target = { position: { x: 0 }, value: 0 };
    const constant = createPropertyAnimationClip("constant", [{ path: "position.x",
        keys: [{ frame: 0, value: 4 }, { frame: 10, value: 4 }] }]);
    const aliasClip = createPropertyAnimationClip("alias", [{ path: "x",
        keys: [{ frame: 0, value: 8 }, { frame: 10, value: 8 }] }]);
    const first = createPropertyAnimationGroup(mixer, mixed, constant);
    const second = createPropertyAnimationGroup(mixer, mixed.position, aliasClip);
    const other = createPropertyAnimationGroup(mixer, separate, constant);
    setAnimationWeight(first, 0.25);
    setAnimationWeight(second, 0.5);
    setAnimationWeight(other, 0.5);
    updateAnimationManager(mixer, 0);
    if (mixed.position.x !== 5 || separate.position.x !== 2) throw new Error("Mixer lost resolved owner/property identity");

    const oldMixed = mixed.position;
    mixed.position = { x: 99 };
    updateAnimationManager(mixer, 0);
    if (mixed.position.x !== 1 || oldMixed.x !== 4) throw new Error("Mixer did not resolve replacement owner identity");
    const multiple: { position: { x: number }; value: number } = { position: { x: 0 }, value: 0 };
    const mixedPaths = createPropertyAnimationClip("multiple", [
        { path: "position.x", keys: [{ frame: 0, value: 4 }, { frame: 10, value: 4 }] },
        { path: "value", keys: [{ frame: 0, value: 8 }, { frame: 10, value: 8 }] },
    ]);
    const multiGroup = createPropertyAnimationGroup(manager, multiple, mixedPaths);
    goToFrame(multiGroup, 0);
    if (multiple.position.x !== 4 || multiple.value !== 8) throw new Error("Data paths were classified as incompatible native targets");

    let written = 0;
    const setterTarget = { set value(next: number) { written = next; } };
    const setterGroup = createPropertyAnimationGroup(manager, setterTarget, scalar);
    goToFrame(setterGroup, 5);
    if (written !== 5) throw new Error("Existing scalar setter binding changed");

    const accessorTarget = { position: createPosition(), value: 0 };
    const accessorAlias = accessorTarget.position;
    const accessorGroup = createPropertyAnimationGroup(manager, accessorTarget, clip);
    goToFrame(accessorGroup, 5);
    if (accessorAlias.x !== 0) throw new Error("Nested accessor target lost its setter");
    accessorAlias.x = 7;
    if (accessorTarget.position.x !== 7) throw new Error("Nested accessor target lost its alias");

    const missing: { nested: { position: { x: number } } | null } = { nested: null };
    const missingClip = createPropertyAnimationClip("missing", [{ path: "nested.position.x",
        keys: [{ frame: 0, value: 0 }, { frame: 10, value: 1 }] }]);
    let refused = false;
    try { createPropertyAnimationGroup(manager, missing, missingClip); }
    catch { refused = true; }
    if (!refused) throw new Error("Null intermediate owner was accepted at group creation");

        }
    void main();
`;

const BUFFER_VIEWS = `
function makeBuffer(size:number):ArrayBuffer {const bytes=new Uint8Array(size);return bytes.buffer;}
function byteView(value:Float32Array):Uint8Array {
 return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
}
async function main() {
 if(!new RegExp("^views$").test("views")) throw new Error("constructor RegExp dispatch");
 const signed8=new Int8Array([-129,127.9,128,255,NaN,Infinity]);
 if(signed8[0]!==127 || signed8[1]!==127 || signed8[2]!==-128 || signed8[3]!==-1 || signed8[4]!==0 || signed8[5]!==0 || signed8.byteLength!==6) throw new Error("signed byte coercion");
 const byteAlias=new Uint8Array(signed8.buffer,2,2);
 byteAlias[0]=254;
 if(signed8[2]!==-2) throw new Error("signed byte alias");
 const signedSlice=signed8.subarray(1,3);
 signedSlice.fill(129.9);
 if(signed8[1]!==-127 || signed8[2]!==-127 || signedSlice.byteOffset!==1 || signedSlice.byteLength!==2) throw new Error("signed byte subarray");
 const signedCopy=new Int8Array(signedSlice);
 signedCopy[0]=256;
 if(signedCopy[0]!==0 || signedSlice[0]!==-127) throw new Error("signed byte copy");
 const byRecord=new WeakMap<{bytes:Int8Array},number>();
 const signedRecord={bytes:signed8};
 byRecord.set(signedRecord,4);
 if(byRecord.get(signedRecord)!==4 || byRecord.has({bytes:signed8})) throw new Error("typed record identity");
 const bytes=new Uint8Array(32);
 const buffer=bytes.buffer;
 const floats=new Float32Array(buffer,4.9,2.9);
 const words=new Uint32Array(buffer,4,2);
 floats[0]=1.5; floats[1]=-2;
 if(words[0]!==1069547520 || words[1]!==3221225472) throw new Error("shared byte lanes");
 words[1]=1077936128;
 if(floats[1]!==3 || floats.byteOffset!==4 || floats.byteLength!==8 || floats.length!==2) throw new Error("view extents");
 if(floats.buffer!==buffer || floats.buffer!==words.buffer) throw new Error("buffer identity");
 const passedBytes=byteView(floats);
 if(passedBytes.buffer!==buffer || passedBytes.byteOffset!==4 || passedBytes.byteLength!==8) throw new Error("parameter view extents");
 const passedWords=new Uint32Array(passedBytes.buffer,passedBytes.byteOffset,2);
 passedWords[1]=1082130432;
 if(floats[1]!==4 || passedBytes[7]!==64) throw new Error("parameter view alias");
 const alias=floats;
 const separate=new Float32Array(buffer,4,2);
 if(alias!==floats || separate===floats) throw new Error("view identity");
 const owned=new Float32Array([7,8,9]);
 const middle=new Float32Array(owned.buffer,4,1);
 middle[0]=13;
 if(owned[1]!==13 || middle.buffer!==owned.buffer) throw new Error("typed backing");
 let escaped:Float32Array;
 {const local=new Float32Array([11,12]); escaped=new Float32Array(local.buffer,4,1);}
 escaped[0]++;
 if(escaped[0]!==13) throw new Error("escaped backing");
 const signed16=new Int16Array(buffer,16,2);
 const unsigned16=new Uint16Array(buffer,16,2);
 unsigned16[0]=-1.9; signed16[1]=65537.9;
 if(signed16[0]!==-1 || unsigned16[1]!==1) throw new Error("integer coercion");
 const signed32=new Int32Array(buffer,20,1);
 const unsigned32=new Uint32Array(buffer,20,1);
 signed32[0]=4294967295.9;
 if(signed32[0]!==-1 || unsigned32[0]!==4294967295) throw new Error("wide integer coercion");
 unsigned32[0]>>>=1;
 if(unsigned32[0]!==2147483647) throw new Error("unsigned compound store");
 const doubles=new Float64Array(buffer,24,1);
 doubles[0]=1.0000000000000002;
 if(doubles[0]!==1.0000000000000002) throw new Error("double precision");
 floats[0]=16777216;
 const prefix=++floats[0]!;
 const postfix=floats[0]!++;
 if(prefix!==16777217 || postfix!==16777216 || floats[0]!==16777216) throw new Error("update result before narrow");
 let active=new Float32Array(makeBuffer(8));
 const previous=active;
 active[0]=3;
 function replace():number {previous[0]=100;active=new Float32Array(makeBuffer(8));return 2;}
 active[0]+=replace();
 if(previous[0]!==5 || active[0]!==0) throw new Error("compound owner and value order");
 const indexedBytes=new Uint8Array(16);
 let indexed=new Float32Array(indexedBytes.buffer,0,2);
 const indexedBefore=indexed;
 function replaceIndex():number {indexed=new Float32Array(indexedBytes.buffer,8,2);return 0;}
 indexed[replaceIndex()]=7;
 if(indexedBefore[0]!==7 || indexed[0]!==0) throw new Error("owner before write index");
 indexed=indexedBefore;
 const observedIndex=indexed[replaceIndex()];
 if(observedIndex!==7 || indexed[0]!==0) throw new Error("owner before read index");
 let calls=0;
 function offset():number {calls++;return 4.9;}
 function length():number {if(calls!==1) throw new Error("constructor argument order");calls++;return 1.9;}
 const ordered=new Float32Array(buffer,offset(),length());
 if(calls!==2 || ordered.byteOffset!==4 || ordered.length!==1) throw new Error("constructor argument evaluation");
 calls=0;
 const chained=new Uint8Array(buffer,offset(),length()).slice();
 if(calls!==2 || chained.length!==1) throw new Error("constructor receiver evaluated twice");
 calls=0;
 function count():number {calls++;return 2;}
 const counted=new Float32Array(count());
 if(calls!==1 || counted.length!==2) throw new Error("non-buffer length probe effects");
 calls=0;
 function sequence():Float32Array {calls++;return counted;}
 const copied=new Float32Array(sequence());
 if(calls!==1 || copied.length!==2 || copied===counted) throw new Error("non-buffer sequence probe effects");
 const zero=new Float32Array(buffer,-0.9,NaN);
 const whole=new Float32Array(buffer,NaN);
 if(zero.length!==0 || whole.length!==8 || zero.byteOffset!==0) throw new Error("ToIndex after truncation");
 const trailing=new Float32Array(makeBuffer(10),0,2);
 if(trailing.length!==2) throw new Error("explicit aligned extent");
 let failures=0;
 for(const offset of [-1.1,1,36,Infinity]) {
  try {const invalid=new Float32Array(buffer,offset);failures-=100+invalid.length;} catch(error:unknown) {failures++;}
 }
 try {const invalid=new Float32Array(makeBuffer(10));failures-=100+invalid.length;} catch(error:unknown) {failures++;}
 try {const invalid=new Float32Array(buffer,0,9);failures-=100+invalid.length;} catch(error:unknown) {failures++;}
 if(failures!==6) throw new Error("constructor bounds");
 calls=0;
 try {const invalid=new Float32Array(buffer,1).fill(offset());failures-=100+invalid.length;} catch(error:unknown) {}
 if(calls!==0) throw new Error("fill argument before constructor");
}
    void main();
`;

const PARTICLE_PROVIDER = `
        import { createEngine, createSceneContext, parseNodeParticleSource,
            buildNodeParticleSet, withNodeParticleEmitterProvider, startParticleSystem,
            stopParticleSystem, animateParticleSystem, createParticleBillboard,
            registerNodeParticleSet, registerNodeParticleSet2D, createSpriteRenderer, onBeforeRender,
            createTexture2DFromPixels } from "@babylonjs/lite";
        import { enableNodeParticleBlendModes } from "@babylonjs/lite";
        function makeRandom(): () => number {
    let state = 1;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}
        async function main() {
            const engine = await createEngine({});
            const scene = createSceneContext(engine);
            
    const original = Math.random;
    let calls = 0;
    const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const set = await buildNodeParticleSet(engine, scene, parseNodeParticleSource({ blocks: [] }),
        withNodeParticleEmitterProvider(() => { calls++; return matrix; }, {
            emitter: { x: 4, y: 5, z: 6 }, textureBaseUrl: "textures/",
        }));
    if (calls !== 1) throw new Error("provider was not sampled when wrapped");
    matrix[12] = 9;
    const system = set.systems[0];

    Math.random = makeRandom();
    const first = Math.random();
    if (first !== 0.23645552527159452) throw new Error("first LCG draw differs");
    Math.random = () => 0.25;
    if (Math.random() !== 0.25) throw new Error("nested random override differs");
    let inlineState = 10;
    Math.random = () => ++inlineState;
    if (Math.random() !== 11 || inlineState !== 11) throw new Error("inline override captured a snapshot");
    Math.random = original;
    if (Math.random() !== 0.6270739405881613) throw new Error("built-in random state was consumed by an override");
    Math.random = makeRandom();
    if (Math.random() !== first) throw new Error("a new closure shared the first one's state");
    startParticleSystem(system);
    animateParticleSystem(system, 1);
    if (calls !== 2) throw new Error("frame did not sample the provider");
    system.updateSpeed = 0;
    animateParticleSystem(system, 1);
    if (calls !== 3) throw new Error("zero speed skipped the provider");
    stopParticleSystem(system);
    animateParticleSystem(system, 1);
    if (calls !== 4) throw new Error("stopped system skipped the provider");
    {
        const Math: { random: () => number } = { random: () => 0.25 };
        const localSaved = Math.random;
        if (localSaved() !== 0.25 || Math.random() !== 0.25) {
            throw new Error("own random property used the global override");
        }
    }
    Math.random = original;
    if (Math.random() !== 0.002735721180215478) throw new Error("built-in random state was not kept across an override");

        }
    void main();
`;

const VECTOR_TUPLES = `
        import {
            createEngine, createStandardMaterial, createHemisphericLight,
            createSceneContext, setClipPlane, createRenderTexture2D,
            createGridSpriteAtlas, createSprite2DLayer, addSprite2DIndex,
            setSprite2DUvOffset,
        } from "@babylonjs/lite";
        const colors: [number, number, number][] = [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]];
        async function main() {
            const engine = await createEngine({});
            const scene = createSceneContext(engine);
            const texture = createRenderTexture2D(engine, 1, 1);
            const atlas = createGridSpriteAtlas(texture, {cellWidthPx:1, cellHeightPx:1});
            const layer = createSprite2DLayer(atlas, {capacity:1});
            addSprite2DIndex(layer, {positionPx:[0,0]});
            const offsets: [number,number][] = [[0,0]];
            const planes: [number,number,number,number][] = [[0,0,0,0]];
            let reads = 0;
            let getters = 0;
            let offsetReads = 0;
            let planeReads = 0;
            let tupleGetters = 0;
            function next(): number { return reads++; }
            function direction(): [number, number, number] { getters++; return [4, 5, 6]; }
            function offset(): [number,number] { offsetReads++; return offsets[0]!; }
            function plane(): [number,number,number,number] { planeReads++; return planes[0]!; }
            const options = {
                get direction(): [number,number,number] { return direction(); },
                get offset(): [number,number] { tupleGetters++; return offset(); },
                get plane(): [number,number,number,number] { tupleGetters++; return plane(); },
            };
            for (let index = 0; index < 4; index++) {
                const material = createStandardMaterial();
                material.diffuseColor = colors[next()]!;
                createHemisphericLight(options.direction);
                const pair = offsets[0]!;
                pair[0] = index + 1; pair[1] = index + 2;
                const quad = planes[0]!;
                quad[0] = index + 3; quad[1] = index + 4;
                quad[2] = index + 5; quad[3] = index + 6;
                setSprite2DUvOffset(layer, 0, pair);
                setSprite2DUvOffset(layer, 0, offset());
                setSprite2DUvOffset(layer, 0, options.offset);
                scene.clearColor = {r:index+10, g:index+20, b:index+30, a:index+40};
                setClipPlane(scene, quad);
                setClipPlane(scene, plane());
                setClipPlane(scene, options.plane);
            }
            if (reads !== 4 || getters !== 4 || offsetReads !== 8 || planeReads !== 8 || tupleGetters !== 8)
                throw new Error("repeated vector evaluation");
        }
    void main();
`;

/**
 * Compiles a program and runs it in `test/fixtures/<fixture>.cpp`, which
 * includes it as `program.hpp` and stands for the PAL it calls. No fixture
 * registers a scene through the wrapper every engine program carries.
 */
function runProgram(
    fixture: string,
    program: string,
    options: NativeFixtureOptions = {},
    asset?: Buffer,
): string {
    const { cpp, manifest } = compileIrSource(program, {
        fileName: `${fixture}.ts`,
        ...(asset ? { readAssetBytes: () => asset } : {}),
    });
    return runNativeFixture(tools!, fixture, {
        ...options,
        flags: [
            ...irRuntimeMacroFlags(manifest.features),
            ...(options.flags ?? []),
        ],
        files: {
            ...options.files,
            "program.hpp": `${cpp}\nnamespace bbl { void register_scene(Scene&) {} }\n`,
        },
    });
}

/** The lowered property animation, as the files a fixture builds with. */
function propertyAnimation(
    options?: Parameters<AnimationLowerer["lowerPropertyAnimation"]>[0],
): Record<string, string> {
    const { header, source } = new AnimationLowerer(
        new LoweringContext(),
    ).lowerPropertyAnimation(options);
    return {
        "bblite/upstream/property_animation.hpp": header,
        "property_animation.cpp": source,
    };
}

for (const named of [false, true])
    test(
        `autonomous notifications retain block-local objects for ${named ? "named" : "inline"} callbacks`,
        { skip: !tools },
        () => {
            const callback =
                "() => { record.value++; if (record.value !== 2) throw new Error('Notification lost its block-local object'); }";
            runProgram(
                "animation-manager-capture-check",
                `
            import { createEngine, createAnimationManager, startAnimationManager, startEngine } from "@babylonjs/lite";
            async function main() {
                const engine = await createEngine({});
                {
                    const record: { value: number } = { value: 1 };
                    ${named ? `const notify = ${callback};` : ""}
                    const manager = createAnimationManager({ engine, onUpdate: ${named ? "notify" : callback} });
                    startAnimationManager(manager);
                }
                await startEngine(engine);
            }
            void main();
        `,
                {
                    variant: named ? "named" : "inline",
                    files: propertyAnimation(),
                },
            );
        },
    );

test(
    "compiled helper and alias operations address the scene's original engine",
    { skip: !tools },
    () => {
        runProgram(
            "engine-alias-check",
            `
    import { createEngine, createSceneContext, stopEngine } from "babylon-lite";
    async function makeEngine(canvas: HTMLCanvasElement) {
        const engine = await createEngine(canvas);
        createSceneContext(engine);
        return engine;
    }
    async function main() {
        const engine = await makeEngine(document.getElementById("renderCanvas") as HTMLCanvasElement);
        const alias = engine;
        const nestedAlias = alias;
        stopEngine(nestedAlias);
        stopEngine(engine);
    }
    void main();
`,
        );
    },
);

test(
    "a page's gamepad listeners see the pads getGamepads reports, until removed",
    { skip: !tools },
    () => {
        runProgram(
            "gamepad-events-check",
            readFileSync(
                "test/fixtures/window-programs/gamepad-events.ts",
                "utf8",
            ),
            { flags: ["/DBBLITE_HAS_GAMEPAD=1"] },
        );
    },
);

test(
    "native continuation runs finally at completion and scope guards run only once",
    { skip: !tools },
    () => {
        runProgram(
            "engine-finally-check",
            `
    import { createEngine, startEngine, stopEngine } from "@babylonjs/lite";
    async function main() {
        const engine = await createEngine({});
        let continued = false;
        try {
            await startEngine(engine);
            continued = true;
        } finally {
            if (!continued) throw new Error("finally ran before the continuation");
            stopEngine(engine);
        }
    }
    void main();
`,
        );
    },
);

for (const postStart of [false, true])
    test(
        `stored RAF callbacks registered ${postStart ? "after" : "before"} the start run in their phase and stop`,
        { skip: !tools },
        () => {
            // Defined before the start in both cases: when a callback was
            // made does not decide which side of the frame it queues on.
            runProgram(
                "primed-animation-frame-phases-check",
                `
            import { createEngine, startEngine, createSceneContext, onBeforeRender } from "babylon-lite";
            async function main() {
                const engine = await createEngine({});
                const scene = createSceneContext(engine);
                let count = 0;
                let renders = 0;
                const tick = (): void => {
                    count++;
                    if (count > 3) throw new Error("RAF did not stop");
                    if (count < 3) requestAnimationFrame(tick);
                };
                onBeforeRender(scene, () => {
                    renders++;
                    if (count !== Math.min(renders ${postStart ? "- 1" : "+ 1"}, 3)) {
                        throw new Error("RAF ran on the wrong side of rendering");
                    }
                });
                ${postStart ? "" : `tick(); if (count !== 1) throw new Error("synchronous prime was deferred");`}
                await startEngine(engine);
                ${postStart ? "tick();" : ""}
            }
            void main();
        `,
                {
                    variant: postStart ? "after" : "before",
                    files: {
                        "dispatch.hpp": [
                            "void run_animation_frame_callbacks(Engine& engine)",
                            "void finish_animation_turn(Engine& engine)",
                            "void finish_frame(Engine& engine)",
                        ]
                            .map((signature) =>
                                cppFunction(sharedGpuSource(), signature),
                            )
                            .join("\n"),
                    },
                },
            );
        },
    );

test(
    "native seeking and ticking write the retained data owner",
    { skip: !tools },
    () => {
        // The fixture collects cycles at the program's update calls: the
        // generated writer and the caller's closure outlive their setup.
        assert.match(
            runProgram("property-animation-data-check", DATA_ANIMATION, {
                files: propertyAnimation({
                    managedGroups: true,
                    blending: true,
                }),
            }),
            /property-animation-data-check: ok/,
        );
    },
);

test(
    "native byte-backed numeric views match the same observing program and refuse contiguous methods",
    { skip: !tools },
    () => {
        assert.match(
            runProgram("numeric-buffer-views-check", BUFFER_VIEWS),
            /numeric-buffer-views-check: ok/,
        );
    },
);

test(
    "native source calls preserve provider sampling and random closure restoration",
    { skip: !tools },
    () => {
        runProgram("native-particle-provider-check", PARTICLE_PROVIDER, {
            files: { "bblite/upstream/node_particles.hpp": "#pragma once\n" },
        });
    },
);

/** The renderer plan of a program whose meshes a run-time profile makes. */
const MESH_PROFILES =
    "#pragma once\nnamespace bbl::upstream { inline void begin_scene_mesh_profile(Engine&, std::uint32_t) {} }\n";

test(
    "the compact grid executes all 4096 ordered native constructions and live coordinates",
    { skip: !tools },
    () => {
        assert.match(
            runProgram(
                "resource-loop-runtime-check",
                `
        import { createEngine, createSceneContext, createBox, createStandardMaterial, addToScene } from "@babylonjs/lite";
        async function main() {
            const engine = await createEngine({});
            const scene = createSceneContext(engine);
            const material = createStandardMaterial();
            for (let x = 0; x < 64; x++) {
                for (let y = 0; y < 64; y++) {
                    const box = createBox(engine, { size: x + 1 });
                    box.position.x = x;
                    box.position.y = y;
                    box.material = material;
                    addToScene(scene, box);
                }
            }
        }
        void main();
    `,
                {
                    files: {
                        "bblite/upstream/renderer_plan.hpp": MESH_PROFILES,
                        "mesh-material-setter.hpp": `namespace bbl { ${lowerMeshMaterialSetter(new LoweringContext())} }`,
                    },
                },
            ),
            /resource-loop-runtime-check: ok/,
        );
    },
);

/** A program choosing between a scene with the default render task and one without. */
const sceneChoices = (body: string): string => `
    import { addToScene, createBox, createEngine, createSceneContext, registerSceneWithShadowSupport } from "@babylonjs/lite";
    import type { SceneContext } from "@babylonjs/lite";
    async function main(): Promise<void> {
        const engine = await createEngine({});
        const enabled = createSceneContext(engine);
        const disabled = createSceneContext(engine, { defaultRenderTask: false });
        ${body}
    }
    void main();
`;
for (const { name, body } of [
    {
        name: "pushed-scene-snapshots",
        body: `const scenes: SceneContext[] = [];
        let selected = enabled;
        scenes.push(selected);
        selected = disabled;
        scenes.push(selected);
        const mesh = createBox(engine, 1);
        for (const scene of scenes) addToScene(scene, mesh);
        for (const scene of scenes) await registerSceneWithShadowSupport(scene);
        for (const scene of scenes) await registerSceneWithShadowSupport(scene);`,
    },
    {
        name: "enabled-first",
        body: `const scenes: SceneContext[] = [enabled, disabled];
        scenes.reverse();
        for (const scene of scenes) await registerSceneWithShadowSupport(scene);
        for (const scene of scenes) await registerSceneWithShadowSupport(scene);`,
    },
    {
        name: "runtime-populated",
        body: `const scenes: SceneContext[] = [];
        scenes.reverse();
        scenes.push(disabled);
        scenes.push(enabled);
        for (const scene of scenes) await registerSceneWithShadowSupport(scene);
        for (const scene of scenes) await registerSceneWithShadowSupport(scene);`,
    },
    {
        name: "conditional",
        body: `const gate = new Float32Array([0]);
        const enabledChoice = gate[0]! > 0 ? disabled : enabled;
        const disabledChoice = gate[0]! > 0 ? enabled : disabled;
        await registerSceneWithShadowSupport(enabledChoice);
        await registerSceneWithShadowSupport(disabledChoice);
        await registerSceneWithShadowSupport(enabledChoice);
        await registerSceneWithShadowSupport(disabledChoice);`,
    },
    {
        name: "returned-and-captured",
        body: `const pick = (first: boolean): SceneContext => (first ? enabled : disabled);
        const again = async (scene: SceneContext): Promise<void> => {
            const register = async (): Promise<void> => {
                await registerSceneWithShadowSupport(scene);
            };
            await register();
        };
        const gate = new Float32Array([1]);
        await registerSceneWithShadowSupport(pick(gate[0]! > 0));
        await registerSceneWithShadowSupport(pick(gate[0]! < 0));
        await again(enabled);
        await again(disabled);`,
    },
])
    test(
        `${name} scene aliases create presentation once and respect disabled scenes`,
        { skip: !tools },
        () => {
            assert.match(
                runProgram("scene-default-task-check", sceneChoices(body), {
                    variant: name,
                }),
                /scene-default-task-check: ok/,
            );
        },
    );

test(
    "live vector tuples and getters evaluate once at native sinks",
    { skip: !tools },
    () => {
        assert.match(
            runProgram("vector-tuple-check", VECTOR_TUPLES, {
                files: {
                    "bblite/upstream/sprite_layer.hpp": new SpriteLowerer(
                        new LoweringContext(),
                    ).lowerCore().header,
                },
            }),
            /vector-tuple-check: ok/,
        );
    },
);

/** Runs a program that makes containers over the pin's lowered container operations; `asset`, the file its loads name. */
function runContainers(program: string, asset?: Buffer): string {
    const context = new LoweringContext();
    const core = new SceneLowerer(context).lowerCore().source;
    const nodes = sceneNodeTraversalSource(context, {
        transformNodes: false,
        parenting: false,
    });
    const removal = lowerSceneNodeRemoval(context);
    const detachment = lowerAssetSceneDetachment(context);
    return runProgram(
        "program-container-check",
        program,
        {
            flags: ["/DBBLITE_SCENE_NODE_TRANSFORMS=1"],
            files: {
                "bblite/upstream/camera_math.hpp": "#pragma once\n",
                "bblite/upstream/renderer_plan.hpp": MESH_PROFILES,
                "scene_container.hpp": `namespace bbl {
${[
    "void require_scene_engine(",
    "AssetRecord& asset_record(",
    "void attach_container(",
    "void add_container_entities(",
    "void add_to_scene(Scene& scene, AssetHandle asset)",
    "void add_to_scene(Scene& scene, CameraHandle camera)",
    "void remove_from_scene(Scene& scene, CameraHandle camera)",
    "void run_scene_before_render(",
    "void on_before_render(",
]
    .map((signature) => cppFunction(core, signature))
    .join("\n")}
${cppFunction(nodes, "js::Array<MeshHandle> container_meshes(")}
void remove_scene_graph_node(Scene& scene, const SceneNodeHandle& node) {
    for (const MeshHandle mesh : scene.engine->assets.at(std::get<AssetHandle>(node).value).meshes)
        remove_from_scene(scene, mesh);
}
${cppFunction(removal, "void remove_from_scene(Scene& scene, const SceneNodeHandle& node)")}
${["void detach_container(", "void remove_from_scene(Scene& scene, AssetHandle asset)"].map((signature) => cppFunction(detachment, signature)).join("\n")}
}
`,
            },
        },
        asset,
    );
}

const PROGRAM_CONTAINER = `
    import { addToScene, createArcRotateCamera, createBox, createEngine, createHemisphericLight,
        createSceneContext, getContainerMeshes, removeFromScene, startEngine,
        type AssetContainer, type SceneContext } from "@babylonjs/lite";
    function add(scene: SceneContext, container: AssetContainer): void { addToScene(scene, container); }
    function remove(scene: SceneContext, container: AssetContainer): void { removeFromScene(scene, container); }
    function count(container: AssetContainer): number { return container.entities.length; }
    function hide(container: AssetContainer): void {
        for (const mesh of getContainerMeshes(container)) mesh.visible = false;
    }
    function check(what: string, scene: SceneContext, meshes: number): void {
        if (scene.meshes.length !== meshes) throw new Error(what + ": " + scene.meshes.length + " meshes");
    }
    async function main() {
        const engine = await createEngine({} as HTMLCanvasElement);
        const scene = createSceneContext(engine);
        const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
        const first = createBox(engine, 1);
        const second = createBox(engine, 2);
        const third = createBox(engine, 3);
        const own: AssetContainer = { entities: [first, createHemisphericLight([0, 1, 0])] };
        addToScene(scene, own);
        check("added", scene, 1);
        removeFromScene(scene, own);
        check("removed", scene, 0);
        own.entities.push(second);
        own.clearColor = { r: 1, g: 0.5, b: 0, a: 1 };
        own.camera = camera;
        add(scene, own);
        check("added as it is then", scene, 2);
        if (scene.camera !== camera) throw new Error("camera");
        if (count(own) !== 3 || count({ entities: [first] }) !== 1) throw new Error("entities");
        hide(own);
        if (first.visible !== false || second.visible !== false || third.visible === false) throw new Error("hidden");
        remove(scene, own);
        check("removed as it is then", scene, 0);
        if (scene.camera) throw new Error("camera kept");
        own.entities[0] = third;
        add(scene, own);
        remove(scene, { entities: [third] });
        check("removed through another", scene, 1);
        await startEngine(engine);
    }
    void main();
`;

const HELD_CONTAINERS = `
    import { addToScene, createBox, createEngine, createSceneContext, getContainerMeshes, loadGltf,
        onBeforeRender, removeFromScene, startEngine,
        type AssetContainer, type Mesh, type SceneContext } from "@babylonjs/lite";
    const made: WeakRef<AssetContainer>[] = [];
    function check(what: string, value: number, expected: number): void {
        if (value !== expected) throw new Error(what + ": " + value + " instead of " + expected);
    }
    function make(mesh: Mesh): AssetContainer {
        const container: AssetContainer = { entities: [mesh] };
        made.push(new WeakRef(container));
        return container;
    }
    function many(scene: SceneContext, mesh: Mesh): void {
        for (let index = 0; index < 100; index++) {
            const container = make(mesh);
            addToScene(scene, container);
            removeFromScene(scene, container);
            addToScene(scene, { entities: [mesh] });
            removeFromScene(scene, { entities: [mesh] });
        }
    }
    function alive(): number {
        let count = 0;
        for (const each of made) if (each.deref()) count++;
        return count;
    }
    function entities(container: AssetContainer): number { return container.entities.length; }
    function groupsOf(container: AssetContainer): number { return container.animationGroups?.length ?? 0; }
    async function main() {
        const engine = await createEngine({} as HTMLCanvasElement);
        const scene = createSceneContext(engine);
        const box = createBox(engine, 1);
        const loaded = await loadGltf(engine, "https://playground.babylonjs.com/scenes/BoomBox.glb");
        const groups = [loaded.animationGroups![0]!];
        const animated: AssetContainer = { entities: [], animationGroups: groups };
        addToScene(scene, animated);
        const held = make(createBox(engine, 2));
        addToScene(scene, held);
        many(scene, box);
        check("entities", animated.entities.length + 2 * entities(loaded), 4);
        check("groups", 2 * groupsOf(animated) + groupsOf(loaded), 3);
        let frame = 0;
        // What nothing keeps is collected after each frame.
        onBeforeRender(scene, () => {
            frame++;
            if (frame <= 2) many(scene, box);
            if (frame === 3) {
                check("made", made.length, 301);
                check("kept", alive(), 1);
                check("in the scene", scene.meshes.length, 1);
                check("still its own", getContainerMeshes(held).length, 1);
                removeFromScene(scene, held);
                check("removed", scene.meshes.length, 0);
            }
            // The scene ticks the array the container holds, until it is removed.
            if (frame === 4) groups.push(groups[0]!);
            if (frame === 5) removeFromScene(scene, animated);
        });
        await startEngine(engine);
    }
    void main();
`;

const LOADED_CONTAINERS = `
    import { addToScene, createArcRotateCamera, createBox, createEngine, createSceneContext, loadGltf,
        onBeforeRender, removeFromScene, startEngine,
        type AssetContainer, type Mesh, type SceneContext } from "@babylonjs/lite";
    const url = "https://playground.babylonjs.com/scenes/BoomBox.glb";
    function check(what: string, scene: SceneContext, attached: boolean): void {
        if (scene.meshes.length !== (attached ? 1 : 0)) throw new Error(what + ": " + scene.meshes.length + " meshes");
        if (scene.animationGroups.length !== (attached ? 1 : 0)) throw new Error(what + ": " + scene.animationGroups.length + " groups");
        if (!scene.camera === attached) throw new Error(what + ": camera");
    }
    async function main() {
        const engine = await createEngine({} as HTMLCanvasElement);
        const other = createSceneContext(engine);
        const scene = createSceneContext(engine);
        const direct = await loadGltf(engine, url);
        const second = await loadGltf(engine, url);
        const chosen: AssetContainer | Mesh = Math.random() < 2 ? second : createBox(engine, 1);
        const untyped: any = await loadGltf(engine, url);
        addToScene(other, untyped);
        check("an untyped one added", other, true);
        removeFromScene(other, untyped);
        check("an untyped one removed", other, false);
        addToScene(other, chosen);
        check("one of a union added", other, true);
        const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
        addToScene(scene, camera);
        if (scene.camera !== camera) throw new Error("camera added");
        removeFromScene(scene, camera);
        check("camera removed", scene, false);
        addToScene(scene, direct);
        check("added", scene, true);
        let frame = 0;
        onBeforeRender(scene, () => {
            frame++;
            if (frame === 1) check("ticked", scene, true);
            if (frame === 2) { removeFromScene(scene, direct); check("removed", scene, false); removeFromScene(scene, direct); }
            if (frame === 3) { removeFromScene(other, chosen); check("one of a union removed", other, false); }
        });
        await startEngine(engine);
    }
    void main();
`;

/** A placement of `racer`: the loaded container the first time, then one the program makes of its root's clone. */
const CLONED_ROOTS = `
    import { addToScene, cloneTransformNode, createEngine, createSceneContext, getContainerMeshes, loadGltf,
        removeFromScene, startEngine,
        type AssetContainer, type Mesh, type SceneContext, type SceneNode, type TransformNode } from "@babylonjs/lite";
    interface Placement { readonly container: AssetContainer; readonly root: TransformNode; placed: boolean }
    function check(what: string, held: boolean): void {
        if (!held) throw new Error(what);
    }
    function place(scene: SceneContext, asset: Placement, meshes: Mesh[]): SceneNode {
        const container = asset.placed ? { entities: [cloneTransformNode(asset.root)] } : asset.container;
        asset.placed = true;
        const root = container.entities[0] as TransformNode;
        addToScene(scene, container);
        meshes.push(...getContainerMeshes(container));
        return root;
    }
    async function main() {
        const engine = await createEngine({} as HTMLCanvasElement);
        const scene = createSceneContext(engine);
        const container = await loadGltf(engine, "https://playground.babylonjs.com/scenes/BoomBox.glb");
        const asset: Placement = { container, root: container.entities[0] as TransformNode, placed: false };
        const meshes: Mesh[] = [];
        const roots: SceneNode[] = [];
        for (let index = 0; index < 3; index++) roots.push(place(scene, asset, meshes));
        for (const mesh of meshes) mesh.receiveShadows = true;
        check("a mesh of each placement: " + meshes.length, meshes.length === 3 && new Set(meshes).size === 3);
        check("each in the scene", meshes.every((mesh) => scene.meshes.includes(mesh) && mesh.receiveShadows === true));
        const held = { entities: [cloneTransformNode(asset.root)] };
        const apart = held.entities[0];
        held.entities[0] = roots[1] as TransformNode;
        check("one root whatever holds it", held.entities[0] === roots[1] && apart !== roots[1] && roots[0] === asset.root);
        check("the meshes of the root it is given", getContainerMeshes(held)[0] === meshes[1]);
        removeFromScene(scene, { entities: [roots[2]!] });
        check("a clone removed as the node it is", scene.meshes.length === 2 && !scene.meshes.includes(meshes[2]!));
        await startEngine(engine);
    }
    void main();
`;

/** Adds and removes meshes under the loop that reads the scene's list, then says what it saw and what is left. */
const MESH_WALK = `
        for (const mesh of scene.meshes) {
            const at = boxes.indexOf(mesh);
            order.push(at);
            if (at === 1) removeFromScene(scene, boxes[0]!);
            if (at === 3) addToScene(scene, boxes[5]!);
            if (at === 4) removeFromScene(scene, boxes[6]!);
            if (at === 5) { removeFromScene(scene, boxes[5]!); addToScene(scene, boxes[7]!); }
        }
        scene.meshes.forEach((mesh) => order.push(boxes.indexOf(mesh)));
`;
const WALKED = [0, 1, 2, 3, 4, 6];

/** `walked`: what the pin gives `MESH_WALK`. */
const sceneState = (walked: readonly number[]) => `
    import { addToScene, createArcRotateCamera, createBox, createEngine, createHemisphericLight, createSceneContext, loadGltf,
        removeFromScene, startEngine, type AnimationGroup, type AssetContainer, type LightBase, type Mesh } from "@babylonjs/lite";
    function check(what: string, held: boolean): void {
        if (!held) throw new Error(what);
    }
    /** Writes a list it is given, which its caller's scene may show. */
    function swap<T>(list: T[], first: T): void {
        list.splice(0, 1);
        list.push(first);
    }
    function refused(name: string, edit: () => void): boolean {
        try { edit(); } catch (error) {
            return error instanceof TypeError && error.message.includes(name);
        }
        return false;
    }
    async function main() {
        const engine = await createEngine({} as HTMLCanvasElement);
        const scene = createSceneContext(engine);
        const lights = scene.lights;
        const meshes = scene.meshes;
        const groups = scene.animationGroups;
        const light = createHemisphericLight([0, 1, 0], 1);
        addToScene(scene, light);
        check("the light is shown", lights.length === 1 && lights[0] === light && lights.includes(light));
        check("one list of lights", scene.lights === lights);
        const loaded = await loadGltf(engine, "https://playground.babylonjs.com/scenes/BoomBox.glb");
        addToScene(scene, loaded);
        check("one list of meshes", scene.meshes === meshes && meshes.length === 1);
        check("one list of groups", scene.animationGroups === groups && groups.length === 1);
        check("both lights", scene.lights.map((each) => each === light).join() === "true,false");
        removeFromScene(scene, loaded);
        check("the lists follow a removal", lights.length === 1 && meshes.length === 0 && groups.length === 0);
        const boxes: Mesh[] = [];
        for (let index = 0; index < 8; index++) boxes.push(createBox(engine, 1));
        for (const index of [${WALKED.join()}]) addToScene(scene, boxes[index]!);
        const order: number[] = [];
${MESH_WALK}
        check("the walk " + order.join(), order.join() === "${walked.join()}");
        const count = meshes.length;
        check("a write of the meshes", refused("scene.meshes", () => swap<Mesh>(meshes, boxes[0]!)) && meshes.length === count);
        check("a write of the lights", refused("scene.lights", () => swap<LightBase>(lights, light)) && lights[0] === light);

        const third = await loadGltf(engine, "https://playground.babylonjs.com/scenes/BoomBox.glb");
        const own = third.animationGroups!;
        const more = loaded.animationGroups!;
        check("one list of a container", third.animationGroups === own && own !== more && own.length === 1);
        own.push(more[0]!);
        swap<AnimationGroup>(own, own[0]!);
        check("a container's groups as the program leaves them", third.animationGroups![0] === more[0] && own.length === 2);
        addToScene(scene, third);
        check("the scene takes them", groups.length === 2 && groups[0] === more[0]);
        groups.reverse();
        check("a scene's groups as the program leaves them", scene.animationGroups[1] === more[0]);
        removeFromScene(scene, third);
        check("each is removed", groups.length === 0);

        const camera = createArcRotateCamera(0, 1, 5, { x: 0, y: 0, z: 0 });
        const spare = createArcRotateCamera(0, 2, 5, { x: 0, y: 0, z: 0 });
        scene.camera = camera;
        check("the camera stored", scene.camera !== null && (scene.camera ?? spare) === camera);
        check("its angle", scene.camera?.beta === 1);
        removeFromScene(scene, camera);
        const gone = scene.camera;
        const boxed: unknown = scene.camera;
        check("no camera", scene.camera === null && scene.camera == null && scene.camera !== undefined);
        check("none kept", gone === null && boxed === null);
        check("another in its place", (scene.camera ?? spare) === spare);
        check("no angle", scene.camera?.beta === undefined);

        const color = { r: 0.1, g: 0.2, b: 0.3, a: 1 };
        const first = scene.clearColor;
        check("one colour", scene.clearColor === first);
        scene.clearColor = color;
        check("the object stored", scene.clearColor === color && scene.clearColor !== first);
        color.g = 0.7;
        check("its change", scene.clearColor.g === 0.7);
        scene.clearColor.r += 0.1;
        check("the scene's change", color.r === 0.2);
        scene.clearColor = { r: 0.4, g: 0, b: 0, a: 1 };
        check("a number as it was written", scene.clearColor.r === 0.4 && color.r === 0.2);
        scene.clearColor = first;
        check("the first again", scene.clearColor === first);
        const colored: AssetContainer = { entities: [], clearColor: color };
        addToScene(scene, colored);
        check("a container's colour", scene.clearColor === color);
        color.r = 0.25; color.g = 0.5; color.b = 0.75;
        await startEngine(engine);
    }
    void main();
`;

test(
    "a scene's lists, camera and clear colour are what the program reads and stores",
    { skip: !tools },
    async () => {
        const pin = await import("@babylonjs/lite");
        // Another scene holds the meshes, whose buffers a removal so leaves.
        const create = (): unknown =>
            Reflect.apply(pin.createSceneContext, undefined, [
                { _renderingContexts: [] },
                { defaultRenderTask: false },
            ]);
        const [scene, other] = [create(), create()];
        const boxes = Array.from({ length: 8 }, () => ({
            _gpu: {},
            material: undefined,
        }));
        for (const box of boxes)
            Reflect.apply(pin.addToScene, undefined, [other, box]);
        for (const index of WALKED)
            Reflect.apply(pin.addToScene, undefined, [scene, boxes[index]]);
        const order: number[] = [];
        runInNewContext(ts.transpile(MESH_WALK), {
            scene,
            boxes,
            order,
            addToScene: pin.addToScene,
            removeFromScene: pin.removeFromScene,
        });
        assert.deepEqual(order, [0, 1, 3, 4, 5, 1, 2, 3, 4, 7]);
        const run = runContainers(sceneState(order));
        assert.match(run, /clear 0\.25 0\.5 0\.75 1/);
    },
);

test(
    "a container the program makes of a loaded root's clone has the clone's meshes",
    { skip: !tools },
    () => {
        runContainers(
            CLONED_ROOTS,
            buildGlb({
                asset: { version: "2.0" },
                scene: 0,
                scenes: [{ nodes: [0] }],
                nodes: [{ name: "placed" }],
            }),
        );
    },
);

test(
    "removing a loaded container detaches what adding it attached",
    { skip: !tools },
    () => {
        const run = runContainers(LOADED_CONTAINERS);
        // The program's hook runs before the containers', which the dispatch reads as it goes.
        assert.deepEqual(
            [...run.matchAll(/ticks (\d+)/g)].map(([, ticks]) => Number(ticks)),
            [1, 0, 0, 0, 0],
        );
        // Removing it again undoes nothing more: its feature's wiring is undone once.
        assert.equal(
            run.match(/[+-]light|cleanup/g)?.join(" "),
            "+light -light cleanup +light +light -light cleanup -light -light cleanup",
        );
        assert.match(run, /disposables 0/);
    },
);

test(
    "the engine keeps no container the program makes",
    { skip: !tools },
    () => {
        const run = runContainers(HELD_CONTAINERS);
        assert.deepEqual(
            [...run.matchAll(/ticks (\d+), assets (\d+)/g)].map(
                ([, ticks, assets]) => [Number(ticks), Number(assets)],
            ),
            [
                [1, 1],
                [1, 1],
                [1, 1],
                [2, 1],
                [0, 1],
            ],
        );
    },
);

test(
    "the engine reads a container the program makes as it is each time it is given it",
    { skip: !tools },
    () => {
        const run = runContainers(PROGRAM_CONTAINER);
        // The light is added and removed with the container each time.
        assert.equal(
            run.match(/[+-]light/g)?.join(" "),
            "+light -light +light -light +light",
        );
        assert.match(run, /clear 1 0\.5 0 1/);
    },
);
