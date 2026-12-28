// A key cast to the names a type has may name none: the read is undefined.
interface Preset { scale: number; name: string }
type Size = "small" | "large";
const presets: Record<Size, Preset> = { small: { scale: 1, name: "s" }, large: { scale: 2, name: "l" } };
const scaleOf = (size: string): number => {
    const preset = presets[size as Size];
    if (!preset) throw new Error(`unknown size ${size}`);
    return preset.scale;
};
for (const size of ["small", "large", "huge"])
    try { console.log(scaleOf(size), presets[size as Size]?.name ?? "none"); } catch (error) { console.log((error as Error).message); }
try { console.log(presets["none" as Size].name); } catch (error) { console.log(error instanceof TypeError); }
