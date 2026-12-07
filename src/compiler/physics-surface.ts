/** A physics body's `node`, the scene node it drives. */
export function physicsBodyNodeCpp(body: string): string {
    return `bbl::upstream::physics_body_node(${body})`;
}
