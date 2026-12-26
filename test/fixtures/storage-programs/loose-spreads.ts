// A spread of what is a known object at one call and any other at the next: each gives its own fields.
interface Options {
    copy(text: string): string;
    reload: () => string;
    count: number;
}
function given(options: Partial<Options>): Options {
    return {
        reload: () => "r",
        count: 1,
        copy: function (this: Options, text: string) {
            return text + this.reload() + this.count;
        },
        ...options,
    };
}
const loose: Record<string, unknown> = JSON.parse('{"count":3}');
const open: Untyped = { copy: (text: string) => "open" + text };
const states: { options: Options }[] = [
    { options: given({}) },
    { options: given(loose as Partial<Options>) },
    { options: given({ copy: open.copy }) },
];
for (const s of states) {
    const o = s.options;
    console.log(o.copy("t"), o.count, o.reload());
}
/** What `JSON.parse` gives: a value of any type. */
type Untyped = ReturnType<typeof JSON.parse>;
