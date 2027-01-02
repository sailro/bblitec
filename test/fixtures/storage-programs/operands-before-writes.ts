// What an operand reads of an object, its keys or its text, is read before a later operand writes there.
// Keys and text.
{
    const m = [1, 2];
    console.log(0 in m, m + "", `${m}`, m.length, m.pop(), m.push(4), m.fill(9).length);
}
// Loose equality and numbers.
{
    const m = [1, 2];
    console.log(m == ("1,2" as unknown as number[]), [m].join(), +m, m.splice(0, 1).length);
}
// One element, and an object's key.
{
    const m = [7];
    console.log(+m, -m, m.pop());
    const o: { a?: number } = { a: 1 };
    console.log("a" in o, delete o.a);
}
