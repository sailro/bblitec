/**
 * The composition table's feature read for a fixture whose PBR materials
 * compose no features (`_computePbrMaterialFeatures` of 0).
 */
export const featurelessPbrMaterialFeatures =
    "std::uint32_t pinned_pbr_material_features(const Engine&, MaterialHandle) { return 0; }";
