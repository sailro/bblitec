/**
 * A cube texture's six face file suffixes, in the pinned `loadCubeTexture`'s
 * layer order (`environment-lowerer.ts` checks the pin against it).
 */
export const CUBE_FACE_SUFFIXES = [
    "_px",
    "_nx",
    "_py",
    "_ny",
    "_pz",
    "_nz",
] as const;
