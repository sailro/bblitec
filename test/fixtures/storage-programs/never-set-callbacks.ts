interface Choice { value: Untyped }
interface Options { choices: Choice[]; onOpen?: (n: number) => void; onPreview?: (value: Untyped) => void }
// A callback the type names and no literal gives.
function select(options: Options): number {
    let previewing = 0;
    for (const choice of options.choices) { const over = (): void => { if (options.onPreview) { previewing++; options.onPreview(choice.value); } }; over(); options.onOpen?.(previewing); }
    options.onPreview?.(null);
    return previewing;
}
console.log(select({ choices: [{ value: "a" }, { value: 4 }], onOpen: (n) => console.log("open", n) }));
console.log(select({ choices: [{ value: "c" }] }));
const others: { onPreview: (value: Untyped) => void }[] = [{ onPreview: (value) => console.log("other", value) }];
for (const other of others) other.onPreview("x");
function forced(options: Options): void { options.onPreview!(null); }
try { forced({ choices: [] }); } catch (error) { console.log(error instanceof TypeError); }
// The same name on a dynamic object, whose closure a call of any object tries first.
const loose = { onPreview: (value: Untyped): void => console.log("loose", value) };
if (Math.random() > 2) Object.defineProperty(loose, String(loose), { value: 1 });
loose.onPreview("y");
/** What `JSON.parse` gives: a value of any type. */
type Untyped = ReturnType<typeof JSON.parse>;
