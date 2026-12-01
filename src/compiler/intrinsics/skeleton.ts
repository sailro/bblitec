import type { LoweringServices } from "../lowering-services.js";
import ts from "typescript";
import { SCENE_SKELETON } from "../../engine-operations.js";
import { argumentAt } from "../syntax.js";
import { handleCppType } from "../data-types.js";
import type { Value } from "../types.js";
import { handleFoundCpp } from "../values/model.js";
import type { IntrinsicCallContext } from "./context.js";

export interface SkeletonIntrinsicContext
    extends
        IntrinsicCallContext,
        Pick<
            LoweringServices,
            | "allocateTemporaryCppName"
            | "emit"
            | "cppString"
            | "compileStringLiteral"
            | "conditions"
            | "compileNumber"
            | "compileForDataSink"
            | "requireEngine"
            | "expectSameEngine"
            | "assetRegistry"
            | "fail"
        > {}

/**
 * The bone palette, read WITHOUT marking the caller's array escaped.
 *
 * The pin does not copy this one: `createSkeleton` publishes it as
 * `skeleton.boneMatrices`, and `updateSkeletonBoneMatrices` uploads that
 * same array. So a scene that keeps writing into it -- corpus scene 231
 * rewrites its pose in place every frame -- is doing what upstream
 * expects, and the ordinary typed-array sink's escape rule (which exists
 * for a stream genuinely consumed into another data location, as the
 * joint and weight streams are) would refuse it.
 *
 * The native side snapshots the palette at each call instead of aliasing
 * the caller's array. That is invisible to the reached slice, because the
 * pin uploads at exactly those two calls too: a write with no update
 * reaches no GPU either way. The one place the two would differ is an
 * update handed a DIFFERENT array of the same length, which upstream also
 * writes back into the array `createSkeleton` was given; nothing reads a
 * skeleton's palette back through this port, so there is nothing here to
 * observe it with.
 */
function bonePaletteArgument(
    context: SkeletonIntrinsicContext,
    expression: ts.Expression,
    label: string,
): string {
    const value = context.compileValue(expression);
    if (value.kind !== "data" || value.dataType?.kind !== "f32array") {
        context.fail(
            expression,
            `${label} takes the Float32Array of bone matrices ` +
                "createSkeleton was given, 16 floats per bone.",
        );
    }
    return value.cpp;
}

/**
 * Opt-in bone control (`src/skeleton/bone-control.ts`), at the slice
 * scene 99 reaches.
 *
 * Upstream keeps the whole chunk behind two null hooks in
 * `bone-control-hooks.ts`: until `enableBoneControl()` is imported and
 * called, the tree-shaker folds the handle building, the skin extraction,
 * the eager bake and the override application away. This port reaches the
 * feature at the same call, so a scene that never enables it emits a
 * loader with no skeletons in it at all.
 *
 * The order matters and is the pin's: `enableBoneControl` installs the
 * builder hook, and only a `loadGltf` *after* it produces skeletons. One
 * generated loader serves every load here, so an asset loaded before the
 * enable would get skeletons this port cannot withhold from it — the
 * order refuses rather than building them quietly.
 */
export function compileSkeletonIntrinsic(
    context: SkeletonIntrinsicContext,
    importedName: string,
    call: ts.CallExpression,
): Value | undefined {
    switch (importedName) {
        case "createSkeleton": {
            // The pin's own resource factory: the per-vertex joint and
            // weight streams plus the initial bone palette, uploaded as
            // one rgba32float row. The two optional 8-bone streams are
            // the pin's JOINTS_1/WEIGHTS_1 arm, which composes a second
            // pair of vertex attributes and a longer skinning sum -- a
            // different composed variant, not a wider argument list -- so
            // passing them refuses by name.
            context.expectArgumentCount(call, 5, 5);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            const joints = context.compileForDataSink(argumentAt(call, 1), {
                kind: "u16array",
            });
            const weights = context.compileForDataSink(argumentAt(call, 2), {
                kind: "f32array",
            });
            const boneCount = context.compileNumber(
                argumentAt(call, 3),
                "double",
            );
            const boneData = bonePaletteArgument(
                context,
                argumentAt(call, 4),
                "createSkeleton",
            );
            const engineCpp = engine.engineCpp ?? engine.cpp;
            const skeleton = context.allocateTemporaryCppName("skeleton");
            context.emit({
                kind: "declaration",
                type: `const ${handleCppType("scene-skeleton")}`,
                name: skeleton,
                initializer: SCENE_SKELETON.create(
                    engineCpp,
                    joints,
                    weights,
                    boneCount,
                    boneData,
                ),
            });
            context.reachFeature(SCENE_SKELETON.feature, call);
            return {
                kind: "scene-skeleton",
                cpp: skeleton,
                engineCpp,
            };
        }

        case "updateSkeletonBoneMatrices": {
            // The live half. The pose is read at the call, never folded
            // at creation: scene 231 rewrites the same array every frame
            // and hands it back, which is exactly what the pin's own
            // mirror-then-upload does.
            context.expectArgumentCount(call, 3, 3);
            const engine = context.compileValue(argumentAt(call, 0));
            context.expectKind(engine, "engine", argumentAt(call, 0));
            const skeleton = context.compileValue(argumentAt(call, 1));
            context.expectKind(skeleton, "scene-skeleton", argumentAt(call, 1));
            if (skeleton.engineCpp !== (engine.engineCpp ?? engine.cpp)) {
                context.fail(
                    call,
                    "A skeleton and the engine updating it must be the " +
                        "same engine.",
                );
            }
            const boneData = bonePaletteArgument(
                context,
                argumentAt(call, 2),
                "updateSkeletonBoneMatrices",
            );
            context.reachFeature(SCENE_SKELETON.feature, call);
            return {
                kind: "void",
                cpp: SCENE_SKELETON.update(
                    context.requireEngine(skeleton, call),
                    skeleton.cpp,
                    boneData,
                ),
            };
        }

        case "enableBoneControl": {
            // `_installBoneControl(buildSkeletons, applyOverridesToTRS)` —
            // the call creates nothing, so it emits no statement; what it
            // does is decide which loader is generated.
            context.expectArgumentCount(call, 0, 0);
            if (context.assetRegistry.gltfAlreadyLoaded()) {
                context.fail(
                    call,
                    "enableBoneControl installs the pin's builder hook, so " +
                        "only a glTF loaded after it carries skeletons. This " +
                        "port emits one loader for every load and cannot give " +
                        "two assets different builders, so call it before the " +
                        "first load.",
                );
            }
            context.reachFeature("loader:gltf-bone-control", call);
            return { kind: "void", cpp: "" };
        }

        case "getBoneByName": {
            // The pin's `skeleton._byName.get(name)`: the first joint
            // carrying the name, in the skin's own joint order, and
            // `undefined` for a miss. The native read reports the miss as
            // an invalid handle, which is the shape every optional handle
            // in this port already takes — so the guards the scene writes
            // (`if`, `??`, a null comparison) answer through it.
            context.expectArgumentCount(call, 2, 2);
            const skeleton = context.compileValue(argumentAt(call, 0));
            context.expectKind(skeleton, "skeleton", argumentAt(call, 0));
            const name = context.compileForDataSink(argumentAt(call, 1), {
                kind: "string",
            });
            const engine = context.requireEngine(skeleton, call);
            const bone = context.allocateTemporaryCppName("bone");
            context.emit({
                kind: "declaration",
                type: `const ${handleCppType("bone")}`,
                name: bone,
                initializer: `bbl::get_bone_by_name(${engine}, ${skeleton.cpp}, ${name})`,
            });
            return {
                kind: "bone",
                cpp: bone,
                engineCpp: engine,
                optionalFoundCpp: handleFoundCpp(bone),
            };
        }

        case "setBoneVisible": {
            // The pin's own two arms: hiding sets the hidden bit and
            // re-bakes, showing clears it, drops an override the clear
            // emptied, and re-bakes only when there was one to clear.
            context.expectArgumentCount(call, 3, 3);
            const skeleton = context.compileValue(argumentAt(call, 0));
            context.expectKind(skeleton, "skeleton", argumentAt(call, 0));
            const bone = context.compileValue(argumentAt(call, 1));
            context.expectKind(bone, "bone", argumentAt(call, 1));
            context.expectSameEngine(skeleton, bone, call);
            const visible = context.conditions.compileCondition(
                argumentAt(call, 2),
            );
            return {
                kind: "void",
                cpp:
                    `bbl::set_bone_visible(` +
                    `${context.requireEngine(skeleton, call)}, ` +
                    `${skeleton.cpp}, ${bone.cpp}, ${visible})`,
            };
        }

        case "setBoneWorldPoseDeferred": {
            context.expectArgumentCount(call, 9, 9);
            const skeleton = context.compileValue(argumentAt(call, 0));
            context.expectKind(skeleton, "skeleton", argumentAt(call, 0));
            const bone = context.compileValue(argumentAt(call, 1));
            context.expectKind(bone, "bone", argumentAt(call, 1));
            context.expectSameEngine(skeleton, bone, call);
            const lanes = call.arguments
                .slice(2)
                .map((argument) => context.compileNumber(argument, "double"));
            return {
                kind: "void",
                cpp: `bbl::set_bone_world_pose_deferred(${context.requireEngine(skeleton, call)}, ${skeleton.cpp}, ${bone.cpp}, ${lanes.join(", ")})`,
            };
        }
        case "bakeSkeleton": {
            context.expectArgumentCount(call, 1, 1);
            const skeleton = context.compileValue(argumentAt(call, 0));
            context.expectKind(skeleton, "skeleton", argumentAt(call, 0));
            return {
                kind: "void",
                cpp: `bbl::bake_skeleton(${context.requireEngine(skeleton, call)}, ${skeleton.cpp})`,
            };
        }

        // Every other member of the chunk is unreached and refuses by
        // name, so a scene reaching one is told which arm it needs rather
        // than getting the visibility one.
        case "setBonePosition":
        case "setBoneRotationQuaternion":
        case "setBoneScaling":
        case "setBonePoseDeferred":
        case "clearBoneOverride": {
            return context.fail(
                call,
                `${importedName} is part of the bone-control chunk this ` +
                    "port has not lowered: the reached slice is " +
                    "bone lookup, visibility, deferred world poses and baking.",
            );
        }

        default:
            return undefined;
    }
}
