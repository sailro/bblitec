// Lists of a type that names itself: one that holds another of its group has no native element.
type Tree = number | string | readonly Tree[];
const plain: Tree[] = [1, "a"];
const nested: Tree[] = [plain, 2];
const either = (deep: boolean): Tree[] => (deep ? nested : plain);
function count(tree: readonly Tree[]): number {
    let total = 0;
    for (const each of tree)
        total += typeof each === "object" ? count(each) : 1;
    return total;
}
console.log(count(either(true)), count(either(false)));
console.log(JSON.stringify(either(true)));
