// The error a locale, an option, a time zone or a normalization form outside its range throws.
function report(name: string, run: () => string | number): void {
    try {
        run();
        console.log(name, "no error");
    } catch (error) {
        console.log(
            name,
            error instanceof RangeError,
            error instanceof Error,
            error instanceof TypeError,
            (error as Error).name,
        );
    }
}
const date = new Date(0);
const invalid = ["not_a_tag", "nowhere", "xyz"];
report("locale", () => (12).toLocaleString(invalid[0]));
report("compare", () => "a".localeCompare("b", invalid[0]));
report("upper", () => "a".toLocaleUpperCase(invalid[0]));
report("zone", () =>
    date.toLocaleDateString("en-US", { timeZone: invalid[1]! }),
);
report("form", () => "a".normalize(invalid[2]!));
report("digits", () =>
    (12).toLocaleString("en-US", { maximumFractionDigits: 200 }),
);
report("fraction", () =>
    (12).toLocaleString("en-US", {
        minimumFractionDigits: 5,
        maximumFractionDigits: 2,
    }),
);
report("valid", () => (12).toLocaleString("en-US"));
