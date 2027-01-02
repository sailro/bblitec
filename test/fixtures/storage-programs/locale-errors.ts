// The error a locale, an option, a time zone or a normalization form outside its range throws, with its text.
const says = (name: string, run: () => unknown): void => {
    try {
        console.log(name, "ran", String(run()).slice(0, 40));
    } catch (error) {
        console.log(
            name,
            error instanceof RangeError,
            error instanceof Error
                ? `${error.name}: ${error.message}`
                : String(error),
        );
    }
};
const s = (value: string): string => value;
const n = (value: number): number => value;
says("tag", () => (1).toLocaleString(s("not a tag")));
says("tag2", () => new Intl.NumberFormat(s("x")));
says("compare", () => "a".localeCompare("b", s("!!")));
says(
    "style",
    () => new Intl.NumberFormat("en", { style: s("odd") as "percent" }),
);
says(
    "digits",
    () => new Intl.NumberFormat("en", { maximumFractionDigits: n(101) }),
);
says(
    "digits-",
    () => new Intl.NumberFormat("en", { minimumFractionDigits: n(-1) }),
);
says(
    "digits order",
    () =>
        new Intl.NumberFormat("en", {
            minimumFractionDigits: n(5),
            maximumFractionDigits: n(2),
        }),
);
says(
    "int digits",
    () => new Intl.NumberFormat("en", { minimumIntegerDigits: n(0) }),
);
says(
    "significant",
    () => new Intl.NumberFormat("en", { maximumSignificantDigits: n(22) }),
);
says(
    "sensitivity",
    () => new Intl.Collator("en", { sensitivity: s("odd") as "base" }),
);
says("usage", () => new Intl.Collator("en", { usage: s("odd") as "sort" }));
says(
    "caseFirst",
    () => new Intl.Collator("en", { caseFirst: s("odd") as "upper" }),
);
says(
    "plural",
    () => new Intl.PluralRules("en", { type: s("odd") as "ordinal" }),
);
says("list", () => new Intl.ListFormat("en", { type: s("odd") as "unit" }));
says(
    "list style",
    () => new Intl.ListFormat("en", { style: s("odd") as "long" }),
);
says("zone", () =>
    new Date(0).toLocaleDateString("en", { timeZone: s("Mars/Base") }),
);
says("month", () =>
    new Date(0).toLocaleDateString("en", { month: s("odd") as "long" }),
);
says(
    "matcher",
    () => new Intl.NumberFormat("en", { localeMatcher: s("odd") as "lookup" }),
);
says("upper", () => "a".toLocaleUpperCase(s("not_a_tag")));
says("form", () => "a".normalize(s("xyz")));
says("form empty", () => "a".normalize(s("")));
says("time", () =>
    new Date(0).toLocaleTimeString("en", { hour: s("odd") as "numeric" }),
);
says("both", () =>
    new Date(0).toLocaleString("en", {
        month: s("odd") as "long",
        timeZone: s("nowhere"),
    }),
);
says("number matcher", () =>
    (1).toLocaleString("en", { localeMatcher: s("odd") as "lookup" }),
);
says("string usage", () =>
    "a".localeCompare("b", "en", { usage: s("odd") as "sort" }),
);
says("valid", () => (12).toLocaleString("en-US"));
