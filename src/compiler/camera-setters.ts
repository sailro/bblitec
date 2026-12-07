/**
 * The ArcRotate limits `setCameraLimits` writes, in the order of the bits
 * of its native present mask.
 */
export const CAMERA_LIMIT_PROPERTIES = [
    "lowerAlphaLimit",
    "upperAlphaLimit",
    "lowerBetaLimit",
    "upperBetaLimit",
    "lowerRadiusLimit",
    "upperRadiusLimit",
] as const;

/**
 * `setCameraLimits`' limits as the native write takes them: the present
 * mask (a bit per limit passed, in `CAMERA_LIMIT_PROPERTIES` order) and
 * each limit's double, `std::nullopt` for one not passed.
 */
export function cameraLimitsCpp(
    limits: readonly (string | undefined)[],
): string {
    let present = 0;
    const values = CAMERA_LIMIT_PROPERTIES.map((_, index) => {
        const value = limits[index];
        if (value === undefined) return "std::nullopt";
        present |= 1 << index;
        return value;
    });
    return `${present}u, std::array<std::optional<double>, 6>{${values.join(", ")}}`;
}

/** `setCameraLimits`' native write of `limits` (`cameraLimitsCpp`) to an ArcRotate camera. */
export function cameraLimitsWrite(
    engine: string,
    camera: string,
    limits: string,
): string {
    return `bbl::write_camera_limits(${engine}, ${camera}, ${limits})`;
}

/**
 * A call to the generated camera scalar setter, which versions the camera
 * on a changed value. `qualified` spells it from outside namespace `bbl`.
 */
export function cameraScalarWrite(
    record: string,
    field: string,
    value: string,
    qualified = false,
): string {
    const bbl = qualified ? "bbl::" : "";
    return `${bbl}write_camera_scalar(${record}, &${bbl}CameraRecord::${field}, ${value})`;
}

/** A store of a camera's whole target, a `Vec3d`. */
export function cameraTargetWrite(record: string, value: string): string {
    return `${record}.target = ${value};`;
}

/** The record field of a camera's vector (`position`, `target`, `upVector`); undefined for another name. */
export function cameraVectorField(
    name: string,
): "position" | "target" | "up_vector" | undefined {
    return name === "upVector"
        ? "up_vector"
        : name === "position" || name === "target"
          ? name
          : undefined;
}

/** A call to the generated setter of one camera vector component. */
export function cameraVectorComponentWrite(
    record: string,
    vector: string,
    axis: string,
    value: string,
    qualified = false,
): string {
    const bbl = qualified ? "bbl::" : "";
    return `${bbl}write_camera_vector_component(${record}, &${bbl}CameraRecord::${vector}, &${bbl}Vec3d::${axis}, ${value})`;
}
