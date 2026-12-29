import type { LoweringContext } from "./context.js";
import { recordAt } from "../compiler/record-access.js";

const physicsViewerModule = "src/physics/physics-viewer.ts";

/** Body overlays retain the pin's membership and before-render lifecycle. */
export function lowerPhysicsViewer(
    context: LoweringContext,
    floatingOrigin = false,
): {
    header: string;
    source: string;
} {
    const factory = context.functionDeclaration(
        physicsViewerModule,
        "createPhysicsViewer",
    ).declaration;
    const options = factory.parameters[2]?.initializer;
    if (!options)
        context.contractError(
            factory,
            "Physics viewer options default changed.",
        );
    context.assertExpressionShape(
        options,
        "{}",
        "Physics viewer options default",
    );
    const debug = context.functionDeclaration(
        "src/physics/havok.ts",
        "getPhysicsBodyDebugGeometry",
    ).declaration;
    context.assertStatementShapes(
        debug,
        debug.body!.statements,
        `
        const hknp = world._hknp;
        const shapeResult = hknp.HP_Body_GetShape(body._hkBody);
        const ok = hknp.Result?.RESULT_OK ?? 0;
        if (shapeResult[0] !== ok || !shapeResult[1]) { return { positions: new Float32Array(0), indices: new Uint32Array(0) }; }
        const geometryResult = hknp.HP_Shape_CreateDebugDisplayGeometry(shapeResult[1]);
        if (geometryResult[0] !== ok) { return { positions: new Float32Array(0), indices: new Uint32Array(0) }; }
        const geometryInfo = hknp.HP_DebugGeometry_GetInfo(geometryResult[1])[1];
        const positionsInPlugin = new Float32Array(hknp.HEAPU8.buffer, geometryInfo[0], geometryInfo[1] * 3);
        const indicesInPlugin = new Uint32Array(hknp.HEAPU8.buffer, geometryInfo[2], geometryInfo[3] * 3);
        const positions = positionsInPlugin.slice(0); const indices = indicesInPlugin.slice(0);
        hknp.HP_DebugGeometry_Release(geometryResult[1]); return { positions, indices };
    `,
        "Physics debug geometry PAL ownership, shape identity and geometry spans",
    );
    for (const [name, body] of bodyContracts) {
        const { declaration } = context.functionDeclaration(
            physicsViewerModule,
            name,
        );
        context.assertStatementShapes(
            declaration,
            declaration.body!.statements,
            body,
            `${name} body viewer lifecycle`,
        );
    }
    const header = `
struct PhysicsViewer {
    Scene scene;
    PhysicsWorldHandle world;
    std::uint32_t material_variant;
    std::vector<PhysicsBody> bodies;
    std::vector<MeshHandle> meshes;
    js::Callback<void(double)> update;
    bool registered = false;
    PhysicsViewer(Scene source_scene, PhysicsWorldHandle source_world, std::uint32_t variant)
        : scene(std::move(source_scene)), world(source_world), material_variant(variant) {}
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(scene); visitor(update); }
};
using PhysicsViewerHandle = std::shared_ptr<PhysicsViewer>;
PhysicsViewerHandle create_physics_viewer(Scene scene, PhysicsWorldHandle world, std::uint32_t material_variant);
std::optional<MeshHandle> show_physics_body(const PhysicsViewerHandle& viewer, PhysicsBody body, std::uint32_t mesh_profile);
bool hide_physics_body(const PhysicsViewerHandle& viewer, PhysicsBody body);
void dispose_physics_viewer(const PhysicsViewerHandle& viewer);
`;
    const source = `
namespace {
void copy_physics_body_debug_transform(PhysicsWorld& world, PhysicsBody body, Engine& engine, MeshHandle mesh) {
    if (world.disposed) return;
    const auto live = std::find(world.bodies.begin(), world.bodies.end(), body);
    if (live == world.bodies.end()) return;
    const pal::PhysicsTransform transform = pal::physics_body_get_transform(live->handle);
    Vec3d position{transform.position[0], transform.position[1], transform.position[2]};
${
    floatingOrigin
        ? `    if (live->region) {
        position.x += live->region->origin.x;
        position.y += live->region->origin.y;
        position.z += live->region->origin.z;
    }
`
        : ""
}    MeshRecord& record = ${recordAt("engine.meshes", "mesh")};
    record.position = position;
    const auto& rotation = transform.rotation;
    record.rotation_quaternion = Vec4{static_cast<float>(rotation[0]), static_cast<float>(rotation[1]), static_cast<float>(rotation[2]), static_cast<float>(rotation[3])};
    record.has_rotation_quaternion = true;
    node_trs_written(engine, mesh);
}
void unregister_physics_viewer_update(PhysicsViewer& viewer) {
    if (!viewer.registered) return;
    auto& hooks = viewer.scene.before_render;
    const auto found = std::find(hooks.begin(), hooks.end(), viewer.update);
    if (found != hooks.end()) hooks.erase(found, found + 1);
    viewer.registered = false;
}
void register_physics_viewer_update(PhysicsViewer& viewer) {
    if (viewer.registered) return;
    viewer.scene.before_render.push_back(viewer.update);
    viewer.registered = true;
}
} // namespace

PhysicsViewerHandle create_physics_viewer(Scene scene, PhysicsWorldHandle world, std::uint32_t material_variant) {
    auto viewer = js::make_gc_shared<PhysicsViewer>(std::move(scene), world, material_variant);
    viewer->update = js::make_closure(viewer, [](const PhysicsViewerHandle& current, double) {
        PhysicsWorld& world_state = physics_world_record(current->world);
        Engine& engine = *world_state.engine;
        for (std::size_t i = 0; i < current->bodies.size(); ++i) {
            copy_physics_body_debug_transform(world_state, current->bodies[i], engine, current->meshes[i]);
        }
    });
    return viewer;
}

std::optional<MeshHandle> show_physics_body(const PhysicsViewerHandle& viewer, PhysicsBody body, std::uint32_t mesh_profile) {
    PhysicsWorld& world_state = physics_world_record(viewer->world);
    if (world_state.disposed || std::find(world_state.bodies.begin(), world_state.bodies.end(), body) == world_state.bodies.end()) {
        return std::nullopt;
    }
    for (const auto& shown : viewer->bodies) {
        if (shown.handle.value == body.handle.value) return std::nullopt;
    }
    const auto geometry = pal::physics_body_debug_geometry(body.handle);
    if (geometry.positions.empty() || geometry.indices.empty()) return std::nullopt;
    std::vector<std::uint32_t> lines(geometry.indices.size() * 2);
    std::size_t output = 0;
    for (std::size_t i = 0; i < geometry.indices.size(); i += 3) {
        const auto a = geometry.indices[i], b = geometry.indices[i + 1], c = geometry.indices[i + 2];
        lines[output++] = a; lines[output++] = b;
        lines[output++] = b; lines[output++] = c;
        lines[output++] = c; lines[output++] = a;
    }
    Engine& engine = *world_state.engine;
    const std::vector<float> positions(geometry.positions.begin(), geometry.positions.end());
    const std::vector<float> normals(positions.size());
    begin_scene_mesh_profile(engine, mesh_profile);
    const MeshHandle mesh =
        create_mesh_from_data(engine, "physicsBodyDebug", positions, normals, lines, {}, {}, {}, {});
    const MaterialHandle material = create_shader_material(engine, viewer->material_variant);
    ${recordAt("engine.meshes", "mesh")}.material = material;
    ${recordAt("engine.meshes", "mesh")}.pickable = false;
    ${recordAt("engine.meshes", "mesh")}.has_render_order = true;
    ${recordAt("engine.meshes", "mesh")}.render_order = 1000.0;
    copy_physics_body_debug_transform(world_state, body, engine, mesh);
    viewer->bodies.push_back(body);
    viewer->meshes.push_back(mesh);
    add_to_scene(viewer->scene, mesh);
    register_physics_viewer_update(*viewer);
    return mesh;
}

bool hide_physics_body(const PhysicsViewerHandle& viewer, PhysicsBody body) {
    const auto found = std::find_if(viewer->bodies.begin(), viewer->bodies.end(),
        [body](const PhysicsBody& shown) { return shown.handle.value == body.handle.value; });
    if (found == viewer->bodies.end()) return false;
    const auto index = static_cast<std::size_t>(found - viewer->bodies.begin());
    const MeshHandle mesh = viewer->meshes[index];
    viewer->bodies.erase(found);
    viewer->meshes.erase(viewer->meshes.begin() + static_cast<std::ptrdiff_t>(index));
    remove_from_scene(viewer->scene, mesh);
    if (viewer->bodies.empty()) unregister_physics_viewer_update(*viewer);
    return true;
}

// Every bookkeeping list empties before the meshes leave the scene; with
// onSceneChange unadmitted, batchSceneChanges is the plain mutation.
void dispose_physics_viewer(const PhysicsViewerHandle& viewer) {
    const std::vector<MeshHandle> meshes = std::exchange(viewer->meshes, {});
    viewer->bodies.clear();
    unregister_physics_viewer_update(*viewer);
    for (const MeshHandle mesh : meshes) remove_from_scene(viewer->scene, mesh);
}
`;
    return { header, source };
}

const bodyContracts: readonly (readonly [string, string])[] = [
    [
        "createPhysicsViewer",
        `const viewer: PhysicsViewer = {
        scene, world, _bodies: [], _meshes: [], _constraintMeshes: [], _constraintKeys: [], _constraintGroups: [],
        _constraintLines: [], _constraintDisks: [], _constraintArrowheads: [],
        _color: options.color ?? [1, 1, 1, 1], _registered: false, _update: () => { updatePhysicsViewer(viewer); },
    }; return viewer;`,
    ],
    [
        "showPhysicsBody",
        `
        if (body._world._disposed || !body._world._bodies.includes(body)) { return null; }
        for (let i = 0; i < viewer._bodies.length; i++) { if (viewer._bodies[i] === body) { return null; } }
        const geometry = getPhysicsBodyDebugGeometry(viewer.world, body);
        if (geometry.positions.length === 0 || geometry.indices.length === 0) { return null; }
        const lineIndices = createLineListIndices(geometry.indices);
        const normals = new Float32Array(geometry.positions.length);
        const debugMesh = createMeshFromData(viewer.scene.surface.engine, "physicsBodyDebug", geometry.positions, normals, lineIndices);
        debugMesh.material = createPhysicsDebugLineMaterial(viewer._color);
        debugMesh.pickable = false; debugMesh.renderOrder = 1000;
        copyBodyTransform(body, debugMesh);
        viewer._bodies.push(body); viewer._meshes.push(debugMesh);
        addToScene(viewer.scene, debugMesh); registerViewerUpdate(viewer); return debugMesh;
    `,
    ],
    [
        "hidePhysicsBody",
        `const index = viewer._bodies.indexOf(body);
        if (index < 0) { return false; } const mesh = viewer._meshes[index]!;
        viewer._bodies.splice(index, 1); viewer._meshes.splice(index, 1);
        removeFromScene(viewer.scene, mesh); unregisterViewerUpdateIfEmpty(viewer); return true;`,
    ],
    [
        "disposePhysicsViewer",
        `const meshes = viewer._meshes.splice(0).concat(viewer._constraintMeshes.splice(0));
        viewer._bodies.length = 0;
        viewer._constraintLines.length = 0; viewer._constraintDisks.length = 0; viewer._constraintArrowheads.length = 0;
        viewer._constraintKeys.length = 0; viewer._constraintGroups.length = 0;
        viewer._updateConstraints = undefined;
        unregisterViewerUpdate(viewer);
        batchSceneChanges(viewer.scene, () => { for (const mesh of meshes) { removeFromScene(viewer.scene, mesh); } });`,
    ],
    [
        "registerViewerUpdate",
        `if (viewer._registered) { return; } viewer.scene._beforeRender.push(viewer._update); viewer._registered = true;`,
    ],
    [
        "unregisterViewerUpdate",
        `if (!viewer._registered) { return; }
        const index = viewer.scene._beforeRender.indexOf(viewer._update);
        if (index >= 0) { viewer.scene._beforeRender.splice(index, 1); } viewer._registered = false;`,
    ],
    [
        "unregisterViewerUpdateIfEmpty",
        `if (viewer._bodies.length === 0 && !viewer._updateConstraints) { unregisterViewerUpdate(viewer); }`,
    ],
    [
        "updatePhysicsViewer",
        `
        const poses = (viewerPoses = poseCache ??= new Map());
        try {
            for (let i = 0; i < viewer._bodies.length; i++) { copyBodyTransform(viewer._bodies[i]!, viewer._meshes[i]!); }
            viewer._updateConstraints?.(viewer);
        } finally {
            poses.clear();
            viewerPoses = null;
        }
    `,
    ],
    ["copyBodyTransform", `_copyPhysicsBodyPose(body, mesh);`],
    [
        "_copyPhysicsBodyPose",
        `const transform = readSimulatedPose(body);
        if (!transform) { return false; }
        const p = transform[0]!; const q = transform[1]!;
        mesh.position.set(p[0]!, p[1]!, p[2]!);
        mesh.rotationQuaternion.set(q[0]!, q[1]!, q[2]!, q[3]!);
        return true;`,
    ],
    [
        "readSimulatedPose",
        `const cached = viewerPoses?.get(body);
        if (cached !== undefined) { return cached; }
        const world = body._world;
        let pose: HavokQTransform | null = null;
        if (!world._disposed && !body._removed) {
            const transform = world._hknp.HP_Body_GetQTransform(world._thin?.instance(body, 0) ?? body._hkBody)[1];
            const p = transform[0]!;
            const origin = body._region?.origin;
            pose = [[p[0]! + (origin?.x ?? 0), p[1]! + (origin?.y ?? 0), p[2]! + (origin?.z ?? 0)], transform[1]!];
        }
        viewerPoses?.set(body, pose);
        return pose;`,
    ],
    [
        "createLineListIndices",
        `const lines = new Uint32Array(triangleIndices.length * 2); let o = 0;
        for (let i = 0; i < triangleIndices.length; i += 3) {
            const a = triangleIndices[i]!; const b = triangleIndices[i + 1]!; const c = triangleIndices[i + 2]!;
            lines[o++] = a; lines[o++] = b; lines[o++] = b; lines[o++] = c; lines[o++] = c; lines[o++] = a;
        } return lines;`,
    ],
];
