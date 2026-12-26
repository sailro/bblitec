// A code point is read at a UTF-16 index, whatever bytes hold the text.
function width(text: string): number {
    let em = 0;
    for (const char of text) {
        const point = char.codePointAt(0)!;
        em += point >= 0x2e80 && point <= 0x9fff ? 1 : 0.5;
    }
    return em;
}
console.log(width("砖石"), width("AB"), width("é😀"));
console.log(
    "a😀b".codePointAt(1),
    "a😀b".codePointAt(2),
    "ab".codePointAt(5),
    "ab".codePointAt(-1) === undefined,
    [..."日本"].map((char) => char.codePointAt(0)).join(),
);
