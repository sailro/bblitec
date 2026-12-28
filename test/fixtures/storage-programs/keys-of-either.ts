interface Config { readonly bySpecies: Readonly<Record<string, number>>; readonly days: number }
const loaded: Record<string, number> = {};
for (const [index, name] of ["hare", "fox"].entries()) loaded[name] = index + 1;
const fixed = { bySpecies: { deer: 4, wolf: 1 }, days: 2 } as const;
const configs: readonly (Config | undefined)[] = [{ bySpecies: loaded, days: 1 }, fixed, undefined, { bySpecies: {}, days: 3 }];
function earned(config: Config | undefined, known: ReadonlySet<string>): string {
  const established = config?.bySpecies;
  const species = established ? Object.keys(established) : [];
  return species.join("+") + (species.length > 0 && species.every((id) => known.has(id))) + (established?.["deer"] ?? 0);
}
console.log(configs.map((each) => earned(each, new Set(["deer", "wolf"]))).join(" "), fixed.bySpecies.deer);
