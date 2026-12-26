class Pair { constructor(private readonly near: number) {} permits(a: number): boolean { return a < this.near; } }
class Open { permits(): boolean { return true; } }
interface World { rules: Pair | Open | null }
const worlds: World[] = [{ rules: new Pair(3) }, { rules: new Open() }, { rules: null }];
// A method of one of several classes, or of none.
function allowed(rules: Pair | Open | null | undefined, a: number): boolean | undefined { return rules?.permits(a); }
for (const { rules } of worlds) for (const a of [1, 5]) if (allowed(rules, a)) console.log("yes", a); else console.log("no", allowed(rules, a));
console.log(allowed(undefined, 1));
function asserted(rules: Pair | Open | null): boolean { return rules!.permits(2); }
console.log(asserted(worlds[0]!.rules), asserted(worlds[1]!.rules));
try { asserted(worlds[2]!.rules); } catch (error) { console.log(error instanceof TypeError); }
