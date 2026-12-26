// Dates, numbers, lists and plurals are written in the language they are asked in.
const when = new Date(Date.UTC(2026, 11, 25, 9, 5, 7));
const day: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
};
for (const locale of ["fr-FR", "en-US", "de-DE", "ja-JP"])
    console.log(when.toLocaleDateString(locale, day));
console.log(when.toLocaleTimeString("fr-FR", { timeZone: "UTC" }));
console.log(when.toLocaleString("en-US", { timeZone: "UTC", hour12: false }));
console.log(new Date(NaN).toLocaleDateString("fr-FR"));
console.log((1234567.891).toLocaleString("de-DE", { maximumFractionDigits: 1 }));
console.log((1234567).toLocaleString("en-US", { useGrouping: false }));
console.log(
    new Intl.ListFormat("fr-FR", { style: "long", type: "disjunction" }).format([
        "Potier",
        "Meunier",
        "Tisserand",
    ]),
);
console.log(
    [0, 1, 2].map((n) => new Intl.PluralRules("fr-FR").select(n)).join(),
    new Intl.PluralRules("en-US").select(0),
);
console.log(
    ["b10", "É", "b9", "e"]
        .sort((a, b) => a.localeCompare(b, "fr", { numeric: true, sensitivity: "base" }))
        .join(),
);
console.log(typeof Intl.DateTimeFormat().resolvedOptions().timeZone);
