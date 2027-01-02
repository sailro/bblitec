/** Methods and accessors that replace, or clear, the place their receiver is read off. */
{
class State {
    name: string;
    constructor(name: string) { this.name = name; }
    update(machine: Machine): string {
        machine.state = new State(this.name + "+");
        return "left " + this.name;
    }
}
class Machine {
    state = new State("a state name long enough for the heap");
    step(): string { return this.state.update(this); }
}
const machine = new Machine();
console.log(machine.step(), machine.step());
console.log(machine.state.name);
}
let current: Mode | null = null;
let written = "";
class Mode {
    label: string;
    constructor(label: string) { this.label = label; }
    exit(): string { current = null; return "exit " + this.label; }
    get text(): string { current = new Mode("another label, also of the heap"); return "text " + this.label; }
    set text(value: string) { current = null; this.label = value; written = this.label; }
}
current = new Mode("a module level mode long enough for the heap");
console.log(current.exit());
current = new Mode("a getter mode long enough for the heap");
console.log(current.text);
current = new Mode("a setter mode long enough for the heap");
current.text = "assigned text long enough for the heap";
console.log(written, current);
{
class Link {
    next: Link | null = null;
    name: string;
    constructor(name: string) { this.name = name; }
    drop(owner: { head: Link | null }, other: string): string {
        owner.head = this.next;
        return this.name + other;
    }
}
const owner: { head: Link | null } = { head: new Link("a name long enough for the heap") };
owner.head!.next = new Link("the next name, long enough for the heap");
console.log(owner.head!.drop(owner, "x"), owner.head!.drop(owner, "y"), owner.head);
}
// One of several classes.
class Idle {
    readonly kind = "idle";
    label = "an idle label long enough for the heap";
    get title(): string { stage.now = new Busy(); return this.label; }
    leave(): string { stage.now = new Busy(); return this.label; }
}
class Busy {
    readonly kind = "busy";
    label = "a busy label long enough for the heap";
    get title(): string { stage.now = new Idle(); return this.label; }
    leave(): string { stage.now = new Idle(); return this.label; }
}
const stage: { now: Idle | Busy } = { now: new Idle() };
console.log(stage.now.leave(), stage.now.kind);
console.log(stage.now.leave(), stage.now.kind);
console.log(stage.now.title, stage.now.kind);
console.log(stage.now.title, stage.now.kind);
// Held as a value of any type, its class known at run time only.
class Page {
    text: string;
    constructor(text: string) { this.text = text; }
    turn(): string { book.page = new Page(this.text + "+"); return this.text; }
    get turned(): string { book.page = null; return this.text; }
}
const book: { page: unknown } = { page: new Page("a page long enough for the heap") };
console.log((book.page as Page).turn(), (book.page as Page).turned, book.page);
