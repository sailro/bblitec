#include <bblite/ir_engine.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/pal_offscreen.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <cassert>
#include <iostream>
#include <string>

namespace bbl {
RenderTargetHandle swapchain_render_target(Engine& engine) { return engine.swapchain_target; }
namespace pal {
std::pair<std::uint32_t, std::uint32_t> render_target_extent(const Engine& engine,
                                                             RenderTargetHandle target) {
    const RenderTargetRecord& record = handle_at(engine.render_targets, target);
    return {record.width, record.height};
}
} // namespace pal
} // namespace bbl

namespace {

using namespace bbl;
using namespace bbl::ir;

Value read(const Value& object, std::string_view key) {
    PropertyCache cache;
    return get(object, key, cache);
}

void write(const Value& object, std::string_view key, const Value& value) {
    PropertyCache cache;
    set(object, key, value, cache);
}

template <class Run> std::string refusal(Run run) {
    try {
        run();
    } catch (const Unsupported& error) {
        return error.what();
    }
    return "";
}

void refuses_read(const Value& object, std::string_view key) {
    assert(refusal([&] { static_cast<void>(read(object, key)); }).find(key) != std::string::npos);
}

bool has(const Value& object, std::string_view key) {
    return has_property(object, Value(std::string(key)));
}

/** Asserts that writing `key` refuses, naming it. */
void refuses_write(const Value& object, std::string_view key, const Value& value) {
    assert(refusal([&] { write(object, key, value); }).find(key) != std::string::npos);
}

FileTexture texture(std::uint64_t identity, std::uint8_t texel) {
    FileTexture made;
    made.data.bytes = {texel, texel, texel, 255};
    made.data.rgba_width = made.data.rgba_height = 1;
    made.width = made.height = 1;
    made.identity = identity;
    return made;
}

MaterialHandle add_material(Engine& engine, MaterialRecord record) {
    engine.materials.push_back(std::move(record));
    return MaterialHandle{static_cast<std::uint32_t>(engine.materials.size() - 1)};
}

/** A PBR texture held as a value fills the slot the typed store fills, and only with a texture. */
void check_base_color_texture(Engine& engine) {
    const MaterialHandle typed = add_material(engine, {});
    const MaterialHandle dynamic = add_material(engine, {});
    const Value material = box_engine(dynamic);
    const StoredTexture first{texture(1, 10)};
    assert(is_nullish(read(material, "baseColorTexture")));
    write(material, "baseColorTexture", Value());

    set_pbr_texture(engine, typed, MaterialTextureSlot::base_color, first);
    write(material, "baseColorTexture", box_engine(first));
    const MaterialRecord& a = engine.materials[typed.value];
    const MaterialRecord& b = engine.materials[dynamic.value];
    assert(std::ranges::equal(b.base_color_texture.bytes, a.base_color_texture.bytes));
    assert(b.base_color_texture.has_image() && b.has_public_base_color_texture);
    assert(read(material, "baseColorTexture") == box_engine(first));

    refuses_write(material, "baseColorTexture", Value(3.0));
    refuses_write(material, "baseColorTexture", Value(Null{}));
    assert(read(material, "baseColorTexture") == box_engine(first));
}

/** A `VatHandle | null` variable holds the handle, one object whatever boxes it. */
void check_vat_handle() {
    VatHandle first, second;
    first.vat = std::make_shared<VatData>();
    second.vat = std::make_shared<VatData>();
    const Value held = box_engine(first);
    assert(held == box_engine(first) && !(held == box_engine(second)));
    assert(unbox_engine<VatHandle>(held, "a vat-handle").vat == first.vat);
    assert(ir::detail::KeyHash{}(held) == ir::detail::KeyHash{}(box_engine(first)));
}

/** An emissive texture's presence composes: only the one the material holds is stored again. */
void check_emissive_texture(Engine& engine) {
    MaterialRecord record;
    record.source_emissive_texture = StoredTexture{texture(2, 20)};
    const Value material = box_engine(add_material(engine, record));
    write(material, "emissiveTexture", read(material, "emissiveTexture"));
    refuses_write(material, "emissiveTexture", box_engine(StoredTexture{texture(3, 30)}));
    refuses_write(material, "emissiveTexture", Value());
}

/** A family's member is absent from another family's material, whose write of it refuses. */
void check_material_families(Engine& engine) {
    MaterialRecord record;
    record.standard_material = true;
    record.alpha_cutoff = 0.0f;
    const MaterialHandle standard = add_material(engine, record);
    const MaterialHandle pbr = add_material(engine, {});
    const Value standard_value = box_engine(standard);
    const Value pbr_value = box_engine(pbr);

    assert(to_number(read(standard_value, "alphaCutOff")) == 0.0);
    write(standard_value, "alphaCutOff", Value(0.5));
    assert(to_number(read(standard_value, "alphaCutOff")) == 0.5);
    assert(engine.materials[standard.value].alpha_mode == MaterialAlphaMode::opaque);
    assert(!engine.materials[standard.value].has_alpha_cutoff);
    // The pin's PBR reads `_alphaCutOff`: a public one is kept and draws nothing.
    assert(is_nullish(read(pbr_value, "alphaCutOff")));
    write(pbr_value, "alphaCutOff", Value(0.5));
    assert(to_number(read(pbr_value, "alphaCutOff")) == 0.5);
    assert(engine.materials[pbr.value].alpha_mode == MaterialAlphaMode::opaque);
    assert(!engine.materials[pbr.value].has_alpha_cutoff);
    refuses_write(pbr_value, "alphaCutOff", Value(std::string("half")));

    for (const std::string_view key : {"alphaBlend", "doubleSided", "baseColorFactor"}) {
        assert(is_nullish(read(standard_value, key)));
        refuses_write(standard_value, key, Value(true));
    }
    write(pbr_value, "alphaBlend", Value(true));
    assert(engine.materials[pbr.value].alpha_mode == MaterialAlphaMode::blend);
    write(pbr_value, "alpha", Value(0.25));
    assert(to_number(read(pbr_value, "alpha")) == 0.25);
}

/** A plugin list stored through a value is the material's own; one generation composed is not replaced. */
void check_plugins(Engine& engine) {
    const MaterialHandle bare = add_material(engine, {});
    const Value material = box_engine(bare);
    assert(is_nullish(read(material, "plugins")));
    const Value list = make_array({make_literal()});
    write(material, "plugins", list);
    assert(strict_equals(read(material, "plugins"), list));
    assert(engine.materials[bare.value].uncomposed_plugins);
    write(material, "plugins", Value());
    assert(is_nullish(read(material, "plugins")));
    assert(!engine.materials[bare.value].uncomposed_plugins);
    MaterialRecord carrying;
    carrying.plugin_signature_index = 1;
    const Value composed = box_engine(add_material(engine, carrying));
    assert(refusal([&] { static_cast<void>(read(composed, "plugins")); }).find("plugins") !=
           std::string::npos);
    refuses_write(composed, "plugins", list);
}

/** A camera's vector read as a value stays the camera's: it reads its later moves. */
void check_camera(Engine& engine) {
    CameraRecord record;
    record.target = Vec3d{1.0, 2.0, 3.0};
    record.position = Vec3d{7.0, 8.0, 9.0};
    engine.cameras.push_back(record);
    const Value camera = box_engine(CameraHandle{0});
    const Value target = read(camera, "target");
    assert(to_number(read(target, "y")) == 2.0);
    assert(to_number(read(read(camera, "position"), "z")) == 9.0);
    engine.cameras[0].target.y = 5.0;
    assert(to_number(read(target, "y")) == 5.0);
    refuses_write(target, "x", Value(4.0));

    engine.cameras[0].near_plane = 0.25;
    engine.cameras[0].far_plane = 50.0;
    assert(to_number(read(camera, "nearPlane")) == 0.25);
    assert(to_number(read(camera, "farPlane")) == 50.0);
    refuses_read(camera, "near");
    assert(has(camera, "alpha") && has(camera, "nearPlane") && !has(camera, "minZ"));
    // A free camera orbits nothing: it has no `alpha`.
    record.kind = CameraKind::free;
    engine.cameras.push_back(record);
    const Value free_camera = box_engine(CameraHandle{1});
    assert(is_nullish(read(free_camera, "alpha")) && !has(free_camera, "alpha"));
    assert(has(free_camera, "inertia"));
}

/** A light's member is the one its kind's typed store writes; another kind has none. */
void check_light_kinds(Engine& engine) {
    const auto add = [&](LightKind kind) {
        LightRecord record;
        record.kind = kind;
        engine.lights.push_back(record);
        return LightHandle{static_cast<std::uint32_t>(engine.lights.size() - 1)};
    };
    const Value red = make_array({Value(1.0), Value(0.0), Value(0.0)});
    const LightHandle sky = add(LightKind::hemispheric);
    const Value hemispheric = box_engine(sky);
    write(hemispheric, "diffuseColor", red);
    assert(engine.lights[sky.value].diffuse_color.g == 0.0);
    assert(to_number(read(read(hemispheric, "diffuseColor"), "0")) == 1.0);
    write(hemispheric, "groundColor", red);
    for (const std::string_view key : {"diffuse", "specular", "range", "exponent"}) {
        assert(is_nullish(read(hemispheric, key)) && !has(hemispheric, key));
        refuses_write(hemispheric, key, red);
    }

    const LightHandle cone = add(LightKind::spot);
    const Value spot = box_engine(cone);
    // A plain field: only an accessor's store moves the pin's light version.
    write(spot, "intensity", Value(3.0));
    write(spot, "exponent", Value(8.0));
    write(spot, "range", Value(12.0));
    write(spot, "diffuse", red);
    LightRecord& cone_record = engine.lights[cone.value];
    assert(cone_record.exponent == 8.0 && cone_record.range == 12.0);
    // Numbers keep JavaScript's width, and a color its lanes'.
    write(spot, "exponent", Value(0.1));
    assert(to_number(read(spot, "exponent")) == 0.1);
    assert(cone_record.parameter_version == 0.0);
    refuses_write(spot, "groundColor", red);

    // An accessor's store runs the setter the factory installed.
    static constexpr LightAccessors cone_accessors{
        .angle = [](LightRecord& light, double angle) { light.angle = angle * 2.0; }};
    cone_record.accessors = &cone_accessors;
    write(spot, "angle", Value(1.0));
    assert(cone_record.angle == 2.0);
    write(spot, "intensity", Value(4.0));
    assert(cone_record.intensity == 4.0);

    // A vector is live, and only a lane that changes moves the version.
    const Value aim = read(spot, "direction");
    write(aim, "x", Value(0.1));
    write(aim, "x", Value(0.1));
    assert(to_number(read(aim, "x")) == 0.1 && cone_record.direction.x == 0.1);
    assert(cone_record.parameter_version == 1.0);
    const Value place = read(spot, "position");
    write(place, "z", Value(0.3));
    assert(to_number(read(read(spot, "position"), "z")) == 0.3);
    assert(cone_record.parameter_version == 2.0);

    const LightHandle panel = add(LightKind::rect_area);
    static constexpr LightAccessors panel_accessors{
        .width = [](LightRecord& light, double value) { light.width = value; },
        .height = [](LightRecord& light, double value) { light.height = value; },
        .intensity = [](LightRecord& light, double value) { light.intensity = value + 1.0; },
    };
    engine.lights[panel.value].accessors = &panel_accessors;
    const Value area = box_engine(panel);
    assert(to_number(read(area, "intensity")) == 1.0 && has(area, "width") && !has(spot, "width"));
    write(area, "width", Value(3.0));
    write(area, "height", Value(0.5));
    assert(to_number(read(area, "width")) == 3.0 && to_number(read(area, "height")) == 0.5);
    write(area, "intensity", Value(2.0));
    assert(to_number(read(area, "intensity")) == 3.0);
    assert(is_nullish(read(area, "direction")));
    refuses_write(area, "direction", red);
}

/** A light has a name of its own, and an unbounded range until one is stored. */
void check_light_name_and_range(Engine& engine) {
    LightRecord record;
    record.kind = LightKind::point;
    engine.lights.push_back(record);
    const Value light =
        box_engine(LightHandle{static_cast<std::uint32_t>(engine.lights.size() - 1)});
    assert(to_string(read(light, "name")).empty() && has(light, "name"));
    write(light, "name", Value(std::string("lamp")));
    assert(to_string(read(light, "name")) == "lamp");
    assert(engine.lights.back().name == "lamp");
    assert(to_number(read(light, "range")) == std::numeric_limits<double>::max());
}

/** A clustered light keeps the arrays the program gives it, and only a spot has a cone. */
void check_clustered_lights(Engine& engine) {
    ClusteredLightContainer& record = engine.clustered_light_containers.emplace_back();
    record.horizontal_tiles = 64.0;
    record.point_lights.push_back(ClusteredLight{.position = {1.0, 2.0, 3.0}});
    record.spot_lights.push_back(ClusteredLight{.angle = 0.5});
    const Value container = box_engine(ClusteredLightContainerHandle{0});
    assert(to_number(read(container, "horizontalTiles")) == 64.0);
    write(container, "zSlices", Value(8.0));
    assert(record.z_slices == 8.0 && has(container, "pointLights"));
    const Value point = element(read(container, "pointLights"), 0.0);
    const Value spot = element(read(container, "spotLights"), 0.0);
    ClusteredLight& lamp = record.point_lights[0];

    assert(is_nullish(read(point, "angle")) && !has(point, "direction"));
    refuses_write(point, "angle", Value(1.0));
    write(spot, "angle", Value(0.25));
    assert(record.spot_lights[0].angle == 0.25 && has(spot, "direction"));

    // The vector read whole is one array, whose lanes are the light's.
    const Value place = read(point, "position");
    assert(place == read(point, "position"));
    assert(to_number(read(place, "length")) == 3.0 && to_number(element(place, 2.0)) == 3.0);
    set_element(place, 0.0, Value(9.0));
    assert(lamp.position[0] == 9.0);
    lamp.position.set(1, 7.0);
    assert(to_number(element(place, 1.0)) == 7.0);

    // One stored is the light's own from then on, and the former is not.
    const Value moved = make_array({Value(4.0), Value(5.0), Value(6.0)});
    write(point, "position", moved);
    set_element(moved, 2.0, Value(0.1));
    set_element(place, 0.0, Value(1.0));
    assert(read(point, "position") == moved);
    assert(lamp.position[0] == 4.0 && lamp.position[2] == 0.1);

    // A native array is shared as it is, one lane or whole.
    js::Array<double> held{1.0, 2.0, 3.0};
    lamp.diffuse = clustered_vector(box_native(held));
    assert(read(point, "diffuse") == box_native(held));
    lamp.diffuse.set(0, 5.0);
    held[1] = 6.0;
    set_element(read(point, "diffuse"), 2.0, Value(7.0));
    assert(held[0] == 5.0 && lamp.diffuse[1] == 6.0 && held[2] == 7.0);
    // A lane the light writes is no longer one the program deleted.
    assert(remove_element(box_native(held), Value(1.0)) && !js::array_holds(held, 1.0));
    lamp.diffuse.set(1, 8.0);
    assert(js::array_holds(held, 1.0) && held[1] == 8.0);
    // Past the end of an array made shorter, it leaves the lanes between empty.
    js::array_set_length(held, 1.0);
    lamp.diffuse.set(2, 9.0);
    assert(held.size() == 3 && !js::array_holds(held, 1.0) && js::array_holds(held, 2.0));
    assert(held[2] == 9.0);
    // Read as numbers, an empty lane and one past the end are NaN.
    const Value whole = clustered_vector_value(lamp.diffuse);
    assert(element_number(whole, 2.0) == 9.0);
    assert(std::isnan(element_number(whole, 1.0)) && std::isnan(element_number(whole, 3.0)));
}

/** A task's gates are its typed ones. */
void check_task(Engine& engine) {
    engine.frame_tasks.emplace_back();
    const Value task = box_engine(TaskHandle{0});
    assert(is_nullish(read(task, "executionEnabled")));
    write(task, "executionEnabled", Value(false));
    assert(engine.frame_tasks[0].execution_enabled == false);
    write(task, "executionEnabled", Value());
    assert(!engine.frame_tasks[0].execution_enabled.has_value());
    write(task, "enabled", Value(false));
    assert(!engine.frame_tasks[0].render_enabled && !truthy(read(task, "enabled")));
}

void check_engine_and_light(StoredEngine& engine) {
    assert(refusal([&] { static_cast<void>(read(box_engine(engine), "format")); }).find("format") !=
           std::string::npos);
    engine->lights.emplace_back();
    engine->lights[0].parented_meshes.push_back(MeshHandle{0});
    const Value light = box_engine(LightHandle{0});
    assert(refusal([&] { static_cast<void>(read(light, "children")); }).find("children") !=
           std::string::npos);
}

/** A buffer an offscreen device made. */
struct Buffer final : pal::StorageBufferAllocation {
    bool destroyed = false;
    std::optional<std::size_t> buffer_capacity() const override { return gpu_size(size); }
    void destroy() override { destroyed = true; }
    void write_buffer_bytes(std::size_t, std::span<const std::uint8_t>) override {}
};
struct Device final : pal::OffscreenDevice {
    std::shared_ptr<pal::StorageBufferAllocation>
    create_storage_buffer(const pal::StorageBufferDescriptor&,
                          std::optional<std::span<const std::uint8_t>>) override {
        return std::make_shared<Buffer>();
    }
};
struct Texture final : GpuObject {};

/** An instanced mesh's uploaded buffers are `GPUBuffer`s: a program sums their `size`. */
void check_instance_buffers(Engine& engine) {
    MeshRecord mesh;
    mesh.thin_instances = std::make_shared<ThinInstancePoolData>();
    ThinInstancePoolData& pool = *mesh.thin_instances;
    engine.meshes.push_back(std::move(mesh));
    const Value instances =
        read(box_engine(MeshHandle{static_cast<std::uint32_t>(engine.meshes.size() - 1)}),
             "thinInstances");
    assert(read(instances, "_gpuBuffer").is<Null>());

    Device device;
    pool.gpu_buffer = device.create_buffer({std::string("matrices"), 640.0, 40.0});
    pool.color_gpu_buffer = device.create_buffer({{}, 160.0, 40.0});
    const Value buffer = read(instances, "_gpuBuffer");
    assert(buffer == read(instances, "_gpuBuffer"));
    assert(!(buffer == read(instances, "_colorGpuBuffer")));
    assert(to_number(read(buffer, "size")) == 640.0);
    assert(to_number(read(read(instances, "_colorGpuBuffer"), "size")) == 160.0);
    assert(to_number(read(buffer, "usage")) == 40.0);
    assert(to_string(read(buffer, "label")) == "matrices");
    assert(to_string(read(buffer, "mapState")) == "unmapped");
    assert(has(buffer, "size") && has(buffer, "mapAsync") && !has(buffer, "width"));
    static_cast<void>(call(read(buffer, "unmap"), buffer, {}));
    static_cast<void>(call(read(buffer, "destroy"), buffer, {}));
    assert(static_cast<const Buffer&>(*pool.gpu_buffer).destroyed);
    assert(to_number(read(buffer, "size")) == 640.0);

    // Another GPU object has no `size`.
    const Value texture = box_engine(GpuHandle(std::make_shared<Texture>()));
    assert(to_string(read(texture, "label")).empty() && !has(texture, "size"));
    refuses_read(texture, "size");
}

/** `mesh.material = { ...mesh.material, <key>: value }`: each property is stored, or refuses. */
void check_material_object(Engine& engine) {
    MaterialRecord record;
    record.name = "oak";
    set_pbr_texture(engine, add_material(engine, record), MaterialTextureSlot::base_color,
                    StoredTexture{texture(4, 40)});
    const MaterialHandle source{static_cast<std::uint32_t>(engine.materials.size() - 1)};
    engine.meshes.emplace_back();
    engine.meshes[0].material = source;
    const Value mesh = box_engine(MeshHandle{0});
    const auto spread = [&](std::string_view key, const Value& value) {
        const Value made = make_literal();
        define_spread(made, read(mesh, "material"));
        PropertyCache cache;
        define(made, key, value, cache);
        write(mesh, "material", made);
    };
    spread("plugins", Value());
    const MaterialHandle clone = engine.meshes[0].material;
    assert(clone != source && engine.materials[clone.value].name == "oak");
    assert(engine.materials[clone.value].base_color_texture.has_image());
    assert(refusal([&] { spread("shine", Value(1.0)); }).find("shine") != std::string::npos);
    assert(engine.meshes[0].material == clone);
}

/** A render target's attachments and size: null and zero until a build, and once disposed. */
void check_render_target(Engine& engine) {
    RenderTargetRecord graph;
    graph.has_color = graph.has_depth = true;
    graph.width = 64;
    graph.height = 32;
    RenderTargetRecord eager = graph;
    eager.has_depth = false;
    eager.built = true;
    eager.allocation = TargetAllocation::fixed;
    RenderTargetRecord swapchain;
    swapchain.has_color = swapchain.swapchain = true;
    engine.render_targets = {graph, eager, swapchain};
    engine.swapchain_target = RenderTargetHandle{2};
    const auto same = [](const Value& left, const Value& right) {
        return strict_equals(left, right);
    };

    const Value target = box_engine(RenderTargetHandle{0});
    for (const char* key : {"_colorTexture", "_colorView", "_depthTexture", "_depthView"})
        assert(is_nullish(read(target, key)) && has(target, key));
    assert(to_number(read(target, "_width")) == 0.0 && has(target, "_width"));
    FrameTaskRecord task;
    task.kind = FrameTaskKind::effect;
    task.effect.target = RenderTargetHandle{0};
    record_task_targets(engine, task);
    const Value color = read(target, "_colorTexture");
    const Value depth = read(target, "_depthTexture");
    assert(same(color, read(target, "_colorTexture")) && !same(color, depth));
    assert(!is_nullish(read(target, "_depthView")) &&
           same(read(target, "_depthView"), read(target, "_depthView")));
    assert(to_number(read(target, "_width")) == 64.0 && to_number(read(target, "_height")) == 32.0);
    record_task_targets(engine, task);
    assert(!same(color, read(target, "_colorTexture")) &&
           !same(depth, read(target, "_depthTexture")));
    // Released, a target keeps its record and reads as unbuilt until its task records again.
    release_render_target_record(engine, RenderTargetHandle{0});
    for (const char* key : {"_colorTexture", "_colorView", "_depthTexture", "_depthView"})
        assert(is_nullish(read(target, key)));
    assert(to_number(read(target, "_width")) == 0.0);
    release_render_target_record(engine, RenderTargetHandle{1});
    const Value released = box_engine(RenderTargetHandle{1});
    assert(is_nullish(read(released, "_colorTexture")) &&
           to_number(read(released, "_width")) == 0.0);
    engine.render_targets[1].released = false;
    engine.render_targets[0].retired = true;
    assert(is_nullish(read(target, "_colorTexture")) && is_nullish(read(target, "_depthView")));
    assert(to_number(read(target, "_height")) == 0.0);

    // An eager target's texture is its facade's.
    const Value fixed = box_engine(RenderTargetHandle{1});
    RenderTextureRef facade;
    facade.target = RenderTargetHandle{1};
    assert(
        same(read(fixed, "_colorTexture"), box_engine(render_texture_gpu_texture(engine, facade))));
    assert(is_nullish(read(fixed, "_depthTexture")) && is_nullish(read(fixed, "_depthView")));

    // The canvas's texture is the one the frame acquired.
    const Value canvas = box_engine(RenderTargetHandle{2});
    engine.options.width = 640;
    engine.animation_frame_timestamp_ms = 16.0;
    const Value acquired = read(canvas, "_colorTexture");
    assert(!is_nullish(acquired) && same(acquired, read(canvas, "_colorTexture")));
    engine.animation_frame_timestamp_ms += 16.0;
    assert(!same(acquired, read(canvas, "_colorTexture")));
    assert(to_number(read(canvas, "_width")) == 640.0);
}

} // namespace

int main() {
    js::RealmScope realm;
    StoredEngine engine(std::make_shared<Engine>());
    const auto reads = install_engine_object_reads(*engine);
    check_base_color_texture(*engine);
    check_vat_handle();
    check_emissive_texture(*engine);
    check_material_families(*engine);
    check_plugins(*engine);
    check_camera(*engine);
    check_engine_and_light(engine);
    check_light_kinds(*engine);
    check_light_name_and_range(*engine);
    check_clustered_lights(*engine);
    check_render_target(*engine);
    check_task(*engine);
    check_material_object(*engine);
    check_instance_buffers(*engine);
    std::cout << "ok\n";
}
