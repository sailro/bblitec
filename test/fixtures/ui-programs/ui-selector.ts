const sheet = document.createElement("style");
sheet.textContent = `
    button{height:40px;background-color:#112233}
    button img{width:7px}
    .panel.selected.extra > .entry[disabled]{background-color:#445566}
    .lead + .entry{color:#123456}
    .lead ~ .entry{border:2px solid red}
    .panel .entry span{color:#223344}
    .entry[data-mode="a,b"]{width:90px}
    .panel:hover .entry{background-color:#778899}
    .panel :hover{opacity:0.9}
    .entry:focus-visible span{color:#aabbcc}
    .entry[disabled]:active{opacity:0.5}
    .panel > button:first-child{padding:3px}
    .panel > button:last-child{padding:4px}
    .panel > button:nth-child(2n + 1){margin-left:1px}
    .panel > button:nth-last-of-type(2){margin-right:1px}
    .entry:not(.muted, #blocked){color:#987654}
    .entry:not(:disabled){border:1px solid blue}
    .panel:focus-within .lead{color:#abcdef}
    .entry > span:only-child{font-size:13px}
    .entry:empty{background-color:red}
    :is(.missing, .panel) > .entry{min-height:41px}
    :where(#panel) > .entry{min-height:42px}
    .panel:has(> .entry[disabled]) .lead{background-color:#123456}
    .lead:has(+ .entry){margin-top:6px}
    .panel:has(> .entry > span){padding-bottom:7px}
    .panel:not(:has(> .entry:not([disabled]))){padding-top:8px}
`;
document.head.appendChild(sheet);
const panel = document.createElement("section");
panel.id = "panel";
panel.className = "panel selected extra";
panel.style.cssText = "position:absolute;left:20px;top:20px;width:220px;height:150px;pointer-events:auto";
const lead = document.createElement("button");
lead.id = "lead"; lead.className = "lead";
lead.textContent = "Lead";
const entry = document.createElement("button");
entry.id = "entry"; entry.className = "entry";
entry.setAttribute("disabled", ""); entry.setAttribute("data-mode", "a,b");
const label = document.createElement("span");
label.id = "label"; label.textContent = "Entry";
entry.appendChild(label);
panel.append(lead, " ", entry);
document.body.appendChild(panel);
let rectangleReceivers = 0;
function measured(): HTMLElement { rectangleReceivers++; return entry; }
const before = measured().getBoundingClientRect();
entry.setAttribute("data-mode", "wide");
const after = measured().getBoundingClientRect();
if (rectangleReceivers !== 2 || before.width !== 90 || after.width !== 120 || before.width !== 90 ||
    before.x !== -12.5 || before.left !== -12.5 || before.y !== 7.25 || before.top !== 7.25 ||
    before.right !== 77.5 || before.bottom !== 47.25 || before.height !== 40 ||
    after.right !== 107.5 || after.bottom !== 47.25 || after.x !== before.x || after.y !== before.y)
    throw new Error("layout snapshot values");
entry.setAttribute("data-mode", "a,b");
globalThis.close();
export {};
