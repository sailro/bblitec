#include "no-image-decoder.hpp"
#include <bblite/ir_engine.hpp>
#include <bblite/upstream/camera_math.hpp>
#include <cstdio>
#include <cstdlib>

using namespace bbl;

namespace {
int failures = 0;

void expect(bool holds, const char* what) {
    if (holds)
        return;
    std::printf("%s\n", what);
    ++failures;
}

double number(const ir::Value& object, std::string_view key) {
    return ir::to_number(ir::get(object, key));
}

void camera_vectors() {
    Engine engine;
    const CameraHandle camera = create_arc_rotate_camera(engine, 0.0, 1.0, 5.0, Vec3d{1, 2, 3});
    const auto record = [&]() -> CameraRecord& { return handle_at(engine.cameras, camera); };
    const ir::Value target = ir::camera_vector_value(engine, camera, &CameraRecord::target);
    expect(number(target, "y") == 2.0, "a target's y");
    const auto version = record().world_matrix_version;
    ir::PropertyCache cache;
    ir::set(target, "x", ir::Value(7.0), cache);
    expect(record().target.x == 7.0, "a store through the object reaches the camera");
    expect(record().world_matrix_version != version, "the store versions the camera");
    record().target.z = 9.0;
    expect(number(target, "z") == 9.0, "a store to the camera shows through the object");
}

/** The eye of a camera whose target is stored whole, after each of the steps the test also runs on the pin. */
void stored_camera_target() {
    Engine engine;
    const CameraHandle camera = create_arc_rotate_camera(engine, 0.0, 1.0, 5.0, Vec3d{1, 2, 3});
    const auto record = [&]() -> CameraRecord& { return handle_at(engine.cameras, camera); };
    const auto print = [&] {
        const Vec3d eye = upstream::camera_position(record());
        std::printf("eye %.9g %.9g %.9g target %.9g\n", eye.x, eye.y, eye.z,
                    number(ir::camera_target_value(engine, camera), "x"));
    };
    ir::PropertyCache cache;
    const auto store = [&](const ir::Value& object, double x) {
        ir::set(object, "x", ir::Value(x), cache);
    };
    const ir::Value own = ir::camera_target_value(engine, camera);
    print();
    const ir::Value object = ir::vec3_value(Vec3d{10.0, 20.0, 30.0});
    ir::store_camera_target(engine, camera, object);
    print();
    write_camera_target_component(record(), &Vec3d::x, 11.0);
    print();
    write_camera_scalar(record(), &CameraRecord::alpha, 0.5);
    print();
    store(object, 12.0);
    print();
    write_camera_scalar(record(), &CameraRecord::beta, 0.75);
    print();
    store(own, 2.0);
    print();
    ir::store_camera_target(engine, camera, own);
    print();
    const double version = record().world_matrix_version;
    set_camera_target(record(), Vec3d{2, 2, 3});
    ir::MethodCache set;
    const std::array lanes{ir::Value(2.0), ir::Value(2.0), ir::Value(3.0)};
    static_cast<void>(ir::call_method(own, "set", set, lanes));
    std::printf("eye %.9g\n", record().world_matrix_version - version);
    write_camera_target_component(record(), &Vec3d::x, 3.0);
    print();
}

void image_processing() {
    Engine engine;
    Scene scene = create_scene_context(engine);
    const ir::Value processing = ir::image_processing_value(scene);
    ir::PropertyCache exposure;
    ir::set(processing, "exposure", ir::Value(2.0), exposure);
    expect(scene.environment.exposure == 2.0f, "a stored exposure reaches the scene");
    scene.environment.contrast = 3.0f;
    expect(number(processing, "contrast") == 3.0, "a scene's contrast shows");
    try {
        ir::PropertyCache enabled;
        ir::set(processing, "toneMappingEnabled",
                ir::Value(!scene.environment.tone_mapping_enabled), enabled);
        expect(false, "a tone mapping stored through the object refuses");
    } catch (const ir::Unsupported&) {
    }
}

void frozen_numbers() {
    const ir::Value color = ir::record_numbers({0.1, 0.2, 0.3});
    expect(ir::to_number(ir::element(color, 1.0)) == 0.2, "a record's number");
    try {
        ir::set_element(color, 1.0, 0.5);
        expect(false, "a store to a record's numbers throws");
    } catch (const js::NamedError&) {
    }
}
} // namespace

int main() {
    camera_vectors();
    stored_camera_target();
    image_processing();
    frozen_numbers();
    if (failures)
        return 1;
    std::puts("engine-record-views-check: ok");
}
