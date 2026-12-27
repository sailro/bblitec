// Lists and sets of texts some of which are absent.
const words: (string | null | undefined)[] = ["pear", null, "fig", undefined, "apple"];
const kept = [...new Set(words)];
console.log(kept.sort().map(String).join(), words.length);
export {};
