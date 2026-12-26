/** Plain data the program holds by its type, then changes through either. */
const document = JSON.parse('{"list":[1,2],"pair":[3,4]}');
const typed = document as { list: number[]; pair: [number, number] };
typed.list[0] = 9;
document.list[0] = document.list[0] + 1;
console.log(typed.list[0], document.list[0], JSON.stringify(document));
typed.list.push(5);
console.log(document.list.length, JSON.stringify(document));

interface Node {
    next: Node | null;
    all?: Node[];
    v: number;
}
let loose = JSON.parse("null");
loose = { v: 1 };
loose.next = loose;
loose.all = [loose, { v: 2, next: loose }];
const node = loose as Node;
console.log(node.next!.next!.v, node.next === node, node.all![1]!.next === node, node.all![0] === node);
