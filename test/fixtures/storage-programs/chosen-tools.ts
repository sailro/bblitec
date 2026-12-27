/** An object a key that may be absent chooses, `null` where none is. */
interface Tool {
    activate(): string;
}
type ToolId = "move" | "paint" | "erase";

class Move implements Tool {
    private steps = 0;
    activate(): string {
        this.steps += 1;
        return `move ${this.steps}`;
    }
}
class Paint implements Tool {
    constructor(private readonly color: string) {}
    activate(): string {
        return `paint ${this.color}`;
    }
}

class Tools {
    private active: Tool | null = null;
    constructor(private readonly tools: Partial<Record<ToolId, Tool>>) {}
    readonly choose = (id: ToolId | null): void => {
        this.active = (id && this.tools[id]) || null;
        console.log(this.active?.activate() ?? "none");
    };
}

const tools = new Tools({ move: new Move(), paint: new Paint("red") });
for (const id of ["move", null, "paint", "erase", "move"] as const)
    tools.choose(id);
