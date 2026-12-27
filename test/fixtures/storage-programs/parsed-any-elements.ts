// What a parsed document holds, read where a type no longer says what its elements are.
interface Timing {
    readonly seconds: number;
    readonly frames: number;
}
type Profile = readonly (Timing | null)[];
function normalize(input: Profile): Profile {
    if (!Array.isArray(input) || input.length > 5) throw new Error("bad");
    return Object.freeze(
        Array.from({ length: 4 }, (_, slot) => {
            const row = input[slot];
            if (row == null) return null;
            return Object.freeze({ seconds: row.seconds, frames: row.frames });
        }),
    );
}
const sent = JSON.parse(
    '{"profile":[{"seconds":1,"frames":2},null,{"seconds":3,"frames":4}]}',
) as { profile: Profile };
console.log(JSON.stringify(normalize(sent.profile)));
interface Named {
    map: Record<string, Timing | null>;
    first: Timing | null;
}
const named = JSON.parse(
    '{"map":{"a":null,"b":{"seconds":5,"frames":6}},"first":null}',
) as Named;
const read = (value: Untyped): string =>
    value == null ? "none" : String(value.seconds);
console.log(read(named.map["a"]), read(named.map["b"]), read(named.first));
/** What `JSON.parse` gives: a value of any type. */
type Untyped = ReturnType<typeof JSON.parse>;
