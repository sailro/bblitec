interface Pose { x: number; z: number; yaw: number }
class Deck { capacity = 0; indices = 0; grown = 0;
  reserve(vertices: number, indices: number): boolean {
    let nextVertices = this.capacity, nextIndices = this.indices;
    if (vertices > nextVertices) nextVertices = nextVertices === 0 ? vertices : Math.max(vertices, nextVertices * 2);
    if (indices > nextIndices) nextIndices = nextIndices === 0 ? indices : Math.max(indices, nextIndices * 2);
    if (nextVertices === this.capacity && nextIndices === this.indices) return false;
    this.capacity = nextVertices; this.indices = nextIndices; this.grown++; return true;
  } }
const deck = new Deck();
console.log(deck.reserve(4, 6), deck.reserve(3, 2), deck.reserve(5, 7), deck.capacity, deck.indices, deck.grown);
const towers: Pose[] = [{ x: 1, z: 2, yaw: 3 }];
const lifted: { pose: Pose | null } = { pose: null };
const renderX = (t: Pose): number => lifted.pose ? lifted.pose.x : t.x;
const placement = (t: Pose): Pose => { const x = renderX(t), z = t.z; return { x, z, yaw: t.yaw }; };
lifted.pose = placement(towers[0]!); lifted.pose.x += 4; towers.push(placement(towers[0]!));
console.log(JSON.stringify(towers), renderX(towers[1]!));
interface Follow { x: number; heading: number }
function step(out: Follow, target: number): void { let x = out.x; let heading = out.heading; while (x < target) { x += 1; heading = Math.atan2(x, 1); if (x > 50) break; } out.x = x; out.heading = heading; }
const follow: Follow = { x: 0, heading: 0 }; step(follow, 3); step(follow, 5); console.log(follow.x, follow.heading.toFixed(3));
const raw = JSON.parse('{"x":null,"heading":"n"}') as Follow;
const loose: Follow = { x: raw.x, heading: raw.heading }; console.log(loose.x, loose.heading);
const list: number[] = [1]; const late: Follow = { x: list[5] as number, heading: list[0]! }; console.log(late.x, late.heading);
