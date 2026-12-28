import type ts from "typescript";
import { floatLiteral } from "../../cpp-literals.js";
import { pinnedRootFlip } from "./shared.js";
import { recordAt } from "../../compiler/record-access.js";

/** Native storage for source-constructed cameras; live pose scheduling is separate. */
export function lowerGltfCamerasCpp(parser: ts.SourceFile): {
    parentWriter: string;
    loading: string;
    poseRefresh: string;
} {
    const flip = pinnedRootFlip(parser);
    return {
        parentWriter: `
void write_gltf_camera_parent_world(CameraRecord& camera, ${flip ? "Matrix" : "const Matrix&"} node_world, const Matrix& local) {${
            flip
                ? `
    for (std::size_t column = 0; column < 4; ++column)
        node_world[column * 4 + ${flip.lane}] *= ${floatLiteral(flip.sign)};`
                : ""
        }
    const Matrix parent_world = upstream::matrix_product(node_world, local);
    if (camera.has_parent_world && camera.parent_world == parent_world) return;
    camera.parent_world = parent_world;
    camera.has_parent_world = true;
    dirty_camera_transform(camera);
}
`,
        loading: `
    if (load_cameras) {
        std::vector<CameraHandle> loaded_cameras;
        const auto camera_matrix = [&](const ts::JsonValue& value) {
            const auto& accessor = accessors.at(unsigned_value(value));
            if (accessor.type != "VEC4" || accessor.component_type != 5126 || accessor.count != 4)
                throw std::runtime_error("Invalid glTF camera matrix storage.");
            return read_matrix(accessor, 0);
        };
        required(mesh_plan, "cameras").for_each_element([&](const ts::JsonValue& prepared) {
            const auto vector = [&](const char* name) {
                const ts::JsonValue lanes = required(prepared, name);
                if (lanes.array_size() != 3) throw std::runtime_error("Invalid glTF camera vector storage.");
                return Vec3d{lanes.array_at(0).as_number(), lanes.array_at(1).as_number(), lanes.array_at(2).as_number()};
            };
            const auto handle = create_free_camera(engine, vector("position"), vector("target"));
            auto& camera = ${recordAt("engine.cameras", "handle")};
            camera.name = std::string(required(prepared, "name").as_string_view());
            camera.fov = required(prepared, "fov").as_number();
            camera.near_plane = required(prepared, "nearPlane").as_number();
            camera.far_plane = required(prepared, "farPlane").as_number();
            camera.speed = required(prepared, "speed").as_number();
            camera.angular_sensibility = required(prepared, "angularSensitivity").as_number();
            camera.inertia = required(prepared, "inertia").as_number();
            camera.free_yaw = required(prepared, "yaw").as_number();
            camera.free_pitch = required(prepared, "pitch").as_number();
            camera.parent_world = camera_matrix(required(prepared, "parentWorld"));
            camera.has_parent_world = true;
            const ts::JsonValue binding = required(prepared, "binding");
            if (!binding.is_null()) {
                const auto node = unsigned_value(required(binding, "node"));
                if (node >= node_json.size()) throw std::runtime_error("Invalid glTF camera node binding.");
                camera_node_bindings.push_back(AnimatedCameraBinding{handle, node, camera_matrix(required(binding, "local"))});
            }
            loaded_cameras.push_back(handle);
        });
        required(mesh_plan, "containerCameras").for_each_element([&](const ts::JsonValue& index) {
            asset.cameras.push_back(loaded_cameras.at(unsigned_value(index)));
        });
    }
`,
        poseRefresh: `
            for (const AnimatedCameraBinding& binding : animation_runtime->camera_nodes) {
                if (binding.camera.value >= engine.cameras.size() || binding.node >= animation_runtime->nodes.size()) continue;
                write_gltf_camera_parent_world(${recordAt("engine.cameras", "binding.camera")},
                    compute_animated_world(binding.node), binding.local);
            }
`,
    };
}
