import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { LoweringContext } from "../src/lowering/context.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import {
    lowerAssetSceneAttachment,
    lowerAssetSceneDetachment,
} from "../src/lowering/asset-scene-attachment.js";
import {
    transpileCommonJs,
    createJavaScriptFunction,
} from "../src/typescript-transpile.js";
import { doctoredContext } from "./doctored-store.js";
import {
    cppFunction,
    optionalNativeFixtureTools,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

const module = "src/scene/scene-core.ts";
interface Scenario {
    camera: boolean;
    color: boolean;
    existingCamera: boolean;
    groups: number[];
    repeat: number;
    failSetup?: boolean;
    failMesh?: boolean;
}
const scenarios: Scenario[] = [
    {
        camera: true,
        color: true,
        existingCamera: true,
        groups: [2, 0],
        repeat: 2,
    },
    {
        camera: true,
        color: true,
        existingCamera: false,
        groups: [1],
        repeat: 1,
    },
    {
        camera: false,
        color: false,
        existingCamera: true,
        groups: [],
        repeat: 1,
    },
    {
        camera: true,
        color: true,
        existingCamera: false,
        groups: [],
        repeat: 1,
        failSetup: true,
    },
    {
        camera: true,
        color: true,
        existingCamera: false,
        groups: [0],
        repeat: 1,
        failMesh: true,
    },
];

function sourceResult(context: LoweringContext, input: Scenario): object {
    const code = transpileCommonJs(
        "const _sceneChangeHook = undefined;\n" +
            ["joinMaterialGroup", "_notifySceneChange", "addToScene"]
                .map((name) =>
                    context
                        .functionDeclaration(module, name)
                        .declaration.getText()
                        .replace("export ", ""),
                )
                .join("\n") +
            "\nreturn addToScene;",
        module,
    );
    const attach = createJavaScriptFunction(
        "registerMeshScene",
        "tickAnimation",
        code,
    )(
        () => {
            if (input.failMesh) throw new Error("mesh");
        },
        () => {},
    ) as (scene: object, container: object) => void;
    const scene = {
        surface: { engine: {} },
        meshes: [] as object[],
        lights: [] as object[],
        camera: input.existingCamera ? { id: 8 } : undefined,
        clearColor: { r: 7 },
        animationGroups: [] as number[],
        _beforeRender: [() => {}],
    };
    const events: object[] = [];
    const snapshot = () => ({
        camera: scene.camera?.id ?? -1,
        color: scene.clearColor.r,
        meshes: scene.meshes.length,
        lights: scene.lights.length,
        groups: [...scene.animationGroups],
        callbacks: scene._beforeRender.length,
    });
    const container: {
        entities: object[];
        camera?: object;
        clearColor?: object;
        animationGroups?: number[];
        _beforeRenderHook?: () => void;
        _sceneSetup: (scene: object, container: object) => void;
    } = {
        entities: [{ _gpu: {}, material: undefined }, { lightType: "point" }],
        ...(input.camera ? { camera: { id: 3 } } : {}),
        ...(input.color ? { clearColor: { r: 4 } } : {}),
        animationGroups: input.groups,
        _sceneSetup(target, supplied) {
            assert.equal(target, scene);
            assert.equal(supplied, container);
            events.push(snapshot());
            scene.clearColor = { r: 9 };
            if (input.failSetup) throw new Error("setup");
        },
    };
    let failed = false,
        previous: (() => void) | undefined;
    for (let i = 0; i < input.repeat; i++) {
        const callbacks = scene._beforeRender.length;
        try {
            attach(scene, container);
        } catch (error) {
            if (
                !(error instanceof Error) ||
                !["mesh", "setup"].includes(error.message)
            )
                throw error;
            failed = true;
        }
        if (scene._beforeRender.length > callbacks) {
            assert.equal(
                container._beforeRenderHook,
                scene._beforeRender.at(-1),
            );
            assert.notEqual(container._beforeRenderHook, previous);
            previous = container._beforeRenderHook;
        }
    }
    return { events, final: snapshot(), failed };
}

test("native container attachment follows source guards, order, repeated hooks and partial failure state", (t) => {
    const native = optionalNativeFixtureTools();
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const base = new LoweringContext();
    const source = base
        .functionDeclaration(module, "addToScene")
        .declaration.getText();
    const moved = source
        .replace("        result._sceneSetup?.(ctx, result);", "")
        .replace(
            "        if (result.clearColor)",
            "        result._sceneSetup?.(ctx, result);\n        if (result.clearColor)",
        );
    const contexts = [
        base,
        doctoredContext(module, source, moved),
        doctoredContext(
            module,
            "result.camera && !ctx.camera",
            "result.camera",
        ),
        doctoredContext(
            module,
            "if (result.animationGroups?.length)",
            "if (false && result.animationGroups?.length)",
        ),
    ];
    const directory = resolve("artifacts/test-asset-scene-attachment");
    mkdirSync(directory, { recursive: true });
    const cases = contexts.flatMap((context, variant) =>
        scenarios.map((input) => ({
            variant,
            input,
            expected: sourceResult(context, input),
        })),
    );
    writeFileSync(resolve(directory, "cases.json"), JSON.stringify(cases));
    const sceneSource = new SceneLowerer(base).lowerCore().source;
    const file = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        file,
        `#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <nlohmann/json.hpp>
#include <cassert>
#include <fstream>
namespace bbl {
bool fail_mesh = false;
void add_to_scene(Scene& scene, MeshHandle mesh) { if (fail_mesh) throw std::runtime_error("mesh"); scene.meshes.push_back(mesh); }
void add_to_scene(Scene& scene, LightHandle light) { scene.lights.push_back(light); }
${["void require_scene_engine(", "AssetRecord& asset_record(", "void add_container_entities("].map((signature) => cppFunction(sceneSource, signature)).join("\n")}
${contexts
    .map((context, variant) => {
        const core = new SceneLowerer(context).lowerCore().source;
        return [
            "void attach_container(",
            "void add_to_scene(Scene& scene, AssetHandle asset)",
        ]
            .map((signature) => cppFunction(core, signature))
            .join("\n")
            .replace("void add_to_scene(", `void attach_${variant}(`)
            .replaceAll("attach_container(", `attach_container_${variant}(`);
    })
    .join("\n")}
nlohmann::json snapshot(const Scene& scene) {
    std::vector<std::uint32_t> groups;
    for (const auto group : scene.animation_groups) groups.push_back(group.value);
    return {{"camera", scene.camera.value == invalid_handle ? -1 : static_cast<int>(scene.camera.value)},
        {"color", scene.clear_color.r}, {"meshes", scene.meshes.size()}, {"lights", scene.lights.size()},
        {"groups", groups}, {"callbacks", scene.before_render.size()}};
}
void check(const nlohmann::json& test_case) {
    const auto& input = test_case.at("input"); const auto variant = test_case.at("variant").get<std::size_t>();
    Engine engine; Scene scene; scene.engine = &engine;
    if (input.at("existingCamera").get<bool>()) scene.camera = CameraHandle{8};
    scene.clear_color.r = 7; scene.before_render.push_back([](double) {});
    engine.assets.emplace_back(); auto& record = engine.assets.back();
    record.meshes = {MeshHandle{0}}; record.lights = {LightHandle{0}};
    record.has_camera = input.at("camera").get<bool>(); record.camera = CameraHandle{3};
    record.has_clear_color = input.at("color").get<bool>(); record.clear_color.r = 4;
    for (const auto& group : input.at("groups")) record.animation_groups.push_back(AnimationGroupHandle{group.get<std::uint32_t>()});
    record.animation_tick = [](double) {};
    record.animation_seek = [](double) {};
    nlohmann::json events = nlohmann::json::array();
    record.scene_setup = [&](Scene& target) {
        assert(&target == &scene); events.push_back(snapshot(target)); target.clear_color.r = 9;
        if (input.value("failSetup", false)) throw std::runtime_error("setup");
    };
    fail_mesh = input.value("failMesh", false);
    bool failed = false; std::size_t previous = 0;
    const std::array attach{attach_0, attach_1, attach_2, attach_3};
    for (std::size_t i = 0; i < input.at("repeat").get<std::size_t>(); ++i) {
        const auto callbacks = scene.before_render.size();
        try { attach.at(variant)(scene, AssetHandle{0}); }
        catch (const std::runtime_error& error) {
            assert(std::string(error.what()) == "mesh" || std::string(error.what()) == "setup"); failed = true;
        }
        if (scene.before_render.size() > callbacks) {
            assert(record.before_render_hook.identity() == scene.before_render[scene.before_render.size() - 1].identity());
            assert(record.before_render_hook.identity() != previous); previous = record.before_render_hook.identity();
        }
    }
    assert(scene.animation_seekers.size() == (failed ? 0 : input.at("repeat").get<std::size_t>()));
    const nlohmann::json actual{{"events", events}, {"final", snapshot(scene)}, {"failed", failed}};
    assert(actual == test_case.at("expected"));
}
}
int main() { nlohmann::json cases; std::ifstream("cases.json") >> cases; for (const auto& value : cases) bbl::check(value); }
`,
    );
    runNativeFixtureCompiler(native, [
        "/O2",
        `/Fo:${directory}/`,
        `/Fe:${executable}`,
        file,
    ]);
    assert.equal(
        execFileSync(executable, { cwd: directory, encoding: "utf8" }),
        "",
    );
});

test("container attachment refuses unrepresented fields and changes inside the remaining playback adapter", () => {
    for (const [before, after] of [
        [
            "tickAnimation(g, deltaMs, engine);",
            "tickAnimation(g, deltaMs * 2, engine);",
        ],
        [
            "ctx.clearColor = result.clearColor;",
            "ctx.unknown = result.clearColor;",
        ],
        [
            "result._sceneSetup?.(ctx, result);",
            "result._sceneSetup?.(ctx, {});",
        ],
    ])
        assert.throws(
            () =>
                lowerAssetSceneAttachment(
                    doctoredContext(module, before!, after!),
                ),
            /Unrepresented|Unsupported|Expected|Cannot|supported|changed/,
        );
});

const removalModule = "src/scene/scene-remove.ts";
interface Removal {
    /** The scene's camera: the container's own, another one, or none. */
    camera: "own" | "other" | "none";
    /** Whether the container has a camera. */
    hasCamera: boolean;
    /** The container's animation groups, and the scene's before the container came. */
    groups: number[];
    held: number[];
    /** How often it was added, then removed. */
    added: number;
    removed: number;
    /** What the container's feature registered: with this scene, another one, or nothing. */
    cleanup: "scene" | "other" | "none";
    disposed?: boolean;
}
const plain: Removal = {
    camera: "own",
    hasCamera: true,
    groups: [2, 0],
    held: [],
    added: 1,
    removed: 1,
    cleanup: "scene",
};
const removals: Removal[] = [
    plain,
    { ...plain, removed: 2 },
    // Only the hook of the last addition, and one of each group's entries.
    { ...plain, held: [0, 5, 2], added: 2 },
    { ...plain, held: [0, 5, 2], added: 2, removed: 2 },
    { ...plain, camera: "other", cleanup: "other" },
    { ...plain, camera: "none", hasCamera: false, cleanup: "none" },
    { ...plain, camera: "other", hasCamera: false, groups: [] },
    { ...plain, added: 0, held: [2], cleanup: "none" },
    { ...plain, disposed: true },
];

/** What the pin's `removeFromScene` leaves of a scene after each removal, in the order it does it. */
function sourceRemoval(context: LoweringContext, input: Removal): object {
    const events: string[] = [];
    const code = transpileCommonJs(
        ["spliceOut", "removeFromScene"]
            .map((name) =>
                context
                    .functionDeclaration(removalModule, name)
                    .declaration.getText()
                    .replace("export ", ""),
            )
            .join("\n") + "\nreturn removeFromScene;",
        removalModule,
    );
    const remove = createJavaScriptFunction(
        "_hasSceneChangeHook",
        "_notifySceneChange",
        "disposeShadowGenerator",
        "markTopologyDirty",
        "detachParent",
        "removeChildren",
        code,
    )(
        () => false,
        () => {},
        () => {},
        () => {},
        (entity: { id: string }) => events.push(entity.id),
        () => {},
    ) as (scene: object, container: object) => void;
    const own = { id: 3 };
    const other = () => {};
    const hooks = Array.from({ length: input.added }, () => () => {});
    const cleanup = () => events.push("cleanup");
    const scene = {
        lights: [] as object[],
        camera:
            input.camera === "own"
                ? own
                : input.camera === "other"
                  ? { id: 8 }
                  : null,
        animationGroups: [...input.held, ...hooks.flatMap(() => input.groups)],
        _beforeRender: [other, ...hooks],
        _disposables: [other, ...(input.cleanup === "none" ? [] : [cleanup])],
        _z: input.disposed === true,
    };
    const cleanups = new Map<object, () => void>();
    if (input.cleanup !== "none")
        cleanups.set(input.cleanup === "scene" ? scene : {}, cleanup);
    const container = {
        entities: [{ id: "root" }, { id: "light", lightType: "point" }],
        camera: input.hasCamera ? own : undefined,
        animationGroups: input.groups,
        _beforeRenderHook: hooks.at(-1),
        _sceneCleanups: input.cleanup === "none" ? undefined : cleanups,
    };
    return Array.from({ length: input.removed }, () => {
        remove(scene, container);
        return {
            events: events.splice(0),
            camera: scene.camera?.id ?? -1,
            groups: [...scene.animationGroups],
            hooks: scene._beforeRender.map((hook) =>
                hook === other ? 0 : 1 + hooks.indexOf(hook),
            ),
            attached: container._beforeRenderHook !== undefined,
            disposables: scene._disposables.length,
            cleanups: cleanups.size,
        };
    });
}

test("native container removal undoes the attachment as the source does, field by field", (t) => {
    const native = optionalNativeFixtureTools();
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const base = new LoweringContext();
    const contexts = [
        base,
        doctoredContext(
            removalModule,
            "container.camera && scene.camera === container.camera",
            "container.camera",
        ),
        doctoredContext(removalModule, "if (!scene._z) {", "if (scene._z) {"),
    ];
    const directory = resolve("artifacts/test-asset-scene-detachment");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        resolve(directory, "cases.json"),
        JSON.stringify(
            contexts.flatMap((context, variant) =>
                removals.map((input) => ({
                    variant,
                    input,
                    expected: sourceRemoval(context, input),
                })),
            ),
        ),
    );
    const core = new SceneLowerer(base).lowerCore().source;
    const file = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        file,
        `#include <bblite/runtime.hpp>
#include <nlohmann/json.hpp>
#include <algorithm>
#include <array>
#include <fstream>
#include <iostream>
namespace bbl {
std::vector<std::string> events;
void remove_from_scene(Scene&, const SceneNodeHandle&) { events.push_back("root"); }
void remove_from_scene(Scene&, LightHandle) { events.push_back("light"); }
${["void require_scene_engine(", "AssetRecord& asset_record("].map((signature) => cppFunction(core, signature)).join("\n")}
${contexts
    .map((context, variant) => {
        const lowered = lowerAssetSceneDetachment(context);
        return [
            "void detach_container(",
            "void remove_from_scene(Scene& scene, AssetHandle asset)",
        ]
            .map((signature) => cppFunction(lowered, signature))
            .join("\n")
            .replace(
                "void remove_from_scene(Scene& scene, AssetHandle",
                `void remove_${variant}(Scene& scene, AssetHandle`,
            )
            .replaceAll("detach_container(", `detach_container_${variant}(`);
    })
    .join("\n")}
nlohmann::json check(const nlohmann::json& test_case) {
    const auto& input = test_case.at("input");
    Engine engine;
    Scene scene, elsewhere;
    scene.engine = &engine;
    const auto choice = [&](const char* key) { return input.at(key).get<std::string>(); };
    if (choice("camera") != "none") scene.camera = CameraHandle{choice("camera") == "own" ? 3u : 8u};
    AssetRecord& record = engine.assets.emplace_back();
    record.has_synthetic_root = true;
    record.lights = {LightHandle{0}};
    record.has_camera = input.at("hasCamera").get<bool>();
    record.camera = CameraHandle{3};
    for (const auto& group : input.at("groups")) record.animation_groups.push_back(AnimationGroupHandle{group.get<std::uint32_t>()});
    for (const auto& group : input.at("held")) scene.animation_groups.push_back(AnimationGroupHandle{group.get<std::uint32_t>()});
    scene.before_render.push_back([](double) {});
    scene.disposables.push_back([] {});
    std::vector<std::size_t> hooks{scene.before_render[0].identity()};
    for (std::size_t index = 0; index < input.at("added").get<std::size_t>(); ++index) {
        scene.animation_groups.insert(scene.animation_groups.end(), record.animation_groups.begin(), record.animation_groups.end());
        record.before_render_hook = [](double) {};
        scene.before_render.push_back(record.before_render_hook);
        hooks.push_back(record.before_render_hook.identity());
    }
    if (choice("cleanup") != "none") {
        const js::Callback<void()> cleanup = [] { events.push_back("cleanup"); };
        scene.disposables.push_back(cleanup);
        record.scene_cleanups[(choice("cleanup") == "scene" ? scene : elsewhere).state] = cleanup;
    }
    scene.disposed = input.value("disposed", false);
    const std::array remove{${contexts.map((_, variant) => `remove_${variant}`).join(", ")}};
    nlohmann::json states = nlohmann::json::array();
    for (std::size_t index = 0; index < input.at("removed").get<std::size_t>(); ++index) {
        events.clear();
        remove.at(test_case.at("variant").get<std::size_t>())(scene, AssetHandle{0});
        std::vector<std::uint32_t> groups;
        for (const auto group : scene.animation_groups) groups.push_back(group.value);
        std::vector<std::ptrdiff_t> left;
        for (const auto& hook : std::as_const(scene.before_render)) left.push_back(std::ranges::find(hooks, hook.identity()) - hooks.begin());
        states.push_back({{"events", events},
            {"camera", scene.camera.value == invalid_handle ? -1 : static_cast<int>(scene.camera.value)},
            {"groups", groups}, {"hooks", left}, {"attached", static_cast<bool>(record.before_render_hook)},
            {"disposables", scene.disposables.size()}, {"cleanups", record.scene_cleanups.size()}});
    }
    return states;
}
}
int main() {
    nlohmann::json cases, results = nlohmann::json::array();
    std::ifstream("cases.json") >> cases;
    for (const auto& value : cases) results.push_back(bbl::check(value));
    std::cout << results.dump();
}
`,
    );
    runNativeFixtureCompiler(native, [
        "/O2",
        `/Fo:${directory}/`,
        `/Fe:${executable}`,
        file,
    ]);
    const results = JSON.parse(
        execFileSync(executable, { cwd: directory, encoding: "utf8" }),
    ) as object[];
    assert.deepEqual(
        results,
        contexts.flatMap((context) =>
            removals.map((input) => sourceRemoval(context, input)),
        ),
    );
});

test("container removal refuses a field or a list of the source it does not represent", () => {
    for (const [before, after] of [
        [
            "spliceOut(scene._disposables, cleanup);",
            "spliceOut(scene.lights, cleanup);",
        ],
        ["scene.camera = null;", "scene.fog = null;"],
        ["cleanups.delete(scene);", "cleanups.clear();"],
        ["arr.splice(i, 1);", "arr.splice(i, 2);"],
    ])
        assert.throws(
            () =>
                lowerAssetSceneDetachment(
                    doctoredContext(removalModule, before!, after!),
                ),
            /Unrepresented|Unsupported|Expected|Cannot|supported|changed/,
        );
});
