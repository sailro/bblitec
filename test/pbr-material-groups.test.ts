import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { LoweringContext } from "../src/lowering/context.js";
import { SceneLowerer } from "../src/lowering/scene-lowerer.js";
import { discoverWindowsBuildTools } from "../src/development-tools.js";
import { lowerPbrMaterialGroups } from "../src/lowering/pbr-material-groups.js";
import { lowerPbrTransmissionTransaction } from "../src/lowering/pbr-transmission-transaction.js";
import { materialGroupIdentity } from "../src/lowering/material-group-identity.js";
import {
    transpileCommonJs,
    createJavaScriptFunction,
} from "../src/typescript-transpile.js";
import { doctoredContext } from "./doctored-store.js";
import {
    optionalNativeFixtureTools,
    cppFunction,
    runFixtureExecutable,
    runNativeFixtureCompiler,
} from "./native-fixture.js";
import { meshFeaturesNamespace } from "../src/lowering/mesh-attribute-features.js";
import { featurelessPbrMaterialFeatures } from "./variant-headers.js";
import { importPinnedModule } from "../src/pinned-shader-composer.js";
import { sceneContextSource } from "./pinned-scene.js";
import { pinnedDeclaration, pinnedModuleSource } from "./pinned-source.js";
import { finalReturn } from "../src/compiler/loop-control.js";

const sceneModule = "src/scene/scene-core.ts";
/** The scenes the fixtures build hold no light and no shadow generator. */
const noSceneLights = `namespace upstream {
struct MeshLightSelection { std::uint32_t count = 0; std::string_view single_type; };
MeshLightSelection mesh_light_selection(const Engine&, const Scene&, MeshHandle) { return {}; }
bool pinned_scene_has_shadows(const Engine&, const Scene&) { return false; }
}`;
const pbrModule = "src/material/pbr/pbr-renderable.ts";

test(
    "uncomposed PBR lazy capabilities preserve refusal under MSVC LTCG",
    { skip: process.platform !== "win32" },
    () => {
        const source = new SceneLowerer(new LoweringContext()).lowerCore({
            pbrSceneHooks: true,
            pbrMaterials: false,
        }).source;
        const caps = cppFunction(source, "double pbr_lazy_caps(");
        assert.doesNotMatch(
            source,
            /pbr_lazy_wgsl_needs|pbr_mesh_has_tangents/,
        );
        const directory = resolve("artifacts", "test-pbr-material-groups-ltcg");
        mkdirSync(directory, { recursive: true });
        const file = resolve(directory, "check.cpp");
        const executable = resolve(directory, "check.exe");
        writeFileSync(
            file,
            `#include <bblite/runtime.hpp>
#include <cassert>
#include <string>
namespace bbl {
${cppFunction(readFileSync("native/src/pal_gpu_shared.cpp", "utf8"), "std::uint32_t pinned_pbr_material_features(const Engine&, MaterialHandle)")}
${cppFunction(source, "const MaterialRecord* pbr_mesh_material(")}
${caps}
}
int main() {
    using namespace bbl;
    Engine engine;
    engine.meshes.resize(1);
    Scene scene;
    scene.engine = &engine;
    assert(pbr_lazy_caps(scene, MeshHandle{0}) == 0);
    engine.materials.resize(1);
    engine.meshes[0].material = MaterialHandle{0};
    bool rejected = false;
    try { (void)pbr_lazy_caps(scene, MeshHandle{0}); }
    catch (const std::runtime_error& error) {
        rejected = std::string(error.what()) ==
            "PBR material features: a PBR material in a build with no composed variants.";
    }
    assert(rejected);
}
`,
        );
        runNativeFixtureCompiler(discoverWindowsBuildTools("msvc"), [
            "/O1",
            "/GL",
            `/Fo:${directory}/`,
            `/Fe:${executable}`,
            file,
            "/link",
            "/LTCG",
        ]);
        runFixtureExecutable(executable);
    },
);

type Operation =
    | ["add" | "remove" | "thin", number]
    | ["swap", number, number]
    | ["build" | "drain" | "rebuild"];
interface Scenario {
    materials: number[];
    operations: Operation[];
}
const scenarios: Scenario[] = [
    { materials: [0, 0], operations: [["add", 0], ["add", 1], ["build"]] },
    {
        materials: [0, 0],
        operations: [["build"], ["add", 0], ["add", 1], ["drain"]],
    },
    {
        materials: [0, 0],
        operations: [["add", 0], ["build"], ["add", 1], ["drain"]],
    },
    {
        materials: [0, 1],
        operations: [["add", 0], ["build"], ["add", 1], ["drain"]],
    },
    {
        materials: [1, 0],
        operations: [["add", 0], ["build"], ["add", 1], ["drain"]],
    },
    { materials: [0], operations: [["add", 0], ["swap", 0, 1], ["build"]] },
    {
        materials: [0],
        operations: [["add", 0], ["swap", 0, 1], ["drain"], ["build"]],
    },
    {
        materials: [0, 0],
        operations: [["add", 0], ["build"], ["thin", 1], ["add", 1], ["drain"]],
    },
    {
        materials: [0],
        operations: [
            ["thin", 0],
            ["add", 0],
            ["build"],
            ["swap", 0, 1],
            ["drain"],
        ],
    },
    {
        materials: [-1, -1],
        operations: [
            ["add", 0],
            ["add", 1],
            ["build"],
            ["thin", 1],
            ["swap", 0, 0],
            ["swap", 1, 0],
            ["drain"],
        ],
    },
    {
        materials: [0],
        operations: [["add", 0], ["build"], ["swap", 0, 1], ["drain"]],
    },
    {
        materials: [0],
        operations: [
            ["add", 0],
            ["build"],
            ["swap", 0, 1],
            ["swap", 0, 0],
            ["drain"],
        ],
    },
    {
        materials: [0],
        operations: [
            ["add", 0],
            ["add", 0],
            ["build"],
            ["add", 0],
            ["add", 0],
            ["drain"],
        ],
    },
    {
        materials: [-1, -1],
        operations: [
            ["add", 0],
            ["add", 1],
            ["build"],
            ["swap", 0, 0],
            ["swap", 1, 0],
            ["drain"],
        ],
    },
    {
        materials: [0, 0],
        operations: [
            ["add", 0],
            ["add", 1],
            ["build"],
            ["remove", 0],
            ["rebuild"],
        ],
    },
    {
        materials: [0],
        operations: [["add", 0], ["build"], ["remove", 0], ["rebuild"]],
    },
    {
        materials: [0, 0],
        operations: [
            ["add", 0],
            ["build"],
            ["remove", 0],
            ["rebuild"],
            ["add", 1],
            ["build"],
        ],
    },
    {
        materials: [0],
        operations: [
            ["add", 0],
            ["build"],
            ["remove", 0],
            ["rebuild"],
            ["build"],
        ],
    },
    { materials: [0], operations: [["add", 0], ["rebuild"], ["build"]] },
    { materials: [0], operations: [["add", 0], ["swap", 0, -1], ["build"]] },
    {
        materials: [0],
        operations: [
            ["add", 0],
            ["build"],
            ["swap", 0, -1],
            ["drain"],
            ["rebuild"],
        ],
    },
    {
        materials: [0],
        operations: [
            ["add", 0],
            ["build"],
            ["swap", 0, 2],
            ["drain"],
            ["swap", 0, 1],
            ["drain"],
            ["rebuild"],
        ],
    },
    {
        materials: [0, 2],
        operations: [
            ["add", 0],
            ["add", 1],
            ["build"],
            ["swap", 0, 2],
            ["drain"],
            ["swap", 0, 1],
            ["drain"],
        ],
    },
    {
        materials: [2, 3],
        operations: [
            ["add", 0],
            ["add", 1],
            ["build"],
            ["swap", 0, 0],
            ["swap", 1, 0],
            ["drain"],
            ["rebuild"],
        ],
    },
    {
        materials: [4, 5, 6],
        operations: [
            ["add", 0],
            ["add", 1],
            ["add", 2],
            ["build"],
            ["swap", 0, 0],
            ["drain"],
            ["rebuild"],
        ],
    },
    {
        materials: [0, 0],
        operations: [
            ["add", 0],
            ["add", 0],
            ["add", 1],
            ["build"],
            ["swap", 0, 4],
            ["drain"],
            ["rebuild"],
        ],
    },
];

/** Execute the pin's queue, runtime dispatch and complete rebuild core with inert GPU objects. */
function sourceOracle(
    context: LoweringContext,
    lazyPbrCaps: (mesh: unknown) => number,
): (input: Scenario) => Promise<unknown> {
    const declaration = (module: string, name: string) =>
        pinnedDeclaration(context, module, name);
    const add = context.functionDeclaration(
        sceneModule,
        "joinMaterialGroup",
    ).declaration;
    const build = context.variableInitializer(add, "build").parent.parent
        .parent;
    assert.ok(ts.isVariableStatement(build) && ts.isBlock(build.parent));
    const attachment = build.parent.statements
        .slice(build.parent.statements.indexOf(build))
        .map((node) => node.getText())
        .join("\n");
    const pbr = context.functionDeclaration(
        pbrModule,
        "buildPbrRenderables",
    ).declaration;
    const declared = (name: string): ts.Statement => {
        const statement = context.variableInitializer(pbr, name).parent.parent
            .parent;
        assert.ok(ts.isVariableStatement(statement));
        return statement;
    };
    const following = (statement: ts.Statement): ts.Statement =>
        pbr.body!.statements[pbr.body!.statements.indexOf(statement) + 1]!;
    // The lazy-capability scan, projected as the lowering projects it: the
    // mesh read and the fold.
    const scan = following(declared("lazyCaps"));
    assert.ok(scan && ts.isForStatement(scan) && ts.isBlock(scan.statement));
    const capsScan = ts.createPrinter().printNode(
        ts.EmitHint.Unspecified,
        ts.factory.updateForStatement(
            scan,
            scan.initializer,
            scan.condition,
            scan.incrementor,
            ts.factory.updateBlock(
                scan.statement,
                scan.statement.statements.filter((node) =>
                    ts.isVariableStatement(node)
                        ? node.getText().startsWith("const m =")
                        : node.getText().startsWith("lazyCaps"),
                ),
            ),
        ),
        pbr.getSourceFile(),
    );
    // The light-path scan the widening closes over, from the shadow-light
    // walk through its first `scanLightPaths()`.
    const statements = pbr.body!.statements;
    const scanCall = statements.find(
        (node) =>
            ts.isExpressionStatement(node) &&
            node.getText() === "scanLightPaths();",
    );
    assert.ok(scanCall);
    const lightPaths = statements
        .slice(
            statements.indexOf(declared("shadowLights")),
            statements.indexOf(scanCall) + 1,
        )
        .map((node) => node.getText());
    const widening = [
        ...lightPaths,
        declared("lazyCaps").getText(),
        capsScan,
        declared("group").getText(),
        declared("livePredicate").getText(),
        declared("liveCaps").getText(),
        following(declared("liveCaps")).getText(),
        declared("loadCaps").getText(),
        following(declared("loadCaps")).getText(),
        scanCall.getText(),
    ].join("\n");
    const result = finalReturn(pbr.body);
    assert.ok(
        result?.expression && ts.isObjectLiteralExpression(result.expression),
    );
    const builtWidening = context
        .propertyInitializer(result.expression, "_w")
        .getText();
    const lights = "src/render/mesh-light-selection.ts";
    const rebuildSource = pinnedModuleSource(
        context,
        "src/scene/scene-rebuild.ts",
    );
    const runtimeModule = "src/scene/scene-runtime-mesh-build.ts";
    const code = transpileCommonJs(
        `
        const require = () => ({A, C, X, rebuildScenePbrPipelines});
        const ALL_LAZY_CAPS = ${context.pinnedNumber(pbrModule, "ALL_LAZY_CAPS")};
        const PBR2_NO_COLOR_OUTPUT = ${context.pinnedNumber(pbrModule, "PBR2_NO_COLOR_OUTPUT")};
        const PBR2_ESM_SHADOW_OUTPUT = ${context.pinnedNumber(pbrModule, "PBR2_ESM_SHADOW_OUTPUT")};
        const U32 = Uint32Array;
        const MAX_LIGHTS = ${context.variableInitializer(context.sourceFile("src/light/types.ts"), "MAX_LIGHTS").getText()};
        const MSH_LIGHT_INDEX_WORD_OFFSET = ${context.pinnedNumber(lights, "MSH_LIGHT_INDEX_WORD_OFFSET")};
        ${declaration(lights, "lightAffectsMesh")}
        ${declaration(lights, "writeMeshLightSelection")}
        const getPackedSingleLightType = () => { throw new Error("The scenarios add no lights."); };
        const _computePbrMaterialFeatures = () => { throw new Error("Every scenario material carries its features."); };
        const peekFeatures = ${context.variableInitializer(context.sourceFile(pbrModule), "peekFeatures").getText()};
        ${declaration(pbrModule, "_neededLightPath")}
        ${declaration(pbrModule, "lazyCapsWidening")}
        const _lateCleanup = undefined;
        const retireGpuResources = (_engine, callback) => callback();
        ${declaration("src/scene/mesh-scene-registry.ts", "enqueueMaterialSwap")}
        ${declaration("src/scene/scene-material-group.ts", "getMaterialGroup")}
        ${pinnedModuleSource(context, "src/scene/scene-material-swap.ts")}
        ${["A", "B", "C", "moveRuntimeMeshToGroup"].map((name) => declaration(runtimeModule, name)).join("\n")}
        ${declaration("src/scene/scene-runtime-build-hooks.ts", "X")}
        ${declaration("src/scene/scene-runtime-build-hooks.ts", "retireMeshRenderable")}
        ${declaration("src/mesh/thin-instance.ts", "buildRuntimeThinMesh")}
        ${sceneContextSource(context)}
        ${declaration(sceneModule, "buildScene")}
        ${declaration(sceneModule, "joinMaterialGroup")}
        ${rebuildSource}
        function installRuntimeBuilds(scene) {
            return scene._runtimeBuilds = {
                track: promise => promise, all: async () => {}, wait: async () => {},
                _e() {}, _x(error) {scene.error = error;}, _d: () => false,
                base: (_builder, rebuild) => rebuild, reset() {}, dropBase() {},
                holdPendingDisposers() {}, releasePendingDisposers() {},
                exclusive: (_builder, work) => work(),
                queue: async (builder, mesh) => {
                    const result = await builder(scene, [mesh]);
                    scene._groups.get(builder).r = result.rebuildSingle;
                }
            };
        }
        return async function(input) {
            const events = [], failures = [];
            const scene = createSceneContext({engine: {}}, {defaultRenderTask: false});
            const builder = Object.assign(async (scene, meshes) => {
                ${widening}
                events.push(meshes.map(mesh => mesh.id));
                return {renderables: [], rebuildSingle: (_scene, mesh) => ({mesh, order: 0}), _w: ${builtWidening}};
            }, {_materialFamily: "pbr", key: 1});
            // Featureless materials: the composition table the native side
            // reads holds 0 for both, so only the gamma capability differs.
            const materials = [false, true].map(_gammaAlbedo => ({_buildGroup: builder, _gammaAlbedo, _renderFeatures: {features: 0}}));
            for (const [key, family] of [[2, "standard"], [3, "shader"], [4, "node"], [5, "node"]]) {
                materials.push({_buildGroup: Object.assign(async () => ({renderables: [], rebuildSingle: (_scene, mesh) => ({mesh, order: 0})}), {_materialFamily: family, key})});
            }
            materials.push({...materials[4]});
            const meshes = input.materials.map((index, id) => ({id, material: materials[index] ?? null, _gpu: {}}));
            function add(ctx, mesh) { ctx.meshes.push(mesh); ${attachment} }
            for (const [op, index, value] of input.operations) {
                try {
                    const mesh = meshes[index];
                    if (op === "add") add(scene, mesh);
                    if (op === "remove") scene.meshes.splice(scene.meshes.indexOf(mesh), 1);
                    if (op === "thin") mesh._runtimeThinBuild = buildRuntimeThinMesh;
                    if (op === "swap") {
                        const material = materials[value] ?? null;
                        if (mesh.material !== material) {
                            mesh.material = material;
                            if (scene.meshes.includes(mesh)) enqueueMaterialSwap(scene, mesh);
                        }
                    }
                    if (op === "build") await buildScene(scene);
                    if (op === "drain") await processMaterialSwaps(scene);
                    if (op === "rebuild") await rebuildSceneRenderables(scene);
                    if (scene.error) throw scene.error;
                    failures.push(false);
                } catch (error) {
                    if (!(error instanceof TypeError) || !error.message.includes("Cannot read properties of null")) throw error;
                    failures.push(true);
                }
            }
            const group = scene._groups.get(builder);
            return {events, failures, members: (group ?? []).map(mesh => mesh.id), ready: !!group?.r,
                invalidates: !!group?._w, queue: scene._materialSwapQueue.map(mesh => mesh.id), built: scene._built,
                groups: [...scene._groups].map(([key, meshes]) => [key.key, meshes.map(mesh => mesh.id), !!meshes.r])};
        };`,
        sceneModule,
    );
    return createJavaScriptFunction("_lazyPbrCaps", code)(lazyPbrCaps) as (
        input: Scenario,
    ) => Promise<unknown>;
}

test("PBR material group timing, later additions and rebuild inputs agree with source execution", async (t) => {
    const native = optionalNativeFixtureTools();
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const contexts = [
        new LoweringContext(),
        doctoredContext(
            sceneModule,
            "ctx._built || group.r",
            "ctx._built && group.r",
        ),
        doctoredContext(
            pbrModule,
            "lazyCaps |= _lazyPbrCaps(m)",
            "lazyCaps |= _lazyPbrCaps(meshes[0]!)",
        ),
    ];
    // The pin's own capability read, executed: the lowering reads the same
    // words from the composition table.
    const { _lazyPbrCaps } = await importPinnedModule<{
        _lazyPbrCaps(this: void, mesh: unknown): number;
    }>("material/pbr/pbr-renderable.js");
    const rows = [];
    for (const [variant, context] of contexts.entries()) {
        const oracle = sourceOracle(context, _lazyPbrCaps);
        for (const input of scenarios)
            rows.push({ variant, input, expected: await oracle(input) });
    }
    const directory = resolve("artifacts/test-pbr-material-groups");
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, "cases.json"), JSON.stringify(rows));
    const file = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        file,
        `#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/units/pbr_material_groups.hpp>
#include <nlohmann/json.hpp>
#include <fstream>
#include <iostream>
${meshFeaturesNamespace(contexts[0]!)}
namespace bbl {
std::vector<std::vector<std::uint32_t>> group_events;
${featurelessPbrMaterialFeatures}
${noSceneLights}
void enable_scene_transmission(Scene& scene) {scene.transmission_enabled = true;}
${lowerPbrTransmissionTransaction(contexts[0]!)}
std::optional<PbrLazyWidening> run_pbr_rebuild_transaction(Scene& scene, const std::vector<MeshHandle>& meshes,
    PbrLazyWidening (*builder)(Scene&, const std::vector<MeshHandle>&)) {return run_pbr_rebuild_transaction_impl(scene, meshes, builder);}
void (*fixture_rebuild)(Scene&, bool, bool) = nullptr;
void rebuild_scene_renderables(Scene& scene) {fixture_rebuild(scene, false, true);}
${cppFunction(new SceneLowerer(contexts[0]!).lowerCore().source, "void drain_scene_deferred_builders(")}
void run_pbr_scene_hooks(Scene&, const std::vector<MeshHandle>& meshes) {
    std::vector<std::uint32_t> ids; for (auto mesh : meshes) ids.push_back(mesh.value);
    group_events.push_back(std::move(ids));
}
${contexts.map((context, index) => `namespace variant_${index} { ${lowerPbrMaterialGroups(context)} }`).join("\n")}
void check(const nlohmann::json& row) {
    Engine engine;
    engine.materials.resize(7);
    engine.materials[0].source_pbr_group_builder = true;
    engine.materials[1].source_pbr_group_builder = true;
    engine.materials[1].source_gamma_albedo = true;
    for (std::size_t i = 2; i < 6; ++i) engine.materials[i].source_group_builder = static_cast<std::uint64_t>(i);
    engine.materials[6] = engine.materials[4];
    const auto& input = row.at("input");
    for (const auto& value : input.at("materials")) engine.meshes.emplace_back().material = MaterialHandle{static_cast<std::uint32_t>(value.get<int>())};
    Scene scene; scene.engine = &engine; group_events.clear();
    const std::array queue{${contexts.map((_, index) => `variant_${index}::queue_pbr_material_group`).join(", ")}};
    const std::array prepare{${contexts.map((_, index) => `variant_${index}::prepare_pbr_scene_build`).join(", ")}};
    const std::array finish{${contexts.map((_, index) => `variant_${index}::finish_pbr_scene_build`).join(", ")}};
    const std::array drain{${contexts.map((_, index) => `variant_${index}::process_pbr_material_swaps`).join(", ")}};
    const std::array rebuild{${contexts.map((_, index) => `variant_${index}::rebuild_pbr_material_group`).join(", ")}};
    const auto variant = row.at("variant").get<std::size_t>();
    fixture_rebuild = rebuild[variant];
    std::vector<bool> failures;
    std::vector<std::uint64_t> scheduled_nodes;
    for (const auto& operation : input.at("operations")) {
        try {
            const auto op = operation.at(0).get<std::string>();
            const MeshHandle mesh{operation.size() > 1 ? operation.at(1).get<std::uint32_t>() : 0};
            if (op == "add") {
                scene.meshes.push_back(mesh); queue[variant](scene, mesh);
                const auto material = engine.meshes.at(mesh.value).material;
                const auto key = material.value < engine.materials.size() ? engine.materials[material.value].source_group_builder : 0;
                if (key >= 4 && !scene.state->material_groups_built && std::find(scheduled_nodes.begin(), scheduled_nodes.end(), key) == scheduled_nodes.end()) {
                    scheduled_nodes.push_back(key);
                    scene.deferred_builders.emplace_back([&scene, material] {scene.state->complete_material_group(scene, material);});
                }
            }
            if (op == "thin") engine.meshes.at(mesh.value).source_runtime_thin_builder = true;
            if (op == "remove") {
                auto found = std::find_if(scene.meshes.begin(), scene.meshes.end(), [mesh](auto item) {return item.value == mesh.value;});
                if (found != scene.meshes.end()) scene.meshes.erase(found);
            }
            if (op == "swap") {
                const MaterialHandle material{static_cast<std::uint32_t>(operation.at(2).get<int>())};
                if (engine.meshes.at(mesh.value).material.value != material.value) {
                    engine.meshes.at(mesh.value).material = material;
                    if (scene.state->enqueue_material_group) scene.state->enqueue_material_group(scene, mesh);
                }
            }
            if (op == "build") {
                prepare[variant](scene);
                while (!scene.deferred_builders.empty()) {
                    auto builders = std::move(scene.deferred_builders); scene.deferred_builders.clear();
                    for (const auto& builder : builders) builder();
                }
                finish[variant](scene);
            }
            if (op == "drain") {
                drain[variant](scene);
                if (engine.drain_material_jobs) engine.drain_material_jobs(engine);
            }
            if (op == "rebuild") rebuild[variant](scene, false, true);
            failures.push_back(false);
        } catch (const std::exception&) { failures.push_back(true); }
    }
    const auto& group = scene.state->pbr_material_group;
    std::vector<std::uint32_t> members, queued;
    if (group) for (auto mesh : group->meshes) members.push_back(mesh.value);
    for (auto mesh : scene.state->pbr_material_swap_queue) queued.push_back(mesh.value);
    nlohmann::json groups = nlohmann::json::array();
    if (scene.state->source_material_groups) for (const auto& [key, value] : *scene.state->source_material_groups) {
        std::vector<std::uint32_t> ids; for (auto mesh : value->meshes) ids.push_back(mesh.value);
        groups.push_back(nlohmann::json::array({key, ids, value->rebuild_ready}));
    }
    const nlohmann::json actual{{"events", group_events}, {"failures", failures}, {"members", members},
        {"ready", group && group->rebuild_ready}, {"invalidates", group && group->widening.has_value()},
        {"queue", queued}, {"built", scene.state->material_groups_built}, {"groups", groups}};
    if (actual != row.at("expected")) throw std::runtime_error(row.dump() + "\\nactual=" + actual.dump());
}
}
int main() {try {nlohmann::json rows; std::ifstream("cases.json") >> rows; for (const auto& row : rows) bbl::check(row);}
    catch (const std::exception& error) {std::cerr << error.what(); return 1;}}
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

test("standalone shader and PBR groups link their source rebuild transaction without glTF", (t) => {
    const native = optionalNativeFixtureTools(false);
    if (!native) {
        t.skip("Native fixture compiler unavailable.");
        return;
    }
    const source = lowerPbrMaterialGroups(new LoweringContext(), false);
    const directory = resolve("artifacts/test-pbr-material-groups-standalone");
    mkdirSync(directory, { recursive: true });
    const file = resolve(directory, "check.cpp"),
        executable = resolve(directory, "check.exe");
    writeFileSync(
        file,
        `#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/units/pbr_material_groups.hpp>
#include <cassert>
${meshFeaturesNamespace(new LoweringContext())}
namespace bbl {
${featurelessPbrMaterialFeatures}
${noSceneLights}
void (*fixture_rebuild)(Scene&, bool, bool) = nullptr;
void rebuild_scene_renderables(Scene& scene) { fixture_rebuild(scene, false, true); }
${cppFunction(new SceneLowerer(new LoweringContext()).lowerCore().source, "void drain_scene_deferred_builders(")}
${source}
void check(bool include_pbr) {
    Engine engine;
    engine.materials.resize(3);
    engine.materials[0].source_group_builder = 3;
    engine.materials[1].source_pbr_group_builder = true;
    engine.materials[2].source_pbr_group_builder = true;
    engine.materials[2].source_gamma_albedo = true;
    Scene scene; scene.engine = &engine;
    scene.state->source_material_publication = true;
    fixture_rebuild = rebuild_pbr_material_group;
    const auto count = include_pbr ? 2u : 1u;
    for (unsigned i = 0; i < count; ++i) {
        engine.meshes.emplace_back().material = MaterialHandle{i};
        scene.meshes.push_back(MeshHandle{i});
        queue_pbr_material_group(scene, MeshHandle{i});
    }
    prepare_pbr_scene_build(scene);
    auto builders = std::move(scene.deferred_builders);
    scene.deferred_builders.clear();
    for (const auto& builder : builders) builder();
    finish_pbr_scene_build(scene);
    assert(scene.state->material_outputs.size() == count);
    if (include_pbr) engine.meshes[1].material = MaterialHandle{2};
    rebuild_pbr_material_group(scene, true, true);
    assert(scene.state->material_outputs.size() == count);
    assert(!scene.state->pbr_transmission_transaction);
    if (include_pbr) {
        // The rebuilt group publishes the capabilities its gamma material loaded.
        const auto& widening = scene.state->pbr_material_group->widening;
        assert(widening && widening->caps == pbr_lazy_caps(scene, MeshHandle{1}));
        assert(scene.state->pbr_material_group->outputs.at(0)->material.value == 2);
    }
    const auto cancelled = run_pbr_rebuild_transaction(scene, {}, [](Scene& target, const std::vector<MeshHandle>&) {
        target.disposed = true;
        return PbrLazyWidening{};
    });
    assert(!cancelled);
    assert(!scene.state->pbr_transmission_transaction);
    // finish_pbr_scene_build delegates to drain_scene_deferred_builders, preserving Promise.all
    // rejection semantics: every remaining async builder runs before the first failure rethrows.
    Scene rejecting; rejecting.engine = &engine;
    int ran_after_rejection = 0;
    rejecting.deferred_builders.emplace_back(
        [] { throw std::runtime_error("first-async-failure"); },
        SceneDeferredFailure::promise_rejection);
    rejecting.deferred_builders.emplace_back(
        [&ran_after_rejection] { ++ran_after_rejection; },
        SceneDeferredFailure::promise_rejection);
    bool caught_first = false;
    try {
        finish_pbr_scene_build(rejecting);
    } catch (const std::runtime_error& error) {
        caught_first = std::string_view(error.what()) == "first-async-failure";
    }
    assert(caught_first && ran_after_rejection == 1);
}
}
int main() { bbl::check(false); bbl::check(true); }
`,
    );
    runNativeFixtureCompiler(native, [
        "/O2",
        `/Fo:${directory}/`,
        `/Fe:${executable}`,
        file,
    ]);
    assert.equal(execFileSync(executable, { encoding: "utf8" }), "");
});

test("PBR group lowering refuses unrepresented membership and dispatch changes", () => {
    const context = new LoweringContext();
    assert.equal(materialGroupIdentity(context, "standard"), "2");
    assert.equal(materialGroupIdentity(context, "shader"), "3");
    assert.match(
        materialGroupIdentity(context, "node"),
        /engine.materials.size/,
    );
    assert.throws(
        () =>
            materialGroupIdentity(
                doctoredContext(
                    "src/material/standard/standard-group-builder.ts",
                    "return (_standardGroupBuilder = builder)",
                    "return builder",
                ),
                "standard",
            ),
        /singleton lifetime|changed/,
    );
    assert.throws(
        () =>
            lowerPbrMaterialGroups(
                doctoredContext(
                    sceneModule,
                    "group.push(mesh)",
                    "group.unshift(mesh)",
                ),
            ),
        /Unsupported|Expected/,
    );
    assert.throws(
        () =>
            lowerPbrMaterialGroups(
                doctoredContext(
                    "src/scene/scene-runtime-mesh-build.ts",
                    "chain = A(scene, material, mesh, chain)",
                    "chain = A(scene, material, otherMesh, chain)",
                ),
            ),
        /dispatch order|changed/,
    );
});
